import { pendingSteers, queuedForRun, holdSteers, wireSteer, type SteerEntry } from './steering';
import { runtimeOf } from '../../packages/core/src/runtime';
import { validateRuntimeAgent } from './runtimes';
import { prepareRuntimeSession, finishRuntimeSession } from './runtimeSessions';
import { QUESTION_PROMPT, questionToolset, questionIds, commitQuestionAnswer, type PreparedAnswer } from './questions';
import { withQuestionRefs } from '../../packages/types/src/question';
import { memoryToolset } from './memory';
import { CARD_PROMPT, cardToolset } from './cards';
import { attachmentScope } from './attachments';
// Local runs: the server half of the execution loop. It plays the original cloud server's role
// toward a forked local executor (src/executor): builds the step (model + provider config with the
// decrypted key, prompt, tools), relays executor frames to the conversation stream in the
// original client's event shapes (step_start / delta / thinking / tool_start / stage / retry /
// state / failed — web-beautified entry module 1458), and persists messages the way the original
// /messages route returns them (packages/types/src/index.ts Message, ~3943).
// State lives on globalThis because Next compiles the API route into its own module graph.
import { fork, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getStore } from './store';
import type { ExecutorDone, ExecutorFrame, ExecutorOutbound, ExecutorProvider, ExecutorStep, RemoteToolDef } from '../shared/executor';

type Row = { id: string; [key: string]: any };
type Event = Record<string, unknown> & { type: string };

export interface ActiveRun {
  sessionId?: string; runtime?: string;
  id: string;
  conversationId: string;
  text: string;
  phase: string;
  agent?: { agentId: string; provider: string; modelId: string; thinkingLevel?: string | null };
  tool?: { toolName: string; detail: string; startedAt: number };
  createdAt: number;
  machineId?: string | null;
  // Set by a build stop (DELETE /api/builds/:id/steps): who stopped it and whether its work goes.
  cancelledBy?: { id: string; name: string; agent?: boolean; discarded?: boolean };
}
// The server half of a remote tool (POST /api/machine/tool/[stepId] in the original): runs a call
// for the step that made it and answers with text; a thrown error becomes the `{error}` reply.
export type ToolHandler = (name: string, params: unknown) => Promise<string | { text: string; endTurn?: boolean }>;
interface Pending {
  run: ActiveRun;
  cancelled?: boolean;
  onDone: (result: ExecutorDone) => void | Promise<void>;
  onTool?: ToolHandler;
  cleanup?: () => Promise<void>;
  started?: boolean; finishing?: boolean; done?: boolean; finished?: Promise<void>; finish?: () => void;
}
interface DispatchOptions { onTool?: ToolHandler; prepare?: () => Promise<void>; cleanup?: () => Promise<void> }
interface RunState {
  child: ChildProcess | null;
  ready: Promise<ChildProcess> | null;
  pending: Map<string, Pending>;
  streams: Map<string, Set<ServerResponse>>;
  settling: Set<Promise<void>>;
  stopping?: Promise<void>;
  runtimeError?: string;
  workerReady?: boolean;
  listeners?: Set<() => void>;
  retracts?: Map<string, (removed: boolean) => void>;
}
declare global { var __taskhiveRuns: RunState | undefined; }
const state = (): RunState => globalThis.__taskhiveRuns ??= { child: null, ready: null, pending: new Map(), streams: new Map(), settling: new Set() };
const store = () => getStore();

export class RunError extends Error {
  readonly status: number;
  constructor(status: number, code: string) { super(code); this.status = status; }
}

// ── Conversation stream ──────────────────────────────────────────────────────────────────────
// SSE on the default message event; pings every 4s keep the client's 10s stale timer quiet.
export function openConversationStream(req: IncomingMessage, res: ServerResponse, conversationId: string): void {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const write = (event: Event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
  write({ type: 'ping' });
  const timer = setInterval(() => write({ type: 'ping' }), 4000);
  const streams = state().streams;
  const set = streams.get(conversationId) ?? new Set();
  set.add(res); streams.set(conversationId, set);
  req.once('close', () => { clearInterval(timer); set.delete(res); if (!set.size) streams.delete(conversationId); });
}
export function emit(conversationId: string, event: Event): void {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of state().streams.get(conversationId) ?? []) res.write(data);
}
export function closeConversationStreams(): void {
  for (const set of state().streams.values()) for (const res of set) res.end();
  state().streams.clear();
}

