// Agent memory, local form of the original's per-agent memory store (types: packages/types/src/
// memory.ts ← index.ts:2648–2688; product docs llms-full.txt "Memory", "Context and persistence",
// changelog lines 4472, 5030, 5098, 5107, 5145, 5189, 5190). The original keeps one file per entry
// in the team's `_agents` git repo and every write is a commit; here entries are store rows and
// every write appends a version row with the same history shape (ProjectCommit), so the agent
// page's version menu and compare work unchanged. The server code is not available: tool
// descriptions, the <memory> block layout, result wording and hint thresholds are reconstructed
// from the docs; caps and the inject budget are the barrel's constants.
//
// Tools are server-owned remote tools (save_memory, delete_memory, memories) on the same transport
// as the Chief's (runs.ts onToolCall); matching entries ride every turn's appended system prompt.
// Memory is per agent and team: a call can only reach the calling agent's own entries.
import { getStore } from './store';
import { RunError, type ToolHandler } from './runs';
import type { RemoteToolDef } from '../shared/executor';
import {
  MAX_MEMORY_ENTRIES_PER_AGENT, MAX_MEMORY_IDS_PER_CALL, MEMORY_ENTRY_CONTENT_MAX_CHARS, MEMORY_ENTRY_TITLE_MAX_CHARS,
  MEMORY_INJECT_BUDGET_CHARS, MEMORY_PRESSURE_PCT, summarizeMemoryOps, type AgentMemoryEntry, type ProjectCommit,
} from '../../packages/types/src/memory';

type Row = { id: string; [key: string]: any };
type Body = Record<string, any>;
type Publish = (teamId: string, type: string, doc: Row) => void;
const store = () => getStore();
const MEMORIES = 'memories';
const VERSIONS = 'memory-versions';
const NUDGES = 'memory-nudges';
const MAX_VERSIONS_PER_ENTRY = 50; // local bound on the version rows a git history would keep forever
const DAY = 86_400_000;

// ── Reads ────────────────────────────────────────────────────────────────────────────────────
const allOf = (teamId: string, agentId: string) => store().list<AgentMemoryEntry & Row>(MEMORIES).filter(row => row.teamId === teamId && row.agentId === agentId);
const live = (entry: AgentMemoryEntry, now = Date.now()) => entry.expiresAt == null || entry.expiresAt > now;
// Newest-updated first: the order of the agent page list and of the injected block.
const newest = <T extends AgentMemoryEntry>(list: T[]) => [...list].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
// An expired entry is no longer injected and is purged on the agent's next save or delete; until
// then it is not shown either, so the list, the counts and the prompt agree.
export function listMemories(teamId: string, agentId: string): AgentMemoryEntry[] { return newest(allOf(teamId, agentId).filter(entry => live(entry))); }
export function memoryCounts(teamId: string): Record<string, number> {
  const now = Date.now(); const counts: Record<string, number> = {};
  for (const row of store().list<AgentMemoryEntry & Row>(MEMORIES)) if (row.teamId === teamId && live(row, now)) counts[row.agentId] = (counts[row.agentId] ?? 0) + 1;
  return counts;
}

// ── Versions (the agents-repo commits that wrote an entry's file, newest first) ───────────────
interface Author { name: string; email: string }
const hex = () => crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 8);
function recordVersion(entry: AgentMemoryEntry, author: Author, subject: string): void {
  const sha = hex();
  store().put(VERSIONS, { id: sha, memoryId: entry.id, teamId: entry.teamId, agentId: entry.agentId, entry, authorName: author.name, authorEmail: author.email, authoredAt: Date.now(), subject });
  const versions = versionsOf(entry.id);
  for (const old of versions.slice(MAX_VERSIONS_PER_ENTRY)) store().delete(VERSIONS, old.id);
}
// Rowid order is write order, so reversed it is newest first.
const versionsOf = (memoryId: string) => store().list<Row>(VERSIONS).filter(row => row.memoryId === memoryId).reverse();
const commitOf = (row: Row): ProjectCommit => ({ sha: row.id, shortSha: row.id.slice(0, 7), authorName: row.authorName, authorEmail: row.authorEmail, authoredAt: Math.floor(row.authoredAt / 1000), subject: row.subject });
const agentAuthor = (agent: Row): Author => ({ name: String(agent.displayName ?? 'Agent'), email: `${agent.id}@agents.taskhive.local` });

