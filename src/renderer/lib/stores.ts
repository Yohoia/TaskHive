// Workspace data for the shell: session, teams, projects, members and chief threads in tiny
// stores, loaded from the local API and patched live by the team SSE stream
// (docs/API-CONTRACTS.md §1–2). Phase A keeps only what the sidebar draws; the board's progress
// store lands with the workspace page.
import { api } from './api';
import type { Todo, Build } from '../../../packages/types/src/todo';
import { TEAM_STREAM_STALE_MS, createTeamStreamReader, openReconnectingSource } from './sse';
import { createStore } from './store';
import { getItem, setItem } from './storage';

export interface SessionUser { id?: string; name?: string | null; email?: string | null; image?: string | null }
export interface Session { esUserId: string; user: SessionUser; expires: string; isStaff: boolean }
export interface Team { id: string; name: string; plan: string; avatarStyle: string; createdAt: number }
export interface Project {
  id: string;
  teamId: string;
  name: string;
  provider: string;
  createdAt: number;
  defaultBranch?: string;
  repoFullName?: string;
  localPath?: string;
  iconUrl?: string | null;
  description?: string;
}
export interface Actor {
  id: string;
  type: 'user' | 'agent';
  displayName: string;
  email?: string | null;
  avatarUrl?: string | null;
}
export interface Member {
  id: string;
  teamId: string;
  actorId: string;
  memberType: 'user' | 'agent';
  role: 'admin' | 'member';
  joinedAt: number;
  actor?: Actor | null;
}
export interface ChiefThread {
  id: string;
  teamId: string;
  title: string | null;
  createdAt: number;
  updatedAt: number;
  lastTurnAt: number | null;
  lastUserAt: number | null;
  activeRun: boolean;
  lastTurnFailed: boolean;
  historyEpoch: number;
  v?: number;
}

export const sessionStore = createStore<{ session: Session | null; loaded: boolean }>({ session: null, loaded: false });
export const teamsStore = createStore<{ teams: Team[]; teamId: string | null }>({ teams: [], teamId: null });
export const projectsStore = createStore<Project[]>([]);
export const membersStore = createStore<Member[]>([]);
export const threadsStore = createStore<ChiefThread[]>([]);
// Chief thread selection (the original's ChiefThreadsProvider state): an explicit pick, the
// drafting sentinel for "New topic", or nothing (falls back to the newest thread).
export const DRAFT_THREAD = '__draft__';
export const chiefStore = createStore<{ selected: string | null; threadsLoaded: boolean }>({ selected: null, threadsLoaded: false });
export const streamStore = createStore<{ connected: boolean }>({ connected: false });

// The original persisted the picked team the same way (tds- prefixed localStorage keys).
const TEAM_KEY = 'tds-team';

export async function loadSession(): Promise<void> {
  try {
    sessionStore.set({ session: await api<Session>('/api/auth/session'), loaded: true });
  } catch {
    // Without a session the pages still render their signed-out empty states.
    sessionStore.set({ session: null, loaded: true });
  }
}

export async function loadTeams(): Promise<void> {
  const teams = await api<Team[]>('/api/teams').catch(() => [] as Team[]);
  const stored = getItem(TEAM_KEY);
  const teamId = teams.find(team => team.id === stored)?.id ?? teams[0]?.id ?? null;
  if (teamId) setItem(TEAM_KEY, teamId);
  teamsStore.set({ teams, teamId });
  teamsLoadedStore.set(true);
}
// The root layout sends a user with no team to /team/new once the list has loaded.
export const teamsLoadedStore = createStore(false);

export function switchTeam(teamId: string): void {
  setItem(TEAM_KEY, teamId);
  chiefStore.set(prev => ({ ...prev, selected: null }));
  teamsStore.set(prev => ({ ...prev, teamId }));
}

export async function loadProjects(teamId: string): Promise<void> {
  projectsStore.set(await api<Project[]>(`/api/projects?teamId=${encodeURIComponent(teamId)}`).catch(() => []));
}

export async function loadMembers(teamId: string): Promise<void> {
  membersStore.set(await api<Member[]>(`/api/teams/${encodeURIComponent(teamId)}/members`).catch(() => []));
}