export function activeRunOf(conversationId: string): ActiveRun | null {
  for (const { run } of state().pending.values()) if (run.conversationId === conversationId) return run;
  return null;
}

// Live local worker state is shared with the registry through this small read/subscribe seam.
export function executorSnapshot() {
  const s = state();
  return { status: s.stopping ? 'stopping' as const : s.ready && !s.workerReady ? 'starting' as const
    : s.child?.connected && s.workerReady ? 'running' as const : s.runtimeError ? 'error' as const : 'idle' as const,
    runs: [...s.pending.values()].map(p => p.run), error: s.runtimeError };
}
export function subscribeExecutor(listener: () => void): () => void {
  const listeners = state().listeners ??= new Set(); listeners.add(listener); return () => listeners.delete(listener);
}
function runtimeChanged(): void { for (const listener of state().listeners ?? []) listener(); }
export async function ensureExecutorReady(): Promise<void> { await executor(); }

// ── Executor process ─────────────────────────────────────────────────────────────────────────
function executorEntry(): string {
  return process.env.TASKHIVE_EXECUTOR_ENTRY ?? resolve(process.cwd(), 'out/executor/index.js');
}

function spawnExecutor(): Promise<ChildProcess> {
  const entry = executorEntry();
  if (!existsSync(entry)) return Promise.reject(new RunError(503, 'executor_missing'));
  const piDir = join(store().dataDir, 'pi');
  const child = fork(entry, [], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: {
      ...process.env,
      // Under Electron the fork runs the bundled Node; pi stays offline and inside our data dir.
      ELECTRON_RUN_AS_NODE: '1',
      PI_CODING_AGENT_DIR: piDir,
      PI_OFFLINE: '1',
      PI_SKIP_VERSION_CHECK: '1',
      PI_TELEMETRY: '0',
    },
  });
  return new Promise((ready, reject) => {
    const onEarlyExit = () => reject(new RunError(503, 'executor_exited'));
    child.once('exit', onEarlyExit);
    child.once('error', reject);
    const readyTimer = setTimeout(() => { child.kill('SIGTERM'); reject(new RunError(503, 'executor_unavailable')); }, 8000);
    readyTimer.unref();
    child.once('exit', () => clearTimeout(readyTimer));
    child.on('message', (raw: unknown) => {
      const message = raw as ExecutorOutbound;
      if (message.type === 'ready') { clearTimeout(readyTimer); child.off('exit', onEarlyExit); state().runtimeError = undefined; state().workerReady = true; runtimeChanged(); ready(child); return; }
      if (message.type === 'idle') {
        const pending = state().pending.get(message.stepId);
        const queued = pending && !pending.cancelled && !pending.finishing ? queuedForRun(message.stepId) : [];
        if (pending && queued.length) { for (const entry of queued) child.send({ type: 'steer', stepId: message.stepId, entry }); child.send({ type: 'settle', stepId: message.stepId, decision: 'continue' }); }
        else { if (pending) pending.finishing = true; child.send({ type: 'settle', stepId: message.stepId, decision: 'finish' }); }
      }
      if (message.type === 'steer_delivered') deliverSteer(message.stepId, message.messageId);
      if (message.type === 'steer_retracted') state().retracts?.get(message.requestId)?.(message.removed);
      if (message.type === 'frame') onFrame(message.stepId, message.frame);
      if (message.type === 'tool_call') void onToolCall(child, message);
      if (message.type === 'done') onDone(message.stepId, message.result);
    });
    child.once('exit', () => {
      const s = state();
      if (s.child !== child) return;
      s.child = null; s.ready = null; s.workerReady = false; s.runtimeError = 'executor_exited'; runtimeChanged();
      // A crashed executor fails whatever it was running; the next run starts a fresh one.
      for (const stepId of [...s.pending.keys()]) onDone(stepId, { text: s.pending.get(stepId)?.run.text ?? '', error: 'executor_exited', durationMs: 0 });
    });
    state().child = child;
  });
}

async function executor(): Promise<ChildProcess> {
  const s = state();
  if (s.stopping) await s.stopping;
  if (!s.ready) { s.runtimeError = undefined; s.workerReady = false; s.ready = spawnExecutor().catch(error => { s.ready = null; s.runtimeError = error instanceof Error ? error.message : 'executor_unavailable'; runtimeChanged(); throw error; }); runtimeChanged(); }
  return s.ready;
}

