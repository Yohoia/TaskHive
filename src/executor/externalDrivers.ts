import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { type ExternalRuntime } from '../../packages/core/src/runtime';
import type { ExecutorDone, ExecutorFrame, ExecutorStep } from '../shared/executor';
import { StdioRpc, killProcess } from '../runtime/process';
import { acpInitialize, acpReject, codexConfig, codexInitialize } from '../runtime/probe';
import { claudeAuth, codexHome, dshLogin, dshPatch, ownerCodexHome, ownerZcodeBase, privateFile, readObject, zcodeCredentialSecret, zcodeProviderConfig } from '../runtime/homes';
import { checkpointNative, nativeSession, type NativeSession } from '../runtime/nativeSession';

type BridgeConfig = { command: string; args: string[]; env: Record<string, string> };
export interface ExternalTurnContext {
  step: ExecutorStep; runtime: ExternalRuntime; bin: string; signal: AbortSignal; bridge: BridgeConfig;
  text: string; images: { type: 'image'; data: string; mimeType: string }[];
  frame: (frame: ExecutorFrame) => void; opened: () => void;
  setInterrupt: (fn: (() => void) | undefined) => void;
}
export interface ExternalTurnResult { error?: string; usage?: ExecutorDone['usage']; leaf?: string }
const zero = () => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 });
const readOnly = (step: ExecutorStep) => !step.tools.some(t => ['bash', 'write', 'edit'].includes(t));
const notes = (step: ExecutorStep) => [step.systemPrompt, step.appendSystemPrompt, 'Use the TaskHive MCP tools for platform operations. Ask the user through ask_user; platform confirmation tools must stop at their human gate.'].filter(Boolean).join('\n\n');

async function codexTurn(ctx: ExternalTurnContext): Promise<ExternalTurnResult> {
  const { step, bin, frame } = ctx; const home = codexHome(step.sessionDir);
  // Read only the user's model routing; the app-owned home has no user MCP/hooks/skills config.
  const owner = new StdioRpc(bin, ['app-server'], { cwd: step.cwd, env: { CODEX_HOME: ownerCodexHome() } });
  let provider: Record<string, any>;
  try { await codexInitialize(owner); provider = await codexConfig(owner); } finally { await owner.close(); }
  if (ctx.signal.aborted) throw new Error('runtime_cancelled');
  const rpc = new StdioRpc(bin, ['app-server'], { cwd: step.cwd, env: { CODEX_HOME: home, ...step.secretEnv }, request: (method) => {
    if (method.endsWith('/requestApproval')) return { decision: 'decline' };
    if (method === 'item/tool/requestUserInput') return { answers: {} };
    throw new Error('runtime_request_not_supported');
  } });
  let turnId: string | null = null; let threadId: string | null = null; let leaf: string | undefined;
  let usage = zero(); const textItems = new Set<string>();
  rpc.onNotification(message => {
    const p = message.params ?? {}; if (p.threadId && threadId && p.threadId !== threadId) return;
    if (message.method === 'item/agentMessage/delta') { textItems.add(p.itemId); frame({ text: String(p.delta ?? '') }); }
    if (message.method === 'item/reasoning/textDelta' || message.method === 'item/reasoning/summaryTextDelta') frame({ type: 'thinking', text: String(p.delta ?? '') });
    if (message.method === 'item/completed' && p.item?.type === 'agentMessage' && !textItems.has(p.item.id)) { textItems.add(p.item.id); frame({ text: String(p.item.text ?? '') }); }
    if (message.method === 'item/started' && ['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch'].includes(p.item?.type)) frame({ type: 'tool_start', toolName: p.item.type === 'mcpToolCall' ? `${p.item.server}/${p.item.tool}` : p.item.type, detail: String(p.item.command ?? p.item.changes?.[0]?.path ?? '').slice(0, 300) });
    if (message.method === 'thread/tokenUsage/updated') {
      const u = p.tokenUsage?.last ?? p.tokenUsage?.total; if (u) usage = { inputTokens: Math.max(0, (u.inputTokens ?? 0) - (u.cachedInputTokens ?? 0)), outputTokens: u.outputTokens ?? 0, cacheReadTokens: u.cachedInputTokens ?? 0, cacheWriteTokens: u.cacheWriteInputTokens ?? 0, costUsd: 0 };
    }
  });
  const interrupt = () => { if (threadId && turnId) void rpc.call('turn/interrupt', { threadId, turnId }).catch(() => {}); };
  const abort = () => { interrupt(); void rpc.close(); }; ctx.signal.addEventListener('abort', abort, { once: true }); ctx.setInterrupt(interrupt);
  try {
    await codexInitialize(rpc);
    const options = { cwd: step.cwd, model: step.agent.modelId, approvalPolicy: 'never', sandbox: readOnly(step) ? 'read-only' : 'workspace-write', developerInstructions: notes(step),
      config: { ...provider, mcp_servers: { taskhive: ctx.bridge }, projects: { [step.cwd]: { trust_level: 'trusted' } } } };
    const known = step.persistent ? nativeSession(step.sessionDir) : null;
    const result = known ? await rpc.call('thread/resume', { threadId: known.id, excludeTurns: true, ...options }) : await rpc.call('thread/start', { ...options, ephemeral: !step.persistent });
    threadId = result.thread.id; ctx.opened();
    const completed = rpc.waitFor<any>(message => message.method === 'turn/completed' && (!message.params?.threadId || message.params.threadId === threadId) ? message.params.turn : undefined);
    // Attach a rejection observer immediately; cancellation may close the process before start.
    completed.catch(() => {});
    const started = await rpc.call('turn/start', { threadId, input: [...ctx.images.map(i => ({ type: 'image', url: `data:${i.mimeType};base64,${i.data}` })), { type: 'text', text: ctx.text }], ...(step.agent.thinkingLevel ? { effort: step.agent.thinkingLevel } : {}) });
    turnId = started.turn.id; const turn = await completed; leaf = turn.id;
    return { leaf, usage, ...((turn.status === 'failed' || turn.error) ? { error: turn.error?.message ?? 'runtime_turn_failed' } : {}) };
  } finally {
    ctx.signal.removeEventListener('abort', abort); ctx.setInterrupt(undefined); await rpc.close();
    if (threadId && (leaf || turnId) && step.persistent) checkpointNative(step.sessionDir, 'codex', { id: threadId, leaf: leaf ?? turnId! });
  }
}

