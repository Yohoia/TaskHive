import { executionSetupMissing, teamModels } from './setup';
import { MAX_AGENT_RUN_PRESETS } from '../../packages/core/src/runConfig';
import { refreshRuntimes, closeRuntimeDiscovery, validateRuntimeAgent, runtimesReady, RuntimeError } from './runtimes';
import { pumpQueue, queueView, pendingJobs, queueSettings, saveQueueSettings, stopQueue } from './taskQueue';
import { startFollowups, stopFollowups, sweepFollowups, watchTodo, unwatchTodo, watchViews, notificationView, markNotificationsRead, notifyChiefReply, cleanupFollowups, seedFollowupCursor } from './followups';
import { enqueueSteer, retractSteer } from './runs';
import { pendingSteers, wireSteer } from './steering';
import { resumeSteer } from './taskRuns';
import { prepareQuestionAnswer } from './questions';
import { initializeMachines, closeMachines, localIdentity, listMachines, getMachine, machineView, machineActivity, enrollMachine, activateMachine, updateMachine, removeMachine, forgetMachine, desktopMachineState, selectMachine } from './machines';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { getStore } from './store';
import { handleAttachments, heldBy, releaseAttachments, sweepAttachments } from './attachments';
import { autoTitleFrom } from '../../packages/core/src/markdownExcerpt';
import { RunError, activeRunOf, cancelConversationRun, closeConversationStreams, messagesOf, openConversationStream, settleRuns, startChiefTurn, stopExecutor } from './runs';
import { cancelBuildStep, initializeTaskQueue, mergeBuild, postBuildStep, startBuilds, todoAction } from './taskRuns';
import { BUSY_TODO_PHASES, assertAgent, assertAssignment, createTodo, updateTodo } from './todos';
import { chiefToolset, messageChips } from './chiefTools';
import { diffFile, diffResponse, inspectRepository, textDiff } from './workspace';
import { assertBaseBranch, handleRepository } from './repository';
import { createSchedule, deleteSchedule, listSchedules, startScheduler, stopScheduler, sweepSchedules, updateSchedule } from './schedules';
import { memoryCounts, memoryRoute } from './memory';
import { deleteAgent, deleteGrantedResource, deleteTopic, deleteTodo, secretPatch } from './resources';
import { decideCard, submitInputCard } from './cards';
import { chiefRestorePoints, ensureChiefRestore, ensurePhysicalRestore, restoreBuild, restoreChief, withRestorePoints } from './restore';
import { applyPendingRestore, backupMutationBlock, closeBackups, finishRestore, handleBackup } from './backup';

type Row = { id: string; [key: string]: any };
type Body = Record<string, any>;
class ApiError extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
type Stream = { response: ServerResponse; timer: ReturnType<typeof setInterval> };
type Bus = { streams: Map<string, Set<Stream>>; seq: Map<string, number> };
declare global { var __taskhiveBus: Bus | undefined; }
const bus = () => globalThis.__taskhiveBus ??= { streams: new Map(), seq: new Map() };
const id = (prefix: string) => `${prefix}-${randomUUID()}`;
const store = () => getStore();
const rows = (collection: string) => store().list<Row>(collection);
function entity(collection: string, key: string): Row {
  const value = store().get<Row>(collection, key);
  if (!value) throw new ApiError(404, `${collection.slice(0, -1)}_not_found`);
  return value;
}
function team(key: string): Row { return entity('teams', key); }
function owned(collection: string, key: string, teamId: string): Row {
  const doc = entity(collection, key);
  if (doc.teamId !== teamId) throw new ApiError(404, 'not_found');
  return doc;
}
function publicDoc(doc: Row): Row {
  const { encryptedValue, encryptedApiKey, encryptedToken, encryptedHeaders, encryptedEnv, apiKeyHash, ...safe } = doc;
  return safe as Row;
}
function update(collection: string, doc: Row, patch: Body): Row {
  return store().put(collection, { ...doc, ...patch, id: doc.id, updatedAt: Date.now(), v: Number(doc.v ?? 0) + 1 });
}
function emit(teamId: string, event: Body): void {
  const b = bus(); const seq = (b.seq.get(teamId) ?? 0) + 1;
  b.seq.set(teamId, seq);
  const data = `data: ${JSON.stringify({ ...event, seq })}\n\n`;
  for (const stream of b.streams.get(teamId) ?? []) stream.response.write(data);
}
function publish(teamId: string, type: string, doc: Row): void {
  seedFollowupCursor(type, doc);
  if (type === 'build') doc = { ...doc, queue: queueView(doc.id) }; emit(teamId, { type, doc: publicDoc(doc), v: doc.v ?? 1 }); }