export function stopExecutor(): Promise<void> {
  const s = state();
  if (s.stopping) return s.stopping;
  // Shutdown leaves in-flight Build rows for startup recovery. Do not deliver callbacks into
  // a closed SQLite store when the child's exit event arrives after server.close().
  const cleanups = [...s.pending.values()].flatMap(pending => pending.cleanup ? [pending.cleanup] : []);
  const settling = [...s.settling];
  s.pending.clear();
  const child = s.child;
  s.child = null;
  s.ready = null; s.workerReady = false;
  const exit = !child || child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise<void>(resolveStopped => {
    // The executor handles SIGTERM by aborting all sessions, including detached shell tools.
    // Await its exit before closing SQLite or allowing recovery to snapshot the worktrees.
    const timer = setTimeout(() => child.kill('SIGKILL'), 8000);
    timer.unref();
    child.once('exit', () => { clearTimeout(timer); resolveStopped(); });
    child.kill('SIGTERM');
  });
  const stopped = exit.then(async () => {
    await Promise.allSettled(settling);
    await Promise.allSettled(cleanups.map(cleanup => cleanup()));
  }).finally(() => { s.stopping = undefined; runtimeChanged(); });
  s.stopping = stopped; runtimeChanged();
  return stopped;
}
export const runsStopping = (): boolean => !!state().stopping;

function onFrame(stepId: string, frame: ExecutorFrame): void {
  const pending = state().pending.get(stepId);
  if (!pending) return;
  const { run } = pending;
  if ('text' in frame && !('type' in frame)) {
    run.text += frame.text;
    run.tool = undefined;
    emit(run.conversationId, { type: 'delta', text: frame.text });
    return;
  }
  if (frame.type === 'tool_start') {
    run.tool = { toolName: frame.toolName, detail: frame.detail, startedAt: Date.now() };
    emit(run.conversationId, { type: 'tool_start', toolName: frame.toolName, detail: frame.detail, startedAt: run.tool.startedAt });
    return;
  }
  // The original stream has no tool_end (module 1458 renders tool blocks from tool_start only, and
  // persisted messages carry none — toLocalMsg, module ~726), so tool results stay in the executor.
  if (frame.type === 'tool_end') return;
  emit(run.conversationId, frame as Event);
}

// A call is honoured only while its step is in flight, and only by that step's own handler: the
// step id is the scope (the original's machine-tool-relay caller check), never the params.
async function onToolCall(child: ChildProcess, call: Extract<ExecutorOutbound, { type: 'tool_call' }>): Promise<void> {
  const pending = state().pending.get(call.stepId);
  const handler = pending && !pending.finishing ? pending.onTool : undefined;
  let reply: { ok: boolean; text: string; endTurn?: boolean };
  if (!handler) reply = { ok: false, text: `${call.name} is not available: this turn has ended.` };
  else {
    try { const result = await handler(call.name, call.params); reply = { ok: true, ...(typeof result === 'string' ? { text: result } : result) }; }
    catch (error) { reply = { ok: false, text: error instanceof Error ? error.message : String(error) }; }
  }
  if (child.connected) child.send({ type: 'tool_result', callId: call.callId, ...reply });
}

function onDone(stepId: string, result: ExecutorDone): void {
  const pending = state().pending.get(stepId);
  // `finishing` is set when the executor reports idle so late steering is sealed before
  // the settle acknowledgement arrives. The subsequent done frame still owns persistence;
  // use a separate marker to ignore only duplicate done frames.
  if (!pending || pending.done) return;
  pending.done = true;
  pending.finishing = true; runtimeChanged();
  // A stop accepted before the done frame wins even if the model already finished locally.
  if (pending.cancelled) result = { ...result, cancelled: true };
  const completion = Promise.resolve().then(async () => {
    try { await pending.onDone(result); } finally {
      try {
        const queued = queuedForRun(stepId);
        for (const entry of queued) {
          const exists = store().get<Row>('builds', entry.conversationId) ?? store().get<Row>('threads', entry.conversationId);
          if (!exists) store().delete('steers', entry.id);
        }
        const held = holdSteers(stepId, result.cancelled ? 'run_cancelled' : result.error ?? 'turn_ended');
        for (const entry of held) emit(entry.conversationId, { type: 'steer_pending', ...wireSteer(entry) });
      } finally {
        // The outcome is persisted, so the conversation is free for its next turn now; scratch
        // cleanup (per-run review/merge checkouts) finishes inside `settling`, which shutdown awaits.
        state().pending.delete(stepId); runtimeChanged(); pending.finish?.();
        await pending.cleanup?.();
      }
    }
  }).catch(error => {
    console.error('[TaskHive run result]', error instanceof Error ? error.message : 'persist_failed');
  }).finally(() => state().settling.delete(completion));
  state().settling.add(completion);
}