export async function loadThreads(teamId: string): Promise<void> {
  const data = await api<{ threads: ChiefThread[] }>(`/api/teams/${encodeURIComponent(teamId)}/chief/threads`).catch(() => null);
  threadsStore.set(data?.threads ?? []);
  chiefStore.set(prev => ({ ...prev, threadsLoaded: true }));
}

// The thread the conversation shows, derived like the original: an explicit pick that still
// exists, nothing while drafting a new topic, else the newest thread.
export function currentThreadIdOf(threads: ChiefThread[], selected: string | null, loaded: boolean): string | null {
  const picked = !!selected && selected !== DRAFT_THREAD && (!loaded || threads.some(thread => thread.id === selected));
  const drafting = selected === DRAFT_THREAD || (threads.length === 0 && !picked);
  if (drafting) return null;
  return picked ? selected : threads[0]?.id ?? null;
}

export function selectThread(threadId: string | null): void {
  chiefStore.set(prev => ({ ...prev, selected: threadId }));
}

// "New topic": the drafting state; the thread is only created on the first send.
export function newConversation(): void {
  selectThread(DRAFT_THREAD);
}

export async function loadTeamData(teamId: string): Promise<void> {
  await Promise.all([loadProjects(teamId), loadMembers(teamId), loadThreads(teamId)]);
}

// The thread a first message goes to: an existing empty topic is reused (no title, no turn, not
// running), otherwise one is created and put at the top — the original's ensureThread.
export async function ensureThread(teamId: string): Promise<string> {
  const empty = threadsStore.get().find(thread => thread.lastTurnAt === null && thread.title === null && !thread.activeRun);
  if (empty) return empty.id;
  const data = await api<{ thread: ChiefThread }>(`/api/teams/${encodeURIComponent(teamId)}/chief/threads`, { method: 'POST' });
  threadsStore.set(threads => [{ ...data.thread, activeRun: false }, ...threads.filter(thread => thread.id !== data.thread.id)]);
  return data.thread.id;
}

export interface StreamEvent {
  type: string;
  doc?: Record<string, unknown>;
  seq?: number;
  v?: number;
  projectId?: string;
  todoId?: string;
  actorId?: string;
  machineId?: string;
  threadId?: string;
  tagId?: string;
}

// Team events fan out to page-level listeners too (the original's subscribeTeamEvents): a page
// that keeps its own copy of entities (project todos, a todo detail) patches it from here and
// refetches on `reconnect`.
const teamEventListeners = new Set<(event: StreamEvent) => void>();
export function subscribeTeamEvents(listener: (event: StreamEvent) => void): () => void {
  teamEventListeners.add(listener);
  return () => { teamEventListeners.delete(listener); };
}

export interface Tag { id: string; teamId: string; projectId: string; name: string; color: string; createdAt: number; v?: number }
// Tags of every project the pages have loaded, patched live by tag events.
export const tagsStore = createStore<Tag[]>([]);
export async function loadProjectTags(projectId: string): Promise<Tag[]> {
  const rows = await api<Tag[]>(`/api/projects/${encodeURIComponent(projectId)}/tags`).catch(() => [] as Tag[]);
  tagsStore.set(prev => [...prev.filter(tag => tag.projectId !== projectId), ...rows]);
  return rows;
}

function upsertById<T extends { id: string; v?: number }>(rows: T[], doc: T): T[] {
  const index = rows.findIndex(row => row.id === doc.id);
  if (index === -1) return [...rows, doc];
  if ((rows[index].v ?? 0) > (doc.v ?? 0)) return rows;
  const next = [...rows];
  next[index] = doc;
  return next;
}

