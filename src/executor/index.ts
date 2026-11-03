// The local executor: a child Node process the local server forks, running the original's coding
// agent runtime (pi, @earendil-works/pi-coding-agent 1.0.0 — the version the original machine
// pins) the way the original machine daemon does (todos/machine-beautified/machine-dist.js:
// buildStepModelRuntime ~5035, createSession2 ~24942, attachStreamingSession ~5725): an
// in-memory credential store and per-step provider registration (keys never touch disk),
// extensions/context files/prompt templates off, events folded into the machine's frame shapes.
// Talks to the server over the fork IPC channel instead of the machine's HTTP/SSE protocol.
// Granted capabilities follow the machine's runStep (~25120–25188): skills materialized and handed
// to the resource loader, connections opened before the session (mcp.ts), secrets only in the
// bash spawn env; all of it is released when the step ends.
import { mkdirSync } from 'node:fs';
import { fillModelDefDefaults, type ModelProviderModelDef } from '../../packages/types/src/modelProvider';
import type { ExecutorDone, ExecutorFrame, ExecutorInbound, ExecutorOutbound, ExecutorStep, RemoteToolDef } from '../shared/executor';
import { closeMcpConnections, connectMcpServers, mcpToolDefinitions, type McpConnection } from './mcp';
import { materializeSkills, mergeSessionSkills, removeStepSkills, repoSkillDirs, sweepStepSkills } from './skills';
import { attachmentTool, prepareInput, userContent, type AttachmentScope } from './attachments';
import { compactionExtension } from './compaction';
import { runExternal } from './external';
import { isExternalRuntime } from '../../packages/core/src/runtime';

type Sdk = typeof import('@earendil-works/pi-coding-agent');
type Session = Awaited<ReturnType<Sdk['createAgentSession']>>['session'];

let sdkPromise: Promise<Sdk> | null = null;
const loadSdk = () => (sdkPromise ??= import('@earendil-works/pi-coding-agent'));
type Steer = Extract<ExecutorInbound, { type: 'steer' }>['entry'];
interface StepState { session?: Session; cancelled: boolean; entries: Map<string, Steer>; settle?: (decision: 'continue' | 'finish') => void; interruptBash?: () => void; promptSteerId?: string; preparing: AbortController; attachments?: AttachmentScope }
const running = new Map<string, StepState>();
function injectSteer(state: StepState, entry: Steer): void {
  if (state.entries.has(entry.id) || state.cancelled) return;
  state.entries.set(entry.id, entry);
  state.session?.agent.steer({ role: 'user', content: userContent(state.attachments, entry.content), timestamp: entry.createdAt, steerId: entry.id } as never);
  if (entry.interrupt) state.interruptBash?.();
}
const tasks = new Set<Promise<void>>();
const toolCalls = new Map<string, (reply: { text: string; endTurn?: boolean }) => void>();
let shuttingDown = false;

function send(message: ExecutorOutbound): void {
  if (process.connected) process.send?.(message, () => {});
}

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  // pi's abort signals its built-in bash tool, which kills the detached process group and
  // waits for the agent to become idle. Exiting the Node process alone leaves bash alive.
  const aborts: Promise<void>[] = [];
  for (const state of running.values()) {
    state.cancelled = true; state.settle?.('finish'); state.preparing.abort();
    if (state.session) aborts.push(state.session.abort());
  }
  await Promise.allSettled(aborts);
  // Also wait for sessions still preparing; their cancellation gate prevents a new prompt.
  await Promise.allSettled([...tasks]);
  process.exit(0);
}

// The machine's stepCredentialStore: OAuth credentials only (API keys are passed to
// registerProvider directly); a local build has none, so it stays empty.
function memoryCredentials() {
  const data = new Map<string, unknown>();
  return {
    async read(providerId: string) { return data.get(providerId); },
    async list() { return [...data.keys()].map(providerId => ({ providerId, type: 'oauth' })); },
    async modify(providerId: string, fn: (value: unknown) => unknown) {
      const next = await fn(data.get(providerId));
      if (next !== undefined) data.set(providerId, next);
      return data.get(providerId);
    },
    async delete(providerId: string) { data.delete(providerId); },
  };
}