export async function settleRuns(): Promise<void> { await Promise.all([...state().settling]); }

// Dispatch one step; `onDone` persists the outcome.
export async function dispatch(step: ExecutorStep, run: ActiveRun, onDoneHandler: (result: ExecutorDone) => void | Promise<void>, options: DispatchOptions = {}): Promise<void> {
  let finish!: () => void; const finished = new Promise<void>(resolve => { finish = resolve; });
  // Every step resolves its own team's attachment markers (attachments.ts).
  if (!step.reportOnly) step.attachments ??= attachmentScope(step.conversationId);
  prepareRuntimeSession(step, run.createdAt); run.sessionId = step.sessionId; run.runtime = step.runtime ?? 'pi';
  const build = store().get<Row>('builds', step.conversationId);
  if (build) store().put('builds', { ...build, runs: build.runs.map((r: Row) => r.id === step.stepId ? { ...r, sessionId: step.sessionId, runtime: run.runtime } : r) });
  state().pending.set(step.stepId, { run, onDone: result => { finishRuntimeSession(step, result); return onDoneHandler(result); }, onTool: options.onTool, cleanup: options.cleanup, finished, finish }); runtimeChanged();
  try {
    if (options.prepare) {
      const preparing = options.prepare();
      state().settling.add(preparing);
      try { await preparing; } finally { state().settling.delete(preparing); }
    }
    if (!state().pending.has(step.stepId)) return;
    if (state().pending.get(step.stepId)?.cancelled) { onDone(step.stepId, { text: '', cancelled: true, durationMs: 0 }); return; }
    const child = await executor();
    if (!state().pending.has(step.stepId)) return;
    if (state().pending.get(step.stepId)?.cancelled) { onDone(step.stepId, { text: '', cancelled: true, durationMs: 0 }); return; }
    state().pending.get(step.stepId)!.started = true;
    child.send({ type: 'run', step });
    for (const entry of queuedForRun(step.stepId)) child.send({ type: 'steer', stepId: step.stepId, entry });
  } catch (error) {
    onDone(step.stepId, { text: '', error: error instanceof Error ? error.message : 'executor_unavailable', durationMs: 0 });
  }
}

export function cancelConversationRun(conversationId: string): boolean {
  const run = activeRunOf(conversationId);
  if (!run) return false;
  const pending = state().pending.get(run.id);
  if (pending?.finishing) return false;
  if (pending) pending.cancelled = true;
  state().child?.send({ type: 'cancel', stepId: run.id });
  return true;
}

