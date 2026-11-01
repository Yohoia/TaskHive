// Narrow recovery of the todo schedule domain from the evidence barrel `index.ts` (unimportable).
// Line references point at that file. The team cap comes from the product docs (web-remote
// llms-full.txt "Schedules › Who can manage rules"; changelog "Schedule limit lowered from 50 to 10").
import type { AgentSelection, TodoPhase } from './todo'

// index.ts:1768–1769
export const TODO_SCHEDULE_KINDS = ['hourly', 'daily', 'weekly', 'once'] as const
export type TodoScheduleKind = (typeof TODO_SCHEDULE_KINDS)[number]

// index.ts:1771–1776. 'skipped_busy' = a closed todo (a schedule never revives it) or a phase race
// at trigger time; an unfinished build never skips a cycle, it is taken over (index.ts:1432).
// 'skipped_offline' = no machine could take the step (automatic selection only).
export type TodoScheduleOutcome = 'started' | 'skipped_busy' | 'skipped_quota' | 'skipped_no_agent' | 'skipped_offline' | 'failed'

// index.ts:1778–1794. weekday follows Date#getDay(): 0 = Sunday. The wall-clock fields drive the
// recurring kinds; a 'once' rule carries only its absolute instant.
export interface TodoSchedulePreset {
  kind: TodoScheduleKind
  minute?: number
  hour?: number
  weekday?: number
  at?: number
  tz: string
  machineId?: string | null
  agent?: AgentSelection | null
}

// index.ts:1796–1815 (tds_todo_schedules). A 'once' rule is deleted the moment its run starts and
// retries every sweep tick until then. nextRunAt/lastFiredAt/lastOutcome are server-maintained;
// lastFiredAt stamps every claimed cycle, not just starts. `todo` is response-only.
export interface TodoSchedule extends TodoSchedulePreset {
  id: string
  teamId: string
  projectId: string
  todoId: string
  nextRunAt: number
  lastFiredAt?: number
  lastOutcome?: TodoScheduleOutcome
  createdBy: string
  createdAt: number
  updatedAt: number
  todo?: { seqNum: number; title: string; phase: TodoPhase; projectName?: string; ownerId: string } | null
}

// llms-full.txt "A team holds at most 10 schedule rules".
export const MAX_SCHEDULES_PER_TEAM = 10