async function claudeTurn(ctx: ExternalTurnContext): Promise<ExternalTurnResult> {
  const { step } = ctx; const { query } = await import('@anthropic-ai/claude-agent-sdk'); const auth = claudeAuth();
  const known = step.persistent ? nativeSession(step.sessionDir) : null;
  const sessionId = known?.id ?? crypto.randomUUID(); let leaf: string | undefined; let streamed = false; const usage = zero(); let error: string | undefined;
  const names: Record<string, string> = { read: 'Read', grep: 'Grep', find: 'Glob', ls: 'Glob', write: 'Write', edit: 'Edit', bash: 'Bash' };
  const nativeTools = [...new Set(step.tools.map(t => names[t]).filter(Boolean))];
  async function* prompt(): AsyncGenerator<any> { yield { type: 'user', session_id: sessionId, parent_tool_use_id: null, message: { role: 'user', content: [...ctx.images.map(i => ({ type: 'image', source: { type: 'base64', data: i.data, media_type: i.mimeType } })), { type: 'text', text: ctx.text }] } }; }
  const q = query({ prompt: prompt(), options: {
    cwd: step.cwd, pathToClaudeCodeExecutable: ctx.bin, model: step.agent.modelId,
    ...(known ? { resume: known.id, ...(known.resumeAt ? { resumeSessionAt: known.resumeAt } : {}) } : { sessionId }),
    env: { ...process.env, ...auth.env, ...step.secretEnv, CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' },
    settings: auth.settings, settingSources: step.repoDir ? ['project'] : [], strictMcpConfig: true,
    mcpServers: { taskhive: { type: 'stdio', ...ctx.bridge } }, tools: nativeTools,
    permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: notes(step) }, includePartialMessages: true,
    ...(step.agent.thinkingLevel ? { effort: step.agent.thinkingLevel as never } : {}),
  } });
  const abort = () => q.close(); const interrupt = () => { void q.interrupt().catch(() => {}); }; ctx.signal.addEventListener('abort', abort, { once: true }); ctx.setInterrupt(interrupt);
  try {
    for await (const raw of q) {
      const message = raw as any;
      if (message.type === 'system' && message.subtype === 'init') ctx.opened();
      if (message.type === 'stream_event' && !message.parent_tool_use_id) {
        const event = message.event;
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') { streamed = true; ctx.frame({ text: event.delta.text }); }
        if (event.type === 'content_block_delta' && event.delta.type === 'thinking_delta') ctx.frame({ type: 'thinking', text: event.delta.thinking });
        if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') ctx.frame({ type: 'tool_start', toolName: event.content_block.name, detail: '' });
      }
      if (message.type === 'assistant' && !message.parent_tool_use_id) {
        ctx.opened(); leaf = message.uuid;
        if (!streamed) for (const part of message.message?.content ?? []) if (part.type === 'text') ctx.frame({ text: part.text });
        streamed = false;
      }
      if (message.type === 'result') {
        const u = message.usage ?? {}; Object.assign(usage, { inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, cacheReadTokens: u.cache_read_input_tokens ?? 0, cacheWriteTokens: u.cache_creation_input_tokens ?? 0, costUsd: message.total_cost_usd ?? 0 });
        if (message.is_error || message.subtype !== 'success') error = message.errors?.join('; ') || message.result || 'runtime_turn_failed';
      }
    }
    return { leaf, usage, error };
  } finally { ctx.signal.removeEventListener('abort', abort); ctx.setInterrupt(undefined); q.close(); if (leaf && step.persistent) checkpointNative(step.sessionDir, 'claude-code', { id: sessionId, leaf }); }
}