// Returns null once the target turn is sealed, so the caller can use its normal next-turn path.
export async function enqueueSteer(conversationId: string, body: Record<string, any>): Promise<{ messageId: string; createdAt: number } | null> {
  const run = activeRunOf(conversationId); if (!run) return null;
  const pending = state().pending.get(run.id)!;
  if (body.runId != null && body.runId !== run.id) throw new RunError(409, 'run_view_outdated');
  if (pending.cancelled || runsStopping()) throw new RunError(409, 'steer_unavailable');
  if (pending.finishing) { await pending.finished; return null; }
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content || content.length > 100000) throw new RunError(400, 'invalid_content');
  if (body.interrupt !== undefined && typeof body.interrupt !== 'boolean') throw new RunError(400, 'invalid_interrupt');
  if (body.clientMessageId != null && (typeof body.clientMessageId !== 'string' || !/^[\w-]{1,80}$/.test(body.clientMessageId))) throw new RunError(400, 'invalid_clientMessageId');
  const id = `${conversationId}:steer-${body.clientMessageId ?? crypto.randomUUID()}`;
  const existing = store().get<SteerEntry>('steers', id);
  if (existing) { if (existing.content !== content || existing.status === 'retracted') throw new RunError(409, 'duplicate_message'); return { messageId: existing.id, createdAt: existing.createdAt }; }
  if (pendingSteers(conversationId).length >= 20) throw new RunError(409, 'steer_queue_full');
  const lastCreatedAt = store().list<SteerEntry>('steers').filter(item => item.conversationId === conversationId).reduce((latest, item) => Math.max(latest, item.createdAt), 0);
  const entry: SteerEntry = { id, conversationId, runId: run.id, content, createdAt: Math.max(Date.now(), lastCreatedAt + 1), interrupt: body.interrupt === true, status: 'queued' };
  store().transaction(() => store().put('steers', entry));
  emit(conversationId, { type: 'steer_pending', ...wireSteer(entry) });
  if (pending.started && state().child?.connected) state().child!.send({ type: 'steer', stepId: run.id, entry });
  return { messageId: id, createdAt: entry.createdAt };
}
function deliverSteer(runId: string, messageId: string): void {
  const row = store().get<SteerEntry>('steers', messageId); const pending = state().pending.get(runId);
  if (!row || row.runId !== runId || row.status !== 'queued' || !pending || pending.finishing) return;
  const parent = store().get<Row>('builds', row.conversationId) ?? store().get<Row>('threads', row.conversationId);
  if (!parent || (parent.todoId && store().get<Row>('todos', parent.todoId)?.latestBuildId !== parent.id)) return;
  const latestDelivered = store().list<SteerEntry>('steers').filter(item => item.conversationId === row.conversationId && item.status === 'delivered').reduce((latest, item) => Math.max(latest, item.deliveredAt ?? 0), 0);
  const deliveredAt = Math.max(Date.now(), latestDelivered + 1);
  store().transaction(() => {
    store().put('steers', { ...row, status: 'delivered', deliveredAt });
    store().put('messages', { id: row.id, buildId: row.conversationId, conversationId: row.conversationId, role: 'user', origin: 'steer', runId, phase: pending.run.phase, content: row.content, createdAt: deliveredAt });
  });
  emit(row.conversationId, { type: 'steer', messageId, runId, content: row.content, phase: pending.run.phase, createdAt: deliveredAt });
}
export async function retractSteer(conversationId: string, messageId: string): Promise<{ ok: true }> {
  let row = store().get<SteerEntry>('steers', messageId);
  if (!row || row.conversationId !== conversationId) throw new RunError(404, 'steer_not_found');
  if (row.status === 'delivered') throw new RunError(410, 'steer_delivered');
  if (row.status === 'retracted') return { ok: true };
  const pending = state().pending.get(row.runId);
  if (pending?.finishing) {
    await pending.finished;
    row = store().get<SteerEntry>('steers', messageId);
    if (!row || row.status === 'retracted') return { ok: true };
    if (row.status === 'delivered') throw new RunError(410, 'steer_delivered');
  }
  if (row.status === 'queued' && pending?.started && state().child?.connected) {
    const requestId = crypto.randomUUID(); const retracts = state().retracts ??= new Map();
    const removed = await new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => { retracts.delete(requestId); reject(new RunError(503, 'steer_retract_failed')); }, 5000);
      retracts.set(requestId, (value: boolean) => { clearTimeout(timer); retracts.delete(requestId); resolve(value); });
      state().child!.send({ type: 'steer_retract', stepId: row.runId, messageId, requestId });
    });
    if (!removed) throw new RunError(410, 'steer_delivered');
  }
  store().transaction(() => store().put('steers', { ...row, status: 'retracted' }));
  emit(conversationId, { type: 'steer_retract', messageId });
  return { ok: true };
}