// The machine's makeRemoteTools (machine-dist.js:2972): each server-registered def becomes a pi
// custom tool whose execute relays `{name, params}` to the server and returns its text. The server
// may have acted already when an abort lands; the turn ends either way, so nothing is retried
// (the machine retries only replaySafe reads after a transport failure, which IPC does not have).
function remoteTools(step: ExecutorStep) {
  return (step.remoteTools ?? []).map((def: RemoteToolDef) => ({
    name: def.name,
    label: def.label,
    description: def.description,
    parameters: def.parameters as never,
    ...(def.endsTurn ? { executionMode: 'sequential' as const } : {}),
    async execute(_toolCallId: string, params: unknown, signal?: AbortSignal) {
      const reply = await callServerTool(step.stepId, def.name, params, signal);
      return { content: [{ type: 'text' as const, text: reply.text }], details: {}, ...(reply.endTurn ? { terminate: true } : {}) };
    },
  }));
}
function callServerTool(stepId: string, name: string, params: unknown, signal?: AbortSignal): Promise<{ text: string; endTurn?: boolean }> {
  if (signal?.aborted) return Promise.reject(new Error(`${name} aborted`));
  const callId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const onAbort = () => { toolCalls.delete(callId); reject(new Error(`${name} aborted`)); };
    signal?.addEventListener('abort', onAbort, { once: true });
    toolCalls.set(callId, reply => { signal?.removeEventListener('abort', onAbort); toolCalls.delete(callId); resolve(reply); });
    send({ type: 'tool_call', stepId, callId, name, params });
  });
}

