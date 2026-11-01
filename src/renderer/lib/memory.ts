// Agent memory on the client, after the original's memory helpers: filter + sort for the list
// (web-beautified entry module 748 filterMemories / sortMemories / MEMORY_SORT_KEYS), the line
// diff with word marks behind "Compare versions…" (module 751 diffText), and the routes the
// memory tab (module 1395 AgentMemories) calls. Written fresh to the same behaviour.
import { api } from './api';
import type { AgentMemoryEntry, AgentMemoryHistoryResponse, ProjectCommit } from '../../../packages/types/src/memory';
export {
  MAX_MEMORY_ENTRIES_PER_AGENT, MEMORY_ENTRY_CONTENT_MAX_CHARS, MEMORY_ENTRY_TITLE_MAX_CHARS,
  type AgentMemoryEntry, type AgentMemoryHistoryResponse, type MemoryChangedNotice, type ProjectCommit,
} from '../../../packages/types/src/memory';

export const MEMORY_SORT_KEYS = ['updated', 'created'] as const;
export type MemorySort = (typeof MEMORY_SORT_KEYS)[number];

export function sortMemories<T extends Pick<AgentMemoryEntry, 'createdAt' | 'updatedAt'>>(list: T[], sort: MemorySort): T[] {
  const key = sort === 'created' ? 'createdAt' : 'updatedAt';
  return [...list].sort((a, b) => b[key] - a[key]);
}
// A match on title, content or the scoped project's name.
export function filterMemories(list: AgentMemoryEntry[], query: string, sort: MemorySort, projectName?: (id: string) => string | undefined): AgentMemoryEntry[] {
  const q = query.trim().toLowerCase();
  const hit = (entry: AgentMemoryEntry) => !q || entry.title.toLowerCase().includes(q) || entry.content.toLowerCase().includes(q)
    || (!!entry.projectId && !!projectName?.(entry.projectId)?.toLowerCase().includes(q));
  return sortMemories(list.filter(hit), sort);
}

// ── Routes ───────────────────────────────────────────────────────────────────────────────────
const base = (teamId: string, agentId: string) => `/api/teams/${encodeURIComponent(teamId)}/agents/${encodeURIComponent(agentId)}/memories`;
export const fetchMemories = (teamId: string, agentId: string) => api<AgentMemoryEntry[]>(base(teamId, agentId));
// ref = a version's sha; without it, the latest.
export const fetchMemoryVersion = (teamId: string, agentId: string, memoryId: string, ref: string) =>
  api<AgentMemoryEntry>(`${base(teamId, agentId)}/${encodeURIComponent(memoryId)}?ref=${encodeURIComponent(ref)}`);
export const fetchMemoryHistory = async (teamId: string, agentId: string, memoryId: string): Promise<ProjectCommit[]> =>
  (await api<AgentMemoryHistoryResponse>(`${base(teamId, agentId)}/${encodeURIComponent(memoryId)}/history`)).commits;
export const updateMemory = (teamId: string, agentId: string, memoryId: string, body: { title: string; content: string; reason?: string }) =>
  api<AgentMemoryEntry>(`${base(teamId, agentId)}/${encodeURIComponent(memoryId)}`, { method: 'PATCH', body });
export const deleteMemory = (teamId: string, agentId: string, memoryId: string) =>
  api(`${base(teamId, agentId)}/${encodeURIComponent(memoryId)}`, { method: 'DELETE' });

// ── Diff ─────────────────────────────────────────────────────────────────────────────────────
export type DiffKind = 'ctx' | 'add' | 'del';
export interface DiffPart { text: string; changed: boolean }
export interface DiffLine { kind: DiffKind; text: string; parts?: DiffPart[] }

// Longest-common-subsequence alignment of two token lists; a run of deletions is emitted before
// the run of additions that replaces it, so replaced lines pair up in order.
function align(a: string[], b: string[]): { kind: DiffKind; a: number; b: number }[] {
  const n = a.length; const m = b.length;
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const out: { kind: DiffKind; a: number; b: number }[] = [];
  let dels: typeof out = []; let adds: typeof out = [];
  const flush = () => { out.push(...dels, ...adds); dels = []; adds = []; };
  let i = 0; let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { flush(); out.push({ kind: 'ctx', a: i++, b: j++ }); }
    else if (j >= m || (i < n && table[i + 1][j] >= table[i][j + 1])) dels.push({ kind: 'del', a: i++, b: j });
    else adds.push({ kind: 'add', a: i, b: j++ });
  }
  flush();
  return out;
}
// Word tokens: a CJK character on its own, a run of letters/digits, a run of spaces, or one symbol.
const TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}_]+|\s+|[^]/gu;
const WORD_DIFF_LIMIT = 1_000_000; // token pairs; past it a changed line is marked whole
function push(parts: DiffPart[], text: string, changed: boolean) {
  const last = parts[parts.length - 1];
  if (last && last.changed === changed) last.text += text; else parts.push({ text, changed });
}
function wordMarks(before: string, after: string): { del: DiffPart[]; add: DiffPart[] } | null {
  const a = before.match(TOKEN) ?? []; const b = after.match(TOKEN) ?? [];
  if (a.length * b.length > WORD_DIFF_LIMIT) return null;
  const del: DiffPart[] = []; const add: DiffPart[] = [];
  for (const step of align(a, b)) {
    if (step.kind === 'ctx') { push(del, a[step.a], false); push(add, b[step.b], false); }
    else if (step.kind === 'del') push(del, a[step.a], true);
    else push(add, b[step.b], true);
  }
  return { del, add };
}
export function diffText(before: string, after: string): DiffLine[] {
  const a = before.split('\n'); const b = after.split('\n');
  const steps = align(a, b); const out: DiffLine[] = [];
  for (let k = 0; k < steps.length;) {
    if (steps[k].kind === 'ctx') { out.push({ kind: 'ctx', text: a[steps[k].a] }); k++; continue; }
    const gone: string[] = []; const came: string[] = [];
    for (; k < steps.length && steps[k].kind !== 'ctx'; k++) { if (steps[k].kind === 'del') gone.push(a[steps[k].a]); else came.push(b[steps[k].b]); }
    const dels: DiffLine[] = gone.map(text => ({ kind: 'del', text })); const adds: DiffLine[] = came.map(text => ({ kind: 'add', text }));
    for (let p = 0; p < Math.min(gone.length, came.length); p++) { const marks = wordMarks(gone[p], came[p]); if (marks) { dels[p].parts = marks.del; adds[p].parts = marks.add; } }
    out.push(...dels, ...adds);
  }
  return out;
}
