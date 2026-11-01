// Chief confirm and input cards (kind:'confirm' | 'input', index.ts:2049, 2508–2646). Reference:
// the original web ConfirmCard (module 1398: POST /api/documents/:id/decision {decision} →
// {failed?}, entry:167295) and InputCard (module 1401: POST /api/documents/:id/input {decision,
// …fields}, entry:167745). Both are Chief-only (module 1399 ownChiefScope). The proposing tool is a
// server-owned remote tool that parks the turn like ask_user (questions.ts); the user decides on
// the card, the server acts and records the decision once (answer/answeredAt, module 969
// useDecisionRecord), and the client posts the localized outcome as the next Chief step, which
// continues the conversation. Proposal-side details (tool descriptions, item shapes, guards marked
// "local") are reconstructed; the card wire shapes and copy keys are the original's.
// Secret values never ride the proposal, the card, a message, a stream or a log: the tool schema
// has no value field and the input route encrypts the value straight into the secrets store.
import { getStore } from './store';
import { activeRunOf, RunError, type ToolHandler } from './runs';
import { deleteAgent, deleteSecret, deleteTodo, saveSecret, secretPatch, type Emit } from './resources';
import type { RemoteToolDef } from '../shared/executor';
import { questionRefMarker } from '../../packages/types/src/question';
import { parseConfirmPayload, parseInputPayload, type ConfirmItem, type SetSecretInput, type UpdateTeamInput } from '../../packages/types/src/cards';

type Row = { id: string; [key: string]: any };
type Body = Record<string, any>;
type Publish = (teamId: string, type: string, row: Row) => void;
const store = () => getStore();
const obj = (value: unknown): value is Body => !!value && typeof value === 'object' && !Array.isArray(value);
const ids = (value: unknown): string[] => {
  if (!Array.isArray(value) || !value.length || value.length > 20 || value.some(v => typeof v !== 'string' || !v)) throw new Error('Pass 1–20 ids.');
  return [...new Set(value as string[])];
};
const reasonOf = (p: Body) => (typeof p.reason === 'string' && p.reason.trim() ? { reason: p.reason.trim().slice(0, 1000) } : {});

export const CARD_PROMPT = [
  'Destructive actions (delete_todos, delete_agents, delete_secrets) only propose: they put a confirmation card in this conversation and nothing is deleted until the user clicks it. Propose only what the user asked to delete, and read ids with todos, agents or secrets first.',
  'Secret values never enter this conversation: set_secret puts a secure input card here where the user types the value. Never ask the user to paste a secret into the chat. update_team proposes a new team name and/or charter on an editable card; the charter is replaced whole, so carry over every line that stays.',
  'Each of these calls ends your turn. The user\'s decision arrives as their next message; report it, and do not repeat the proposal unless asked.',
].join('\n');

const arr = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20 };
const reason = { type: 'string', description: 'One line on why, shown on the card.' };
const def = (name: string, label: string, description: string, properties: Body, required: string[], endsTurn = true): RemoteToolDef =>
  ({ name, label, description, parameters: { type: 'object', properties, required, additionalProperties: false }, ...(endsTurn ? { endsTurn } : {}) });
const DEFS: RemoteToolDef[] = [
  def('secrets', 'Secrets', 'List the team\'s secrets: names, ids, scope and descriptions, never values.', {}, [], false),
  def('delete_todos', 'Delete todos', 'Propose deleting todos (todoIds). Shows a confirmation card; nothing is deleted until the user confirms. Ends the turn.', { todoIds: arr, reason }, ['todoIds']),
  def('delete_agents', 'Remove agents', 'Propose removing agents from the team (agentIds). Shows a confirmation card. Ends the turn.', { agentIds: arr, reason }, ['agentIds']),
  def('delete_secrets', 'Delete secrets', 'Propose deleting team secrets (secretIds from secrets). Shows a confirmation card. Ends the turn.', { secretIds: arr, reason }, ['secretIds']),
  def('set_secret', 'Set secret', 'Put a secure input card in the conversation for the user to enter a secret\'s value. Pass the environment variable name (letters, digits, underscores), an optional description and projectId (project-scoped), or secretId to replace an existing secret\'s value. You never see or pass the value. Ends the turn.',
    { name: { type: 'string', maxLength: 200 }, description: { type: 'string', maxLength: 500 }, projectId: { type: 'string' }, secretId: { type: 'string' } }, ['name']),
  def('update_team', 'Update team info', 'Put an editable card proposing a new team name and/or charter (the whole new charter). Only on the user\'s explicit request. Ends the turn.',
    { name: { type: 'string', maxLength: 80 }, charter: { type: 'string', maxLength: 20000 } }, []),
];
export const CARD_TOOL_NAMES = DEFS.map(d => d.name);

