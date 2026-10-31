// Thinking levels, as the original's assignment module (web-beautified entry module 723):
// the levels an agent may pick are the ones its model declares (supportedThinkingLevels from the
// team model catalog); a stored level outside that set clamps to the nearest supported one, and
// an empty value means "use the model default" (sent as null).
import type { TeamModel } from './stores';

export const THINKING_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

// null while the catalog is still loading; [] when the model is unknown or declares nothing.
export function thinkingLevelsFor(models: TeamModel[] | null, agent: { provider?: string | null; modelId?: string | null } | null): string[] | null {
  if (!agent?.provider || !agent.modelId) return [];
  if (!models) return null;
  const model = models.find(row => row.provider === agent.provider && (row.modelId ?? row.id) === agent.modelId);
  return model?.supportedThinkingLevels ?? [];
}

export function clampThinkingLevel(level: string, levels: string[]): string {
  if (levels.includes(level)) return level;
  const index = THINKING_ORDER.indexOf(level);
  if (index === -1) return levels[0] ?? 'off';
  for (let i = index; i < THINKING_ORDER.length; i++) if (levels.includes(THINKING_ORDER[i])) return THINKING_ORDER[i];
  for (let i = index - 1; i >= 0; i--) if (levels.includes(THINKING_ORDER[i])) return THINKING_ORDER[i];
  return levels[0] ?? 'off';
}

// The value a picker shows for a stored level: "" (default) when unset or the model has no
// levels, the clamped level otherwise; while levels are unknown (null) the stored value stands.
export function resolveThinkingLevel(stored: string | null | undefined, levels: string[] | null): string {
  if (!stored) return '';
  if (levels === null) return stored;
  return levels.length === 0 ? '' : clampThinkingLevel(stored, levels);
}

// The original hides the picker when a model offers fewer than two levels.
export const showThinkingPicker = (levels: string[] | null): boolean => !!levels && levels.length >= 2;