async function runStep(step: ExecutorStep): Promise<void> {
  const state: StepState = { cancelled: false, entries: new Map(), preparing: new AbortController(), attachments: step.attachments };
  running.set(step.stepId, state);
  let mcpConns: McpConnection[] = [];
  let skillsDir: string | null = null;
  const started = Date.now();
  let toolsStarted = false;
  const frame = (body: ExecutorFrame) => send({ type: 'frame', stepId: step.stepId, frame: body });
  // The checkpoint a rewind truncates this conversation's session to (restore.ts).
  const leaf = () => (step.persistent && state.session ? { sessionLeafEntryId: state.session.sessionManager.getLeafId() ?? null } : {});
  const finish = (result: Omit<ExecutorDone, 'durationMs'>) => send({ type: 'done', stepId: step.stepId, result: { ...result, retrySafe: result.retrySafe ?? (!toolsStarted && !String(result.text ?? '').trim()), ...leaf(), durationMs: Date.now() - started } });

  let settledText = '';
  let liveText = '';
  let lastStopReason: string | undefined;
  let lastError: string | undefined;
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
  const compactionUsage: NonNullable<ExecutorDone['compactionUsage']> = [];
  let summaryModel = { provider: step.agent.provider, modelId: step.agent.modelId };
  try {
    frame({ type: 'stage', stage: 'prepare', state: 'start' });
    if (isExternalRuntime(step.runtime)) {
      const result = await runExternal(step, { signal: state.preparing.signal, entries: state.entries, frame,
        callTool: (name, params) => callServerTool(step.stepId, name, params, state.preparing.signal),
        deliver: id => { if (state.entries.delete(id)) send({ type: 'steer_delivered', stepId: step.stepId, messageId: id }); },
        idle: () => new Promise(resolveIdle => { state.settle = resolveIdle; send({ type: 'idle', stepId: step.stepId }); }),
        setInterrupt: fn => { state.interruptBash = fn; },
      });
      finish(result); return;
    }
    const sdk = await loadSdk();
    const runtime = await sdk.ModelRuntime.create({ credentials: memoryCredentials() as never, modelsPath: null, allowModelNetwork: false } as never);
    for (const provider of step.providers) {
      runtime.registerProvider(provider.providerId, {
        name: provider.name,
        baseUrl: provider.baseUrl,
        api: provider.api,
        apiKey: provider.apiKey || '-',
        authHeader: provider.authHeader,
        models: provider.models.map(model => fillModelDefDefaults(model as ModelProviderModelDef)),
      } as never);
    }
    const model = runtime.getModel(step.agent.provider, step.agent.modelId);
    if (!model || !runtime.hasConfiguredAuth(step.agent.provider)) {
      finish({ text: '', error: `model_unavailable: ${step.agent.provider}/${step.agent.modelId}` });
      return;
    }
    mkdirSync(step.cwd, { recursive: true });
    mkdirSync(step.sessionDir, { recursive: true });
    sweepStepSkills(step.agentDir);
    const materialized = materializeSkills(step.skills, step.agentDir, step.stepId);
    skillsDir = materialized.dir;
    const notes = step.appendSystemPrompt;
    const settings = sdk.SettingsManager.inMemory();
    // Never resolve a selected model from pi's built-in catalog outside this team's delivery.
    const ref = step.compactionModel;
    const offered = ref && step.providers.some(provider => provider.providerId === ref.provider && provider.models.some(model => model.id === ref.modelId));
    if (ref && !offered) console.warn('[compaction] Selected summary model was removed; using the conversation model.');
    const loader = new sdk.DefaultResourceLoader({
      cwd: step.cwd,
      agentDir: step.agentDir,
      noExtensions: true,
      settingsManager: settings,
      extensionFactories: ref && offered ? [compactionExtension(sdk, ref, settings, used => { summaryModel = used; })] : [],
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      // createSession2's skillOpts: only the step's own skills plus the repository's.
      noSkills: true,
      additionalSkillPaths: repoSkillDirs(step.repoDir),
      skillsOverride: (repo: { skills: never[]; diagnostics: unknown }) => mergeSessionSkills(materialized.skills as never[], repo),
      ...(step.systemPrompt ? { systemPrompt: step.systemPrompt } : {}),
      ...(notes ? { appendSystemPromptOverride: (base: string[]) => [...base, notes] } : {}),
    } as never);
    await loader.reload();
    // A persistent conversation resumes its own session file; an ephemeral step starts clean.
    const sessionManager = step.persistent
      ? sdk.SessionManager.continueRecent(step.cwd, step.sessionDir)
      : sdk.SessionManager.inMemory(step.cwd);
    // Reuse pi's local shell backend; only the explicit interrupt flag aborts these commands.
    const commands = new Set<{ controller: AbortController; onData: (data: Buffer) => void }>();
    const baseBash = sdk.createLocalBashOperations();
    // Secret values reach only bash's child-process env (the machine's spawnHook, ~25124), never
    // the prompt, the session file or the MCP servers.
    const secretEnv = step.secretEnv && Object.keys(step.secretEnv).length ? step.secretEnv : undefined;
    const bash = sdk.createBashToolDefinition(step.cwd, {
      ...(secretEnv ? { spawnHook: context => ({ ...context, env: { ...context.env, ...secretEnv } }) } : {}),
      operations: { exec: async (command, cwd, options) => {
        const entry = { controller: new AbortController(), onData: options.onData }; commands.add(entry);
        try { return await baseBash.exec(command, cwd, { ...options, signal: options.signal ? AbortSignal.any([options.signal, entry.controller.signal]) : entry.controller.signal }); }
        finally { commands.delete(entry); }
      } },
    });
    state.interruptBash = () => { for (const command of commands) { command.onData(Buffer.from('\n[command interrupted by explicit user instruction]\n')); command.controller.abort(); } };
    const remoteNames = (step.remoteTools ?? []).map(def => def.name);
    mcpConns = step.mcpServers?.length ? await connectMcpServers(step.mcpServers, step.mcpServerCredentials ?? [], state.preparing.signal) : [];
    const mcpToolDefs = mcpConns.length && !state.cancelled ? await mcpToolDefinitions(mcpConns, [...step.tools, ...remoteNames], state.preparing.signal) : [];
    const { session } = await sdk.createAgentSession({
      cwd: step.cwd,
      agentDir: step.agentDir,
      model,
      modelRuntime: runtime,
      resourceLoader: loader,
      // Like the machine, the allowlist names the remote and MCP tools too (machine-dist.js:25174).
      tools: [...step.tools, ...remoteNames, ...mcpToolDefs.map(def => def.name), ...(step.attachments ? ['attachment'] : [])],
      customTools: [...remoteTools(step), ...mcpToolDefs, ...(step.tools.includes('bash') ? [bash] : []), ...(step.attachments ? [attachmentTool(step.attachments)] : [])] as never,
      sessionManager,
      settingsManager: settings,
      thinkingLevel: (step.agent.thinkingLevel || undefined) as never,
    });
    if (step.durableRetry) session.setAutoRetryEnabled(false);
    state.session = session;
    session.agent.steeringMode = 'all';
    for (const entry of state.entries.values()) session.agent.steer({ role: 'user', content: userContent(state.attachments, entry.content), timestamp: entry.createdAt, steerId: entry.id } as never);
    frame({ type: 'stage', stage: 'prepare', state: 'done' });
    if (state.cancelled) {
      finish({ text: '', stopReason: 'aborted', cancelled: true });
      return;
    }

    const openGap = () => {
      if (!settledText || settledText.endsWith('\n')) return;
      settledText += '\n\n';
      frame({ text: '\n\n' });
    };
    session.subscribe(event => {
      if (event.type === 'tool_execution_start') toolsStarted = true;
      if (event.type === 'message_start' && event.message.role === 'user') {
        const id = (event.message as unknown as { steerId?: string }).steerId ?? state.promptSteerId;
        state.promptSteerId = undefined;
        if (id && state.entries.delete(id)) send({ type: 'steer_delivered', stepId: step.stepId, messageId: id });
      }
      if (event.type === 'tool_execution_end') {
        const result = event.result as { terminate?: boolean; content?: { type: string; text?: string }[] } | undefined;
        // pi terminates the tool batch natively. Abort after its result is emitted to also
        // prevent later tools in the same assistant batch from running past the question.
        if (result?.terminate) void session.abort().catch(() => {});
        frame({ type: 'tool_end', toolName: event.toolName, isError: event.isError,
          detail: (result?.content ?? []).filter(part => part.type === 'text').map(part => part.text ?? '').join('\n').slice(0, 12000) });
        return;
      }
      if (event.type === 'message_end' && event.message.role === 'assistant') {
        const message = event.message as { content: { type: string; text?: string }[]; stopReason?: string; errorMessage?: string; usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; cost?: { total?: number } } };
        const text = message.content.map(part => (part.type === 'text' ? part.text ?? '' : '')).join('');
        if (!liveText && text) openGap();
        if (text !== liveText && text.startsWith(liveText)) frame({ text: text.slice(liveText.length) });
        settledText += text || liveText;
        liveText = '';
        lastStopReason = message.stopReason;
        lastError = message.errorMessage;
        const u = message.usage;
        if (u) {
          usage.inputTokens += u.input ?? 0;
          usage.outputTokens += u.output ?? 0;
          usage.cacheReadTokens += u.cacheRead ?? 0;
          usage.cacheWriteTokens += u.cacheWrite ?? 0;
          usage.costUsd += u.cost?.total ?? 0;
        }
        return;
      }
      if (event.type === 'auto_retry_start') {
        frame({ type: 'retry', attempt: event.attempt, maxAttempts: event.maxAttempts });
        return;
      }
      if (event.type === 'auto_retry_end') {
        frame({ type: 'retry', attempt: 0, maxAttempts: 0 });
        return;
      }
      if (event.type === 'compaction_start' || event.type === 'compaction_end') {
        if (event.type === 'compaction_start') summaryModel = { provider: step.agent.provider, modelId: step.agent.modelId };
        if (event.type === 'compaction_end' && event.result?.usage) {
          const u = event.result.usage;
          compactionUsage.push({ ...summaryModel, inputTokens: u.input, outputTokens: u.output, cacheReadTokens: u.cacheRead, cacheWriteTokens: u.cacheWrite, costUsd: u.cost.total });
        }
        frame({ type: 'compact', active: event.type === 'compaction_start' });
        return;
      }
      if (event.type === 'message_update') {
        const update = event.assistantMessageEvent as { type: string; delta?: string; toolCall?: { name?: string; arguments?: unknown } };
        if (update.type === 'text_delta' && update.delta) {
          if (!liveText) openGap();
          liveText += update.delta;
          frame({ text: update.delta });
        } else if (update.type === 'thinking_delta' && update.delta) {
          frame({ type: 'thinking', text: update.delta });
        } else if (update.type === 'toolcall_end') {
          frame({ type: 'tool_start', toolName: update.toolCall?.name ?? 'tool', detail: toolDetail(update.toolCall?.name ?? '', update.toolCall?.arguments) });
        }
      }
    });
    frame({ type: 'stage', stage: 'model', state: 'start' });
    const promptWith = (text: string) => { const input = prepareInput(step.attachments, text); return session.prompt(input.text, input.images.length ? { images: input.images } : undefined); };
    await promptWith(step.prompt);
    // A two-phase finish closes the race between the last model call and server acceptance.
    // The server either supplies pending messages to this same session or seals the turn.
    while (!state.cancelled && !shuttingDown) {
      const decision = await new Promise<'continue' | 'finish'>(resolve => { state.settle = resolve; send({ type: 'idle', stepId: step.stepId }); });
      state.settle = undefined;
      if (decision === 'finish' || state.cancelled) break;
      const entries = [...state.entries.values()]; if (!entries.length) continue;
      session.agent.clearSteeringQueue();
      const first = entries[0]; state.promptSteerId = first.id;
      for (const entry of entries.slice(1)) session.agent.steer({ role: 'user', content: userContent(state.attachments, entry.content), timestamp: entry.createdAt, steerId: entry.id } as never);
      await promptWith(first.content);
    }
    frame({ type: 'stage', stage: 'model', state: 'done' });
    const failed = lastStopReason === 'error' && !state.cancelled;
    finish({
      text: settledText + liveText,
      stopReason: state.cancelled ? 'aborted' : lastStopReason,
      stopError: lastError,
      ...(failed ? { error: lastError ?? 'model_error' } : {}),
      cancelled: state.cancelled,
      usage,
      compactionUsage,
    });
  } catch (error) {
    finish({ text: settledText + liveText, error: error instanceof Error ? error.message : String(error), cancelled: state.cancelled, usage, compactionUsage });
  } finally {
    try { state.session?.dispose(); } catch { /* already disposed */ }
    await closeMcpConnections(mcpConns);
    removeStepSkills(skillsDir);
    running.delete(step.stepId);
  }
}