// The team stream's entity events (§2 of the contracts): upsert by id when the incoming version is
// newer, drop deletes by their id field, and on `reconnect` refetch what the shell shows. Kinds the
// shell does not draw yet (todos, machines, notifications…) are ignored, not faked.
function handleTeamEvent(teamId: string, event: StreamEvent): void {
  switch (event.type) {
    case 'ping':
      break;
    case 'todo':
      progressStore.set(state => ({
        ...state,
        todos: upsertById(state.todos, event.doc as unknown as Todo),
      }));
      break;
    case 'todo_delete':
      progressStore.set(state => ({ ...state, todos: state.todos.filter(row => row.id !== event.todoId) }));
      break;
    case 'build':
      progressStore.set(state => ({ ...state, builds: upsertById(state.builds, event.doc as unknown as Build) }));
      break;
    case 'project':
      projectsStore.set(rows => upsertById(rows, event.doc as unknown as Project));
      break;
    case 'project_delete':
      projectsStore.set(rows => rows.filter(row => row.id !== event.projectId));
      break;
    case 'member':
      membersStore.set(rows => upsertById(rows, event.doc as unknown as Member));
      break;
    case 'member_delete':
      membersStore.set(rows => rows.filter(row => row.actorId !== event.actorId));
      break;
    case 'chief_thread_delete':
      threadsStore.set(rows => rows.filter(row => row.id !== event.threadId));
      break;
    case 'chief_thread':
      threadsStore.set(rows => upsertById(rows, event.doc as unknown as ChiefThread).sort((a, b) => b.updatedAt - a.updatedAt));
      break;
    case 'tag':
      tagsStore.set(rows => upsertById(rows, event.doc as unknown as Tag));
      break;
    case 'tag_delete':
      tagsStore.set(rows => rows.filter(row => row.id !== event.tagId));
      break;
    case 'reconnect':
      void loadTeamData(teamId);
      scheduleProgressReload(teamId);
      break;
    default:
      break;
  }
}


// ── Phase C: the workspace board (GET /api/teams/:id/progress + live todo events) ─────────────

export interface ProgressState { todos: Todo[]; builds: Build[]; loaded: boolean }
export const progressStore = createStore<ProgressState>({ todos: [], builds: [], loaded: false });

export async function loadProgress(teamId: string): Promise<void> {
  const data = await api<{ todos: Todo[]; builds: Build[] }>(`/api/teams/${encodeURIComponent(teamId)}/progress`).catch(() => null);
  progressStore.set({ todos: data?.todos ?? [], builds: data?.builds ?? [], loaded: true });
}

// SSE todo events arrive per mutation; a short debounce coalesces bursts into one refetch (the
// original's reader does the same before reloading the board).
let progressReloadTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleProgressReload(teamId: string): void {
  if (progressReloadTimer) clearTimeout(progressReloadTimer);
  progressReloadTimer = setTimeout(() => { progressReloadTimer = null; void loadProgress(teamId); }, 400);
}

export function subscribeTeamStream(teamId: string): () => void {
  const reader = createTeamStreamReader(raw => {
    const event = raw as StreamEvent;
    streamStore.set({ connected: true });
    handleTeamEvent(teamId, event);
    for (const listener of teamEventListeners) listener(event);
  });
  return openReconnectingSource(`/api/teams/${encodeURIComponent(teamId)}/stream`, reader, {
    staleMs: TEAM_STREAM_STALE_MS,
    onDisconnect: () => streamStore.set({ connected: false }),
  });
}

// ── Phase-B resource entities ─────────────────────────────────────────────────
// These loads are page-driven (fetch on open, refetch after mutations). The server publishes no
// SSE events for them, so there is nothing to patch here.

export interface LocalUser extends SessionUser {
  notificationPrefs?: Record<string, boolean>;
  pinnedProjectIds?: string[];
  createdAt?: number;
}
export const userStore = createStore<{ me: LocalUser | null }>({ me: null });

export async function loadMe(): Promise<void> {
  const me = await api<LocalUser>('/api/user/me').catch(() => null);
  userStore.set({ me });
}

// Throws the server's error; on success the session and the member list (which the sidebar
// draws the name from) pick up the new name too, as the original refreshes its session.
export async function patchMe(patch: Record<string, unknown>): Promise<LocalUser> {
  const me = await api<LocalUser & { displayName?: string }>('/api/user/me', { method: 'PATCH', body: patch });
  userStore.set({ me });
  const name = me.displayName ?? me.name ?? null;
  const userId = me.id ?? sessionStore.get().session?.esUserId;
  sessionStore.set(prev => (prev.session ? { ...prev, session: { ...prev.session, user: { ...prev.session.user, name } } } : prev));
  membersStore.set(rows => rows.map(row => (row.actor && row.actorId === userId ? { ...row, actor: { ...row.actor, displayName: name ?? row.actor.displayName } } : row)));
  return me;
}

