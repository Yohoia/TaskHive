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
export type ToolHandler = (name: string, params: unknown) => Promise<string>;
interface Pending {
  run: ActiveRun;
  cancelled?: boolean;
  onDone: (result: ExecutorDone) => void | Promise<void>;
  onTool?: ToolHandler;
  cleanup?: () => Promise<void>;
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
  const handler = state().pending.get(call.stepId)?.onTool;
  let reply: { ok: boolean; text: string };
  if (!handler) reply = { ok: false, text: `${call.name} is not available: this turn has ended.` };
  else {
    try { reply = { ok: true, text: await handler(call.name, call.params) }; }
    catch (error) { reply = { ok: false, text: error instanceof Error ? error.message : String(error) }; }
  }
  if (child.connected) child.send({ type: 'tool_result', callId: call.callId, ...reply });
}

function onDone(stepId: string, result: ExecutorDone): void {
  const pending = state().pending.get(stepId);
  if (!pending) return;
  state().pending.delete(stepId); runtimeChanged();
  // A stop accepted before the done frame wins even if the model already finished locally.
  if (pending.cancelled) result = { ...result, cancelled: true };
  const completion = Promise.resolve().then(async () => {
    try { await pending.onDone(result); } finally { await pending.cleanup?.(); }
  }).catch(error => {
    console.error('[TaskHive run result]', error instanceof Error ? error.message : 'persist_failed');
  }).finally(() => state().settling.delete(completion));
  state().settling.add(completion);
}

export async function settleRuns(): Promise<void> { await Promise.all([...state().settling]); }

// Dispatch one step; `onDone` persists the outcome.
export async function dispatch(step: ExecutorStep, run: ActiveRun, onDoneHandler: (result: ExecutorDone) => void | Promise<void>, options: DispatchOptions = {}): Promise<void> {
  state().pending.set(step.stepId, { run, onDone: onDoneHandler, onTool: options.onTool, cleanup: options.cleanup }); runtimeChanged();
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
    child.send({ type: 'run', step });
  } catch (error) {
    onDone(step.stepId, { text: '', error: error instanceof Error ? error.message : 'executor_unavailable', durationMs: 0 });
  }
}

export function cancelConversationRun(conversationId: string): boolean {
  const run = activeRunOf(conversationId);
  if (!run) return false;
  const pending = state().pending.get(run.id);
  if (pending) pending.cancelled = true;
  state().child?.send({ type: 'cancel', stepId: run.id });
  return true;
}

// ── Model configuration ──────────────────────────────────────────────────────────────────────
// The agent's model and every provider row of its team, keys decrypted for this step only (the
// original server sends `modelConfigs` with decrypted credentials the same way).
export function modelConfigFor(teamId: string, agent: Row): { agent: ExecutorStep['agent']; providers: ExecutorProvider[] } {
  if (!agent.provider || !agent.modelId) throw new RunError(409, 'agent_model_missing');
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
  return { agent: { provider: agent.provider, modelId: agent.modelId, thinkingLevel: agent.thinkingLevel ?? null }, providers };
}

// ── Chief turns ──────────────────────────────────────────────────────────────────────────────
// The chief's system note and team tools come from chiefTools.ts (passed in by api.ts).
export interface ChiefTurnInput {
  teamId: string;
  thread: Row;
  content: string;
  clientMessageId?: string;
  agent: Row;
  onFinished: (thread: Row) => void;
  machineId?: string | null;
  toolset: { prompt: string; defs: RemoteToolDef[]; onTool: ToolHandler };
}

export function startChiefTurn({ teamId, thread, content, clientMessageId, agent, onFinished, toolset, machineId }: ChiefTurnInput): { runId: string } {
  if (activeRunOf(thread.id)) throw new RunError(409, 'run_active');
  const model = modelConfigFor(teamId, agent);
  const now = Date.now();
  const userMessageId = clientMessageId ? `${thread.id}:${clientMessageId}` : `${thread.id}:u-${now}`;
  const runId = `run-${crypto.randomUUID()}`;
  const runAgent = { agentId: agent.id, provider: model.agent.provider, modelId: model.agent.modelId, ...(model.agent.thinkingLevel ? { thinkingLevel: model.agent.thinkingLevel } : {}) };
  store().put('messages', { id: userMessageId, conversationId: thread.id, buildId: thread.id, role: 'user', content, phase: 'chief', createdAt: now });
  const run: ActiveRun = { id: runId, conversationId: thread.id, text: '', phase: 'chief', agent: runAgent, machineId, createdAt: now + 1 };
  emit(thread.id, {
    type: 'step_start', assistantMessageId: runId, messagePhase: 'chief',
    userMessageId, userPhase: 'chief', userText: content, userCreatedAt: now, assistantCreatedAt: run.createdAt, agent: runAgent,
  });
  const chiefDir = join(store().dataDir, 'chief', teamId);
  const step: ExecutorStep = {
    stepId: runId,
    conversationId: thread.id,
    cwd: chiefDir,
    agentDir: join(store().dataDir, 'pi'),
    sessionDir: join(store().dataDir, 'pi', 'sessions', thread.id),
    persistent: true,
    prompt: content,
    appendSystemPrompt: toolset.prompt,
    tools: [],
    remoteTools: toolset.defs,
    ...model,
  };
  void dispatch(step, run, result => {
    const failed = !!result.error && !result.cancelled;
    const stopReason = result.cancelled ? 'cancelled' : result.stopReason === 'length' ? 'length' : result.stopError && result.text ? 'error' : undefined;
    store().put('messages', {
      id: runId, conversationId: thread.id, buildId: thread.id, role: 'assistant',
      content: failed && !result.text ? result.error : result.text,
      phase: 'chief', agent: runAgent, createdAt: run.createdAt, durationMs: result.durationMs,
      ...(failed ? { isError: true } : {}),
      ...(stopReason ? { stopReason } : {}),
      ...(stopReason === 'error' && result.stopError ? { stopError: result.stopError } : {}),
    });
    if (result.usage) recordUsage(teamId, runAgent, result.usage);
    const current = store().get<Row>('threads', thread.id);
    if (current) {
      const finishedAt = Date.now();
      onFinished(store().put('threads', { ...current, activeRun: false, lastTurnAt: finishedAt, lastTurnFailed: failed, updatedAt: finishedAt, v: Number(current.v ?? 0) + 1 }));
    }
    if (failed) emit(thread.id, { type: 'failed', messageId: runId, error: result.error, durationMs: result.durationMs });
    else emit(thread.id, { type: 'state', messageId: runId, durationMs: result.durationMs, ...(stopReason ? { stopReason } : {}) });
  }, { onTool: toolset.onTool });
  return { runId };
}

// Token usage per call, for /runtime-usage/tokens.
export function recordUsage(teamId: string, agent: { provider: string; modelId: string }, usage: NonNullable<ExecutorDone['usage']>): void {
  store().put('usage', { id: `usage-${crypto.randomUUID()}`, teamId, provider: agent.provider, modelId: agent.modelId, at: Date.now(), ...usage });
}

export function messagesOf(conversationId: string): Row[] {
  return store().list<Row>('messages').filter(row => row.conversationId === conversationId).sort((a, b) => a.createdAt - b.createdAt);
}
