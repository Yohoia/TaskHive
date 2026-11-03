export { activeSetupStep, deriveOnboardingStatus, externalRuntimeSeed, previousSetupStep, setupReadyFor } from '../../../packages/core/src/setup';
export type { SetupStatus, SetupStep, SetupSurface } from '../../../packages/core/src/setup';
import type { SetupSurface } from '../../../packages/core/src/setup';

export class SetupRequiredError extends Error {
  constructor() { super('setup_required'); this.name = 'SetupRequiredError'; }
}

// The non-React execution clients use the same gate as the setup context.
type SetupGate = (surface: SetupSurface, teamId?: string) => Promise<boolean>;
let gate: SetupGate | null = null;
export function registerSetupGate(next: SetupGate): () => void {
  gate = next;
  return () => { if (gate === next) gate = null; };
}
export async function ensureSetupReady(surface: SetupSurface, teamId?: string): Promise<void> {
  if (gate && !await gate(surface, teamId)) throw new SetupRequiredError();
}