// ── The injected block ───────────────────────────────────────────────────────────────────────
// A build turn receives its own project's entries plus the team-wide ones; the Chief works across
// projects, so it receives every entry, each scope named.
function scoped(teamId: string, agentId: string, projectId?: string): AgentMemoryEntry[] {
  return listMemories(teamId, agentId).filter(entry => !projectId || !entry.projectId || entry.projectId === projectId);
}
const projectName = (id: string) => String(store().get<Row>('projects', id)?.name ?? id);
const scopeLabel = (entry: AgentMemoryEntry) => (entry.projectId ? `project ${projectName(entry.projectId)}` : 'team-wide');
const dateOf = (at: number) => new Date(at).toISOString().slice(0, 10);
const fullLine = (entry: AgentMemoryEntry) => `### ${entry.title}\n(memoryId: ${entry.id}; ${scopeLabel(entry)}; updated ${dateOf(entry.updatedAt)}${entry.expiresAt ? `; expires ${new Date(entry.expiresAt).toISOString().slice(0, 16)}Z` : ''})\n${entry.content}`;
const indexLine = (entry: AgentMemoryEntry) => `- ${entry.title} (memoryId: ${entry.id}; ${scopeLabel(entry)})`;
function layout(entries: AgentMemoryEntry[]): { full: string[]; index: string[]; used: number } {
  const full: string[] = []; const index: string[] = []; let used = 0;
  for (const entry of entries) {
    const line = fullLine(entry);
    if (!index.length && used + line.length <= MEMORY_INJECT_BUDGET_CHARS) { full.push(line); used += line.length; } else index.push(indexLine(entry));
  }
  return { full, index, used };
}
// Pressure against either cap (entry count, inject budget), as the save/delete report and the
// maintenance notice state it.
function usage(teamId: string, agentId: string) {
  const entries = listMemories(teamId, agentId);
  const chars = entries.reduce((sum, entry) => sum + fullLine(entry).length, 0);
  const countPct = Math.round((entries.length / MAX_MEMORY_ENTRIES_PER_AGENT) * 100);
  const budgetPct = Math.round((chars / MEMORY_INJECT_BUDGET_CHARS) * 100);
  return { count: entries.length, countPct, budgetPct, pct: Math.max(countPct, budgetPct), titleOnly: layout(entries).index.length };
}
const usageLine = (u: ReturnType<typeof usage>) => `Memory: ${u.count}/${MAX_MEMORY_ENTRIES_PER_AGENT} entries, ${u.budgetPct}% of the inject budget.${u.pct >= MEMORY_PRESSURE_PCT
  ? ` Past ${MEMORY_PRESSURE_PCT}%: consolidate — rewrite related entries into one (memoryId), delete stale ones, set expiresAt on short-lived state.` : ''}`;

const MEMORY_PROMPT = [
  'Memory: you keep private notes that follow you across todos, builds and conversations; no other agent reads them. Matching entries are injected below in <memory> every turn.',
  `- When you learn something durable that will matter in future tasks — a project convention you discovered, a gotcha that cost a retry, a preference the user corrected you on — save it right away with save_memory: a short title (≤${MEMORY_ENTRY_TITLE_MAX_CHARS} characters) and a few sentences (≤${MEMORY_ENTRY_CONTENT_MAX_CHARS}). When the user asks you to remember something, save it.`,
  '- Never store secrets, credentials, tokens or keys (they belong in team secrets), and not one-off task details or progress: the board and the conversation already hold those.',
  '- Rewrite an existing entry by its memoryId when you learn more, rather than adding a near-duplicate; delete stale or superseded entries with delete_memory. Set projectId only when the lesson applies to one project; omit it for team-wide lessons. Short-lived state (an overnight authorization, a deploy pin) gets expiresAt.',
  `- At most ${MAX_MEMORY_ENTRIES_PER_AGENT} entries; entries past the ${MEMORY_INJECT_BUDGET_CHARS}-character inject budget appear as title-only lines — read them in full with memories.`,
].join('\n');

