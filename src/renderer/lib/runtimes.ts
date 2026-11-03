// Agent runtimes on the client, after the original's runtime helpers (types/index.ts 4879–4895
// machineOffersRuntime / machineCanRunRuntime, web entry module 724 externalRuntimeCatalog and
// module 1394 useRuntimeSwitch). The built-in runtime's models are the team catalog
// (/api/teams/:id/models); an external runtime's are what the machine's CLI reported.
import { EXTERNAL_RUNTIMES, RUNTIME_LABELS, runtimeModels, type ExternalRuntime, type RuntimeId } from '../../../packages/core/src/runtime';
import type { MachinePublic } from '../../../packages/types/src/machine';
import type { TeamModel } from './stores';
import type { TKey } from './i18n';

export { EXTERNAL_RUNTIMES, type ExternalRuntime, type RuntimeId };
export const AGENT_RUNTIMES: readonly RuntimeId[] = ['pi', ...EXTERNAL_RUNTIMES];

export const externalRuntimeOf = (actor: { runtime?: string | null } | null | undefined): ExternalRuntime | undefined =>
  actor?.runtime && (EXTERNAL_RUNTIMES as readonly string[]).includes(actor.runtime) ? actor.runtime as ExternalRuntime : undefined;
export const runtimeIdOf = (actor: { runtime?: string | null } | null | undefined): RuntimeId => externalRuntimeOf(actor) ?? 'pi';

export function runtimeLabel(t: (key: TKey) => string, runtime: string | null | undefined): string {
  if (!runtime || runtime === 'pi') return t('create_agent.runtime_pi');
  return RUNTIME_LABELS[runtime as RuntimeId] ?? runtime;
}

// The per-runtime note the original shows under the runtime row (create_agent.<runtime>_note).
const NOTE_KEYS: Record<ExternalRuntime, TKey> = {
  'claude-code': 'create_agent.claude_code_note', codex: 'create_agent.codex_note', dsh: 'create_agent.dsh_note', zcode: 'create_agent.zcode_note',
};
export const runtimeNoteKey = (runtime: ExternalRuntime): TKey => NOTE_KEYS[runtime];

export const machineOffersRuntime = (m: Pick<MachinePublic, 'runtimes' | 'disabledRuntimes'>, runtime: ExternalRuntime): boolean =>
  !!m.runtimes?.includes(runtime) && !m.disabledRuntimes?.includes(runtime);
// No probe yet, or a failed one, is no evidence of a missing sign-in: only `signed_out` is.
export const machineCanRunRuntime = (m: Pick<MachinePublic, 'runtimes' | 'disabledRuntimes' | 'runtimeUsage'>, runtime: ExternalRuntime): boolean =>
  machineOffersRuntime(m, runtime) && m.runtimeUsage?.[runtime]?.status !== 'signed_out';

// An external runtime's catalog as team-model rows, so pickers and thinkingLevelsFor treat both
// kinds alike: provider = runtime, newest probe first, deduplicated by id.
export function externalRuntimeCatalog(machines: readonly MachinePublic[] | null, runtime: ExternalRuntime): TeamModel[] {
  return runtimeModels(machines ?? [], runtime).map(model => ({
    id: model.id, modelId: model.id, label: model.label || model.id, provider: runtime, runtime, supportedThinkingLevels: model.supportedThinkingLevels,
  }));
}
// The models an agent on `runtime` can pick: the team catalog for pi, the CLI's report otherwise.
export function runtimeCatalog(runtime: RuntimeId, piModels: readonly TeamModel[] | null, machines: readonly MachinePublic[] | null): TeamModel[] {
  return runtime === 'pi' ? (piModels ?? []).filter(model => (model.runtime ?? 'pi') === 'pi') : externalRuntimeCatalog(machines, runtime);
}
// Every model on every runtime: what thinking-level lookups for any agent need.
export function allRuntimeModels(piModels: readonly TeamModel[] | null, machines: readonly MachinePublic[] | null): TeamModel[] | null {
  if (piModels === null) return null;
  return [...runtimeCatalog('pi', piModels, machines), ...EXTERNAL_RUNTIMES.flatMap(runtime => externalRuntimeCatalog(machines, runtime))];
}

export type RuntimeAvailability = 'available' | 'signed_out' | 'no_machine';
// The RuntimePicker's grey-out (web entry module ~1083): pi is always there; an external runtime
// needs a machine offering it, and it reads "not signed in" when one offers it but none can run it.
export function runtimeAvailability(machines: readonly MachinePublic[] | null, runtime: RuntimeId): RuntimeAvailability {
  if (runtime === 'pi' || machines === null) return 'available';
  if (machines.some(m => machineCanRunRuntime(m, runtime))) return 'available';
  return machines.some(m => machineOffersRuntime(m, runtime)) ? 'signed_out' : 'no_machine';
}

export interface RuntimeSwitchTarget { runtime: RuntimeId; provider: string; modelId: string; thinkingLevel: null }
// The first model on the target runtime, as useRuntimeSwitch picks it: the old model id and
// thinking level are never carried across runtimes. null = nothing to run on there.
export function runtimeSwitchTarget(runtime: RuntimeId, piModels: readonly TeamModel[] | null, machines: readonly MachinePublic[] | null): RuntimeSwitchTarget | null {
  const first = runtimeCatalog(runtime, piModels, machines)[0];
  const modelId = first?.modelId ?? first?.id;
  return first?.provider && modelId ? { runtime, provider: first.provider, modelId, thinkingLevel: null } : null;
}
