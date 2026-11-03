// Original web modules 725 / 1134: setup completion and the visible step are separate.
// Machine registration is sufficient for setup; offline/capacity errors belong to execution.
export interface SetupStatus {
  step1Done: boolean;
  step2Done: boolean;
  step3Done: boolean;
  hasProject: boolean;
  canOpenWorkspace: boolean;
  isComplete: boolean;
}
export type SetupStep = 'machine' | 'runtime' | 'team' | 'project';
export type SetupSurface = 'first_run' | 'link' | 'chief_send' | 'chief_hint' | 'build_start' | 'error_toast';

// Keep this small policy module self-contained.  It is also loaded as a standalone
// browser/test module (without an import base), so importing `./runtime` here makes
// otherwise valid data-URL and renderer builds fail to resolve the relative URL.
const EXTERNAL_RUNTIMES = ['claude-code', 'codex', 'dsh', 'zcode'] as const;
type RuntimeMachine = {
  runtimes?: string[];
  disabledRuntimes?: string[];
  runtimeUsage?: Record<string, { status?: string; models?: { id?: string }[]; checkedAt?: number }>;
};
function runtimeModels(machines: readonly RuntimeMachine[], runtime: string): { id: string }[] {
  const result = new Map<string, { id: string }>();
  for (const machine of [...machines].sort((a, b) => (b.runtimeUsage?.[runtime]?.checkedAt ?? 0) - (a.runtimeUsage?.[runtime]?.checkedAt ?? 0))) {
    if (!machine.runtimes?.includes(runtime) || machine.disabledRuntimes?.includes(runtime)) continue;
    const reading = machine.runtimeUsage?.[runtime];
    if (!reading || !['ok', 'no_limits'].includes(reading.status ?? '')) continue;
    for (const model of reading.models ?? []) if (typeof model.id === 'string' && !result.has(model.id)) result.set(model.id, { id: model.id });
  }
  return [...result.values()];
}
export function externalRuntimeSeed(machines: readonly unknown[]): { runtime: string; modelId: string } | null {
  for (const runtime of EXTERNAL_RUNTIMES) { const model = runtimeModels(machines as RuntimeMachine[], runtime)[0]; if (model) return { runtime, modelId: model.id }; }
  return null;
}

export function deriveOnboardingStatus(machines: readonly unknown[], agents: readonly unknown[], projects: readonly unknown[], models: readonly unknown[]): SetupStatus {
  const step1Done = machines.length > 0;
  const step2Done = models.length > 0 || externalRuntimeSeed(machines) !== null;
  const hasProject = projects.length > 0;
  const step3Done = agents.length > 0 && hasProject;
  return { step1Done, step2Done, step3Done, hasProject, canOpenWorkspace: step1Done && step2Done && !step3Done, isComplete: step1Done && step2Done && step3Done };
}

export function activeSetupStep(status: Pick<SetupStatus, 'step1Done' | 'step2Done'>, stage: SetupStep, withMachineStep: boolean): SetupStep {
  if (withMachineStep && (!status.step1Done || stage === 'machine')) return 'machine';
  return stage !== 'machine' && status.step1Done && status.step2Done ? stage : 'runtime';
}

export function previousSetupStep(stage: SetupStep, withMachineStep: boolean): SetupStep | null {
  const steps: SetupStep[] = [...(withMachineStep ? ['machine' as const] : []), 'runtime', 'team', 'project'];
  return steps[steps.indexOf(stage) - 1] ?? null;
}

export function setupReadyFor(status: SetupStatus, surface: SetupSurface): boolean {
  return surface === 'build_start' ? status.step1Done && status.step2Done : status.isComplete;
}