// A one-line summary of a tool call for the stream: the machine's formatToolInput / toolDetail
// (machine-dist.js:5552–5647, src/lib/toolDetail.ts), cut at TOOL_DETAIL_MAX (machine-dist.js:554).
const DETAIL_KEYS = ['command', 'input', 'query', 'question', 'questions', 'args', 'title', 'name', 'path', 'file_path', 'url', 'message', 'prompt', 'description'];
function renderDetail(value: unknown, depth = 0): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (depth > 3 || !value || typeof value !== 'object') return '';
  if (Array.isArray(value)) {
    if (value.every(item => typeof item === 'string' || typeof item === 'number')) return value.join(' ');
    const first = renderDetail(value[0], depth + 1);
    return first && value.length > 1 ? `${first} (+${value.length - 1})` : first;
  }
  return pickDetail(value as Record<string, unknown>, depth + 1);
}
function pickDetail(record: Record<string, unknown>, depth: number): string {
  for (const key of DETAIL_KEYS) { const text = renderDetail(record[key], depth); if (text) return text; }
  for (const value of Object.values(record)) { if (typeof value === 'boolean') continue; const text = renderDetail(value, depth); if (text) return text; }
  return '';
}
function toolDetail(toolName: string, args: unknown): string {
  if (!args || typeof args !== 'object') return '';
  const record = args as Record<string, unknown>;
  const text = ['read', 'write', 'edit', 'ls'].includes(toolName) ? String(record.path ?? '')
    : toolName === 'bash' ? String(record.command ?? '')
    : toolName === 'grep' ? `"${record.pattern ?? ''}"${record.path ? ` in ${record.path}` : ''}`
    : toolName === 'find' ? String(record.path ?? record.pattern ?? '')
    : pickDetail(record, 0).replace(/\s+/g, ' ').trim();
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

process.on('message', (raw: unknown) => {
  const message = raw as ExecutorInbound;
  if (message.type === 'run' && !shuttingDown) {
    const task = runStep(message.step);
    tasks.add(task);
    void task.finally(() => tasks.delete(task));
  }
  if (message.type === 'tool_result') { toolCalls.get(message.callId)?.({ text: message.text, endTurn: message.endTurn }); return; }
  if (message.type === 'steer') { const state = running.get(message.stepId); if (state) injectSteer(state, message.entry); return; }
  if (message.type === 'settle') { running.get(message.stepId)?.settle?.(message.decision); return; }
  if (message.type === 'steer_retract') {
    const state = running.get(message.stepId); const entry = state?.entries.get(message.messageId);
    let removed = false;
    if (state && entry) {
      const queue = state.session?.agent.peekQueuedMessages() as unknown as { steerId?: string }[] | undefined;
      if (!state.session || queue?.some(m => m.steerId === entry.id)) {
        state.entries.delete(entry.id);
        if (state.session) { state.session.agent.clearSteeringQueue(); for (const m of queue ?? []) if (m.steerId !== entry.id) state.session.agent.steer(m as never); }
        removed = true;
      }
    }
    send({ type: 'steer_retracted', stepId: message.stepId, messageId: message.messageId, requestId: message.requestId, removed }); return;
  }
  if (message.type === 'cancel') {
    const state = running.get(message.stepId);
    if (!state) return;
    state.cancelled = true; state.settle?.('finish'); state.preparing.abort();
    void state.session?.abort().catch(() => undefined);
  }
});
process.on('disconnect', () => { void shutdown(); });
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => { void shutdown(); });
send({ type: 'ready' });