// ── Model configuration ──────────────────────────────────────────────────────────────────────
// The agent's model and every provider row of its team, keys decrypted for this step only (the
// original server sends `modelConfigs` with decrypted credentials the same way).
export function modelConfigFor(teamId: string, agent: Row): { runtime: ExecutorStep['runtime']; agent: ExecutorStep['agent']; providers: ExecutorProvider[] } {
  validateRuntimeAgent(teamId, agent); const runtime = runtimeOf({ runtime: agent.runtime });
  if (!agent.provider || !agent.modelId) throw new RunError(409, 'agent_model_missing');
  if (runtime !== 'pi') return { runtime, agent: { provider: runtime, modelId: agent.modelId, thinkingLevel: agent.thinkingLevel ?? null }, providers: [] };
  const rows = store().list<Row>('providers').filter(row => row.teamId === teamId);
  const row = rows.find(candidate => candidate.providerId === agent.provider);
  if (!row) throw new RunError(409, 'model_unavailable');
  const providers = rows.filter(candidate => candidate.baseUrl).map(candidate => ({
    providerId: candidate.providerId,
    name: candidate.label || candidate.providerId,
    baseUrl: candidate.baseUrl,
    api: candidate.api ?? 'openai-completions',
    apiKey: candidate.encryptedApiKey ? store().decrypt(candidate.encryptedApiKey) : '',
    authHeader: candidate.authHeader === true,
    models: (candidate.models ?? []).map((model: Row) => ({ ...model, id: model.id ?? model.modelId })),
  }));
  if (!providers.some(provider => provider.providerId === agent.provider)) throw new RunError(409, 'model_unavailable');
  return { runtime, agent: { provider: agent.provider, modelId: agent.modelId, thinkingLevel: agent.thinkingLevel ?? null }, providers };
}

// ── Agent capabilities ───────────────────────────────────────────────────────────────────────
// The acting agent's grants as the original's step fields (ModelMachineStep, index.ts:4500–4626):
// default skills (AgentActor.skills), granted connections with their credentials decrypted for
// this step only (mcpServers / mcpServerCredentials), and — on a step with a shell — the secrets
// it may read (secretEnv), with their names and descriptions told to the model (secretNames).
// Grants that name a deleted or another team's row are dropped, not an error (llms-full.txt
// "Removing a connection"). Secrets follow /docs/secrets: AgentActor.secrets is ids or
// ALL_SECRETS ('*', index.ts:153); a task sees the team's secrets and its own project's, a
// project secret overriding a team secret of the same name. Values never enter the prompt, a
// log or the store in clear; a credential that fails to decrypt is skipped.
const ALL_SECRETS = '*';
const SECRETS_NOTE = 'Team secrets are set as environment variables in every bash command you run. Use them by name (for example "$NAME"); never print, echo, log or commit their values, and never write them into files. Available variables:';
export function capabilitiesFor(teamId: string, agent: Row, scope: { projectId?: string; shell: boolean }): Pick<ExecutorStep, 'skills' | 'mcpServers' | 'mcpServerCredentials' | 'secretEnv'> & { secretsPrompt?: string } {
  const granted = (collection: string, ids: unknown) => (Array.isArray(ids) ? ids : [])
    .map(id => (typeof id === 'string' ? store().get<Row>(collection, id) : undefined))
    .filter((row): row is Row => !!row && row.teamId === teamId);
  const skills = granted('skills', agent.skills).map(row => ({
    id: row.id, name: String(row.name), description: String(row.description ?? ''), updatedAt: Number(row.updatedAt ?? row.createdAt ?? 0),
    files: (Array.isArray(row.files) ? row.files : []).filter((f: Row) => typeof f?.name === 'string').map((f: Row) => ({ name: f.name as string, content: typeof f.content === 'string' ? f.content : '' })),
  }));
  const servers = granted('mcp-servers', agent.mcpServers).filter(row => typeof row.slug === 'string' && (row.transport === 'http' ? !!row.url : !!row.command));
  const mcpServers = servers.map(row => ({
    id: row.id, label: String(row.label ?? row.slug), slug: row.slug as string, transport: row.transport === 'http' ? 'http' as const : 'stdio' as const,
    ...(row.url ? { url: row.url as string } : {}), ...(row.command ? { command: row.command as string } : {}),
    ...(row.args ? { args: Array.isArray(row.args) ? row.args.map(String) : String(row.args).split(/\s+/).filter(Boolean) } : {}),
  }));
  const mcpServerCredentials = servers.flatMap(row => {
    const field = row.transport === 'http' ? 'encryptedHeaders' : 'encryptedEnv';
    try {
      const bag = row[field] ? JSON.parse(store().decrypt(row[field])) as Record<string, string> : {};
      return [{ id: row.id, credential: row.transport === 'http' ? { type: 'http' as const, headers: bag } : { type: 'stdio' as const, env: bag } }];
    } catch { return []; }
  });
  const out: ReturnType<typeof capabilitiesFor> = {
    ...(skills.length ? { skills } : {}),
    ...(mcpServers.length ? { mcpServers, mcpServerCredentials } : {}),
  };
  const grants = Array.isArray(agent.secrets) ? agent.secrets : [];
  if (!scope.shell || !grants.length) return out;
  const all = grants.includes(ALL_SECRETS);
  const visible = store().list<Row>('secrets')
    .filter(row => row.teamId === teamId && (!row.projectId || row.projectId === scope.projectId) && (all || grants.includes(row.id)))
    // Team rows first, so a project row of the same name overwrites it below.
    .sort((a, b) => Number(!!a.projectId) - Number(!!b.projectId));
  const byName = new Map<string, { value: string; description: string }>();
  for (const row of visible) {
    try { byName.set(row.name, { value: store().decrypt(row.encryptedValue), description: String(row.description ?? '') }); } catch { /* skipped */ }
  }
  if (!byName.size) return out;
  const secretEnv = Object.fromEntries([...byName].map(([name, { value }]) => [name, value]));
  const secretsPrompt = `${SECRETS_NOTE}\n${[...byName].map(([name, { description }]) => `- ${name}${description ? `: ${description}` : ''}`).join('\n')}`;
  return { ...out, secretEnv, secretsPrompt };
}

