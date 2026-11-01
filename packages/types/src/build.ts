// Narrow recovery of the build-run domain (steps, documents, diffs, turn tags) from the evidence
// barrel `index.ts` (unimportable). Line references below point at that file. Consumed by the
// local server (src/server/taskRuns.ts, workspace.ts) and available to the renderer.
import { BUSY_PHASES, type TodoPhase } from './todo'

// index.ts:1334, 1344, 1349 (todo producing and independent review kinds)
export type TodoStepKind = 'plan' | 'plan_revision' | 'implement' | 'implement_revision' | 'plan_review' | 'implement_review' | 'merge'
export type StepTrack = 'plan' | 'implement'
export type ProducingStepKind = Exclude<TodoStepKind, 'plan_review' | 'implement_review'>
export type ReviewStepKind = 'plan_review' | 'implement_review'

// index.ts:1353–1363 (track/phase rows of STEP_DEF; reviews have no producing phase)
export const STEP_DEF: Record<ProducingStepKind, { track: StepTrack; phase: { busy: 'planning' | 'building'; rest: 'confirm' | 'review' } }> & Record<ReviewStepKind, { track: StepTrack }> = {
  plan:               { track: 'plan',      phase: { busy: 'planning', rest: 'confirm' } },
  plan_revision:      { track: 'plan',      phase: { busy: 'planning', rest: 'confirm' } },
  implement:          { track: 'implement', phase: { busy: 'building', rest: 'review' } },
  implement_revision: { track: 'implement', phase: { busy: 'building', rest: 'review' } },
  merge:              { track: 'implement', phase: { busy: 'building', rest: 'review' } },
  plan_review:        { track: 'plan' },
  implement_review:   { track: 'implement' },
}
export const trackOf = (k: TodoStepKind): StepTrack => STEP_DEF[k].track
export const isReviewStep = (k: string): k is ReviewStepKind => k === 'plan_review' || k === 'implement_review'

// index.ts:1389
export const ACTIVE_BUILD_PHASES: TodoPhase[] = ['queued', ...BUSY_PHASES]

// index.ts:1411–1412
export const restPhaseOf = (k: TodoStepKind): 'confirm' | 'review' =>
  trackOf(k) === 'plan' ? 'confirm' : 'review'

// index.ts:1434–1435
export const UNBUILDABLE_TODO_PHASES: ReadonlySet<TodoPhase> = new Set([...ACTIVE_BUILD_PHASES, 'confirm'])

// index.ts:1440–1442
export const isBuildSuperseded = (todo: { latestBuildId?: string | null }, buildId: string): boolean =>
  !!todo.latestBuildId && todo.latestBuildId !== buildId
export const SUPERSEDED_BUILD_ERROR = 'A newer build has started for this task'

// index.ts:1459–1462
export const revisionSideForPhase = (p: TodoPhase | null): 'plan' | 'implement' | null =>
  p === 'confirm' || p === 'plan_reviewing' ? 'plan'
    : (p === 'review' || p === 'failed' || p === 'implement_reviewing') ? 'implement'
    : null

// index.ts:1482–1483
export const noteTrackForPhase = (p: TodoPhase | null): TodoStepKind =>
  p === 'queued' || p === 'planning' || p === 'confirm' || p === 'plan_reviewing' ? 'plan_revision' : 'implement_revision'

// index.ts:1951
export type RestoreCheckpoint = { commitSha?: string; sessionLeafEntryId?: string; sessionId?: string }

// index.ts:2049–2097 (Document; question-card fields kept for shape parity)
export type DocumentKind = 'plan' | 'changes' | 'dispatch' | 'question' | 'confirm' | 'input'
export interface ChangesSummary {
  files: Pick<DiffFile, 'path' | 'additions' | 'deletions'>[]
  additions: number
  deletions: number
}
export interface Document {
  id: string
  buildId: string
  kind: DocumentKind
  content: string
  version: number
  createdAt: number
  agentId?: string
  changesSummary?: ChangesSummary
  diffHash?: string
  headSha?: string
  baseSha?: string
  answeredAt?: number
  closedAt?: number
  runId?: string
}

// index.ts:2730–2733
export const buildUserMessageId = (buildId: string, clientMessageId: string): string => `${buildId}:${clientMessageId}`
export type BuildStepResponse = { ok: true; runId?: string }

// index.ts:2735–2765
export interface DiffFile {
  path: string
  additions: number
  deletions: number
  patch: string
  canExpand?: boolean
  omitted?: PatchOmission
}
export type PatchOmission = 'too_large' | 'budget'
export interface DiffResponse {
  isGit: boolean
  files: DiffFile[]
  mergeBaseSha?: string
  headSha?: string
  unavailableReason?: 'too_large' | 'unavailable'
  limitBytes?: number
  actualBytes?: number
}

// index.ts:3436, 3441, 3484–3485
export const DOC_MARKER_RE = /\[([^\]]*)\]\(doc:([A-Za-z0-9_-]+)\)/g
export const docRefMarker = (id: string): string => `[plan](doc:${id})`
export const planMessageContent = (reply: string, planDocId?: string): string =>
  [reply.trim(), planDocId && docRefMarker(planDocId)].filter(Boolean).join('\n\n')

