// Schedules: the API calls and the recurrence helpers of the original's schedule module
// (web-beautified entry module 731: summary, next-run label, date options, draft ⇄ preset).
// Creating or editing goes to the server as-is; the local server answers 501
// schedule_runner_not_connected, which the caller shows.
import { api } from './api';
import type { Todo } from '../../../packages/types/src/todo';
import type { Translate } from './i18n';

export const SCHEDULE_KINDS = ['hourly', 'daily', 'weekly', 'once'] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];
export type ScheduleOutcome = 'started' | 'skipped_busy' | 'skipped_quota' | 'skipped_no_agent' | 'skipped_offline' | 'failed';

export interface Schedule {
  id: string;
  teamId: string;
  todoId: string;
  projectId?: string;
  kind: ScheduleKind;
  minute?: number;
  hour?: number;
  weekday?: number;
  at?: number;
  tz: string;
  machineId?: string | null;
  agent?: { agentId: string; thinkingLevel?: string | null } | null;
  nextRunAt?: number | null;
  lastFiredAt?: number | null;
  lastOutcome?: ScheduleOutcome | null;
  todo: (Todo & { projectName?: string }) | null;
}

export interface ScheduleDraft { kind: ScheduleKind; minute: number; hour: number; weekday: number; date: string }

export const fetchSchedules = (teamId: string): Promise<Schedule[]> => api<Schedule[]>(`/api/schedules?team=${encodeURIComponent(teamId)}`);
export const createSchedule = (body: Record<string, unknown>): Promise<Schedule> => api<Schedule>('/api/schedules', { method: 'POST', body });
export const updateSchedule = (id: string, body: Record<string, unknown>): Promise<Schedule> =>
  api<Schedule>(`/api/schedules/${encodeURIComponent(id)}`, { method: 'PATCH', body });
export const deleteSchedule = (id: string): Promise<void> => api<void>(`/api/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const fetchProjectTodos = (projectId: string): Promise<Todo[]> => api<Todo[]>(`/api/projects/${encodeURIComponent(projectId)}/todos`);

export const pad2 = (value: number): string => String(value).padStart(2, '0');

// 0 = Sunday, rendered in the locale (2023-01-01 was a Sunday).
export function weekdayName(weekday: number, locale: string, style: 'long' | 'short' | 'narrow' = 'long'): string {
  return new Intl.DateTimeFormat(locale, { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + weekday)));
}

export const localDateValue = (date: Date): string => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

export function scheduleSummary(schedule: Pick<Schedule, 'kind' | 'minute' | 'hour' | 'weekday' | 'at'>, t: Translate, locale: string): string {
  const time = `${pad2(schedule.hour ?? 0)}:${pad2(schedule.minute ?? 0)}`;
  switch (schedule.kind) {
    case 'hourly': return t('schedule.summary_hourly', { minute: pad2(schedule.minute ?? 0) });
    case 'daily': return t('schedule.summary_daily', { time });
    case 'weekly': return t('schedule.summary_weekly', { weekday: weekdayName(schedule.weekday ?? 0, locale), time });
    case 'once':
      return t('schedule.summary_once', {
        time: new Date(schedule.at ?? 0).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      });
  }
}

// "Today 09:00" / "Tomorrow 09:00" / "Mar 3 09:00".
export function nextRunLabel(ts: number, t: Translate, locale: string, now = new Date()): string {
  const at = new Date(ts);
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diff = Math.round((day(at) - day(now)) / 86_400_000);
  if (diff === 0) return `${t('schedule.date_today')} ${time}`;
  if (diff === 1) return `${t('schedule.date_tomorrow')} ${time}`;
  return `${at.toLocaleDateString(locale, { month: 'short', day: 'numeric' })} ${time}`;
}

// The next 30 days; a stored date outside that window stays selectable at the top.
export function scheduleDateOptions(value: string, t: Translate, locale: string, now: Date): { value: string; label: string }[] {
  const options = Array.from({ length: 30 }, (_, offset) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const label = offset === 0 ? t('schedule.date_today')
      : offset === 1 ? t('schedule.date_tomorrow')
      : date.toLocaleDateString(locale, { month: 'short', day: 'numeric', weekday: 'short' });
    return { value: localDateValue(date), label };
  });
  if (!options.some(option => option.value === value)) options.unshift({ value, label: value });
  return options;
}

export const defaultDraft = (): ScheduleDraft => ({ kind: 'daily', minute: 0, hour: 9, weekday: 1, date: localDateValue(new Date()) });

export function draftFromSchedule(schedule: Schedule): ScheduleDraft {
  const base = defaultDraft();
  if (schedule.kind === 'once' && schedule.at !== undefined) {
    const at = new Date(schedule.at);
    return { ...base, kind: 'once', minute: at.getMinutes(), hour: at.getHours(), date: localDateValue(at) };
  }
  return { ...base, kind: schedule.kind, minute: schedule.minute ?? base.minute, hour: schedule.hour ?? base.hour, weekday: schedule.weekday ?? base.weekday };
}

export function presetFromDraft(draft: ScheduleDraft): Record<string, unknown> {
  if (draft.kind === 'once') {
    const [year, month, day] = draft.date.split('-').map(Number);
    return { kind: 'once', at: new Date(year, month - 1, day, draft.hour, draft.minute).getTime() };
  }
  if (draft.kind === 'hourly') return { kind: 'hourly', minute: draft.minute };
  if (draft.kind === 'daily') return { kind: 'daily', minute: draft.minute, hour: draft.hour };
  return { kind: 'weekly', minute: draft.minute, hour: draft.hour, weekday: draft.weekday };
}

const MINUTES = [0, 15, 30, 45];
export const minuteChoices = (minute: number): number[] => (MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort((a, b) => a - b));