// ── Chief turns ──────────────────────────────────────────────────────────────────────────────
// The chief's system note and team tools come from chiefTools.ts (passed in by api.ts).
export interface ChiefTurnInput {
  automatic?: boolean;
  teamId: string;
  thread: Row;
  content: string;
  clientMessageId?: string;
  agent: Row;
  charter?: string;
  compactionModel?: ExecutorStep['compactionModel'];
  onFinished: (thread: Row) => void;
  onDocument?: (doc: Row) => void;
  questionAnswer?: PreparedAnswer;
  machineId?: string | null;
  toolset: { prompt: string; defs: RemoteToolDef[]; onTool: ToolHandler };
}

export function startChiefTurn({ teamId, thread, content, clientMessageId, agent, charter, compactionModel, onFinished, toolset, machineId, questionAnswer, onDocument, automatic = false }: ChiefTurnInput): { runId: string } {
  if (runsStopping()) throw new RunError(503, 'executor_unavailable');
  if (activeRunOf(thread.id)) throw new RunError(409, 'run_active');
  const model = modelConfigFor(teamId, agent);
  const now = Date.now();
  const userMessageId = clientMessageId ? `${thread.id}:${clientMessageId}` : `${thread.id}:u-${now}`;
  const runId = `run-${crypto.randomUUID()}`;
  const runAgent = { agentId: agent.id, provider: model.agent.provider, modelId: model.agent.modelId, ...(model.agent.thinkingLevel ? { thinkingLevel: model.agent.thinkingLevel } : {}) };
  if (store().get('messages', userMessageId)) throw new RunError(409, 'duplicate_message');
  store().transaction(() => {
    if (questionAnswer) commitQuestionAnswer(questionAnswer, runId);
    store().put('messages', { id: userMessageId, conversationId: thread.id, buildId: thread.id, role: 'user', content, phase: 'chief', createdAt: now, ...(automatic ? { origin: 'synthetic', automatic: true } : questionAnswer ? { origin: 'answer' } : {}) });
  });
  if (questionAnswer) onDocument?.(store().get<Row>('documents', questionAnswer.doc.id)!);
  const run: ActiveRun = { id: runId, conversationId: thread.id, text: '', phase: 'chief', agent: runAgent, machineId, createdAt: now + 1 };
  emit(thread.id, {
    type: 'step_start', assistantMessageId: runId, messagePhase: 'chief',
    userMessageId, userPhase: 'chief', userText: content, automatic, userCreatedAt: now, assistantCreatedAt: run.createdAt, agent: runAgent,
  });
  const questions = questionToolset({ teamId, conversationId: thread.id, runId, agentId: agent.id, scope: 'chief', phase: 'chief', publish: (_team, _type, doc) => onDocument?.(doc) });
  // The chief's memory is the memory of the agent it runs as, every project's entries (memory.ts).
  const memory = memoryToolset({ teamId, agent, runId, conversationId: thread.id, scope: 'chief', phase: 'chief', nudge: true });
  // Confirm/input cards (cards.ts): proposals park the turn like ask_user.
  const cards = cardToolset({ teamId, threadId: thread.id, runId, agentId: agent.id, publish: (_team, _type, doc) => onDocument?.(doc) });
  const chiefDir = join(store().dataDir, 'chief', teamId);
  // The chief has no shell and no project, so it gets no secrets; skills and connections ride along.
  const { secretsPrompt: _none, ...capabilities } = capabilitiesFor(teamId, agent, { shell: false });
  const step: ExecutorStep = {
    stepId: runId,
    reportOnly: automatic,
    conversationId: thread.id,
    cwd: chiefDir,
    agentDir: join(store().dataDir, 'pi'),
    sessionDir: join(store().dataDir, 'pi', 'sessions', thread.id),
    persistent: true,
    prompt: content,
    appendSystemPrompt: [charter?.trim() ? `## Team charter\n${charter.trim()}` : '', toolset.prompt, QUESTION_PROMPT, CARD_PROMPT, memory.prompt].filter(Boolean).join('\n\n'),
    compactionModel,
    tools: [],
    remoteTools: automatic ? toolset.defs : [...toolset.defs, ...questions.defs, ...cards.defs, ...memory.defs],
    ...(!automatic ? capabilities : {}),
    ...model,
  };
  void dispatch(step, run, result => {
    const failed = !!result.error && !result.cancelled;
    const stopReason = result.cancelled ? 'cancelled' : result.stopReason === 'length' ? 'length' : result.stopError && result.text ? 'error' : undefined;
    store().put('messages', {
      id: runId, conversationId: thread.id, buildId: thread.id, role: 'assistant',
      content: withQuestionRefs(failed && !result.text ? result.error! : result.text, questionIds(runId)),
      phase: 'chief', agent: runAgent, createdAt: run.createdAt, durationMs: result.durationMs,
      sessionId: run.sessionId, runtime: run.runtime,
      userMessageId, ...(result.sessionLeafEntryId !== undefined ? { sessionLeafEntryId: result.sessionLeafEntryId } : {}),
      ...(failed ? { isError: true } : {}),
      ...(stopReason ? { stopReason } : {}),
      ...(stopReason === 'error' && result.stopError ? { stopError: result.stopError } : {}),
    });
    if (result.usage) recordUsage(teamId, runAgent, result.usage, run.runtime);
    for (const summary of result.compactionUsage ?? []) {
      const { provider, modelId, ...usage } = summary;
      recordUsage(teamId, { provider, modelId }, usage);
    }
    const current = store().get<Row>('threads', thread.id);
    if (current) {
      const finishedAt = Date.now();
      onFinished(store().put('threads', { ...current, activeRun: false, lastTurnAt: finishedAt, lastTurnFailed: failed, updatedAt: finishedAt, v: Number(current.v ?? 0) + 1 }));
    }
    memory.notice(run.createdAt);
    if (failed) emit(thread.id, { type: 'failed', messageId: runId, error: result.error, durationMs: result.durationMs });
    else emit(thread.id, { type: 'state', messageId: runId, durationMs: result.durationMs, ...(stopReason ? { stopReason } : {}) });
  }, { onTool: (name, params) => automatic ? toolset.onTool(name, params) : memory.handles(name) ? memory.onTool(name, params) : ['ask_user', 'close_question'].includes(name) ? questions.onTool(name, params) : cards.handles(name) ? cards.onTool(name, params) : toolset.onTool(name, params) });
  return { runId };
}

// Token usage per call, for /runtime-usage/tokens.
export function recordUsage(teamId: string, agent: { provider: string; modelId: string }, usage: NonNullable<ExecutorDone['usage']>, runtime: string = 'pi'): void {
  store().put('usage', { id: `usage-${crypto.randomUUID()}`, teamId, runtime, provider: agent.provider, modelId: agent.modelId, at: Date.now(), ...usage });
}

export function messagesOf(conversationId: string): Row[] {
  const delivered = store().list<SteerEntry>('steers').filter(s => s.conversationId === conversationId && s.status === 'delivered');
  return store().list<Row>('messages').filter(row => row.conversationId === conversationId).map(row => row.role === 'assistant' ? { ...row, sortAt: Math.max(row.createdAt, ...delivered.filter(s => s.runId === row.id).map(s => (s.deliveredAt ?? s.createdAt) + 1)) } : row).sort((a, b) => (a.sortAt ?? a.createdAt) - (b.sortAt ?? b.createdAt) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}