async function dshTurn(ctx: ExternalTurnContext): Promise<ExternalTurnResult> {
  const { step } = ctx; const home = join(step.sessionDir, 'native'); mkdirSync(home, { recursive: true, mode: 0o700 });
  const patch = join(step.sessionDir, 'turn.patch.json'); dshPatch(patch, notes(step));
  const rpc = new StdioRpc(ctx.bin, ['--profile', 'acp', '--patch', patch], { cwd: step.cwd, env: { ...dshLogin().env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', DSH_PERMISSION_MODE: readOnly(step) ? 'read-only' : 'danger-full-access', ...step.secretEnv }, request: acpReject });
  let id: string | undefined; let leaf: string | undefined;
  rpc.onNotification(message => { if (message.method !== 'session/update' || id && message.params?.sessionId !== id) return; const update = message.params?.update ?? {}; if (update._meta?.parentToolCallId) return;
    if (update.sessionUpdate === 'agent_message_chunk') ctx.frame({ text: String(update.content?.text ?? '') });
    if (update.sessionUpdate === 'agent_thought_chunk') ctx.frame({ type: 'thinking', text: String(update.content?.text ?? '') });
    if (update.sessionUpdate === 'tool_call') ctx.frame({ type: 'tool_start', toolName: String(update.title ?? 'tool'), detail: String(update.rawInput?.command ?? update.rawInput?.path ?? '').slice(0, 300) });
  });
  const interrupt = () => { if (id) rpc.notify('session/cancel', { sessionId: id }); }; const abort = () => { interrupt(); void rpc.close(); }; ctx.signal.addEventListener('abort', abort, { once: true }); ctx.setInterrupt(interrupt);
  try {
    await acpInitialize(rpc); const known = step.persistent ? nativeSession(step.sessionDir) : null;
    const mcpServers = [{ name: 'taskhive', command: ctx.bridge.command, args: ctx.bridge.args, env: Object.entries(ctx.bridge.env).map(([name, value]) => ({ name, value })) }];
    const opened = known ? await rpc.call('session/resume', { sessionId: known.id, cwd: step.cwd, mcpServers }) : await rpc.call('session/new', { cwd: step.cwd, mcpServers });
    id = opened.sessionId ?? known?.id; if (!id) throw new Error('runtime_session_missing'); ctx.opened();
    const slash = step.agent.modelId.indexOf('/'); const modelValue = slash > 0 ? JSON.stringify([step.agent.modelId.slice(0, slash), step.agent.modelId.slice(slash + 1)]) : step.agent.modelId;
    if ((opened.configOptions ?? []).find((o: any) => o.id === 'model')?.currentValue !== modelValue) await rpc.call('session/set_config_option', { sessionId: id, configId: 'model', value: modelValue });
    const effort = opened.configOptions?.find((o: any) => o.category === 'thought_level'); if (step.agent.thinkingLevel && effort) await rpc.call('session/set_config_option', { sessionId: id, configId: effort.id, value: step.agent.thinkingLevel });
    leaf = crypto.randomUUID(); const response = await rpc.call('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: ctx.text }] }, 0);
    return { leaf, ...(response.stopReason === 'max_tokens' ? { error: 'runtime_context_limit' } : {}) };
  } finally { ctx.signal.removeEventListener('abort', abort); ctx.setInterrupt(undefined); await rpc.close(); if (id && leaf && step.persistent) checkpointNative(step.sessionDir, 'dsh', { id, leaf, readOnly: readOnly(step) }); }
}

async function zcodeTurn(ctx: ExternalTurnContext): Promise<ExternalTurnResult> {
  const { step } = ctx; const turnDir = join(step.sessionDir, 'turns', step.stepId); mkdirSync(turnDir, { recursive: true, mode: 0o700 });
  privateFile(join(turnDir, '.zcode/AGENTS.md'), notes(step), true);
  privateFile(join(turnDir, '.zcode/cli/config.json'), { features: { mcp: true, memory: false }, memory: { use: false }, hooks: { enabled: false }, mcp: { servers: { taskhive: { type: 'stdio', ...ctx.bridge, enabled: true } } } });
  const providerFile = join(turnDir, 'provider_config.json'); privateFile(providerFile, zcodeProviderConfig(step.agent.modelId));
  const known = step.persistent ? nativeSession(step.sessionDir) : null;
  const args = [`--prompt=${ctx.text}`, `--cwd=${step.cwd}`, '--mode=yolo', '--output-format=stream-json', '--no-color', `--disallowed-tools=${['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'CronCreate', 'CronUpdate', 'CronDelete', 'CronList', ...(readOnly(step) ? ['Bash', 'Write', 'Edit', 'ApplyPatch'] : [])].join(',')}`, ...(known ? [`--resume=${known.id}`] : [])];
  const child = spawn(ctx.bin, args, { cwd: step.cwd, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...step.secretEnv, HOME: turnDir, USERPROFILE: turnDir, ZCODE_DATA_BASE_DIR: ownerZcodeBase(), ZCODE_CREDENTIAL_SECRET: zcodeCredentialSecret(), ZCODE_SESSION_DB_PATH: join(step.sessionDir, 'db.sqlite'), ZCODE_PERSONAL_PROVIDER_CONFIG_FILE: providerFile } });
  child.stdin.end(); child.stderr.resume(); let id: string | undefined; let error: string | undefined; let sawResult = false; let streamed = false; let usage: ExecutorDone['usage'];
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => { let e; try { e = JSON.parse(line); } catch { return; } const p = e.payload ?? {};
    if (!id && typeof e.sessionId === 'string') { id = e.sessionId; ctx.opened(); }
    if (id && e.sessionId && e.sessionId !== id) return;
    if (e.type === 'model.streaming' && p.kind === 'text_delta') { streamed = true; ctx.frame({ text: String(p.delta ?? '') }); }
    if (e.type === 'model.streaming' && p.kind === 'reasoning_delta') ctx.frame({ type: 'thinking', text: String(p.delta ?? '') });
    if (e.type === 'tool.updated' && p.kind === 'started') ctx.frame({ type: 'tool_start', toolName: p.toolName ?? 'tool', detail: String(p.input?.command ?? p.input?.path ?? '').slice(0, 300) });
    if (e.type === 'turn.failed') error = p.error?.message ?? 'runtime_turn_failed';
    if (e.type === 'turn.completed') { if (!streamed && p.response) ctx.frame({ text: p.response }); if (p.resultType && p.resultType !== 'success') error = `runtime_turn_${p.resultType}`; if (p.usage) usage = { inputTokens: p.usage.inputTokens ?? 0, outputTokens: p.usage.outputTokens ?? 0, cacheReadTokens: p.usage.cacheReadTokens ?? 0, cacheWriteTokens: p.usage.cacheWriteTokens ?? 0, costUsd: p.usage.costUsd ?? 0 }; }
    if (e.type === 'result') { sawResult = true; if (e.isError || e.success === false) error = e.error?.message || e.error || 'runtime_turn_failed'; }
  });
  const stop = () => killProcess(child); ctx.signal.addEventListener('abort', stop, { once: true }); ctx.setInterrupt(stop);
  const deadline = setTimeout(() => { if (!id) { error = 'runtime_start_timeout'; killProcess(child, 'SIGKILL'); } }, 90000);
  try {
    const code = await new Promise<number | null>((resolveExit, reject) => { child.once('error', reject); child.once('exit', resolveExit); });
    if (!sawResult && code !== 0) error ??= 'runtime_process_exited';
    if (!id) error ??= 'runtime_session_missing';
    const leaf = crypto.randomUUID(); if (id && step.persistent) checkpointNative(step.sessionDir, 'zcode', { id, leaf });
    return { leaf: id ? leaf : undefined, usage, error };
  } finally { clearTimeout(deadline); ctx.signal.removeEventListener('abort', stop); ctx.setInterrupt(undefined); killProcess(child, 'SIGKILL'); }
}
export const externalDrivers: Record<ExternalRuntime, (ctx: ExternalTurnContext) => Promise<ExternalTurnResult>> = { codex: codexTurn, 'claude-code': claudeTurn, dsh: dshTurn, zcode: zcodeTurn };