export function cardToolset(ctx: { teamId: string; threadId: string; runId: string; agentId: string; publish: Publish }) {
  const team = <T extends Row>(collection: string, id: unknown, what: string): T => {
    const row = typeof id === 'string' ? store().get<T>(collection, id) : undefined;
    if (!row || row.teamId !== ctx.teamId) throw new Error(`No ${what} ${String(id)} in this team.`);
    return row;
  };
  const projectName = (id?: string | null) => (id ? store().get<Row>('projects', id)?.name : undefined);
  const propose = (kind: 'confirm' | 'input', payload: Body): { text: string; endTurn: true } => {
    const id = `${kind}-${ctx.runId}`;
    const existing = store().get<Row>('documents', id);
    const doc = existing ?? store().transaction(() => {
      const thread = store().get<Row>('threads', ctx.threadId);
      if (!thread || thread.teamId !== ctx.teamId) throw new RunError(404, 'thread_not_found');
      // questionScope 'chief' reuses the question cards' ownership check, refs and crash repair.
      return store().put('documents', { id, kind, buildId: ctx.threadId, teamId: ctx.teamId, content: JSON.stringify(payload), version: 1, createdAt: Date.now(), agentId: ctx.agentId, runId: ctx.runId, questionScope: 'chief', questionPhase: 'chief' });
    });
    if (!existing) ctx.publish(ctx.teamId, 'document', doc);
    return { text: `${questionRefMarker(doc.id)}\n${existing ? 'A card is already open for this turn.' : 'Card shown.'} End this turn; the user's decision arrives as their next message.`, endTurn: true };
  };
  const tools: Record<string, (p: Body) => string | { text: string; endTurn: true }> = {
    secrets() {
      const list = store().list<Row>('secrets').filter(s => s.teamId === ctx.teamId);
      return list.length ? list.map(s => `- ${s.name} — secretId: ${s.id}; scope: ${s.projectId ? `project ${projectName(s.projectId) ?? s.projectId}` : 'team'}${s.description ? `; ${s.description}` : ''}`).join('\n') : 'No secrets yet.';
    },
    delete_todos(p) {
      const items: ConfirmItem[] = ids(p.todoIds).map(id => { const todo = team<Row>('todos', id, 'todo'); return { id: todo.id, label: todo.title, subtitle: projectName(todo.projectId), detail: `#${todo.seqNum}` }; });
      return propose('confirm', { action: 'delete_todos', items, ...reasonOf(p) });
    },
    delete_agents(p) {
      const chief = store().get<Row>('chiefs', ctx.teamId);
      const items: ConfirmItem[] = ids(p.agentIds).map(id => {
        const agent = team<Row>('agents', id, 'agent');
        // Local guard: the agent this conversation runs as cannot be removed from inside it.
        if (agent.id === ctx.agentId || agent.id === chief?.agent?.agentId) throw new Error(`${agent.displayName} runs this Chief and cannot be removed here.`);
        return { id: agent.id, label: agent.displayName, ...(agent.provider && agent.modelId ? { subtitle: `${agent.provider}/${agent.modelId}` } : {}) };
      });
      return propose('confirm', { action: 'delete_agents', items, ...reasonOf(p) });
    },
    delete_secrets(p) {
      const items: ConfirmItem[] = ids(p.secretIds).map(id => { const secret = team<Row>('secrets', id, 'secret'); return { id: secret.id, label: secret.name, ...(secret.projectId ? { subtitle: projectName(secret.projectId) } : {}) }; });
      return propose('confirm', { action: 'delete_secrets', items, ...reasonOf(p) });
    },
    set_secret(p) {
      // The value is entered on the card only; a model that tries to pass one is refused.
      if ('value' in p) throw new Error('Never pass a secret value; the user types it on the card.');
      if (typeof p.name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(p.name)) throw new Error('name must be an environment variable name (letters, digits, underscores; not starting with a digit).');
      const existing = p.secretId != null ? team<Row>('secrets', p.secretId, 'secret')
        : store().list<Row>('secrets').find(s => s.teamId === ctx.teamId && s.name === p.name && (s.projectId ?? null) === (p.projectId ?? null));
      if (p.projectId != null && !existing) team<Row>('projects', p.projectId, 'project');
      const scope = existing ? existing.projectId ?? null : p.projectId ?? null;
      const payload: SetSecretInput = { action: 'set_secret', mode: existing ? 'update' : 'create', name: existing?.name ?? p.name,
        description: typeof p.description === 'string' ? p.description.slice(0, 500) : existing?.description ?? '',
        ...(existing ? { secretId: existing.id } : {}), ...(scope ? { projectId: scope, projectName: projectName(scope) } : {}) };
      return propose('input', payload);
    },
    update_team(p) {
      if (p.name === undefined && p.charter === undefined) throw new Error('Pass name, charter or both.');
      if (p.name !== undefined && (typeof p.name !== 'string' || !p.name.trim())) throw new Error('name must be a non-empty string.');
      if (p.charter !== undefined && typeof p.charter !== 'string') throw new Error('charter must be a string.');
      const payload: UpdateTeamInput = { action: 'update_team', ...(p.name !== undefined ? { name: p.name.trim().slice(0, 80) } : {}), ...(p.charter !== undefined ? { charter: p.charter } : {}) };
      return propose('input', payload);
    },
  };
  const onTool: ToolHandler = async (name, params) => {
    const tool = Object.hasOwn(tools, name) ? tools[name] : undefined;
    if (!tool) throw new RunError(400, 'unknown_tool');
    if (!obj(params)) throw new Error('Parameters must be a JSON object.');
    return tool(params);
  };
  return { defs: DEFS, handles: (name: string) => CARD_TOOL_NAMES.includes(name), onTool };
}

