import { ensureSetupReady } from './setup';
// Todo runs on the original's contracts: the build step endpoints (entry module 1164), starting
// builds (module 1163 triggerBuild), the live Build cache fed by GET /api/builds/:id and the
// team stream's `build` events, documents and their versions (module 969 useDocument /
// useDocVersions), the changes diff (module 1423 useChangesDiff), the merge probe behind "Done"
// (module 1000 probeMergeable) and the phase helpers the run UI reads (packages/types index.ts
// 1381–1470, restated here because the evidence barrel is not importable).
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { createStore, useStore } from './store';
import { subscribeTeamEvents } from './stores';
import type { Translate, TKey } from './i18n';
import { BUSY_PHASES, type Build, type Todo, type TodoPhase } from '../../../packages/types/src/todo';

// index.ts:1962–2039: the Build fields the run UI reads beyond the board's narrow Build.
export interface BuildDoc extends Build {
  queue?: { id: string; kind: string; status: string; position: number; availableAt: number; reason: string | null; attempt: number } | null
  usageByModel?: unknown[]
  // The turns (BuildRun, index.ts:4010) the rewind points are derived from (packages/types restore.ts).
  runs?: { id: string; phase: string; status: string; userMessageId?: string; createdAt: number }[]
}

// index.ts:2056 Document / 2050 ChangesSummary.
export type DocumentKind = 'plan' | 'changes' | 'question' | 'confirm' | 'input' | 'dispatch'
export interface ChangesSummary { additions: number; deletions: number }
export interface DocumentDoc {
  id: string
  buildId: string
  kind: DocumentKind
  content: string
  version: number
  createdAt: number
  answer?: import('../../../packages/types/src/question').QuestionAnswer[]
  answeredAt?: number
  closedAt?: number
  closedNote?: string
  questionScope?: 'build' | 'chief'
  changesSummary?: ChangesSummary
  headSha?: string
  baseSha?: string
}
export type DocVersion = Pick<DocumentDoc, 'id' | 'version' | 'createdAt' | 'changesSummary' | 'headSha'> & { submittedAt?: number; restoreMessageId?: string }

// index.ts:2735–2765 DiffFile / DiffResponse.
export interface DiffFile { path: string; additions: number; deletions: number; patch: string; canExpand?: boolean; omitted?: 'too_large' | 'budget' }
export interface DiffResponse { isGit: boolean; files: DiffFile[]; mergeBaseSha?: string; headSha?: string; unavailableReason?: 'too_large' | 'unavailable' }

// ── Phase helpers (index.ts:1389, 1417, 1440, 1459, 1466, 1739, 2730, 4283) ─────────────────
export const ACTIVE_BUILD_PHASES: TodoPhase[] = ['queued', ...BUSY_PHASES];
export const gateForPhase = (phase: TodoPhase | null): 'confirm' | 'review' | null =>
  phase === 'confirm' || phase === 'plan_reviewing' ? 'confirm'
    : phase === 'review' || phase === 'implement_reviewing' ? 'review'
    : null;
export const revisionSideForPhase = (phase: TodoPhase | null): 'plan' | 'implement' | null =>
  phase === 'confirm' || phase === 'plan_reviewing' ? 'plan'
    : phase === 'review' || phase === 'failed' || phase === 'implement_reviewing' ? 'implement'
    : null;
export const isBuildSuperseded = (todo: Pick<Todo, 'latestBuildId'>, buildId: string): boolean =>
  !!todo.latestBuildId && todo.latestBuildId !== buildId;
export const agentPhaseForTodo = (phase: TodoPhase): 'plan' | 'build' =>
  ['queued', 'planning', 'confirm', 'plan_reviewing'].includes(phase) ? 'plan' : 'build';
export const buildUserMessageId = (buildId: string, clientMessageId: string): string => `${buildId}:${clientMessageId}`;