// index.ts:3514–3565 (the notices the local server writes)
export type SystemMessagePayload =
  | { kind: 'merge_started'; name: string; actorId?: string; agent?: string; agentId?: string }
  | { kind: 'review_requested'; name: string; actorId?: string; reviewerId?: string; reviewer?: string; byAgent?: boolean; userRequested?: boolean; note?: string }
  | { kind: 'review_request_failed'; error: string }
  | { kind: 'plan_confirmed'; name: string; actorId?: string; agent?: string; agentId?: string }
  | { kind: 'todo_completed'; prNumber?: number; prUrl?: string; branch?: string; projectId?: string; unmerged?: boolean; name?: string; actorId?: string; agent?: string; agentId?: string }
  | { kind: 'todo_closed'; name?: string; actorId?: string; agent?: string; agentId?: string }
  | { kind: 'todo_reopened' }
  | { kind: 'turn_retried'; error?: string }
  // index.ts:3572: a rewind whose restore step kept failing was given up (recordRestoreFailure).
  | { kind: 'restore_failed'; error: string }

// index.ts:3815–3830. Metadata is hidden from chat; Git remains authoritative for merge state.
export type MergeStatus = 'clean' | 'resolved'
const PR_DESCRIPTION_RE = /<pr_description>([\s\S]*?)<\/pr_description>/
const MERGE_STATUS_RE = /<merge_status>\s*(clean|resolved)\s*<\/merge_status>/
export function parseMergeOutput(raw: string): { text: string; prBody?: string; mergeStatus?: MergeStatus } {
  return {
    text: raw.replace(new RegExp(PR_DESCRIPTION_RE, 'g'), '').replace(new RegExp(MERGE_STATUS_RE, 'g'), '').trim(),
    prBody: raw.match(PR_DESCRIPTION_RE)?.[1]?.trim() || undefined,
    mergeStatus: raw.match(MERGE_STATUS_RE)?.[1] as MergeStatus | undefined,
  }
}

// index.ts:3859–3871
const COMMIT_MESSAGE_RE = /(?<!`)<commit_message>((?:(?!<\/?commit_message>)[\s\S])*?)<\/commit_message>/g
const CONVENTIONAL_SUBJECT_RE = /^(feat|fix|refactor|perf|docs|test|chore|build|ci|style|revert)(\([^)]*\))?!?: \S/
export function parseCommitMessageTag(raw: string): string | undefined {
  const tags = [...raw.matchAll(COMMIT_MESSAGE_RE)]
  const tagged = tags[tags.length - 1]?.[1].trim()
  return tagged && CONVENTIONAL_SUBJECT_RE.test(tagged) ? tagged : undefined
}
export function stripCommitMessageTags(raw: string): string {
  return raw.replace(COMMIT_MESSAGE_RE, '').trim()
}

// index.ts:3900–3908
const PLAN_BLOCK_RE = /<plan>([\s\S]*?)<\/plan>/g
export function parsePlanOutput(raw: string): { reply: string; plan?: string } {
  let plan: string | undefined
  const reply = raw.replace(PLAN_BLOCK_RE, (_tag, body: string) => {
    plan ||= body.trim()
    return ''
  }).trim()
  return { reply, plan: plan || undefined }
}

// index.ts:3972–3978, 3996
export interface Canceller { id: string; name: string; agent?: boolean; discarded?: boolean }
export type BuildRunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

// index.ts:4353, 4357, 4362–4365
export const CHANGES_DIFF_MAX_BYTES = 2_000_000
export const CHANGES_DIFF_MAX_FILE_BYTES = 500_000
export const OMITTED_PATCH_MARKERS: Record<PatchOmission, string> = {
  too_large: '(patch omitted — file too large)',
  budget: '(patch omitted — diff budget reached)',
}

// One run_builds item (DispatchItem, imported by index.ts from the unrecovered './schemas': the
// fields follow the documented run_builds options — web-remote llms-full.txt "Run Builds").
export interface DispatchItem {
  todoId: string
  agent?: { agentId: string; thinkingLevel?: string | null; presetId?: string }
  withPlan?: boolean
  reusePlan?: boolean
  withChecklist?: boolean
  machineId?: string
}

// index.ts:2436–2450: items with identical run configs share one builds trigger call.
export interface DispatchGroup { projectId: string; withPlan: boolean; reusePlan: boolean; withChecklist: boolean; agent?: DispatchItem['agent']; machineId?: string; todoIds: string[] }
export function groupDispatchItems(items: DispatchItem[], projectIdOf: (todoId: string) => string): DispatchGroup[] {
  const groups = new Map<string, DispatchGroup>()
  for (const item of items) {
    const projectId = projectIdOf(item.todoId)
    const key = [projectId, !!item.withPlan, !!item.reusePlan, !!item.withChecklist, item.agent?.agentId ?? '', item.agent?.thinkingLevel ?? '', item.agent?.presetId ?? '', item.machineId ?? ''].join('|')
    const group = groups.get(key) ?? { projectId, withPlan: !!item.withPlan, reusePlan: !!item.reusePlan, withChecklist: !!item.withChecklist, agent: item.agent, machineId: item.machineId, todoIds: [] }
    group.todoIds.push(item.todoId)
    groups.set(key, group)
  }
  return [...groups.values()]
}

// index.ts:2452–2472: a plain rerun of a failed todo continues its failed turn in place.
export function continuesInPlace(
  todo: { phase: TodoPhase; latestBuildId?: string | null },
  item: Pick<DispatchItem, 'reusePlan' | 'machineId' | 'withPlan' | 'withChecklist'>,
  fromScratch: boolean,
): boolean {
  return todo.phase === 'failed' && !!todo.latestBuildId && !fromScratch && !item.reusePlan && !item.machineId && !item.withPlan && !item.withChecklist
}

// index.ts:2718 ACCOUNT_TODO_DAILY_CAP, 2722 MAX_OPEN_TODOS_PER_PROJECT
export const ACCOUNT_TODO_DAILY_CAP = 100
export const MAX_OPEN_TODOS_PER_PROJECT = 400