// Maintenance notice for an agent past MEMORY_PRESSURE_PCT of either cap (llms-full.txt "Automatic
// tidying"; changelog 4472 and 5030): at most once a day, again only after pressure climbs 20
// points past the last notice's mark, or after the mark ages out (30 days).
function maintenanceNotice(teamId: string, agentId: string): string | null {
  const u = usage(teamId, agentId);
  if (u.pct < MEMORY_PRESSURE_PCT) return null;
  const key = `${teamId}:${agentId}`; const mark = store().get<Row>(NUDGES, key); const now = Date.now();
  if (mark && now - mark.at < 30 * DAY && (now - mark.at < DAY || u.pct < mark.pct + 20)) return null;
  store().put(NUDGES, { id: key, teamId, agentId, pct: u.pct, at: now });
  return `<system_note kind="memory_maintenance">Your memory is at ${u.pct}% of its cap (${u.count}/${MAX_MEMORY_ENTRIES_PER_AGENT} entries, ${u.budgetPct}% of the inject budget); ${u.titleOnly} ${u.titleOnly === 1 ? 'entry reaches' : 'entries reach'} you title-only each turn. Alongside this turn's work, tidy it: merge related entries into one (save_memory with memoryId), delete stale or superseded ones (delete_memory), and set expiresAt on short-lived state. Keeping what is worth keeping is fine and ends these reminders. Mention the cleanup only if it surfaces something the user should know.</system_note>`;
}

export function memoryBlock(teamId: string, agentId: string, projectId?: string): string {
  const entries = scoped(teamId, agentId, projectId);
  if (!entries.length) return '<memory>\n(no entries yet)\n</memory>';
  const { full, index } = layout(entries);
  return ['<memory>', ...full, ...(index.length ? [`Title-only (past the inject budget; read in full with memories):\n${index.join('\n')}`] : []), '</memory>'].join('\n\n');
}

// ── Tool definitions ─────────────────────────────────────────────────────────────────────────
const str = (description: string, maxLength?: number) => ({ type: 'string', description, ...(maxLength ? { maxLength } : {}) });
export const MEMORY_TOOL_DEFS: RemoteToolDef[] = [
  { name: 'save_memory', label: 'Save Memory', description: `Save a durable lesson to your own memory, or rewrite an existing entry with memoryId (omitted fields keep their value). Never secrets or credentials. At ${MAX_MEMORY_ENTRIES_PER_AGENT} entries, consolidate or delete before saving a new one.`,
    parameters: { type: 'object', additionalProperties: false, properties: {
      memoryId: str('Rewrite this existing entry instead of creating one.'),
      title: str(`Short title, at most ${MEMORY_ENTRY_TITLE_MAX_CHARS} characters. Required for a new entry.`, MEMORY_ENTRY_TITLE_MAX_CHARS),
      content: str(`A few sentences, at most ${MEMORY_ENTRY_CONTENT_MAX_CHARS} characters, Markdown. Required for a new entry.`, MEMORY_ENTRY_CONTENT_MAX_CHARS),
      projectId: str('Scope the entry to this project. Omitted on a new entry: team-wide. On a rewrite, an empty string makes it team-wide.'),
      expiresAt: str('ISO 8601 instant after which the entry stops being injected and is purged (short-lived state only). On a rewrite, an empty string clears it.'),
    } } },
  { name: 'delete_memory', label: 'Delete Memory', description: `Delete stale or superseded entries from your own memory (1–${MAX_MEMORY_IDS_PER_CALL} ids).`,
    parameters: { type: 'object', additionalProperties: false, required: ['memoryIds'], properties: { memoryIds: { type: 'array', minItems: 1, maxItems: MAX_MEMORY_IDS_PER_CALL, items: { type: 'string' }, description: 'The memoryIds to delete.' } } } },
  { name: 'memories', label: 'Memories', description: 'Read your own memory. With memoryIds: those entries in full (for title-only lines). Without: every entry\'s id, title, scope and dates, optionally filtered by query.', replaySafe: true,
    parameters: { type: 'object', additionalProperties: false, properties: {
      memoryIds: { type: 'array', minItems: 1, maxItems: MAX_MEMORY_IDS_PER_CALL, items: { type: 'string' }, description: 'Entries to read in full.' },
      query: str('Case-insensitive match on title and content.'),
    } } },
];
export const MEMORY_TOOL_NAMES = MEMORY_TOOL_DEFS.map(def => def.name);

