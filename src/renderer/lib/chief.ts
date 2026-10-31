// Chief settings data and the model helpers its agent card uses (web-beautified entry module 1392
// ChiefSettings; model checks from module 723/1082). Calls throw the server's error so the page
// can show it through localizeApiError.
import { api } from './api';
import type { AgentActor, Member, TeamModel } from './stores';

export interface ModelRef { provider: string; modelId: string }
export interface ChiefWatch { todoId: string; seqNum: number; title: string; phase: string; threadId: string; threadTitle?: string | null; createdAt: number }
export interface ChiefWake { id: string; threadId: string; threadTitle?: string | null; wakeAt: number; note?: string }
export interface ChiefSettings {
  id: string;
  teamId: string;
  charter: string;
  agent: { agentId: string; thinkingLevel?: string | null } | null;
  machineId: string | null;
  compactionModel: ModelRef | null;
}
export interface ChiefData { chief: ChiefSettings; agentActor: AgentActor | null; watches: ChiefWatch[]; wakes: ChiefWake[] }
export type MachineRow = import('../../../packages/types/src/machine').MachinePublic

const teamPath = (teamId: string) => `/api/teams/${encodeURIComponent(teamId)}`;

export const getChief = (teamId: string): Promise<ChiefData> => api<ChiefData>(`${teamPath(teamId)}/chief`);

export const updateChief = (teamId: string, patch: Partial<Pick<ChiefSettings, 'charter' | 'agent' | 'machineId' | 'compactionModel'>>): Promise<ChiefData> =>
  api<ChiefData>(`${teamPath(teamId)}/chief`, { method: 'PATCH', body: patch });

// Runtime/model/thinking live on the agent itself; the chief only stores which agent it runs.
export const updateAgent = (teamId: string, agentId: string, patch: Record<string, unknown>): Promise<AgentActor> =>
  api<AgentActor>(`${teamPath(teamId)}/agents/${encodeURIComponent(agentId)}`, { method: 'PATCH', body: patch });

export const getMachines = (teamId: string): Promise<MachineRow[]> =>
  api<MachineRow[]>(`${teamPath(teamId)}/machines`).catch(() => [] as MachineRow[]);

export const agentActors = (members: Member[]): AgentActor[] =>
  members.filter(member => member.memberType === 'agent' && member.actor).map(member => member.actor as unknown as AgentActor);

export function isTeamAdmin(members: Member[], userId: string | undefined): boolean {
  return !!userId && members.some(member => member.memberType === 'user' && member.actorId === userId && member.role === 'admin');
}

export const modelKey = (model: { provider?: string | null; modelId?: string | null }): string => `${model.provider}/${model.modelId}`;
const modelIdOf = (model: TeamModel): string | undefined => model.modelId ?? model.id;

export function findModel(models: TeamModel[], ref: { provider?: string | null; modelId?: string | null } | null): TeamModel | undefined {
  return ref ? models.find(model => model.provider === ref.provider && modelIdOf(model) === ref.modelId) : undefined;
}

// The original's formatTokens: 950 → "950", 12_300 → "12.3k", 1_000_000 → "1M".
export function formatTokens(count: number): string {
  if (count < 1000) return String(Math.round(count));
  const scaled = count < 1e6 ? count / 1000 : count / 1e6;
  const rounded = Math.round(scaled * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}${count < 1e6 ? 'k' : 'M'}`;
}

export function modelOption(model: TeamModel): { value: string; label: string; hint?: string } {
  return {
    value: `${model.provider}/${modelIdOf(model)}`,
    label: model.label ?? model.name ?? modelIdOf(model) ?? '',
    hint: model.contextWindow ? `${model.provider} · ${formatTokens(model.contextWindow)}` : model.provider,
  };
}

// The agent's model is gone from the team catalog (only judged once the catalog has entries).
export function isModelUnavailable(models: TeamModel[], agent: AgentActor | null): boolean {
  return !!agent && models.length > 0 && !findModel(models, agent);
}

export function isModelRetired(models: TeamModel[], agent: AgentActor | null): boolean {
  return isModelUnavailable(models, agent) && models.some(model => model.provider === agent?.provider);
}

// "…-7b", "a3b", "32b": parameter counts of 32B or less count as small for orchestration.
export function isSmallModel(modelId: string | null | undefined): boolean {
  const sizes = [...(modelId ?? '').matchAll(/(?:^|[^a-z0-9.])a?(\d+(?:\.\d+)?)b(?![a-z0-9])/gi)].map(match => Number(match[1]));
  return sizes.length > 0 && Math.max(...sizes) <= 32;
}