function json(res: ServerResponse, value: unknown, status = 200): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function text(value: unknown, key: string, max = 200, optional = false): string {
  if (optional && value == null) return '';
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new ApiError(400, `invalid_${key}`);
  return value.trim();
}
function pick(body: Body, keys: string[]): Body { return Object.fromEntries(keys.filter(key => key in body).map(key => [key, body[key]])); }
function stringArray(value: unknown, key: string): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string') || value.length > 500) throw new ApiError(400, `invalid_${key}`);
  return value;
}
async function readBody(req: IncomingMessage): Promise<Body> {
  const chunks: Buffer[] = []; let length = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > 8 * 1024 * 1024) throw new ApiError(413, 'body_too_large');
    chunks.push(buffer);
  }
  const bytes = Buffer.concat(chunks);
  if (!bytes.length) return {};
  const type = req.headers['content-type'] ?? '';
  try {
    if (type.startsWith('multipart/form-data')) {
      const form = await new Request('http://localhost/', { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(bytes) }).formData();
      const body: Body = {}; const files: Body[] = [];
      for (const [key, value] of form.entries()) {
        if (typeof value === 'string') body[key] = value;
        else {
          if (value.name.startsWith('/') || value.name.split(/[\\/]/).some(part => part === '..')) throw new ApiError(400, 'invalid_file_path');
          files.push({ name: value.name, size: value.size, content: await value.text() });
        }
      }
      body.files = files; return body;
    }
    if (type.startsWith('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(bytes.toString('utf8')));
    const value = JSON.parse(bytes.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object expected');
    return value;
  } catch (error) { if (error instanceof ApiError) throw error; throw new ApiError(400, 'invalid_body'); }
}
function openStream(req: IncomingMessage, res: ServerResponse, teamId: string): void {
  const b = bus();
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const ping = () => res.write(`data: ${JSON.stringify({ type: 'ping', seq: b.seq.get(teamId) ?? 0 })}\n\n`);
  ping();
  const stream = { response: res, timer: setInterval(ping, 4000) };
  const set = b.streams.get(teamId) ?? new Set(); set.add(stream); b.streams.set(teamId, set);
  res.once('close', () => { clearInterval(stream.timer); set.delete(stream); if (!set.size) b.streams.delete(teamId); });
}
const machinePublish = (teamId: string, type: string, doc: Row) => type === 'machine_delete' ? emit(teamId, { type, machineId: doc.id, v: doc.v }) : publish(teamId, type, doc);
export const startMachines = () => initializeMachines(machinePublish);
export const startTaskQueue = (options: { now?: () => number; timers?: boolean } = {}) => initializeTaskQueue(publish, { ...options, canRun: () => !backupMutationBlock('POST', '/api/task-queue/dispatch') });
// The schedule sweep runs in this process; tests pass an injected clock and no timers.
export const startSchedules = (options?: { now?: () => number; timers?: boolean }) => startScheduler(publish, emit, options);
export const startChiefFollowups = (options: { timers?: boolean } = {}) => startFollowups({ ...options, publish, canRun: () => !backupMutationBlock('POST', '/api/followups/dispatch'),
  wake: (thread, content, id) => postChiefMessage(thread.teamId, thread, { content, clientMessageId: id }, entity('users', 'local-user'), true).runId });
export { sweepFollowups };
export { sweepSchedules, pumpQueue };
export { sweepAttachments };
// Startup steps of a staged restore (index.ts runs them around initializeStore; tests call them).
export { applyPendingRestore, finishRestore };
export async function closeStreams(): Promise<void> {
  await closeRuntimeDiscovery();
  await stopFollowups();
  await stopScheduler();
  await stopQueue();
  closeBackups();
  closeMachines();
  for (const streams of bus().streams.values()) for (const stream of streams) { clearInterval(stream.timer); stream.response.end(); }
  bus().streams.clear();
  closeConversationStreams();
  await stopExecutor();
  await settleRuns();
}
function memberList(teamId: string): Row[] {
  return rows('members').filter(doc => doc.teamId === teamId).map(doc => ({ ...doc, actor: store().get(doc.memberType === 'agent' ? 'agents' : 'users', doc.actorId) ?? null }));
}
// pi's thinking ladder (todos/pi-runtime-src/pi-ai/src/models.ts getSupportedThinkingLevels): a
// non-reasoning model has only "off"; xhigh/max need an explicit thinkingLevelMap entry.
const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
function supportedThinkingLevels(model: Body): string[] {
  if (!model.reasoning) return ['off'];
  return THINKING_LEVELS.filter(level => {
    const mapped = model.thinkingLevelMap?.[level];
    if (mapped === null) return false;
    return level === 'xhigh' || level === 'max' ? mapped !== undefined : true;
  });
}
function models(teamId: string): Row[] {
  return teamModels(teamId).map(model => ({ ...model, supportedThinkingLevels: supportedThinkingLevels(model) }));
}
const DONE_WINDOW_MS = 7 * 86400000;
// Threads newest-activity first, the order the original's list keeps (a sent thread moves to the top).
const threadList = (teamId: string): Row[] => rows('threads').filter(doc => doc.teamId === teamId).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
function searchTodos(teamId: string, query: string): Row[] {
  const q = query.trim().toLowerCase(); const seq = /^#?(\d+)$/.exec(q)?.[1];
  return rows('todos').filter(doc => doc.teamId === teamId && (seq ? String(doc.seqNum) === seq : String(doc.title ?? '').toLowerCase().includes(q) || String(doc.spec ?? '').toLowerCase().includes(q)))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, 50);
}
function assertProject(projectId: string, teamId: string): void { owned('projects', projectId, teamId); }
function cascadeProject(doc: Row): void {
  for (const todo of rows('todos').filter(row => row.projectId === doc.id)) { cleanupFollowups('todoId', todo.id); store().delete('todos', todo.id); }
  // projectId rides project-deletion cascades (index.ts:1798), orphaned rules included.
  for (const schedule of rows('schedules').filter(row => row.projectId === doc.id)) store().delete('schedules', schedule.id);
  for (const collection of ['tags', 'secrets']) for (const row of rows(collection).filter(row => row.projectId === doc.id)) store().delete(collection, row.id);
  store().delete('projects', doc.id);
}
function chiefData(teamId: string): Body {
  let chief = store().get<Row>('chiefs', teamId);
  if (!chief) chief = store().put('chiefs', { id: teamId, teamId, charter: '', agent: null, machineId: null, compactionModel: null });
  return { chief, agentActor: chief.agent?.agentId ? store().get('agents', chief.agent.agentId) ?? null : null, watches: watchViews(teamId), wakes: [] };
}

function postChiefMessage(teamId: string, thread: Row, body: Body, me: Row, automatic = false): { ok: true; runId: string } {
if (!ensureChiefRestore(thread.id, publish)) throw new ApiError(409, 'restore_pending');
thread = entity('threads', thread.id);
const answer = body.questionAnswer !== undefined ? prepareQuestionAnswer(teamId, thread.id, body.questionAnswer) : undefined;
if (answer && answer.doc.questionScope !== 'chief') throw new ApiError(409, 'question_unavailable');
const content = answer ? answer.content : typeof body.content === 'string' ? body.content.trim() : '';
if (!content) throw new ApiError(400, 'invalid_content');
if (executionSetupMissing(teamId)) throw new ApiError(409, 'setup_required');
const chief = chiefData(teamId);
if (!chief.agentActor) throw new ApiError(409, 'No agent configured for the chief');
const agent = { ...chief.agentActor, thinkingLevel: chief.chief.agent?.thinkingLevel ?? chief.agentActor.thinkingLevel ?? null };
const clientMessageId = answer ? `answer-${answer.doc.id}` : typeof body.clientMessageId === 'string' && /^[\w-]{1,80}$/.test(body.clientMessageId) ? body.clientMessageId : undefined;
// The team tools act for the local user through the chief's agent (chiefTools.ts).
const fullToolset = chiefToolset({ teamId, chiefId: chief.chief.id, threadId: thread.id, agent: chief.agentActor, user: me, publish, emit });
const allowed = fullToolset.defs.filter(def => def.replaySafe);
const toolset = automatic ? { ...fullToolset, defs: allowed, onTool: ((name: string, params: unknown) => {
  if (!allowed.some(def => def.name === name)) throw new RunError(403, 'automatic_read_only');
  return fullToolset.onTool(name, params);
}) } : fullToolset;
const machineId = selectMachine(teamId, chief.chief.machineId);
const { runId } = startChiefTurn({ teamId, machineId, thread, content, clientMessageId, agent, charter: chief.chief.charter, compactionModel: chief.chief.compactionModel, toolset, automatic, questionAnswer: answer, onDocument: doc => publish(teamId, 'document', doc), onFinished: next => { publish(teamId, 'chief_thread', next); const last = messagesOf(thread.id).filter(m => m.role === 'assistant').at(-1); if (last) notifyChiefReply(next, last.id, last.content); } });
const now = Date.now();
const value = update('threads', entity('threads', thread.id), { title: thread.title ?? (automatic ? null : autoTitleFrom(content)), ...(!automatic ? { lastUserAt: now } : {}), activeRun: true, machineId });
publish(teamId, 'chief_thread', value);
  return { ok: true, runId };
}

export async function handleApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    const path = decodeURIComponent(url.pathname).replace(/\/$/, '');
    if (method !== 'GET' && method !== 'HEAD' && req.headers.origin && req.headers.origin !== url.origin) throw new ApiError(403, 'cross_origin_request_rejected');
    // TaskHive-only backup/restore (backup.ts) streams its own bodies; while a restore stages or
    // waits for the restart, every other change is refused.
    const restoreBlock = backupMutationBlock(method, path);
    if (restoreBlock) throw new ApiError(409, restoreBlock);
    if (await handleBackup(req, res, path, method)) return;
    // Attachments read their own (binary, multipart) bodies before readBody (attachments.ts).
    if (await handleAttachments(req, res)) return;
    const body = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) ? await readBody(req) : {};
    await initializeMachines(machinePublish);
    startTaskQueue();
    startChiefFollowups();
    const me = entity('users', 'local-user');
    if (path === '/api/local/task-queue/settings') {
      if (method === 'GET') return json(res, queueSettings());
      if (method === 'PATCH') return json(res, saveQueueSettings(body));
    }
    const queueTeam = path.match(/^\/api\/teams\/([^/]+)\/queue$/);
    if (queueTeam && method === 'GET') { team(queueTeam[1]); return json(res, { items: pendingJobs().filter(job => job.teamId === queueTeam[1]).map(job => ({ buildId: job.buildId, ...queueView(job.buildId) })), settings: queueSettings() }); }
    if (path === '/api/machine/identity' && method === 'GET') return json(res, localIdentity());
    if (path === '/api/machine/state' && method === 'GET') return json(res, desktopMachineState());
    if (path === '/api/machine/enroll' && method === 'POST') return json(res, enrollMachine(body));
    if (path === '/api/machine/activate' && method === 'POST') { await activateMachine(body); return json(res, { ok: true }); }
    if (path === '/api/machine/start' && method === 'POST') { await activateMachine(); return json(res, { ok: true }); }
    if (path === '/api/machine/forget' && method === 'POST') { forgetMachine(); return json(res, { ok: true }); }
    if (path === '/api/auth/session' && method === 'GET') return json(res, { esUserId: me.id, user: { name: me.displayName, email: me.email, image: me.avatarUrl }, expires: '2099-01-01T00:00:00.000Z', isStaff: false, impersonating: false, createdAt: me.createdAt });
    if (path === '/api/auth/csrf' && method === 'GET') return json(res, { csrfToken: 'local-session' });
    if (path === '/api/auth/providers' && method === 'GET') return json(res, {});
    if (path === '/api/auth/signout' && method === 'POST') return json(res, { url: '/app' });
    if (path === '/api/user/me') {
      if (method === 'GET') return json(res, publicDoc(me));
      if (method === 'PATCH') {
        const patch = pick(body, ['notificationPreferences', 'notifications', 'locale']);
        if ('name' in body) { patch.name = text(body.name, 'name'); patch.displayName = patch.name; }
        if ('notificationPrefs' in body) { if (!body.notificationPrefs || typeof body.notificationPrefs !== 'object' || Array.isArray(body.notificationPrefs) || Object.values(body.notificationPrefs).some(value => typeof value !== 'boolean')) throw new ApiError(400, 'invalid_notificationPrefs'); patch.notificationPrefs = { ...me.notificationPrefs, ...body.notificationPrefs }; }
        if ('pinnedProjectIds' in body) { patch.pinnedProjectIds = stringArray(body.pinnedProjectIds, 'pinnedProjectIds'); for (const key of patch.pinnedProjectIds) entity('projects', key); }
        return json(res, update('users', me, patch));
      }
    }
    if (path === '/api/user/mcp-tools' && method === 'GET') return json(res, []);
    if (path === '/api/user/api-keys') {
      if (method === 'GET') return json(res, rows('api-keys').map(publicDoc));
      if (method === 'POST') {
        const raw = `th_${randomBytes(24).toString('hex')}`;
        const key = store().put('api-keys', { id: id('key'), name: text(body.name, 'name'), prefix: raw.slice(0, 10), apiKeyHash: createHash('sha256').update(raw).digest('hex'), createdAt: Date.now(), ...pick(body, ['mcpTools', 'gitScopes']) });
        return json(res, { ...publicDoc(key), key: raw }, 201);
      }
    }
    const keyMatch = path.match(/^\/api\/user\/api-keys\/([^/]+)$/);
    if (keyMatch) {
      const key = entity('api-keys', keyMatch[1]);
      if (method === 'DELETE') { store().delete('api-keys', key.id); return json(res, { ok: true }); }
      if (method === 'PATCH') {
        const patch: Body = {}; for (const field of ['mcpTools', 'gitScopes']) if (field in body) patch[field] = stringArray(body[field], field);
        return json(res, publicDoc(update('api-keys', key, patch)));
      }
    }
    if (path.includes('/billing/')) throw new ApiError(410, 'billing_removed_in_local_mode');
    if (path === '/api/teams') {
      if (method === 'GET') return json(res, rows('teams'));
      if (method === 'POST') {
        const now = Date.now();
        const value = store().transaction(() => {
          const value = store().put('teams', { id: id('team'), name: text(body.name, 'name', 80), plan: 'local', createdAt: now, avatarStyle: 'notionists', trialing: false });
          store().put('members', { id: id('member'), teamId: value.id, actorId: me.id, memberType: 'user', role: 'admin', joinedAt: now, v: 1 }); return value;
        });
        return json(res, value, 201);
      }
    }
    if (path === '/api/projects') {
      if (method === 'GET') { const teamId = text(url.searchParams.get('teamId'), 'teamId'); team(teamId); return json(res, rows('projects').filter(doc => doc.teamId === teamId)); }
      if (method === 'POST') {
        const teamId = text(body.teamId, 'teamId'); team(teamId);
        if (body.provider && !['none', 'platform'].includes(body.provider)) throw new ApiError(501, 'git_import_not_implemented');
        const value = store().put('projects', { id: id('project'), teamId, name: text(body.name, 'name'), provider: 'none', createdAt: Date.now(), updatedAt: Date.now(), defaultBranch: '', repoUrl: '', repoFullName: '', installationId: null, nextSeqNum: 1, iconUrl: null, description: '' });
        publish(teamId, 'project', value); return json(res, value, 201);
      }
    }
    const projectMatch = path.match(/^\/api\/projects\/([^/]+)(?:\/(.*))?$/);
    if (projectMatch) {
      const project = entity('projects', projectMatch[1]); const action = projectMatch[2] ?? ''; team(project.teamId);
      if (action === 'repository' && method === 'POST') {
        if (rows('todos').some(row => row.projectId === project.id && BUSY_TODO_PHASES.includes(row.phase))) throw new ApiError(409, 'run_active');
        const repository = await inspectRepository(body.localPath);
        const value = store().transaction(() => {
          if (rows('todos').some(row => row.projectId === project.id && BUSY_TODO_PHASES.includes(row.phase))) throw new ApiError(409, 'run_active');
          return update('projects', entity('projects', project.id), { localPath: repository.localPath, defaultBranch: repository.defaultBranch, provider: 'local' });
        });
        publish(project.teamId, 'project', value); return json(res, value);
      }
      // Start (module 1163, entry:137535): one Build per todo, `{buildIds}`.
      if (action === 'builds' && method === 'POST') { assertAssignment(body.assignment, project.teamId); return json(res, await startBuilds(project, body, publish)); }
      if (!action) {
        if (method === 'GET') return json(res, project);
        if (method === 'PATCH') {
          const patch = pick(body, ['description', 'defaultBranch']); if ('name' in body) patch.name = text(body.name, 'name');
          if ('defaultBranch' in body) await assertBaseBranch(project, body.defaultBranch);
          // A project icon is stored inline (the local build has no upload store): a small data: image or null.
          if ('iconUrl' in body) { if (body.iconUrl !== null && !(typeof body.iconUrl === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(body.iconUrl) && body.iconUrl.length <= 300000)) throw new ApiError(400, 'invalid_iconUrl'); patch.iconUrl = body.iconUrl; }
          const value = update('projects', project, patch); publish(project.teamId, 'project', value); return json(res, value);
        }
        if (method === 'DELETE') {
          if (rows('todos').some(row => row.projectId === project.id && BUSY_TODO_PHASES.includes(row.phase))) throw new ApiError(409, 'run_active');
          const held = heldBy('project', project.id); store().transaction(() => cascadeProject(project)); releaseAttachments(held); emit(project.teamId, { type: 'project_delete', projectId: project.id, v: (project.v ?? 0) + 1 }); return json(res, { ok: true });
        }
      }
      if (action === 'todos') {
        if (method === 'GET') return json(res, rows('todos').filter(doc => doc.projectId === project.id));
        if (method === 'POST') return json(res, createTodo(project, body, { createdBy: me.id, ownerId: me.id }, publish), 201);
      }
      if (action === 'tags') {
        if (method === 'GET') return json(res, rows('tags').filter(doc => doc.projectId === project.id));
        if (method === 'POST') { const value = store().put('tags', { id: id('tag'), teamId: project.teamId, projectId: project.id, name: text(body.name, 'name', 60), color: typeof body.color === 'string' ? body.color : 'gray', createdAt: Date.now(), v: 1 }); publish(project.teamId, 'tag', value); return json(res, value, 201); }
      }
      // Read-only Git browsing of the bound local repository (repository.ts).
      if (await handleRepository(req, res, project, action, url)) return;
      throw new ApiError(501, 'project_operation_not_implemented');
    }
    const tagMatch = path.match(/^\/api\/tags\/([^/]+)$/);
    if (tagMatch) {
      const tag = entity('tags', tagMatch[1]); team(tag.teamId);
      if (method === 'PATCH') {
        const patch: Body = {}; if ('name' in body) patch.name = text(body.name, 'name', 60); if (typeof body.color === 'string') patch.color = body.color;
        const value = update('tags', tag, patch); publish(tag.teamId, 'tag', value); return json(res, value);
      }
      if (method === 'DELETE') {
        // Removing a tag also takes it off every task that carried it.
        store().transaction(() => {
          store().delete('tags', tag.id);
          for (const todo of rows('todos').filter(row => (row.tagIds ?? []).includes(tag.id))) publish(todo.teamId, 'todo', update('todos', todo, { tagIds: todo.tagIds.filter((tagId: string) => tagId !== tag.id) }));
        });
        emit(tag.teamId, { type: 'tag_delete', tagId: tag.id, projectId: tag.projectId, v: (tag.v ?? 1) + 1 }); return json(res, { ok: true });
      }
    }
    if (path === '/api/todos' && method === 'GET') {
      const teamId = text(url.searchParams.get('teamId'), 'teamId'); team(teamId); const q = url.searchParams.get('q');
      return json(res, q ? searchTodos(teamId, q) : rows('todos').filter(doc => doc.teamId === teamId));
    }
    const todoMatch = path.match(/^\/api\/todos\/([^/]+)(?:\/(.*))?$/);
    if (todoMatch) {
      const todo = entity('todos', todoMatch[1]); const action = todoMatch[2] ?? '';
      // A reset drops the todo's builds, and with them what only their conversations named (attachments.ts).
      if (action === 'reset' && method === 'POST') { const held = heldBy('todo', todo.id); const value = todoAction(todo.id, action, publish); releaseAttachments(held); return json(res, value); }
      if (['complete', 'reset', 'uncomplete', 'reopen', 'close'].includes(action) && method === 'POST') return json(res, todoAction(todo.id, action, publish));
      if (!action && method === 'GET') return json(res, todo);
      if (!action && method === 'PATCH') return json(res, updateTodo(todo, body, publish));
      if (!action && method === 'DELETE') { deleteTodo(todo, emit); return json(res, { ok: true }); }
      if (action === 'checklist' && method === 'GET') return json(res, []);
      throw new ApiError(501, 'todo_operation_not_implemented');
    }
    const teamMatch = path.match(/^\/api\/teams\/([^/]+)(?:\/(.*))?$/);
    if (teamMatch) {
      const currentTeam = team(teamMatch[1]); const teamId = currentTeam.id; const action = teamMatch[2] ?? '';
      if (!action) {
        if (method === 'GET') return json(res, currentTeam);
        if (method === 'PATCH') { const patch = pick(body, ['avatarStyle']); if ('name' in body) patch.name = text(body.name, 'name', 80); return json(res, update('teams', currentTeam, patch)); }
      }
      if (action === 'stream' && method === 'GET') return openStream(req, res, teamId);
      if (action === 'members' && method === 'GET') return json(res, memberList(teamId));
      // The board's done column shows the last 7 days (progress.ts DONE_WINDOW); closed tasks never show.
      if (action === 'progress' && method === 'GET') return json(res, { todos: rows('todos').filter(doc => doc.teamId === teamId && doc.phase !== 'closed' && (doc.phase !== 'done' || Date.now() - (doc.updatedAt ?? 0) < DONE_WINDOW_MS)), builds: rows('builds').filter(doc => doc.teamId === teamId) });
      if (action === 'search' && method === 'GET') {
        const q = (url.searchParams.get('q') ?? '').trim();
        if (!q) return json(res, { hits: [] });
        const todos = searchTodos(teamId, q).map(doc => ({ kind: 'todo', id: doc.id, name: doc.title, seqNum: doc.seqNum, phase: doc.phase, projectId: doc.projectId, updatedAt: doc.updatedAt }));
        if (url.searchParams.get('kind') === 'todo') return json(res, { hits: todos });
        const lower = q.toLowerCase();
        const projects = rows('projects').filter(doc => doc.teamId === teamId && String(doc.name).toLowerCase().includes(lower)).map(doc => ({ kind: 'project', id: doc.id, name: doc.name }));
        const members = memberList(teamId).filter(doc => String(doc.actor?.displayName ?? '').toLowerCase().includes(lower)).map(doc => ({ kind: 'member', id: doc.actorId, name: doc.actor?.displayName, memberType: doc.memberType }));
        return json(res, { hits: [...todos.slice(0, 8), ...projects.slice(0, 5), ...members.slice(0, 5)] });
      }
      if (action === 'notifications') {
        if (method === 'GET') return json(res, notificationView(teamId));
        if (method === 'PATCH') return json(res, markNotificationsRead(teamId, body));
      }
      if (action === 'runtimes' && method === 'GET' || action === 'runtimes/refresh' && method === 'POST') return json(res, { runtimes: await refreshRuntimes(teamId, () => { for (const machine of listMachines(teamId)) publish(teamId, 'machine', machine); }, method === 'POST') });
      if (action === 'runtime-usage/refresh' && method === 'POST') {
        if (body.runtime !== undefined && !['claude-code', 'codex', 'dsh', 'zcode'].includes(body.runtime)) throw new ApiError(400, 'invalid_runtime');
        const machines = listMachines(teamId);
        if (body.machineIds !== undefined && (!Array.isArray(body.machineIds) || body.machineIds.some((id: unknown) => typeof id !== 'string' || !machines.some(m => m.id === id)))) throw new ApiError(400, 'invalid_machine');
        if (body.machineIds?.length === 0) return json(res, { machines: 0 });
        await refreshRuntimes(teamId, () => { for (const machine of listMachines(teamId)) publish(teamId, 'machine', machine); }, true);
        return json(res, { machines: machines.length });
      }
      if (action === 'models' && method === 'GET') { const catalog = models(teamId); return json(res, { models: catalog, recommended: catalog[0] ? { provider: catalog[0].provider, modelId: catalog[0].modelId } : null }); }
      if (action === 'plan' && method === 'GET') return json(res, { plan: 'local', local: true, limits: { maxMembers: 100000, maxAgents: 100000, maxMachines: 100000, maxHostedMachines: 0, maxProjects: 100000, maxStorageBytes: Number.MAX_SAFE_INTEGER, maxConcurrentTasksPerMachine: 100, monthlyCreditUsd: 0 }, usage: { members: memberList(teamId).length, agents: rows('agents').filter(row => row.teamId === teamId).length, projects: rows('projects').filter(row => row.teamId === teamId).length, machines: listMachines(teamId).length, storageBytes: 0 } });
      if (action === 'runtime-usage/tokens' && method === 'GET') {
        // TeamTokenUsage (types/index.ts ~295–330) from the per-call rows runs.ts records.
        const now = Date.now(); const tz = url.searchParams.get('tz') ?? 'UTC';
        const calls = rows('usage').filter(row => row.teamId === teamId && now - row.at < 365 * 86400000);
        const zero = () => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 });
        const add = (sum: Body, row: Row) => { for (const key of Object.keys(zero())) sum[key] += row[key] ?? 0; return sum; };
        const range = (days: number) => {
          const inWindow = calls.filter(row => now - row.at < days * 86400000); const byModel = new Map<string, Body>();
          for (const row of inWindow) { const runtime = row.runtime ?? 'pi'; const key = `${runtime}/${row.provider}/${row.modelId}`; byModel.set(key, add(byModel.get(key) ?? { runtime, provider: row.provider, modelId: row.modelId, ...zero() }, row)); }
          return { from: now - days * 86400000, to: now, runs: inWindow.length, calls: inWindow.length, total: inWindow.reduce(add, zero()), byModel: [...byModel.values()].sort((a, b) => (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens)) };
        };
        let dayKey: (at: number) => string;
        try { const format = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }); dayKey = at => format.format(at); } catch { throw new ApiError(400, 'invalid_timezone'); }
        const days = new Map<string, Body>();
        for (const row of calls) { const key = dayKey(row.at); const day = days.get(key) ?? { day: key, tokens: 0, costUsd: 0 }; day.tokens += (row.inputTokens ?? 0) + (row.outputTokens ?? 0); day.costUsd += row.costUsd ?? 0; days.set(key, day); }
        return json(res, { fetchedAt: now, runtimes: [...new Set(calls.map(row => row.runtime ?? 'pi'))], days: [...days.values()], week: range(7), days30: range(30), year: range(365) });
      }
      if (action === 'agents/memory-counts' && method === 'GET') return json(res, memoryCounts(teamId));
      if (action === 'chief') {
        const data = chiefData(teamId);
        if (method === 'GET') return json(res, data);
        if (method === 'PATCH') {
          assertAgent(body.agent, teamId); if (body.machineId) getMachine(teamId, body.machineId);
          if ('charter' in body && (typeof body.charter !== 'string' || body.charter.length > 20000)) throw new ApiError(400, 'invalid_charter');
          if (body.compactionModel !== undefined && body.compactionModel !== null) {
            const ref = body.compactionModel;
            if (typeof ref !== 'object' || Array.isArray(ref) || typeof ref.provider !== 'string' || !ref.provider.trim() || typeof ref.modelId !== 'string' || !ref.modelId.trim()) throw new ApiError(400, 'invalid_compaction_model');
            const provider = rows('providers').find(row => row.teamId === teamId && row.providerId === ref.provider && row.baseUrl);
            if (!provider?.models?.some((model: Body) => (model.id ?? model.modelId) === ref.modelId)) throw new ApiError(409, 'model_unavailable');
          }
          const patch = pick(body, ['charter', 'agent', 'machineId', 'compactionModel']);
          if (patch.compactionModel) patch.compactionModel = { provider: patch.compactionModel.provider, modelId: patch.compactionModel.modelId };
          update('chiefs', data.chief, patch); return json(res, chiefData(teamId));
        }
      }
      if (action === 'chief/threads') {
        if (method === 'GET') return json(res, { threads: threadList(teamId) });
        if (method === 'POST') { const value = store().put('threads', { id: id('thread'), teamId, title: null, createdAt: Date.now(), updatedAt: Date.now(), lastTurnAt: null, lastUserAt: null, activeRun: false, lastTurnFailed: false, historyEpoch: 0 }); return json(res, { thread: value }, 201); }
      }
      const threadMatch = action.match(/^chief\/threads\/([^/]+)(?:\/(.*))?$/);
      if (threadMatch) {
        const thread = owned('threads', threadMatch[1], teamId);
        if (threadMatch[2] === 'watches') {
          if (method === 'GET') return json(res, { todos: watchViews(teamId, thread.id) });
          if (method === 'POST') return json(res, watchTodo(teamId, thread.id, text(body.todoId, 'todoId'), body.reason, body.wakeOn));
          if (method === 'DELETE') { unwatchTodo(teamId, thread.id, text(body.todoId, 'todoId')); return json(res, { ok: true }); }
        }
        if (!threadMatch[2] && method === 'PATCH') return json(res, { thread: update('threads', thread, pick(body, ['title', 'briefSeenAt', 'waitingDoneAt'])) });
        if (!threadMatch[2] && method === 'DELETE') {
          deleteTopic(thread, emit);
          return json(res, { ok: true });
        }
        if (threadMatch[2] === 'steps' && method === 'POST') {
          await runtimesReady(teamId);
          return json(res, postChiefMessage(teamId, thread, body, me));
        }
        if (threadMatch[2] === 'steps' && method === 'DELETE') return json(res, { ok: cancelConversationRun(thread.id) });
        throw new ApiError(501, 'runtime_not_connected');
      }
      if (action === 'providers' && method === 'GET') return json(res, { providers: rows('providers').filter(doc => doc.teamId === teamId).map(publicDoc), presets: [] });
      const resourceMatch = action.match(/^(agents|providers|secrets|mcp-servers|skills|machines)(?:\/([^/]+))?(?:\/(.*))?$/);
      if (resourceMatch) {
        const collection = resourceMatch[1]; const key = resourceMatch[2]; const child = resourceMatch[3];
        if (collection === 'machines') {
          if (!key && method === 'GET') return json(res, listMachines(teamId));
          if (key === 'hosted') throw new ApiError(501, 'hosted_machines_not_available_locally');
          if (key) {
            const machine = getMachine(teamId, key);
            if (child === 'activity' && method === 'GET') return json(res, machineActivity());
            if (!child && method === 'GET') return json(res, machineView(machine));
            if (!child && method === 'PATCH') return json(res, updateMachine(teamId, key, body));
            if (!child && method === 'DELETE') { removeMachine(teamId, key); return json(res, { ok: true }); }
          }
          throw new ApiError(501, 'machine_operation_not_implemented');
        }
        const doc = key ? owned(collection, key, teamId) : undefined;
        if (child) {
          // Agent memory (memory.ts): list, one entry / one version, history, admin edit and delete.
          if (collection === 'agents' && (child === 'memories' || child.startsWith('memories/'))) return json(res, memoryRoute(teamId, doc!, child.slice('memories'.length + 1), method, url, body, me, rows('members').some(row => row.teamId === teamId && row.actorId === me.id && row.role === 'admin')));
          if (collection === 'agents' && child === 'tasks' && method === 'GET') return json(res, []);
          if (collection === 'skills' && child === 'history' && method === 'GET') return json(res, []);
          if (collection === 'skills' && child === 'file' && method === 'GET') { const file = doc!.files.find((file: Body) => file.name === url.searchParams.get('fileName')); if (!file) throw new ApiError(404, 'file_not_found'); return json(res, { ...file }); }
          throw new ApiError(501, 'resource_operation_not_implemented');
        }
        if (method === 'GET') return json(res, doc ? publicDoc(doc) : rows(collection).filter(row => row.teamId === teamId).map(publicDoc));
        if (method === 'DELETE' && doc) {
          if (collection === 'agents') deleteAgent(teamId, doc, emit);
          else if (collection === 'skills' || collection === 'mcp-servers') deleteGrantedResource(teamId, doc, collection, publish);
          else store().delete(collection, doc.id);
          if (collection === 'providers') emit(teamId, { type: 'provider_delete', providerId: doc.id });
          return json(res, { ok: true });
        }
        if ((method === 'POST' && !doc) || (['PATCH', 'PUT'].includes(method) && doc)) {
          const patch: Body = {};
          if (collection === 'agents') {
            Object.assign(patch, pick(body, ['description', 'runtime', 'provider', 'modelId', 'thinkingLevel', 'skills', 'mcpServers', 'secrets', 'avatarUrl', 'tools']));
            if ('tools' in body) patch.tools = stringArray(body.tools, 'tools');
            if (!doc || 'displayName' in body) patch.displayName = text(body.displayName, 'displayName');
            if (body.skills) for (const skillId of stringArray(body.skills, 'skills')) owned('skills', skillId, teamId);
            if (body.mcpServers) for (const serverId of stringArray(body.mcpServers, 'mcpServers')) owned('mcp-servers', serverId, teamId);
            // Only a change to what runs the agent is checked against the runtime readings: editing
            // a description must not fail because that agent's CLI is signed out right now.
            if (!doc || ['runtime', 'provider', 'modelId'].some(key => key in patch)) {
              if (patch.runtime !== undefined && patch.runtime !== 'pi') await runtimesReady(teamId);
              validateRuntimeAgent(teamId, { id: doc?.id ?? '', runtime: 'pi', ...doc, ...patch });
            }
            if ('runPresets' in body) {
              if (!Array.isArray(body.runPresets) || body.runPresets.length > MAX_AGENT_RUN_PRESETS) throw new ApiError(400, 'invalid_run_presets');
              const seen = new Set<string>();
              patch.runPresets = [];
              for (const raw of body.runPresets) {
                if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !['id', 'runtime', 'provider', 'modelId', 'thinkingLevel'].includes(key))) throw new ApiError(400, 'invalid_run_presets');
                const presetId = raw.id === undefined ? id('preset') : text(raw.id, 'run_presets', 100);
                if (seen.has(presetId)) throw new ApiError(400, 'invalid_run_presets');
                seen.add(presetId);
                const preset = { id: presetId, runtime: raw.runtime ?? 'pi', provider: text(raw.provider, 'run_presets', 200), modelId: text(raw.modelId, 'run_presets', 200), thinkingLevel: raw.thinkingLevel ?? null };
                if (typeof preset.runtime !== 'string' || (preset.thinkingLevel !== null && (typeof preset.thinkingLevel !== 'string' || preset.thinkingLevel.length > 64))) throw new ApiError(400, 'invalid_run_presets');
                const previous = doc?.runPresets?.find((row: Row) => row.id === presetId);
                if (!previous || ['runtime', 'provider', 'modelId', 'thinkingLevel'].some(key => (previous[key] ?? (key === 'runtime' ? 'pi' : null)) !== preset[key as keyof typeof preset])) {
                  await runtimesReady(teamId);
                  validateRuntimeAgent(teamId, preset);
                  if (preset.runtime === 'pi' && !teamModels(teamId).some((row: any) => row.provider === preset.provider && row.modelId === preset.modelId)) throw new ApiError(409, 'model_unavailable');
                }
                patch.runPresets.push(preset);
              }
            }
          } else if (collection === 'providers') {
            // kind and providerId are fixed at creation: agents reference a provider by its id.
            Object.assign(patch, pick(body, doc ? ['label', 'baseUrl', 'api', 'authHeader', 'models'] : ['kind', 'label', 'baseUrl', 'api', 'authHeader', 'models']));
            if (body.verify) throw new ApiError(501, 'provider_verification_not_implemented');
            if (!doc) {
              patch.providerId = text(body.providerId, 'providerId', 64);
              if (!/^[a-z][a-z0-9_-]*$/.test(patch.providerId)) throw new ApiError(400, 'invalid_providerId');
              if (rows('providers').some(row => row.teamId === teamId && row.providerId === patch.providerId)) throw new ApiError(409, 'duplicate_provider');
              const kind = patch.kind ?? 'custom';
              if (kind === 'custom' && (!Array.isArray(body.models) || !body.models.length)) throw new ApiError(400, 'models_required');
              if (kind === 'builtin_api_key' && !(typeof body.apiKey === 'string' && body.apiKey.trim())) throw new ApiError(400, 'api_key_required');
            } else if ((doc.kind ?? 'custom') === 'custom' && 'models' in body && Array.isArray(body.models) && !body.models.length) throw new ApiError(400, 'models_required');
            if ('baseUrl' in body) { try { const endpoint = new URL(body.baseUrl); if (!['http:', 'https:'].includes(endpoint.protocol)) throw new Error(); } catch { throw new ApiError(400, 'invalid_baseUrl'); } }
            if ('models' in body && (!Array.isArray(body.models) || body.models.length > 500 || body.models.some((model: any) => !model || typeof model !== 'object' || typeof (model.id ?? model.modelId) !== 'string'))) throw new ApiError(400, 'invalid_models');
            if (typeof body.apiKey === 'string' && body.apiKey) { patch.encryptedApiKey = store().encrypt(body.apiKey); patch.hasApiKey = true; }
          } else if (collection === 'secrets') {
            // resources.ts: the same validation the Chief's set_secret card goes through.
            Object.assign(patch, secretPatch(teamId, doc, body));
          } else if (collection === 'mcp-servers') {
            Object.assign(patch, pick(body, ['label', 'slug', 'transport', 'url', 'command', 'args', 'description']));
            if ('slug' in patch && !(typeof patch.slug === 'string' && /^[a-z0-9][a-z0-9_-]*$/.test(patch.slug))) throw new ApiError(400, 'invalid_slug');
            if (patch.slug && rows('mcp-servers').some(row => row.teamId === teamId && row.slug === patch.slug && row.id !== doc?.id)) throw new ApiError(409, 'duplicate_slug');
            for (const field of ['headers', 'env']) if (field in body) { if (!body[field] || typeof body[field] !== 'object' || Array.isArray(body[field])) throw new ApiError(400, `invalid_${field}`); patch[field === 'headers' ? 'encryptedHeaders' : 'encryptedEnv'] = store().encrypt(JSON.stringify(body[field])); }
            // As the original: a PATCH's headers/env add or overwrite keys and removeKeys drops them;
            // the key names (not the values) are readable as credentialKeys.
            if (doc && ('headers' in body || 'env' in body || 'removeKeys' in body)) {
              const field = (patch.transport ?? doc.transport) === 'stdio' ? 'encryptedEnv' : 'encryptedHeaders';
              const stored = doc[field] ? JSON.parse(store().decrypt(doc[field])) : {};
              const merged = { ...stored, ...(body.headers ?? body.env ?? {}) };
              for (const key of 'removeKeys' in body ? stringArray(body.removeKeys, 'removeKeys') : []) delete merged[key];
              patch[field] = store().encrypt(JSON.stringify(merged));
            }
            const credential = patch.encryptedHeaders ?? patch.encryptedEnv;
            if (credential) { patch.credentialKeys = Object.keys(JSON.parse(store().decrypt(credential))); patch.hasCredential = patch.credentialKeys.length > 0; }
            if (body.catalogId) throw new ApiError(501, 'connection_catalog_not_implemented');
            if (!doc) patch.label = text(body.label, 'label');
          } else if (collection === 'skills') {
            Object.assign(patch, pick(body, ['description']));
            if (!doc || 'name' in body) patch.name = text(body.name, 'name');
            if ('files' in body) patch.files = body.files;
          }
          const value: Row = doc ? update(collection, doc, patch) : store().put(collection, { id: id(collection.slice(0, -1)), teamId, createdAt: Date.now(), updatedAt: Date.now(), v: 1, ...(collection === 'agents' ? { type: 'agent', runtime: 'pi', description: '', skills: [], mcpServers: [], secrets: [], locked: false } : {}), ...(collection === 'skills' ? { files: [] } : {}), ...(collection === 'providers' ? { models: [], kind: 'custom' } : {}), ...patch });
          if (collection === 'agents') {
            if (doc && patch.runtime !== undefined && patch.runtime !== (doc.runtime ?? 'pi')) {
              for (const chief of rows('chiefs').filter(c => c.teamId === teamId && c.agent?.agentId === doc.id)) update('chiefs', chief, { agent: { ...chief.agent, thinkingLevel: null } });
            }
            let member = rows('members').find(row => row.actorId === value.id && row.teamId === teamId);
            if (!member) member = store().put('members', { id: id('member'), actorId: value.id, teamId, memberType: 'agent', role: 'member', joinedAt: Date.now(), v: 1 });
            publish(teamId, 'member', { ...member, actor: publicDoc(value), v: value.v });
          }
          if (collection === 'providers') publish(teamId, 'provider', value);
          return json(res, publicDoc(value), doc ? 200 : 201);
        }
      }
      throw new ApiError(501, 'team_operation_not_implemented');
    }
    if (path === '/api/skills') {
      if (method === 'GET') { const teamId = text(url.searchParams.get('teamId'), 'teamId'); team(teamId); return json(res, rows('skills').filter(doc => doc.teamId === teamId)); }
      if (method === 'POST') {
        const teamId = text(body.teamId, 'teamId'); team(teamId);
        const files = Array.isArray(body.files) ? body.files : [];
        if (!files.some((file: Body) => file.name.toLowerCase() === 'skill.md')) throw new ApiError(400, 'skill_md_required');
        const value = store().put('skills', { id: id('skill'), teamId, name: text(body.name, 'name'), description: typeof body.description === 'string' ? body.description : '', files, createdAt: Date.now(), updatedAt: Date.now() });
        return json(res, value, 201);
      }
    }
    // Schedules (module 1590 list/delete entry:204286–204292; ScheduleEditModal save entry:121115–121131):
    // rules, validation and the sweep live in schedules.ts.
    const scheduleMatch = path.match(/^\/api\/schedules(?:\/([^/]+))?$/);
    if (scheduleMatch) {
      const key = scheduleMatch[1];
      if (method === 'GET' && !key) {
        const teamId = text(url.searchParams.get('team'), 'team'); team(teamId);
        return json(res, listSchedules(teamId));
      }
      if (method === 'POST' && !key) return json(res, createSchedule(body, me.id, publish), 201);
      if (method === 'PATCH' && key) return json(res, updateSchedule(key, body, me.id, publish));
      if (method === 'DELETE' && key) { deleteSchedule(key, me.id, emit); return json(res, { ok: true }); }
    }
    // Builds (module 1164): GET the bare Build; steps POST/DELETE and merge return at once.
    const buildMatch = path.match(/^\/api\/builds\/([^/]+)(?:\/(steps|merge))?$/);
    if (buildMatch) {
      const build = entity('builds', buildMatch[1]); entity('todos', build.todoId);
      if (!buildMatch[2] && method === 'GET') return json(res, { ...build, queue: queueView(build.id) });
      if (!buildMatch[2] && method === 'PATCH') {
        const todo = entity('todos', build.todoId);
        if (todo.latestBuildId !== build.id) throw new ApiError(409, 'run_view_outdated');
        if (BUSY_TODO_PHASES.includes(todo.phase) || activeRunOf(build.id) || pendingJobs().some(job => job.buildId === build.id)) throw new ApiError(409, 'run_active');
        if (!('pinnedMachineId' in body) || Object.keys(body).some(key => key !== 'pinnedMachineId')) throw new ApiError(400, 'invalid_machine_registration');
        if (body.pinnedMachineId !== null && (typeof body.pinnedMachineId !== 'string' || !body.pinnedMachineId)) throw new ApiError(400, 'invalid_machine_registration');
        if (body.pinnedMachineId !== null) selectMachine(build.teamId, body.pinnedMachineId, build.id, 1, true);
        const next = update('builds', build, { pinnedMachineId: body.pinnedMachineId }); publish(build.teamId, 'build', next);
        return json(res, next);
      }
      if (buildMatch[2] && method === 'POST') await ensurePhysicalRestore(build.id, publish);
      if (buildMatch[2] === 'steps' && method === 'POST') return json(res, postBuildStep(build.id, body, publish));
      if (buildMatch[2] === 'steps' && method === 'DELETE') return json(res, cancelBuildStep(build.id, url.searchParams.get('runId'), url.searchParams.get('discard') === '1', undefined, publish));
      if (buildMatch[2] === 'merge' && method === 'POST') return json(res, await mergeBuild(build.id, body, publish));
      throw new ApiError(501, 'build_operation_not_implemented');
    }
    // Chief confirm/input cards (cards.ts; modules 1398/1401).
    const cardMatch = path.match(/^\/api\/documents\/([^/]+)\/(decision|input)$/);
    if (cardMatch && method === 'POST') return json(res, cardMatch[2] === 'decision' ? decideCard(cardMatch[1], body, publish, emit) : submitInputCard(cardMatch[1], body, publish));
    // Documents (index.ts:2056; module 969 entry:113600–113636, module 1423 entry:171713–171734).
    const documentMatch = path.match(/^\/api\/documents\/([^/]+)(?:\/(versions|diff|diff\/file))?$/);
    if (documentMatch && method === 'GET') {
      const doc = entity('documents', documentMatch[1]);
      if (doc.questionScope === 'chief') { const owner = entity('threads', doc.buildId); if (owner.teamId !== doc.teamId) throw new ApiError(404, 'document_not_found'); }
      else entity('todos', doc.todoId);
      const siblings = () => rows('documents').filter(row => row.buildId === doc.buildId && row.kind === doc.kind);
      if (!documentMatch[2]) return json(res, doc);
      if (documentMatch[2] === 'versions') { const versions = siblings().sort((a, b) => b.version - a.version || b.createdAt - a.createdAt); return json(res, { versions: doc.questionScope ? versions : withRestorePoints(versions) }); }
      const againstId = url.searchParams.get('against');
      const against = againstId ? siblings().find(row => row.id === againstId) : undefined;
      if (againstId && !against) throw new ApiError(404, 'document_not_found');
      if (doc.kind === 'plan') {
        if (documentMatch[2] !== 'diff' || !against) throw new ApiError(400, 'invalid_against');
        return json(res, await textDiff(store().dataDir, against.content, doc.content));
      }
      if (doc.kind !== 'changes' || !doc.headSha) throw new ApiError(404, 'diff_not_found');
      const build = entity('builds', doc.buildId);
      const cwd = build.worktreePath && existsSync(build.worktreePath) ? build.worktreePath : build.repositoryPath;
      const base = against?.headSha ?? doc.baseSha;
      if (documentMatch[2] === 'diff') return json(res, await diffResponse(cwd, base, doc.headSha));
      return json(res, await diffFile(cwd, base, doc.headSha, text(url.searchParams.get('path'), 'path', 4096)));
    }
    const conversation = path.match(/^\/api\/conversations\/([^/]+)\/(messages|stream|.*)$/);
    if (conversation) {
      const thread = store().get<Row>('threads', conversation[1]) ?? entity('builds', conversation[1]);
      if (thread.todoId) entity('todos', thread.todoId);
      if (conversation[2] === 'messages' && method === 'GET') {
        const run = activeRunOf(thread.id);
        const messages = messagesOf(thread.id);
        // ChipRefs (index.ts:3984): the todo:/project:/skill:/doc: markers a list references, in one batch.
        return json(res, { messages, chips: messageChips(messages, thread.teamId), historyEpoch: thread.historyEpoch ?? 0, ...(!thread.todoId ? { restoreMessageIds: chiefRestorePoints(thread.id) } : {}), steerPending: pendingSteers(thread.id).map(wireSteer), activeRun: run && { id: run.id, text: run.text, phase: run.phase, ...(run.agent ? { agent: run.agent } : {}), ...(run.tool ? { tool: run.tool } : {}), createdAt: run.createdAt }, nextCursor: null });
      }
      if (conversation[2] === 'steer') {
        if (thread.todoId && entity('todos', thread.todoId).latestBuildId !== thread.id) throw new ApiError(409, 'run_view_outdated');
        if (method === 'DELETE') return json(res, await retractSteer(thread.id, text(body.messageId, 'messageId', 200)));
        if (method === 'POST') {
          const content = text(body.content, 'content', 100000);
          if (body.interrupt !== undefined && typeof body.interrupt !== 'boolean') throw new ApiError(400, 'invalid_interrupt');
          if (body.clientMessageId != null && (typeof body.clientMessageId !== 'string' || !/^[\w-]{1,80}$/.test(body.clientMessageId))) throw new ApiError(400, 'invalid_clientMessageId');
          const queued = await enqueueSteer(thread.id, { ...body, content });
          if (queued) return json(res, queued);
          if (thread.todoId) { await ensurePhysicalRestore(thread.id, publish); return json(res, resumeSteer(thread.id, { ...body, content }, publish)); }
          const latest = entity('threads', thread.id);
          if (body.runId != null && messagesOf(thread.id).filter(m => m.role === 'assistant').at(-1)?.id !== body.runId) throw new ApiError(409, 'run_view_outdated');
          await runtimesReady(latest.teamId);
          return json(res, postChiefMessage(latest.teamId, latest, { content, clientMessageId: body.clientMessageId }, me));
        }
      }
      if (conversation[2] === 'stream' && method === 'GET') return openConversationStream(req, res, thread.id);
      // Build rewinds include Git; Chief rewinds include the transcript and persistent session.
      if (conversation[2] === 'restore' && method === 'POST') return json(res, thread.todoId ? await restoreBuild(thread.id, body, publish) : await restoreChief(thread.id, body, publish));
      throw new ApiError(501, 'runtime_not_connected');
    }
    if (path === '/api/whats-new' && method === 'GET') return json(res, { entries: [], hasUnread: false, unreadMajor: false });
    if (path === '/api/health' && method === 'GET') return json(res, { ok: true, mode: 'local', version: '0.1.0' });
    if (path.startsWith('/api/billing/') || path.includes('/billing/')) throw new ApiError(410, 'billing_removed_in_local_mode');
    throw new ApiError(501, 'api_not_implemented');
  } catch (error) {
    if (res.headersSent) { res.end(); return; }
    if (error instanceof ApiError || error instanceof RunError || error instanceof RuntimeError) return json(res, { error: error.message }, error.status);
    console.error('[TaskHive API]', error instanceof Error ? error.message : 'Unexpected error');
    json(res, { error: 'internal_error' }, 500);
  }
}