// ── Write checks (llms-full.txt "What gets saved"; changelog 4472) ───────────────────────────
const CREDENTIAL_RES = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bsk-[A-Za-z0-9_-]{16,}/, /\bghp_[A-Za-z0-9]{20,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/, /\bAKIA[0-9A-Z]{16}\b/, /\bxox[abposr]-[A-Za-z0-9-]{10,}/];
export const hasCredential = (text: string) => CREDENTIAL_RES.some(re => re.test(text));
function bigrams(text: string): Map<string, number> {
  const s = text.toLowerCase().replace(/\s+/g, ' '); const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); out.set(g, (out.get(g) ?? 0) + 1); }
  return out;
}
function similarity(a: string, b: string): number {
  const x = bigrams(a); const y = bigrams(b); let both = 0; let total = 0;
  for (const n of x.values()) total += n; for (const n of y.values()) total += n;
  for (const [g, n] of x) both += Math.min(n, y.get(g) ?? 0);
  return total ? (2 * both) / total : 0;
}
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
function hints(entry: AgentMemoryEntry): string[] {
  const out: string[] = []; const text = `${entry.title}\n${entry.content}`;
  const recent = versionsOf(entry.id).filter(row => Date.now() - row.authoredAt < 7 * DAY).length;
  if (recent >= 5) out.push(`Hint: this entry was written ${recent} times in 7 days. Memory is for durable lessons, not progress tracking; the board and the conversation hold progress.`);
  const shas = new Set(text.match(/\b[0-9a-f]{7,40}\b/g)?.filter(s => /\d/.test(s) && /[a-f]/.test(s)) ?? []);
  const refs = new Set(text.match(/(?:#\d+|\bPR\s?#?\d+)/gi) ?? []);
  if (!entry.expiresAt && (shas.size >= 2 || refs.size >= 2)) out.push('Hint: this reads like a status snapshot (commit SHAs or todo/PR numbers) with no expiresAt. Give it an expiresAt, or rewrite it as the lasting lesson.');
  const twin = listMemories(entry.teamId, entry.agentId).find(other => other.id !== entry.id && similarity(text, `${other.title}\n${other.content}`) >= 0.4);
  if (twin) out.push(`Hint: this closely duplicates "${twin.title}" (memoryId: ${twin.id}). Merge them: rewrite one with memoryId and delete the other.`);
  const ips = (text.match(IPV4) ?? []).filter(ip => !/^(127\.|0\.0\.0\.0)/.test(ip));
  if (ips.length || /(?:\.pem\b|\bid_(?:rsa|ed25519|ecdsa|dsa)\b)/.test(text)) out.push('Hint: this names a non-local IP address or a key file path. Keep machine-specific details out of memory unless they are a durable, non-sensitive fact.');
  return out;
}
function parseExpiry(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const at = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(at)) throw new Error('expiresAt must be an ISO 8601 instant, e.g. 2026-11-01T08:00:00Z.');
  if (at <= Date.now()) throw new Error('expiresAt is in the past.');
  return at;
}
const fieldOf = (p: Body, key: string, max: number): string | undefined => {
  if (p[key] == null) return undefined;
  if (typeof p[key] !== 'string') throw new Error(`${key} must be a string.`);
  const value = p[key].replace(/\r/g, '').trim();
  if (!value) throw new Error(`${key} must not be empty.`);
  if (value.length > max) throw new Error(`${key} is longer than ${max} characters (${value.length}).`);
  return value;
};
const idsOf = (p: Body): string[] => {
  const value = p.memoryIds;
  if (!Array.isArray(value) || !value.length || value.length > MAX_MEMORY_IDS_PER_CALL || value.some(id => typeof id !== 'string' || !id)) throw new Error(`memoryIds must be an array of 1–${MAX_MEMORY_IDS_PER_CALL} ids.`);
  return [...new Set(value as string[])];
};
// Expired entries are purged on the agent's next save or delete (index.ts:2683).
function purgeExpired(teamId: string, agentId: string): void {
  const now = Date.now();
  for (const entry of allOf(teamId, agentId).filter(row => !live(row, now))) { store().delete(MEMORIES, entry.id); for (const v of versionsOf(entry.id)) store().delete(VERSIONS, v.id); }
}

// ── The per-turn toolset ─────────────────────────────────────────────────────────────────────
export interface MemoryContext {
  teamId: string;
  agent: Row;
  runId: string;
  // build: the step's own conversation is a Build whose runs carry memoryOps (index.ts:4066).
  conversationId: string;
  scope: 'build' | 'chief';
  phase: string;
  projectId?: string;
  todoId?: string;
  // Producing build turns and Chief turns carry the maintenance notice; reviewer/merge turns do not.
  nudge?: boolean;
  // A read-only AI review turn: its memory is injected, but it gets no memory tools
  // (changelog line 4329: "read-only AI review turns … are unaffected").
  readOnly?: boolean;
  publish?: Publish;
}

export function memoryToolset(ctx: MemoryContext): { prompt: string; defs: RemoteToolDef[]; handles: (name: string) => boolean; onTool: ToolHandler; notice: (createdAfter?: number, at?: number) => Row | null } {
  const { teamId } = ctx; const agentId = String(ctx.agent.id); const author = agentAuthor(ctx.agent);
  const ops: string[] = [];
  const own = (id: string): (AgentMemoryEntry & Row) | undefined => {
    const row = store().get<AgentMemoryEntry & Row>(MEMORIES, id);
    return row && row.teamId === teamId && row.agentId === agentId && live(row) ? row : undefined;
  };
  // BuildRun.memoryOps: stamped by save_memory/delete_memory, appended without dedupe.
  const stamp = (op: string) => {
    ops.push(op);
    if (ctx.scope !== 'build') return;
    const build = store().get<Row>('builds', ctx.conversationId);
    if (!build?.runs?.some((run: Row) => run.id === ctx.runId)) return;
    const next = store().put('builds', { ...build, v: Number(build.v ?? 0) + 1, updatedAt: Date.now(), runs: build.runs.map((run: Row) => run.id === ctx.runId ? { ...run, memoryOps: [...ops] } : run) });
    ctx.publish?.(teamId, 'build', next);
  };
  const tools: Record<string, (p: Body) => string> = {
    save_memory(p) {
      const existing = p.memoryId != null && p.memoryId !== '' ? own(String(p.memoryId)) : undefined;
      if (p.memoryId != null && p.memoryId !== '' && !existing) throw new Error(`No memory ${String(p.memoryId)} in your memory. Call memories for the ids.`);
      const title = fieldOf(p, 'title', MEMORY_ENTRY_TITLE_MAX_CHARS) ?? existing?.title;
      const content = fieldOf(p, 'content', MEMORY_ENTRY_CONTENT_MAX_CHARS) ?? existing?.content;
      if (!title || !content) throw new Error('A new entry needs both title and content.');
      if (hasCredential(`${title}\n${content}`)) throw new Error('Refused: this looks like a credential (a private key or an API token). Memory keeps every past version; store secrets in team secrets, never in memory.');
      let projectId = existing?.projectId;
      if (p.projectId !== undefined) {
        if (p.projectId === null || p.projectId === '') projectId = undefined;
        else {
          const project = typeof p.projectId === 'string' ? store().get<Row>('projects', p.projectId) : undefined;
          if (!project || project.teamId !== teamId) throw new Error(`No project ${String(p.projectId)} in this team.`);
          projectId = project.id;
        }
      }
      const expiry = parseExpiry(p.expiresAt);
      const expiresAt = expiry === undefined ? existing?.expiresAt : expiry ?? undefined;
      const now = Date.now();
      const saved = store().transaction(() => {
        purgeExpired(teamId, agentId);
        if (!existing && allOf(teamId, agentId).length >= MAX_MEMORY_ENTRIES_PER_AGENT) throw new Error(`Memory is full (${MAX_MEMORY_ENTRIES_PER_AGENT} entries). Consolidate first: rewrite related entries into one with memoryId and delete stale ones with delete_memory, then save.`);
        const entry: AgentMemoryEntry = {
          id: existing?.id ?? `mem-${crypto.randomUUID()}`, agentId, teamId, ...(projectId ? { projectId } : {}), title, content,
          ...(existing ? pickSource(existing) : { ...(ctx.todoId ? { sourceTodoId: ctx.todoId } : {}), ...(ctx.scope === 'build' ? { sourceBuildId: ctx.conversationId } : {}) }),
          ...(expiresAt ? { expiresAt } : {}), createdAt: existing?.createdAt ?? now, updatedAt: now,
        };
        store().put(MEMORIES, entry);
        recordVersion(entry, author, `${existing ? 'Update' : 'Create'} memory "${title}"`);
        return entry;
      });
      stamp(`${existing ? 'u' : 'c'}:${saved.id}`);
      return [`${existing ? 'Updated' : 'Saved'} memory "${saved.title}" (memoryId: ${saved.id}; ${scopeLabel(saved)}${saved.expiresAt ? `; expires ${new Date(saved.expiresAt).toISOString()}` : ''}). It is injected from your next turn.`, ...hints(saved), usageLine(usage(teamId, agentId))].join('\n');
    },
    delete_memory(p) {
      const ids = idsOf(p);
      const lines = store().transaction(() => {
        purgeExpired(teamId, agentId);
        return ids.map(id => {
          const entry = own(id);
          if (!entry) return { line: `- ${id}: not found in your memory`, id: null };
          store().delete(MEMORIES, entry.id); for (const v of versionsOf(entry.id)) store().delete(VERSIONS, v.id);
          return { line: `- ${id}: deleted "${entry.title}"`, id: entry.id };
        });
      });
      for (const { id } of lines) if (id) stamp(`d:${id}`);
      return [...lines.map(row => row.line), usageLine(usage(teamId, agentId))].join('\n');
    },
    memories(p) {
      if (p.memoryIds != null) return idsOf(p).map(id => { const entry = own(id); return entry ? fullLine(entry) : `### ${id}\nNot found in your memory.`; }).join('\n\n');
      const query = typeof p.query === 'string' ? p.query.trim().toLowerCase() : '';
      const list = listMemories(teamId, agentId).filter(entry => !query || `${entry.title}\n${entry.content}`.toLowerCase().includes(query));
      if (!list.length) return query ? 'No entries match.' : 'Your memory is empty.';
      return [...list.map(entry => `- ${entry.title} (memoryId: ${entry.id}; ${scopeLabel(entry)}; created ${dateOf(entry.createdAt)}, updated ${dateOf(entry.updatedAt)}${entry.expiresAt ? `; expires ${new Date(entry.expiresAt).toISOString()}` : ''})`), usageLine(usage(teamId, agentId))].join('\n');
    },
  };
  const notes = ctx.nudge ? maintenanceNotice(teamId, agentId) : null;
  return {
    prompt: ctx.readOnly
      ? `Memory: your own notes from earlier tasks, read-only in this turn.\n${memoryBlock(teamId, agentId, ctx.projectId)}`
      : [MEMORY_PROMPT, memoryBlock(teamId, agentId, ctx.projectId), ...(notes ? [notes] : [])].join('\n'),
    defs: ctx.readOnly ? [] : MEMORY_TOOL_DEFS,
    handles: name => !ctx.readOnly && MEMORY_TOOL_NAMES.includes(name),
    async onTool(name, raw) {
      const tool = Object.hasOwn(tools, name) ? tools[name] : undefined;
      if (!tool || ctx.readOnly) throw new Error(`Unknown tool ${name}.`);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Parameters must be a JSON object.');
      return tool(raw as Body);
    },
    // The turn's one memory_changed notice (summarizeMemoryOps), written after its reply so it
    // sorts under the bubble; nothing when the turn's ops net out to zero.
    notice(createdAfter = 0, at = Date.now()) {
      const counts = summarizeMemoryOps(ops);
      if (!counts.created && !counts.updated && !counts.deleted) return null;
      const parent = store().get<Row>(ctx.scope === 'build' ? 'builds' : 'threads', ctx.conversationId);
      if (!parent) return null;
      return store().put('messages', { id: `${ctx.runId}:memory`, conversationId: ctx.conversationId, buildId: ctx.conversationId, role: 'system', phase: ctx.phase,
        content: JSON.stringify({ kind: 'memory_changed', agentId, ...counts }), createdAt: Math.max(at, createdAfter + 1) });
    },
  };
}
const pickSource = (entry: AgentMemoryEntry) => ({ ...(entry.sourceTodoId ? { sourceTodoId: entry.sourceTodoId } : {}), ...(entry.sourceBuildId ? { sourceBuildId: entry.sourceBuildId } : {}) });

// ── Routes: /api/teams/:t/agents/:id/memories[/:memoryId[/history]] ───────────────────────────
// GET list (newest-updated first), GET one (?ref=<sha> = as of that version), GET history,
// PATCH {title?, content?, reason?} (admin edit; a new version authored by the user), DELETE
// (admin). There is no POST: humans audit and correct memory, they never author it.
export function memoryRoute(teamId: string, agent: Row, rest: string, method: string, url: URL, body: Body, user: Row, isAdmin: boolean): unknown {
  const [memoryId, sub] = rest.split('/');
  if (!memoryId) { if (method === 'GET') return listMemories(teamId, agent.id); throw new RunError(405, 'method_not_allowed'); }
  const entry = store().get<AgentMemoryEntry & Row>(MEMORIES, memoryId);
  if (!entry || entry.teamId !== teamId || entry.agentId !== agent.id || !live(entry)) throw new RunError(404, 'memory_not_found');
  if (sub === 'history' && method === 'GET') return { commits: versionsOf(entry.id).map(commitOf), nextCursor: null };
  if (sub) throw new RunError(404, 'not_found');
  if (method === 'GET') {
    const ref = url.searchParams.get('ref');
    if (!ref) return entry;
    const version = store().get<Row>(VERSIONS, ref);
    if (!version || version.memoryId !== entry.id || version.teamId !== teamId) throw new RunError(404, 'memory_version_not_found');
    return version.entry;
  }
  if (!isAdmin) throw new RunError(403, 'forbidden');
  if (method === 'DELETE') {
    store().transaction(() => { store().delete(MEMORIES, entry.id); for (const v of versionsOf(entry.id)) store().delete(VERSIONS, v.id); });
    return { ok: true };
  }
  if (method === 'PATCH') {
    const edit = (key: 'title' | 'content', max: number) => {
      if (body[key] === undefined) return entry[key];
      if (typeof body[key] !== 'string' || !body[key].trim() || body[key].trim().length > max) throw new RunError(400, `invalid_memory_${key}`);
      return body[key].replace(/\r/g, '').trim() as string;
    };
    const title = edit('title', MEMORY_ENTRY_TITLE_MAX_CHARS); const content = edit('content', MEMORY_ENTRY_CONTENT_MAX_CHARS);
    if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 500)) throw new RunError(400, 'invalid_memory_reason');
    if (hasCredential(`${title}\n${content}`)) throw new RunError(400, 'memory_credential');
    if (title === entry.title && content === entry.content) return entry;
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    return store().transaction(() => {
      const next = { ...entry, title, content, updatedAt: Date.now() };
      store().put(MEMORIES, next);
      recordVersion(next, { name: String(user.displayName ?? 'User'), email: String(user.email ?? 'local@taskhive.local') }, `Edit memory "${title}"${reason ? `: ${reason}` : ''}`);
      return next;
    });
  }
  throw new RunError(405, 'method_not_allowed');
}