export interface ApiKeyRow { id: string; name: string; prefix: string; mcpTools?: string[]; gitScopes?: string[]; createdAt: number }
export const apiKeysStore = createStore<ApiKeyRow[]>([]);
export async function loadApiKeys(): Promise<void> {
  apiKeysStore.set(await api<ApiKeyRow[]>('/api/user/api-keys').catch(() => []));
}

export interface ProviderModel { id?: string; modelId?: string; name?: string; label?: string; contextWindow?: number }
export interface ProviderRow {
  id: string; teamId: string; kind?: string; providerId: string; label?: string;
  baseUrl?: string; api?: string; authHeader?: boolean; hasApiKey?: boolean;
  models: ProviderModel[]; createdAt: number;
}
export const providersStore = createStore<ProviderRow[]>([]);
export async function loadProviders(teamId: string): Promise<void> {
  const data = await api<{ providers: ProviderRow[] }>(`/api/teams/${encodeURIComponent(teamId)}/providers`).catch(() => null);
  providersStore.set(data?.providers ?? []);
}

export interface TeamModel { id?: string; modelId?: string; label?: string; name?: string; provider?: string; runtime?: string; contextWindow?: number; supportedThinkingLevels?: string[] }
export async function fetchModels(teamId: string): Promise<TeamModel[]> {
  const data = await api<{ models: TeamModel[] }>(`/api/teams/${encodeURIComponent(teamId)}/models`).catch(() => null);
  return data?.models ?? [];
}

export interface SecretRow { id: string; teamId: string; name: string; description?: string; projectId?: string | null; createdAt: number }
export const secretsStore = createStore<SecretRow[]>([]);
export async function loadSecrets(teamId: string): Promise<void> {
  secretsStore.set(await api<SecretRow[]>(`/api/teams/${encodeURIComponent(teamId)}/secrets`).catch(() => []));
}

export interface SkillFile { name: string; size?: number; content?: string }
export interface SkillRow { id: string; teamId: string; name: string; description?: string; files: SkillFile[]; createdAt: number; updatedAt: number }
export const skillsStore = createStore<SkillRow[]>([]);
export async function loadSkills(teamId: string): Promise<void> {
  skillsStore.set(await api<SkillRow[]>(`/api/skills?teamId=${encodeURIComponent(teamId)}`).catch(() => []));
}
export async function fetchSkill(teamId: string, skillId: string): Promise<SkillRow | null> {
  return api<SkillRow>(`/api/teams/${encodeURIComponent(teamId)}/skills/${encodeURIComponent(skillId)}`).catch(() => null);
}

export interface McpServerRow {
  id: string; teamId: string; label: string; transport?: string; url?: string;
  command?: string; args?: string[]; description?: string; createdAt: number;
}
export const mcpStore = createStore<McpServerRow[]>([]);
export async function loadMcpServers(teamId: string): Promise<void> {
  mcpStore.set(await api<McpServerRow[]>(`/api/teams/${encodeURIComponent(teamId)}/mcp-servers`).catch(() => []));
}

export interface AgentActor {
  id: string; type: 'agent'; displayName: string; description?: string;
  runtime?: string; provider?: string | null; modelId?: string | null; thinkingLevel?: string | null;
  avatarUrl?: string | null; skills?: string[]; mcpServers?: string[]; secrets?: string[];
  locked?: boolean; createdAt?: number;
  runPresets?: import('../../../packages/core/src/runConfig').AgentRunPreset[];
}
export const agentsStore = createStore<AgentActor[]>([]);
export async function loadAgents(teamId: string): Promise<void> {
  agentsStore.set(await api<AgentActor[]>(`/api/teams/${encodeURIComponent(teamId)}/agents`).catch(() => []));
}
export async function fetchAgent(teamId: string, agentId: string): Promise<AgentActor | null> {
  return api<AgentActor>(`/api/teams/${encodeURIComponent(teamId)}/agents/${encodeURIComponent(agentId)}`).catch(() => null);
}

export interface UsageRange {
  from: number; to: number; runs: number; calls: number;
  total: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number };
  byModel: unknown[];
}
export interface UsageResponse { runtimes: unknown[]; days: unknown[]; week: UsageRange; days30: UsageRange; year: UsageRange }
export async function fetchUsage(teamId: string): Promise<UsageResponse | null> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  return api<UsageResponse>(`/api/teams/${encodeURIComponent(teamId)}/runtime-usage/tokens?tz=${encodeURIComponent(tz)}`).catch(() => null);
}

