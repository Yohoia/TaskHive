import { getStore } from './store';
import { deriveOnboardingStatus } from '../../packages/core/src/setup';
import { runtimeMachineFields } from './runtimes';

type Row = { id: string; [key: string]: any };
// The team's built-in runtime (Pi) catalog, as the original /api/teams/:id/models: provider
// models only. External runtime models are a machine reading (runtimeUsage), not catalog rows.
export function teamModels(teamId: string): Row[] {
  // Local policy, not recovered server logic: oldest provider first, then its model order.
  return getStore().list<Row>('providers').filter(row => row.teamId === teamId)
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id))
    .flatMap(provider => (provider.models ?? []).filter((model: Row) => model.id || model.modelId)
      .map((model: Row) => ({ ...model, provider: provider.providerId, modelId: model.id ?? model.modelId, label: model.name ?? model.label ?? model.id ?? model.modelId, runtime: 'pi' })));
}
export function executionSetupMissing(teamId: string): boolean {
  // Same inputs as deriveOnboardingStatus in the client: machines carry their runtime readings,
  // so a usable external CLI completes the runtime step through externalRuntimeSeed.
  const machines = getStore().list<Row>('machines').filter(row => row.teamId === teamId).map(row => ({ ...row, ...runtimeMachineFields(teamId) }));
  const status = deriveOnboardingStatus(machines, [], [], teamModels(teamId));
  return !status.step1Done || !status.step2Done;
}