// ── POST /api/documents/:id/{decision,input} ───────────────────────────────────────────────
// A card is live until it is decided or the conversation moves past it (a later user message,
// e.g. the decision result itself): the original's "Expired." (confirm.expired) state.
function liveCard(docId: string, kind: 'confirm' | 'input'): { doc: Row; thread: Row } {
  const doc = store().get<Row>('documents', docId);
  if (!doc || doc.kind !== kind) throw new RunError(404, 'document_not_found');
  const thread = store().get<Row>('threads', doc.buildId);
  if (!thread || thread.teamId !== doc.teamId) throw new RunError(404, 'document_not_found');
  if (doc.answeredAt != null) throw new RunError(409, 'card_decided');
  if (activeRunOf(thread.id)) throw new RunError(409, 'run_active');
  if (store().list<Row>('messages').some(m => m.conversationId === thread.id && m.role === 'user' && m.createdAt > doc.createdAt)) throw new RunError(409, 'card_expired');
  return { doc, thread };
}
// Record the decision once (compare-and-set inside one transaction); a second click is 409.
function record(doc: Row, chosen: string, effect?: () => void): Row {
  return store().transaction(() => {
    const current = store().get<Row>('documents', doc.id);
    if (!current || current.answeredAt != null) throw new RunError(409, 'card_decided');
    effect?.();
    return store().put('documents', { ...current, answer: [{ chosen: [chosen] }], answeredAt: Date.now() });
  });
}