// The New task modal's open state (opened from the sidebar from anywhere).
export const newTodoStore = createStore<{ open: boolean; projectId: string | null }>({ open: false, projectId: null });
export function openNewTodo(projectId: string | null = null): void {
  newTodoStore.set({ open: true, projectId });
}
export function closeNewTodo(): void {
  newTodoStore.set(prev => ({ ...prev, open: false }));
}

// ── Phase D: chief conversation, threads management, chief config ─────────────────────
// The original Message (packages/types/src/index.ts ~3943), as /messages returns it.
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  createdAt: number
  phase?: string
  agent?: { agentId: string; provider: string; modelId: string; thinkingLevel?: string }
  durationMs?: number
  isError?: boolean
  stopReason?: 'length' | 'error' | 'cancelled'
  stopError?: string
  [key: string]: unknown
}
// ChipRefs (packages/types/src/index.ts:3984): the entities a message list's markers name, by id.
export interface ChipRefs {
  todos: Record<string, { id: string; seqNum: number; title: string; phase: string; projectId: string; projectName?: string | null }>
  projects: Record<string, { id: string; name: string; iconUrl?: string | null }>
  skills: Record<string, { id: string; name: string }>
  machines: Record<string, { id: string; name: string }>
  docs: Record<string, { id: string; kind: string; version: number }>
}
export interface SteerMessage {
  messageId: string
  content: string
  createdAt: number
  runId?: string
  status?: 'queued' | 'held' | 'delivered' | 'retracted'
  reason?: string
}
export interface MessagesResponse {
  restoreMessageIds?: string[]
  messages: ChatMessage[]
  chips?: ChipRefs
  historyEpoch: number
  activeRun: unknown
  steerPending?: SteerMessage[]
  nextCursor: unknown
}
// Rename and delete throw the server's error for the caller to toast.
export async function renameThread(teamId: string, threadId: string, title: string): Promise<ChiefThread> {
  const data = await api<{ thread: ChiefThread }>(`/api/teams/${encodeURIComponent(teamId)}/chief/threads/${encodeURIComponent(threadId)}`, {
    method: 'PATCH',
    body: { title },
  });
  threadsStore.set(threads => threads.map(thread => (thread.id === threadId ? { ...thread, ...data.thread } : thread)));
  return data.thread;
}

export async function deleteThread(teamId: string, threadId: string): Promise<void> {
  await api(`/api/teams/${encodeURIComponent(teamId)}/chief/threads/${encodeURIComponent(threadId)}`, { method: 'DELETE' });
  threadsStore.set(threads => threads.filter(thread => thread.id !== threadId));
  if (chiefStore.get().selected === threadId) selectThread(null);
}

export async function fetchThreadWatches(teamId: string, threadId: string): Promise<unknown[]> {
  const data = await api<{ todos: unknown[] }>(`/api/teams/${encodeURIComponent(teamId)}/chief/threads/${encodeURIComponent(threadId)}/watches`);
  return data.todos ?? [];
}

export interface ChiefConfig {
  id: string
  teamId: string
  charter: string
  agent: { agentId: string; thinkingLevel?: string | null } | null
  machineId: string | null
  compactionModel: { provider: string; modelId: string } | null
}
export interface ChiefResponse { chief: ChiefConfig; agentActor: AgentActor | null; watches: unknown[]; wakes: unknown[] }
export async function fetchChief(teamId: string): Promise<ChiefResponse | null> {
  return api<ChiefResponse>(`/api/teams/${encodeURIComponent(teamId)}/chief`).catch(() => null);
}
export async function patchChief(teamId: string, patch: Record<string, unknown>): Promise<ChiefResponse | null> {
  return api<ChiefResponse>(`/api/teams/${encodeURIComponent(teamId)}/chief`, { method: 'PATCH', body: patch }).catch(() => null);
}

export interface ScheduleRow {
  id: string
  todoId: string
  kind: string
  tz?: string
  nextRunAt?: number | null
  lastFiredAt?: number | null
  lastOutcome?: string | null
  [key: string]: unknown
}
export async function fetchSchedules(teamId: string): Promise<ScheduleRow[]> {
  return api<ScheduleRow[]>(`/api/schedules?team=${encodeURIComponent(teamId)}`).catch(() => []);
}
