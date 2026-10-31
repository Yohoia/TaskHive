// Phase presentation, one definition for every page: the colour mapping and dot/pill classes of the
// original's phase module (web-beautified entry module 688) and the labels from its
// `phase_labels` string table.
import type { TodoPhase } from '../../../packages/types/src/todo';
import { BUSY_PHASES } from '../../../packages/types/src/todo';
import type { TKey, Translate } from './i18n';

export type PhaseColor = 'gray' | 'blue' | 'amber' | 'green' | 'red';

export function phaseColor(phase: TodoPhase): PhaseColor {
  if (phase === 'failed') return 'red';
  if (phase === 'done') return 'green';
  if (phase === 'confirm' || phase === 'review') return 'amber';
  if (BUSY_PHASES.includes(phase)) return 'blue';
  return 'gray';
}

export const PHASE_DOT: Record<PhaseColor, string> = {
  gray: 'bg-gray-400', blue: 'bg-blue-500', amber: 'bg-amber-500', green: 'bg-green-500', red: 'bg-red-500',
};

export const PHASE_PILL: Record<PhaseColor, { bg: string; text: string }> = {
  gray: { bg: 'bg-gray-100 dark:bg-gray-800', text: 'text-gray-600 dark:text-gray-400' },
  blue: { bg: 'bg-indigo-50 dark:bg-indigo-900/30', text: 'text-indigo-600 dark:text-indigo-400' },
  amber: { bg: 'bg-amber-50 dark:bg-amber-900/30', text: 'text-amber-700 dark:text-amber-400' },
  green: { bg: 'bg-green-50 dark:bg-green-900/30', text: 'text-green-700 dark:text-green-400' },
  red: { bg: 'bg-red-50 dark:bg-red-900/30', text: 'text-red-600 dark:text-red-400' },
};

export function phaseDotClass(phase: TodoPhase): string {
  return PHASE_DOT[phaseColor(phase)];
}

export function phaseLabel(t: Translate, phase: TodoPhase): string {
  return t(`phase_labels.${phase}` as TKey);
}