export function decideCard(docId: string, body: Body, publish: Publish, emit: Emit): { ok: true; failed?: string[] } {
  const { doc } = liveCard(docId, 'confirm');
  if (body.decision !== 'confirm' && body.decision !== 'cancel') throw new RunError(400, 'invalid_decision');
  const payload = parseConfirmPayload(doc.content);
  if (!payload) throw new RunError(400, 'invalid_document');
  if (body.decision === 'cancel') { publish(doc.teamId, 'document', record(doc, 'cancelled')); return { ok: true }; }
  // Marked first, so a concurrent second confirm cannot run the deletes again.
  publish(doc.teamId, 'document', record(doc, 'confirmed'));
  const failed: string[] = [];
  for (const item of payload.items) {
    try {
      if (payload.action === 'delete_todos') { const todo = store().get<Row>('todos', item.id); if (!todo || todo.teamId !== doc.teamId) throw new Error('gone'); deleteTodo(todo, emit); }
      else if (payload.action === 'delete_agents') { const agent = store().get<Row>('agents', item.id); if (!agent || agent.teamId !== doc.teamId) throw new Error('gone'); deleteAgent(doc.teamId, agent, emit); }
      else if (payload.action === 'delete_secrets') { const secret = store().get<Row>('secrets', item.id); if (!secret || secret.teamId !== doc.teamId) throw new Error('gone'); deleteSecret(secret); }
      else throw new Error('unsupported');
    } catch { failed.push(item.id); }
  }
  return failed.length ? { ok: true, failed } : { ok: true };
}

export function submitInputCard(docId: string, body: Body, publish: Publish): Body {
  const { doc } = liveCard(docId, 'input');
  if (body.decision !== 'submit' && body.decision !== 'cancel') throw new RunError(400, 'invalid_decision');
  const payload = parseInputPayload(doc.content);
  if (!payload) throw new RunError(400, 'invalid_document');
  if (body.decision === 'cancel') { publish(doc.teamId, 'document', record(doc, 'cancelled')); return { ok: true }; }
  let result: Body = { ok: true };
  if (payload.action === 'set_secret') {
    const input = payload as SetSecretInput;
    const updated = record(doc, 'submitted', () => {
      const existing = input.secretId ? store().get<Row>('secrets', input.secretId) : undefined;
      if (input.mode === 'update' && (!existing || existing.teamId !== doc.teamId)) throw new RunError(404, 'secret_not_found');
      // A create needs the value (secretPatch refuses a missing one); a blank update keeps it.
      const fields: Body = { ...(typeof body.description === 'string' ? { description: body.description } : {}), ...(input.mode === 'create' || (typeof body.value === 'string' && body.value) ? { value: body.value } : {}) };
      const patch = secretPatch(doc.teamId, existing, existing ? fields : { ...fields, name: input.name, projectId: input.projectId ?? null });
      const saved = saveSecret(doc.teamId, existing, patch);
      result = { ok: true, secretId: saved.id, name: saved.name };
    });
    publish(doc.teamId, 'document', updated);
    return result;
  }
  if (payload.action === 'update_team') {
    const input = payload as UpdateTeamInput;
    const name = input.name !== undefined ? body.name : undefined;
    if (input.name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 80)) throw new RunError(400, 'invalid_name');
    if (input.charter !== undefined && (typeof body.charter !== 'string' || body.charter.length > 20000)) throw new RunError(400, 'invalid_charter');
    let changed: Row | undefined;
    const updated = record(doc, 'submitted', () => {
      const team = store().get<Row>('teams', doc.teamId)!;
      if (input.name !== undefined) changed = store().put('teams', { ...team, name: name.trim(), updatedAt: Date.now(), v: Number(team.v ?? 0) + 1 });
      if (input.charter !== undefined) {
        const chief: Row = store().get<Row>('chiefs', doc.teamId) ?? { id: doc.teamId, teamId: doc.teamId, charter: '', agent: null, machineId: null, compactionModel: null };
        store().put('chiefs', { ...chief, charter: body.charter, updatedAt: Date.now(), v: Number(chief.v ?? 0) + 1 });
      }
    });
    publish(doc.teamId, 'document', updated);
    if (changed) publish(doc.teamId, 'team', changed);
    return result;
  }
  throw new RunError(501, 'input_action_not_available');
}
