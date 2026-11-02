// Team resource writes shared by the UI routes (api.ts) and the Chief's confirm/input cards
// (cards.ts), so a card that deletes or saves does exactly what the matching page does.
import { getStore } from './store';
import { cleanupFollowups } from './followups';
import { activeRunOf, RunError } from './runs';
import { BUSY_TODO_PHASES } from './todos';
import { heldBy, releaseAttachments } from './attachments';
import { TEAM_SECRET_MAX_DESCRIPTION_CHARS, TEAM_SECRET_MAX_PER_TEAM, TEAM_SECRET_MAX_VALUE_BYTES, TEAM_SECRET_NAME_RE } from '../../packages/types/src/cards';

type Row = { id: string; [key: string]: any };
type Body = Record<string, any>;
export type Emit = (teamId: string, event: Body) => void;
const store = () => getStore();

// DELETE /api/todos/:id: refused while a turn runs; its attachments are released after the delete.
export function deleteTodo(todo: Row, emit: Emit): void {
  if (BUSY_TODO_PHASES.includes(todo.phase)) throw new RunError(409, 'run_active');
  const held = heldBy('todo', todo.id);
  store().delete('todos', todo.id); releaseAttachments(held);
  cleanupFollowups('todoId', todo.id);
  emit(todo.teamId, { type: 'todo_delete', todoId: todo.id, projectId: todo.projectId, v: (todo.v ?? 1) + 1 });
}
// DELETE /api/teams/:t/agents/:id: the agent and its member rows.
export function deleteAgent(teamId: string, agent: Row, emit: Emit): void {
  store().transaction(() => { store().delete('agents', agent.id); for (const member of store().list<Row>('members').filter(row => row.actorId === agent.id && row.teamId === teamId)) store().delete('members', member.id); });
  emit(teamId, { type: 'member_delete', actorId: agent.id, v: (agent.v ?? 1) + 1 });
}
export function deleteSecret(secret: Row): void { store().delete('secrets', secret.id); }

// Shared by ordinary resource routes and confirm cards: drop removed grants from all agents.
export function deleteGrantedResource(teamId: string, resource: Row, collection: 'skills' | 'mcp-servers', publish: (teamId: string, type: string, row: Row) => void): void {
  if (resource.teamId !== teamId) throw new RunError(404, 'not_found');
  const field = collection === 'skills' ? 'skills' : 'mcpServers';
  const changed: Row[] = [];
  store().transaction(() => {
    store().delete(collection, resource.id);
    for (const agent of store().list<Row>('agents').filter(row => row.teamId === teamId && (row[field] ?? []).includes(resource.id))) {
      const next = store().put('agents', { ...agent, [field]: agent[field].filter((id: string) => id !== resource.id), updatedAt: Date.now(), v: Number(agent.v ?? 0) + 1 });
      const member = store().list<Row>('members').find(row => row.actorId === agent.id && row.teamId === teamId);
      if (member) changed.push({ ...member, actor: next, v: next.v });
    }
  });
  for (const member of changed) publish(teamId, 'member', member);
}
export function deleteTopic(topic: Row, emit: Emit): void {
  if (activeRunOf(topic.id)) throw new RunError(409, 'run_active');
  const held = heldBy('thread', topic.id);
  cleanupFollowups('threadId', topic.id);
  store().transaction(() => {
    store().delete('threads', topic.id);
    for (const [collection, field] of [['messages', 'conversationId'], ['documents', 'buildId'], ['steers', 'conversationId']]) {
      for (const row of store().list<Row>(collection).filter(row => row[field] === topic.id)) store().delete(collection, row.id);
    }
  });
  releaseAttachments(held);
  emit(topic.teamId, { type: 'chief_thread_delete', threadId: topic.id, v: Number(topic.v ?? 0) + 1 });
}

// Team secret create/update (index.ts:2804–2830): the name and scope are fixed at creation, the
// value is write-only and encrypted at once, never returned. Throws the routes' error codes.
export function secretPatch(teamId: string, doc: Row | undefined, body: Body): Body {
  const patch: Body = {};
  if ('description' in body) { if (typeof body.description !== 'string' || body.description.length > TEAM_SECRET_MAX_DESCRIPTION_CHARS) throw new RunError(400, 'invalid_description'); patch.description = body.description; }
  if (!doc) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.length > 200) throw new RunError(400, 'invalid_name');
    patch.name = body.name;
    if (store().list<Row>('secrets').some(secret => secret.teamId === teamId && secret.name === patch.name && (secret.projectId ?? null) === (body.projectId ?? null))) throw new RunError(409, 'duplicate_name');
    if (!TEAM_SECRET_NAME_RE.test(patch.name)) throw new RunError(400, 'invalid_name');
    patch.projectId = body.projectId ?? null;
    if (patch.projectId) { const project = store().get<Row>('projects', patch.projectId); if (!project || project.teamId !== teamId) throw new RunError(404, 'not_found'); }
    if (store().list<Row>('secrets').filter(secret => secret.teamId === teamId).length >= TEAM_SECRET_MAX_PER_TEAM) throw new RunError(409, 'secret_limit');
  }
  if (!doc || 'value' in body) {
    if (typeof body.value !== 'string' || !body.value) throw new RunError(400, 'invalid_value');
    if (Buffer.byteLength(body.value) > TEAM_SECRET_MAX_VALUE_BYTES) throw new RunError(400, 'invalid_value');
    patch.encryptedValue = store().encrypt(body.value);
  }
  return patch;
}
// The stored row; the caller strips encryptedValue (publicDoc) before answering.
export function saveSecret(teamId: string, doc: Row | undefined, patch: Body): Row {
  const now = Date.now();
  return doc ? store().put('secrets', { ...doc, ...patch, id: doc.id, updatedAt: now, v: Number(doc.v ?? 0) + 1 })
    : store().put('secrets', { id: `secret-${crypto.randomUUID()}`, teamId, createdAt: now, updatedAt: now, v: 1, ...patch });
}
