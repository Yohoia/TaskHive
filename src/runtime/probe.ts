import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { RUNTIME_LABELS, type ExternalRuntime, type RuntimeModel, type RuntimeReading, type RuntimeWindow } from '../../packages/core/src/runtime';
import { StdioRpc, runtimeExecutable, runtimeVersion } from './process';
import { claudeAuth, dshLogin, dshPatch, ownerCodexHome, ownerZcodeProviderFile, readObject, zcodeCatalogFiles, zcodeCredentials } from './homes';

export async function codexInitialize(rpc: StdioRpc): Promise<void> { await rpc.call('initialize', { clientInfo: { name: 'taskhive', title: 'TaskHive', version: '0.1.0' }, capabilities: { experimentalApi: true } }); rpc.notify('initialized'); }
export const acpInitialize = (rpc: StdioRpc) => rpc.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'taskhive', version: '0.1.0' } });
export const acpReject = (method: string, params: any) => {
  if (method === 'session/request_permission') { const option = params.options?.find((row: any) => row.kind === 'reject_once' || row.kind === 'reject_always'); return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } }; }
  throw new Error('runtime_request_not_supported');
};
export const modelIdFromAcp = (value: string): string => { try { const pair = JSON.parse(value); if (Array.isArray(pair) && pair.length === 2 && pair.every(v => typeof v === 'string')) return pair.join('/'); } catch {} return value; };
export function acpModels(options: any[]): RuntimeModel[] {
  const model = options.find(o => o.id === 'model'); const effort = options.find(o => o.category === 'thought_level');
  const flatten = (rows: any[]): any[] => rows.flatMap(row => Array.isArray(row.options) ? flatten(row.options) : [row]);
  const models = flatten(model?.options ?? []).filter(m => typeof m.value === 'string').map(m => ({ id: modelIdFromAcp(m.value), label: m.name || modelIdFromAcp(m.value), supportedThinkingLevels: (effort?.options ?? []).map((e: any) => e.value).filter((e: unknown) => typeof e === 'string') }));
  const current = modelIdFromAcp(model?.currentValue ?? ''); return [...models.filter(m => m.id === current), ...models.filter(m => m.id !== current)];
}
export async function codexConfig(rpc: StdioRpc): Promise<Record<string, any>> {
  const result = await rpc.call('config/read', { includeLayers: false }); const config = result?.config ?? {};
  // config/read includes effective builtin tables that are not valid user TOML overrides.
  // Replaying all of them can fail on an unrelated provider's default auth representation.
  const selected = config.model_provider;
  return { ...Object.fromEntries(['model_provider', 'model', 'openai_base_url', 'cli_auth_credentials_store', 'model_context_window', 'model_auto_compact_token_limit'].filter(key => config[key] != null).map(key => [key, config[key]])),
    ...(selected && selected !== 'openai' && config.model_providers?.[selected] ? { model_providers: { [selected]: config.model_providers[selected] } } : {}) };
}
type ProbeResult = Pick<RuntimeReading, 'status' | 'models' | 'windows' | 'account'>;
const percent = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
export function codexUsageWindows(response: any): RuntimeWindow[] {
  const buckets = response?.rateLimitsByLimitId ? Object.entries(response.rateLimitsByLimitId) : [['default', response?.rateLimits]];
  return buckets.flatMap(([id, raw]) => {
    const bucket = raw as any;
    return ['primary', 'secondary'].flatMap(key => { const row = bucket?.[key]; return row ? [{ key: `${id}:${key}`, label: bucket.limitName || (row.windowDurationMins ? `${row.windowDurationMins / 60}h` : key), windowMinutes: row.windowDurationMins, utilization: percent(row.usedPercent), resetsAt: typeof row.resetsAt === 'number' ? row.resetsAt * 1000 : null }] : []; });
  });
}
async function codexModels(bin: string, cwd: string, signal: AbortSignal): Promise<ProbeResult> {
  const rpc = new StdioRpc(bin, ['app-server'], { cwd, env: { CODEX_HOME: ownerCodexHome() } }); const abort = () => { void rpc.close(); }; signal.addEventListener('abort', abort, { once: true });
  try {
    await codexInitialize(rpc); const config = await codexConfig(rpc); const account = await rpc.call('account/read', {});
    const ownProvider = !!config.model_provider && config.model_provider !== 'openai' && !config.model_providers?.[config.model_provider]?.requires_openai_auth;
    if (!account?.account && !ownProvider) return { status: 'signed_out', models: [] };
    const models: RuntimeModel[] = []; let cursor: string | undefined;
    do { const result = await rpc.call('model/list', { limit: 100, ...(cursor ? { cursor } : {}) });
      for (const m of result?.data ?? []) if (!m.hidden && (typeof m.model === 'string' || typeof m.id === 'string')) models.push({ id: m.model || m.id, label: m.displayName || m.model || m.id, supportedThinkingLevels: (m.supportedReasoningEfforts ?? []).map((e: any) => typeof e === 'string' ? e : e.reasoningEffort).filter(Boolean) });
      cursor = result.nextCursor || undefined;
    } while (cursor && models.length < 500);
    // A custom provider's selected model is authoritative, as in the original driver.
    if (ownProvider && typeof config.model === 'string') return { status: 'no_limits', models: [models.find(m => m.id === config.model) ?? { id: config.model, label: config.model, supportedThinkingLevels: [] }], windows: [] };
    const info = account.account;
    const limits = info?.type === 'chatgpt' ? await rpc.call('account/rateLimits/read', {}, 8000).catch(() => null) : null;
    return { status: info?.type === 'apiKey' ? 'no_limits' : 'ok', models, account: { ...(info?.email ? { email: info.email } : {}), ...(info?.planType ? { plan: info.planType } : {}) }, windows: codexUsageWindows(limits) };
  } finally { signal.removeEventListener('abort', abort); await rpc.close(); }
}
async function claudeModels(bin: string, cwd: string, signal: AbortSignal): Promise<ProbeResult> {
  const { query } = await import('@anthropic-ai/claude-agent-sdk'); const auth = claudeAuth(); let release: () => void = () => {};
  const prompt: AsyncIterable<any> = { [Symbol.asyncIterator]: () => ({ next: () => new Promise(resolve => { release = () => resolve({ done: true, value: undefined }); }) }) };
  const q = query({ prompt, options: { cwd, pathToClaudeCodeExecutable: bin, settingSources: [], strictMcpConfig: true, maxTurns: 1, env: { ...process.env, ...auth.env }, settings: auth.settings } });
  const abort = () => { release(); q.close(); }; signal.addEventListener('abort', abort, { once: true });
  try {
    const [account, init, usage] = await Promise.all([q.accountInfo(), q.initializationResult(), q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET().catch(() => null)]);
    const signedIn = !!(account.email || account.apiKeySource || (account.tokenSource && account.tokenSource !== 'none') || (account.apiProvider && account.apiProvider !== 'firstParty'));
    const windows: RuntimeWindow[] = [];
    for (const [key, row] of Object.entries(usage?.rate_limits ?? {})) {
      if (!row || typeof row !== 'object' || Array.isArray(row) || !('utilization' in row) || key === 'extra_usage') continue;
      const reset = 'resets_at' in row && row.resets_at ? Date.parse(row.resets_at as string) : NaN;
      windows.push({ key, label: key.replaceAll('_', ' '), utilization: percent(row.utilization), resetsAt: Number.isFinite(reset) ? reset : null });
    }
    return { status: !signedIn ? 'signed_out' : usage && !usage.rate_limits_available && !usage.subscription_type ? 'no_limits' : 'ok', models: signedIn ? (init.models ?? []).map(m => ({ id: m.value, label: m.displayName || m.value, supportedThinkingLevels: [...(m.supportedEffortLevels ?? [])] })) : [], account: { ...(account.email ? { email: account.email } : {}), ...(usage?.subscription_type ? { plan: usage.subscription_type } : {}) }, windows };
  } finally { signal.removeEventListener('abort', abort); release(); q.close(); }
}
async function dshModels(bin: string, cwd: string, signal: AbortSignal): Promise<{ status: RuntimeReading['status']; models: RuntimeModel[] }> {
  const login = dshLogin(); if (!login.apiKey && !login.account && !login.custom) return { status: 'signed_out', models: [] };
  const patch = join(cwd, 'probe.patch.json'); dshPatch(patch);
  const rpc = new StdioRpc(bin, ['--profile', 'acp', '--patch', patch], { cwd, env: { ...login.env, DSH_HOME: cwd, DSH_TELEMETRY_DISABLED: '1' }, request: acpReject }); const abort = () => { void rpc.close(); }; signal.addEventListener('abort', abort, { once: true });
  try { await acpInitialize(rpc); const session = await rpc.call('session/new', { cwd, mcpServers: [] }); return { status: login.apiKey || login.custom ? 'no_limits' : 'ok', models: acpModels(session.configOptions ?? []).filter(m => m.id.startsWith('deepseek-official/') ? login.apiKey : m.id.startsWith('deepseek-account/') ? login.account : true) }; }
  finally { signal.removeEventListener('abort', abort); await rpc.close(); }
}
function zcodeModels(): { status: RuntimeReading['status']; models: RuntimeModel[] } {
  const credentials = zcodeCredentials(); const configured = readObject(ownerZcodeProviderFile()).config ?? {};
  const accounts = Object.keys(credentials).filter(k => k.startsWith('account-provider:') && k.endsWith(':identity')).map(k => k.slice(17, -9));
  const oauth = Object.keys(credentials).some(k => /^oauth:(zai|bigmodel):access_token$/.test(k));
  const personal = configured.providerConfigRules?.providerRules ?? [];
  if (!accounts.length && !oauth && !personal.some((p: any) => !!p.config?.access?.apiKey)) return { status: 'signed_out', models: [] };
  const models = new Map<string, RuntimeModel>(); const add = (provider: string, model: string, label?: string) => { if (provider && model) { const id = `${provider}/${model}`; models.set(id, { id, label: label ? `${model} (${label})` : model, supportedThinkingLevels: [] }); } };
  const selection = configured.defaultModelSelection; if (selection) add(selection.providerId, selection.modelId);
  for (const p of personal) if (p.config?.access?.apiKey) for (const model of p.config.personalModelIds ?? []) add(p.providerId, model, p.providerName);
  for (const file of zcodeCatalogFiles()) for (const p of readObject(file).config?.providerConfigRules?.providerRules ?? []) if (accounts.includes(p.providerId)) for (const model of p.config?.builtinModelIds ?? []) add(p.providerId, model, p.providerName);
  return { status: 'ok', models: [...models.values()] };
}
export async function probeRuntime(runtime: ExternalRuntime, root: string, signal: AbortSignal): Promise<RuntimeReading> {
  const executable = runtimeExecutable(runtime); const base = { runtime, label: RUNTIME_LABELS[runtime], installed: !!executable, enabled: true, executable, checkedAt: Date.now(), version: null, models: [] };
  if (!executable) return { ...base, status: 'not_installed' };
  mkdirSync(root, { recursive: true, mode: 0o700 }); const cwd = mkdtempSync(join(root, `${runtime}-probe-`));
  try {
    const version = await runtimeVersion(executable, cwd); if (signal.aborted) throw new Error('aborted');
    const result = await (runtime === 'codex' ? codexModels(executable, cwd, signal) : runtime === 'claude-code' ? claudeModels(executable, cwd, signal) : runtime === 'dsh' ? dshModels(executable, cwd, signal) : zcodeModels());
    return { ...base, ...result, version, checkedAt: Date.now(), ...(result.status !== 'signed_out' && !result.models.length ? { status: 'error' as const, error: 'runtime_catalog_empty' } : {}) };
  } catch { return { ...base, status: 'error', checkedAt: Date.now(), error: signal.aborted ? 'runtime_probe_timeout' : 'runtime_probe_failed' }; }
  finally { rmSync(cwd, { recursive: true, force: true }); }
}
