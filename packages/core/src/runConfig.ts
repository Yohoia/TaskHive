// Original AgentRunPreset / agentWithPreset and assignment semantics (types/index.ts
// 367–399, web entry module 723). A preset changes how the same agent runs.
import type { AgentAssignment, AgentPhase, AgentSelection } from '../../types/src/todo';
export interface AgentRunPreset { id: string; runtime?: string; provider: string; modelId: string; thinkingLevel?: string | null }
export const MAX_AGENT_RUN_PRESETS = 8;
export interface RunConfig { runtime?: string | null; provider?: string | null; modelId?: string | null; thinkingLevel?: string | null; runPresets?: AgentRunPreset[] }
export function agentWithPreset<T extends RunConfig>(agent: T, presetId?: string | null): T {
  const preset = presetId ? agent.runPresets?.find(row => row.id === presetId) : undefined;
  return preset ? { ...agent, runtime: preset.runtime ?? 'pi', provider: preset.provider, modelId: preset.modelId, thinkingLevel: preset.thinkingLevel ?? null } : agent;
}
export function composeAssignment(current: AgentAssignment | null | undefined, buildId: string | null, planId: string | null): AgentAssignment | null {
  if (!buildId) return null;
  const selection = (previous: AgentSelection | undefined, agentId: string): AgentSelection => previous?.agentId === agentId ? { ...previous } : { agentId };
  const build = selection(current?.build, buildId);
  const plan = planId ? selection(current?.plan, planId) : undefined;
  const distinct = plan && (plan.agentId !== build.agentId || (plan.presetId ?? null) !== (build.presetId ?? null) || (plan.thinkingLevel ?? null) !== (build.thinkingLevel ?? null));
  return { build, ...(distinct ? { plan } : {}) };
}
export function withSlotConfig(assignment: AgentAssignment, phase: AgentPhase, patch: Pick<AgentSelection, 'presetId' | 'thinkingLevel'>): AgentAssignment {
  const current = assignment[phase] ?? assignment.build;
  const selection = { ...current, ...patch };
  if (phase === 'plan' && selection.agentId === assignment.build.agentId && (selection.presetId ?? null) === (assignment.build.presetId ?? null) && (selection.thinkingLevel ?? null) === (assignment.build.thinkingLevel ?? null)) {
    const { plan, ...rest } = assignment; return rest;
  }
  return { ...assignment, [phase]: selection };
}