// Module 930 formatDuration / formatTokens.
export function formatDuration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`;
}
export function formatTokens(count: number): string {
  if (count < 1000) return String(Math.round(count));
  const value = Math.round((count < 1e6 ? count / 1000 : count / 1e6) * 10) / 10;
  return `${Number.isInteger(value) ? value : value.toFixed(1)}${count < 1e6 ? 'k' : 'M'}`;
}

// ── Doc markers in turn text (module 689 DOC_MARKER_RE, module 720) ─────────────────────────
const DOC_MARKER_RE = /\[([^\]]*)\]\(doc:([A-Za-z0-9_-]+)\)/g;
export function parseDocMarkers(content: string): string[] {
  const ids: string[] = [];
  for (const match of content.matchAll(DOC_MARKER_RE)) if (!ids.includes(match[2])) ids.push(match[2]);
  return ids;
}
export const stripDocMarkers = (content: string): string => content.replace(DOC_MARKER_RE, '').replace(/\n{3,}/g, '\n\n').trim();
export const documentLabel = (t: Translate, doc: Pick<DocumentDoc, 'kind' | 'version'> | null): string =>
  doc ? `${t(`document.${doc.kind}` as TKey)}${doc.version ? ` · v${doc.version}` : ''}` : t('document.plan');

// ── Step endpoints (module 1164) ─────────────────────────────────────────────────────────────
export type BuildStep =
  | { action: 'confirm' }
  | { action: 'retry' }
  | { action: 'revision'; side: 'plan' | 'implement'; feedback: string; clientMessageId?: string; questionAnswer?: import('../../../packages/types/src/question').QuestionAnswerSubmission }
  | { action: 'review'; agentId: string; note?: string; machineId?: string; thinkingLevel?: string; planDocId?: string; changesDocId?: string };

export const postBuildStep = (buildId: string, step: BuildStep) =>
  api<{ ok?: boolean; runId?: string }>(`/api/builds/${encodeURIComponent(buildId)}/steps`, { method: 'POST', body: step });

export const postBuildSteer = (buildId: string, body: { content: string; runId?: string; interrupt?: boolean; clientMessageId?: string }) =>
  api<{ messageId?: string; createdAt?: number; runId?: string }>(`/api/conversations/${encodeURIComponent(buildId)}/steer`, { method: 'POST', body });

export function cancelBuildStep(buildId: string, options: { runId?: string; discard?: boolean } = {}) {
  const query = new URLSearchParams();
  if (options.runId) query.set('runId', options.runId);
  if (options.discard) query.set('discard', '1');
  const suffix = query.toString();
  return api(`/api/builds/${encodeURIComponent(buildId)}/steps${suffix ? `?${suffix}` : ''}`, { method: 'DELETE' });
}

// POST /api/conversations/:id/restore (web module 718 postRestore): rewinds the conversation, the
// worktree and the session to before `toMessageId`. `restored: false` = only the conversation moved.
export const restoreConversation = (buildId: string, toMessageId: string, documentId?: string) =>
  api<{ ok: true; historyEpoch: number; restored: boolean; error?: string }>(`/api/conversations/${encodeURIComponent(buildId)}/restore`, { method: 'POST', body: { toMessageId, ...(documentId ? { documentId } : {}) } });
export const mergeBuild = (buildId: string) => api<{ ok: true; merged: boolean; runId?: string }>(`/api/builds/${encodeURIComponent(buildId)}/merge`, { method: 'POST' });

// triggerBuild: one Build per todo; "plan" plans first, "direct" builds at once, "reuse" keeps the
// previous plan (the caller confirms it for "reuse-run").
export type StartMode = 'plan' | 'direct' | 'reuse' | 'reuse-run';
export const startsWithPlan = (mode: StartMode): boolean => mode !== 'direct';
export async function triggerBuild(projectId: string, todoId: string, mode: StartMode, options: { assignment?: Todo['assignment']; withChecklist: boolean; machineId?: string | null }): Promise<string | undefined> {
  await ensureSetupReady('build_start');
  const reuse = mode === 'reuse' || mode === 'reuse-run';
  const { buildIds } = await api<{ buildIds: string[] }>(`/api/projects/${encodeURIComponent(projectId)}/builds`, {
    method: 'POST',
    body: {
      todoIds: [todoId],
      assignment: options.assignment ?? undefined,
      withChecklist: options.withChecklist,
      machineId: options.machineId ?? undefined,
      ...(reuse ? { reusePlan: true, confirmReusedPlan: mode === 'reuse-run' } : { withPlan: mode === 'plan' }),
    },
  });
  return buildIds[0];
}

// ── Live Builds ─────────────────────────────────────────────────────────────────────────────
// Like the original's team store, a Build replaces the cached one only with a larger `v`.
const buildsStore = createStore<Record<string, BuildDoc>>({});
export function upsertBuild(doc: BuildDoc): void {
  buildsStore.set(rows => {
    const prev = rows[doc.id];
    if (prev && (prev.v ?? 0) > (doc.v ?? 0)) return rows;
    return { ...rows, [doc.id]: doc };
  });
}
export async function refreshBuild(buildId: string): Promise<BuildDoc> {
  const doc = await api<BuildDoc>(`/api/builds/${encodeURIComponent(buildId)}`);
  upsertBuild(doc);
  return doc;
}

let buildEventsAttached = false;
function attachBuildEvents(): void {
  if (buildEventsAttached) return;
  buildEventsAttached = true;
  subscribeTeamEvents(event => {
    if (event.type === 'build' && event.doc) upsertBuild(event.doc as unknown as BuildDoc);
    else if (event.type === 'task_queue') for (const [id, build] of Object.entries(buildsStore.get())) { if (build.queue) void refreshBuild(id).catch(() => {}); }
    else if (event.type === 'reconnect') for (const id of Object.keys(buildsStore.get())) void refreshBuild(id).catch(() => {});
  });
}

export function useLiveBuild(buildId: string | null | undefined): BuildDoc | null {
  attachBuildEvents();
  const rows = useStore(buildsStore);
  useEffect(() => {
    if (buildId && !buildsStore.get()[buildId]) void refreshBuild(buildId).catch(() => {});
  }, [buildId]);
  return buildId ? rows[buildId] ?? null : null;
}

// ── Documents (module 969) ──────────────────────────────────────────────────────────────────
// A document id names one immutable version, so a fetched document is cached for the session.
const documents = new Map<string, DocumentDoc>();
const missingDocuments = new Set<string>();

export async function fetchDocument(id: string): Promise<DocumentDoc> {
  const cached = documents.get(id);
  if (cached) return cached;
  const doc = await api<DocumentDoc>(`/api/documents/${encodeURIComponent(id)}`);
  documents.set(doc.id, doc);
  return doc;
}

export function useDocument(id: string | null | undefined): { doc: DocumentDoc | null; loading: boolean; notFound: boolean } {
  const [state, setState] = useState<{ id: string | null; doc: DocumentDoc | null; notFound: boolean }>(() => ({
    id: id ?? null, doc: id ? documents.get(id) ?? null : null, notFound: !!id && missingDocuments.has(id),
  }));
  useEffect(() => {
    if (!id) { setState({ id: null, doc: null, notFound: false }); return; }
    const cached = documents.get(id) ?? null;
    setState({ id, doc: cached, notFound: !cached && missingDocuments.has(id) });
    if (cached || missingDocuments.has(id)) return;
    let live = true;
    fetchDocument(id).then(doc => { if (live) setState({ id, doc, notFound: false }); }).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) missingDocuments.add(id);
      if (live) setState({ id, doc: null, notFound: true });
    });
    return () => { live = false; };
  }, [id]);
  const current = state.id === (id ?? null) ? state : { doc: null, notFound: false };
  return { doc: current.doc, loading: !!id && !current.doc && !current.notFound, notFound: current.notFound };
}

// Versions newest first; the open document joins the list before the refetch has it. `bump`
// (the Build's v) refetches when a turn adds a version.
export function useDocVersions(id: string | null, doc: DocumentDoc | null, bump?: number): { versions: DocVersion[]; loading: boolean } {
  const [versions, setVersions] = useState<DocVersion[]>([]);
  const [loading, setLoading] = useState(!!id);
  useEffect(() => {
    if (!id) { setVersions([]); setLoading(false); return; }
    let live = true;
    setLoading(true);
    api<{ versions: DocVersion[] }>(`/api/documents/${encodeURIComponent(id)}/versions`)
      .then(data => { if (live) setVersions(data.versions); })
      .catch(() => {})
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [id, bump]);
  const merged = useMemo(() => (!doc || doc.id !== id || versions.some(row => row.id === doc.id)
    ? versions
    : [doc, ...versions].sort((a, b) => b.version - a.version || b.createdAt - a.createdAt)), [doc, id, versions]);
  return { versions: merged, loading };
}

// ── Changes diff (module 1423) ──────────────────────────────────────────────────────────────
// `diff` is undefined while loading and null when the request failed. A file with canExpand
// swaps in its full-context patch (…/diff/file) on demand.
export interface ChangesDiffState {
  diff: DiffResponse | null | undefined;
  files: DiffFile[];
  additions: number;
  deletions: number;
  againstId: string | null;
  showingFull: Set<number>;
  expanding: Set<number>;
  toggleFull: (index: number) => void;
}

export function useChangesDiff(docId: string | null, againstId: string | null = null): ChangesDiffState {
  const [diff, setDiff] = useState<DiffResponse | null | undefined>();
  const [full, setFull] = useState<Map<number, DiffFile>>(() => new Map());
  const [showingFull, setShowingFull] = useState<Set<number>>(() => new Set());
  const [expanding, setExpanding] = useState<Set<number>>(() => new Set());
  const generation = useRef(0);
  const against = againstId ? `against=${encodeURIComponent(againstId)}` : '';
  useEffect(() => {
    generation.current++;
    setDiff(undefined);
    setFull(new Map());
    setShowingFull(new Set());
    setExpanding(new Set());
    if (!docId) return;
    const at = generation.current;
    api<DiffResponse>(`/api/documents/${encodeURIComponent(docId)}/diff${against ? `?${against}` : ''}`)
      .then(next => { if (generation.current === at) setDiff(next); })
      .catch(() => { if (generation.current === at) setDiff(null); });
  }, [docId, against]);

  const without = (set: Set<number>, index: number) => { const next = new Set(set); next.delete(index); return next; };
  const toggleFull = (index: number) => {
    if (showingFull.has(index)) { setShowingFull(prev => without(prev, index)); return; }
    if (full.has(index)) { setShowingFull(prev => new Set(prev).add(index)); return; }
    const file = diff?.files[index];
    if (!docId || !file?.canExpand || expanding.has(index)) return;
    const at = generation.current;
    setExpanding(prev => new Set(prev).add(index));
    api<DiffFile>(`/api/documents/${encodeURIComponent(docId)}/diff/file?path=${encodeURIComponent(file.path)}${against ? `&${against}` : ''}`)
      .then(next => {
        if (generation.current !== at) return;
        setFull(prev => new Map(prev).set(index, next));
        setShowingFull(prev => new Set(prev).add(index));
      })
      .catch(() => {
        if (generation.current !== at || file.omitted !== 'budget') return;
        setFull(prev => new Map(prev).set(index, { ...file, omitted: 'too_large', canExpand: undefined }));
        setShowingFull(prev => new Set(prev).add(index));
      })
      .finally(() => { if (generation.current === at) setExpanding(prev => without(prev, index)); });
  };

  const files = useMemo(() => (diff?.files ?? []).map((file, index) => (showingFull.has(index) && full.get(index)) || file), [diff, showingFull, full]);
  return {
    diff, files, againstId,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    showingFull, expanding, toggleFull,
  };
}

// ── Completing (module 1000 probeMergeable) ─────────────────────────────────────────────────
// A todo in review (or building) whose latest Build holds unmerged changes merges on Done;
// everything else completes.
export const needsMergeProbe = (todo: Todo): boolean => (todo.phase === 'review' || todo.phase === 'building') && !!todo.latestBuildId;
export async function probeMergeable(todos: Todo[]): Promise<{ todoId: string; buildId: string }[]> {
  const rows = await Promise.all(todos.filter(needsMergeProbe).map(async todo => {
    try {
      const build = await refreshBuild(todo.latestBuildId!);
      return (build.diffHash != null || build.pendingRestore != null) && build.merged !== true ? { todoId: todo.id, buildId: build.id } : null;
    } catch {
      return null;
    }
  }));
  return rows.filter((row): row is { todoId: string; buildId: string } => row !== null);
}

// ── /diff-preview stash (module 1421) ───────────────────────────────────────────────────────
export interface DiffPreview { path: string; kind: 'markdown' | 'text'; content: string; projectId?: string; gitRef?: string }
const previews = new Map<string, DiffPreview>();
let previewCounter = 0;
export function stashDiffPreview(preview: DiffPreview): string {
  const key = `p${++previewCounter}`;
  previews.set(key, preview);
  return key;
}
export const stashedDiffPreview = (key: string | undefined): DiffPreview | null => (key ? previews.get(key) ?? null : null);
