// Selected original Runtime IDs; the remaining Todos drivers are deliberately not advertised.
export const EXTERNAL_RUNTIMES = ['claude-code', 'codex', 'dsh', 'zcode'] as const;
export type ExternalRuntime = typeof EXTERNAL_RUNTIMES[number];
export type RuntimeId = 'pi' | ExternalRuntime;
export const RUNTIME_LABELS: Record<RuntimeId, string> = { pi: 'Pi', 'claude-code': 'Claude Code', codex: 'Codex', dsh: 'DeepSeek Harness', zcode: 'ZCode' };
export const isExternalRuntime = (value: unknown): value is ExternalRuntime => EXTERNAL_RUNTIMES.includes(value as ExternalRuntime);
export const runtimeOf = (value: { runtime?: string | null }): RuntimeId => value.runtime == null || value.runtime === 'pi' ? 'pi' : isExternalRuntime(value.runtime) ? value.runtime : (() => { throw new Error('runtime_not_supported'); })();
export interface RuntimeModel { id: string; label: string; supportedThinkingLevels: string[] }
export interface RuntimeWindow { key: string; label?: string; windowMinutes?: number; utilization: number | null; resetsAt: number | null }
export interface RuntimeReading {
  runtime: ExternalRuntime; label: string; installed: boolean; enabled: boolean; executable: string | null;
  status: 'checking' | 'ok' | 'no_limits' | 'signed_out' | 'error' | 'not_installed';
  version: string | null; checkedAt: number; models: RuntimeModel[]; error?: string;
  account?: { id?: string; email?: string; plan?: string }; windows?: RuntimeWindow[];
}
export interface RuntimeMachine {
  runtimes?: string[]; disabledRuntimes?: string[];
  runtimeUsage?: Partial<Record<ExternalRuntime, Pick<RuntimeReading, 'status' | 'models' | 'error' | 'checkedAt' | 'account' | 'windows'> & { version?: string | null }>>;
}
export function runtimeModels(machines: readonly RuntimeMachine[], runtime: ExternalRuntime): RuntimeModel[] {
  const result = new Map<string, RuntimeModel>();
  for (const machine of [...machines].sort((a, b) => (b.runtimeUsage?.[runtime]?.checkedAt ?? 0) - (a.runtimeUsage?.[runtime]?.checkedAt ?? 0))) {
    if (!machine.runtimes?.includes(runtime) || machine.disabledRuntimes?.includes(runtime)) continue;
    const reading = machine.runtimeUsage?.[runtime];
    if (!reading || !['ok', 'no_limits'].includes(reading.status)) continue;
    for (const model of reading.models) if (!result.has(model.id)) result.set(model.id, model);
  }
  return [...result.values()];
}
