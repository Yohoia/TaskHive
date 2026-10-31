// Narrow recovery of the todo domain from the evidence barrel `index.ts` (which stays
// unimportable — it references unrecovered files). Line references below point at that file.
// Consumed by packages/core/src/progress.ts, todoList.ts and the renderer.

// index.ts:1312–1329
export const TODO_PHASES = [
  "todo",
  "queued",
  "planning",
  "confirm",
  "plan_reviewing",
  "building",
  "review",
  "implement_reviewing",
  "done",
  "failed",
  "closed",
] as const
export type TodoPhase = (typeof TODO_PHASES)[number]

// index.ts:1381
export const BUSY_PHASES: TodoPhase[] = ["planning", "building", "plan_reviewing", "implement_reviewing"]

// index.ts:1451
export const isAwaitingUser = (p: TodoPhase): boolean => p === "confirm" || p === "review"

// index.ts:1388–1390
export const isReviewingPhase = (p: TodoPhase): boolean =>
  p === "plan_reviewing" || p === "implement_reviewing"

// index.ts:1386
export const isCloseRejectedPhase = (p: TodoPhase): boolean => BUSY_PHASES.includes(p) || p === "done"

// index.ts:1389
export const isCompleteRejectedPhase = (p: TodoPhase): boolean => BUSY_PHASES.includes(p) || p === "closed"

// index.ts:1392–1393
export const isResettablePhase = (p: TodoPhase): boolean => p !== "todo" && p !== "closed"

// index.ts:1421–1422
export const TERMINAL_TODO_PHASES: TodoPhase[] = ["done", "failed", "closed"]
export const isTerminalTodoPhase = (p: TodoPhase): boolean => TERMINAL_TODO_PHASES.includes(p)

// index.ts:1733–1736
export const PLAN_SIDE_TODO_PHASES: ReadonlySet<TodoPhase> = new Set(['queued', 'planning', 'confirm', 'plan_reviewing'])
export const isPlanSideTodoPhase = (phase: string | null | undefined): boolean =>
  !!phase && (PLAN_SIDE_TODO_PHASES as ReadonlySet<string>).has(phase)

// index.ts:2294–2295
export const isChiefConversationId = (id: string): boolean => id.startsWith('chief-')

// index.ts:1692, 1696–1704, 1708–1710
export type AgentPhase = 'plan' | 'build'
export interface AgentSelection {
  agentId: string
  thinkingLevel?: string | null
  presetId?: string | null
}
export interface AgentAssignment {
  build: AgentSelection
  plan?: AgentSelection
}
export const primaryAgentId = (a: AgentAssignment | null | undefined): string | null =>
  a?.build?.agentId ?? null

// index.ts:1817–1892 (Todo). Response-only fields retained: the local server emits them too.
export interface Todo {
  id: string
  projectId: string
  tagIds: string[]
  title: string
  spec: string
  phase: TodoPhase
  prevPhase?: TodoPhase | null
  orderIndex: number
  seqNum: number
  createdAt: number
  updatedAt: number
  phaseAt?: number
  lastRunAt?: number
  createdBy: string
  ownerId: string
  sourceTodoId?: string
  sourceBuildId?: string
  latestBuildId?: string | null
  hasPlan?: boolean
  hasChanges?: boolean
  hasChecklist?: boolean
  machineId?: string
  assignment?: AgentAssignment | null
  sourceTodo?: { seqNum: number; title: string } | null
  projectName?: string
  agent?: { displayName: string; avatarUrl: string | null } | null
  buildHistory?: BuildHistoryEntry[]
  v?: number
}

// index.ts:1898–1916 (BuildHistoryEntry, RunUsage/BuildRunStatus trimmed to the fields the UI reads)
export interface BuildHistoryEntry {
  id: string
  createdAt: number
  withPlan: boolean
  planDocId?: string | null
  prUrl?: string | null
  errorMessage?: string | null
  usage?: RunUsage
  durationMs?: number
  outcome?: BuildRunStatus
}
export interface RunUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number
}
export type BuildRunStatus = 'succeeded' | 'failed' | 'cancelled'

// index.ts:1930–2048 (Build). Fields the board and detail views read; `session`, restore and
// usage internals are trimmed to the shapes consumers below need.
export type BuildTriggerSource = 'user' | 'chief' | 'schedule' | 'mcp'
export interface Build {
  id: string
  todoId: string
  withPlan: boolean
  withChecklist?: boolean
  session?: { id: string; runtime: string; openedAt: number } | null
  prevPhase?: TodoPhase | null
  triggerSource?: BuildTriggerSource
  pinnedMachineId?: string | null
  planDocId: string | null
  changesDocId?: string | null
  errorMessage: string | null
  createdAt: number
  prUrl?: string | null
  prNumber?: number | null
  merged?: boolean
  diffHash?: string | null
  branchPushedAt?: number | null
  pushError?: string | null
  checkpointError?: string | null
  // index.ts:2015–2019 (RestoreCheckpoint, index.ts:1951)
  pendingRestore?: { commitSha?: string; sessionLeafEntryId?: string; sessionId?: string } | null
  historyEpoch?: number
  v?: number
}
