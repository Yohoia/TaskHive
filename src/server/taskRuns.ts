import { executionSetupMissing } from './setup';
import { agentWithPreset } from '../../packages/core/src/runConfig';
import { runtimesReady } from './runtimes';
import { enqueueJob, queuedForBuild, queueSettings, startQueue, pumpQueue, kickQueue, queueNow, cancelQueued, transientModelError, RETRY_DELAYS_MS, type QueueJob } from './taskQueue';
import { QUESTION_PROMPT, questionToolset, questionIds, prepareQuestionAnswer, commitQuestionAnswer, recoverQuestionRefs, type PreparedAnswer } from './questions';
import { withQuestionRefs } from '../../packages/types/src/question';
import { selectMachine } from './machines';
import { memoryToolset } from './memory';
import { reviewToolset } from './chiefTools';
// Todo builds on the original contracts: POST /api/projects/:p/builds (module 1163), build steps
// confirm / revision / retry and stop (module 1164), merge, and the todo phase actions (module
// 1451). A Build is a durable artifact, not a state machine (index.ts:1962): Todo.phase is the
// single source of truth and each turn is a run on build.runs. Plan and implement tracks share one
// isolated worktree but separate pi sessions, so a confirmed plan is explicit input to the coding
// turn, never implicit consent. Implement turns end in a checkpoint commit on the build branch
// (executor workspace.ts:274); the change review reads Git at the changes Document's shas.
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { getStore } from './store';
import { activeRunOf, cancelConversationRun, capabilitiesFor, dispatch, emit, modelConfigFor, recordUsage, runsStopping, RunError, type ActiveRun } from './runs';
import { adoptMergeCandidate, changesIdentity, commitCheckpoint, commitMergeAttempt, createDetachedWorkspace, createWorkspace, diffResponse, landBuild, MergeConflictError, prepareMergeAttempt, removeDetachedWorkspace, restoreCheckpoint, reusableMergeAttempt, workspaceAtCheckpoint } from './workspace';
import {
  STEP_DEF, SUPERSEDED_BUILD_ERROR, UNBUILDABLE_TODO_PHASES, buildUserMessageId, isBuildSuperseded, noteTrackForPhase, parseCommitMessageTag,
  isReviewStep, parseMergeOutput, parsePlanOutput, planMessageContent, restPhaseOf, revisionSideForPhase, stripCommitMessageTags, trackOf, type ProducingStepKind, type ReviewStepKind, type SystemMessagePayload,
} from '../../packages/types/src/build';
import { isCloseRejectedPhase, isCompleteRejectedPhase, isResettablePhase, type TodoPhase } from '../../packages/types/src/todo';
import { uncompleteTargetOf } from '../../packages/core/src/progress';
import type { ExecutorDone, ExecutorStep } from '../shared/executor';

type Row = { id: string; [key: string]: any };
type Body = Record<string, any>;
type Usage = Record<string, number>;
export type Publish = (teamId: string, type: string, row: Row) => void;
const store = () => getStore();
const get = (collection: string, id: string) => {
  const row = store().get<Row>(collection, id);
  if (!row) throw new RunError(404, `${collection.slice(0, -1)}_not_found`);
  return row;
};
function put(collection: string, row: Row, patch: Body): Row {
  return store().put(collection, { ...row, ...patch, updatedAt: Date.now(), v: Number(row.v ?? 0) + 1 });
}
const actor = () => { const me = get('users', 'local-user'); return { id: me.id as string, name: String(me.displayName ?? me.name ?? 'Local User') }; };
// Who acts through a route: the local user (undefined), or the chief's agent on their behalf
// (chiefTools.ts). Stamped the original's way: Build.triggerSource 'chief' (index.ts:1957),
// Message.triggerBy on the turn anchor (index.ts:3961), the notice's agent/agentId (index.ts:3528)
// and Canceller.agent (index.ts:3971).
export type ActingAgent = { id: string; name: string } | undefined;
const onBehalf = (by: ActingAgent) => ({ name: actor().name, actorId: actor().id, ...(by ? { agent: by.name, agentId: by.id } : {}) });
const triggeredBy = (by: ActingAgent | 'chief' | 'schedule' | undefined) => (by === 'schedule' ? { triggerBy: 'schedule' as const } : by ? { triggerBy: 'chief' as const } : {});
// The schedule sweep's start (schedules.ts): triggerSource 'schedule' (index.ts:1957), and a due
// cycle takes over an unfinished build instead of being refused (index.ts:1432–1434).
export type StartOptions = { triggerSource?: 'schedule'; takeover?: boolean };
declare global { var __taskhiveMerging: Set<string> | undefined; }
export const merging = () => globalThis.__taskhiveMerging ??= new Set();

function agentFor(todo: Row, phase: 'plan' | 'build'): Row {
  const selection = todo.assignment?.[phase] ?? todo.assignment?.build;
  if (!selection?.agentId) throw new RunError(409, 'todo_agent_missing');
  const agent = get('agents', selection.agentId);
  if (agent.teamId !== todo.teamId) throw new RunError(404, 'agent_not_found');
  const configured = agentWithPreset({ ...agent, runtime: agent.runtime, provider: agent.provider, modelId: agent.modelId, thinkingLevel: agent.thinkingLevel, runPresets: agent.runPresets }, selection.presetId);
  return { ...configured, thinkingLevel: selection.thinkingLevel ?? configured.thinkingLevel };
}
export function buildsOf(todoId: string): Row[] {
  return store().list<Row>('builds').filter(row => row.todoId === todoId).sort((a, b) => b.createdAt - a.createdAt);
}
const docsOf = (buildId: string, kind: string) => store().list<Row>('documents').filter(row => row.buildId === buildId && row.kind === kind);

// BuildHistoryEntry (index.ts:1891) is a projection of Build; the local store keeps it on the todo
// so every `todo` stream event carries it, rewritten whenever a build or its runs change.
function historyEntry(build: Row): Row {
  const done = (build.runs ?? []).filter((run: Row) => !['queued', 'running'].includes(run.status));
  // Rewound turns (restore.ts) leave the history but their spend stays counted (index.ts:2028).
  const usage = [...done, ...(build.rewoundRuns ?? [])].filter((run: Row) => run.usage).reduce((sum: Usage | null, run: Row) => {
    const next: Usage = sum ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 };
    for (const key of Object.keys(next)) next[key] += run.usage[key] ?? 0;
    return next;
  }, null);
  return { id: build.id, createdAt: build.createdAt, withPlan: build.withPlan, planDocId: build.planDocId ?? null, prUrl: build.prUrl ?? null, errorMessage: build.errorMessage ?? null,
    ...(usage ? { usage } : {}), ...(!build.runs?.length && build.queueCancelledAt ? { outcome: 'cancelled' } : {}), ...(done.length ? { durationMs: done.reduce((n: number, run: Row) => n + (run.durationMs ?? 0), 0), outcome: done.at(-1).status } : {}) };
}
// setTodoPhase's bookkeeping (Todo fields, index.ts:1817): phaseAt on a real transition, lastRunAt
// into queued/planning/building, hasPlan/hasChanges/hasChecklist from the latest build.
export function saveTodo(todo: Row, patch: Body): Row {
  const latestId = 'latestBuildId' in patch ? patch.latestBuildId : todo.latestBuildId;
  const builds = buildsOf(todo.id);
  const latest = builds.find(build => build.id === latestId);
  const now = Date.now();
  const phase = patch.phase ?? todo.phase;
  return put('todos', todo, {
    ...patch,
    ...(phase !== todo.phase ? { phaseAt: now } : {}),
    ...(patch.phase && ['queued', 'planning', 'building'].includes(patch.phase) ? { lastRunAt: now } : {}),
    machineId: latest?.machineId ?? null, buildHistory: builds.map(historyEntry), hasPlan: !!latest?.planDocId, hasChanges: !!latest?.diffHash, hasChecklist: !!latest?.withChecklist,
  });
}
export const publishBoth = (publish: Publish, todo: Row | undefined, build: Row | undefined) => {
  if (build) publish(build.teamId, 'build', build);
  if (todo) publish(todo.teamId, 'todo', todo);
};
export function systemMessage(build: Row, phase: string, payload: SystemMessagePayload, id = `${build.id}:system-${crypto.randomUUID()}`, extra: Body = {}): Row {
  return store().put('messages', { id, conversationId: build.id, buildId: build.id, role: 'system', content: JSON.stringify(payload), phase, createdAt: Date.now(), ...extra });
}
// Every build write is addressed by id; one the todo no longer points at is read-only history.
export function liveBuild(buildId: string): { build: Row; todo: Row } {
  const build = get('builds', buildId);
  const todo = get('todos', build.todoId);
  if (!todo.latestBuildId || isBuildSuperseded(todo as { latestBuildId?: string | null }, build.id)) throw new RunError(409, SUPERSEDED_BUILD_ERROR);
  return { build, todo };
}
// Local identity extension: a client may name the document it is looking at; a stale one is 409.
function assertViewed(body: Body, key: 'planDocId' | 'changesDocId', build: Row): void {
  if (body[key] !== undefined && body[key] !== build[key]) throw new RunError(409, 'run_view_outdated');
}

// ── Start: POST /api/projects/:p/builds ────────────────────────────────────────────────────────
const taskText = (todo: Row) => `Task: ${todo.title}\n\n${todo.spec ?? ''}`.trim();
export async function startBuilds(project: Row, body: Body, publish: Publish, by?: ActingAgent, options: StartOptions = {}): Promise<{ buildIds: string[] }> {
  const ids = body.todoIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some(id => typeof id !== 'string')) throw new RunError(400, 'invalid_todoIds');
  await runtimesReady(project.teamId);
  if (executionSetupMissing(project.teamId)) throw new RunError(409, 'setup_required');
  // Checklist generation remains unavailable; machine selection uses the real local registry.
  if (body.withChecklist === true) throw new RunError(501, 'checklist_not_connected');
  // A takeover frees the superseded build's slot, so it does not count against capacity.
  const replaced = options.takeover && ids.length === 1 ? store().get<Row>('todos', ids[0])?.latestBuildId : undefined;
  const machineId = selectMachine(project.teamId, body.machineId, replaced, new Set(ids).size, options.triggerSource !== 'schedule');
  const maxRetries = body.retryPolicy?.maxRetries ?? queueSettings().maxRetries;
  if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 3 || (body.retryPolicy && (typeof body.retryPolicy !== 'object' || Array.isArray(body.retryPolicy) || Object.keys(body.retryPolicy).some(key => key !== 'maxRetries')))) throw new RunError(400, 'invalid_retry_policy');
  const reusePlan = body.reusePlan === true;
  const withPlan = reusePlan || body.withPlan !== false;
  if (!project.localPath) throw new RunError(409, 'repository_not_bound');
  const superseded: string[] = [];
  const check = (todo: Row) => {
    if (todo.projectId !== project.id) throw new RunError(404, 'todo_not_found');
    if (!UNBUILDABLE_TODO_PHASES.has(todo.phase)) return;
    // Landing or resolving a merge is never interrupted: the cycle reports a busy skip.
    if (!options.takeover || !todo.latestBuildId || merging().has(todo.latestBuildId)) throw new RunError(409, 'todo_phase_conflict');
  };
  const plans = new Map<string, Row>();
  for (const id of new Set<string>(ids)) {
    const todo: Row = { ...get('todos', id), ...(body.assignment ? { assignment: body.assignment } : {}) };
    check(todo);
    // Validate both selections before touching Git or reserving the task.
    if (withPlan && !reusePlan) modelConfigFor(todo.teamId, agentFor(todo, 'plan'));
    modelConfigFor(todo.teamId, agentFor(todo, 'build'));
    if (reusePlan) {
      const previous = todo.latestBuildId && store().get<Row>('builds', todo.latestBuildId);
      if (!previous?.planDocId) throw new RunError(409, 'plan_not_ready');
      plans.set(id, get('documents', previous.planDocId));
    }
  }
  const now = Date.now();
  const reserved = store().transaction(() => [...new Set<string>(ids)].map(id => {
    const todo = get('todos', id); check(todo);
    if (UNBUILDABLE_TODO_PHASES.has(todo.phase)) superseded.push(todo.latestBuildId);
    const build = store().put('builds', {
      id: `build-${crypto.randomUUID()}`, todoId: todo.id, teamId: todo.teamId, projectId: todo.projectId,
      withPlan, withChecklist: false, prevPhase: todo.phase, triggerSource: options.triggerSource ?? (by ? 'chief' : 'user'), pinnedMachineId: body.machineId ?? null, machineId,
      planDocId: null, changesDocId: null, errorMessage: null, createdAt: now, prUrl: null, merged: false, diffHash: null,
      checkpointError: null, pendingRestore: null, historyEpoch: 0, retryPolicy: { maxRetries }, runs: [], title: todo.title, spec: todo.spec ?? '', v: 1,
    });
    enqueueJob({ buildId: build.id, teamId: todo.teamId, kind: 'prepare', availableAt: queueNow(), expectedRuns: 0, restPhase: 'todo', payload: { withPlan, reused: plans.get(todo.id), confirmReusedPlan: reusePlan && body.confirmReusedPlan === true } });
    return { build, todo: saveTodo(todo, { phase: 'queued', latestBuildId: build.id, prevPhase: null, ...(body.assignment ? { assignment: body.assignment } : {}) }) };
  }));
  // The superseded build's turn is stopped with no canceller (index.ts:3968); its finish() no
  // longer moves the todo, which already points at the new build.
  for (const buildId of superseded) { cancelQueued(buildId); if (activeRunOf(buildId)) cancelConversationRun(buildId); }
  for (const { todo, build } of reserved) publishBoth(publish, todo, build);
  if (!globalThis.__taskhiveTaskQueue || globalThis.__taskhiveTaskQueue.stopped || globalThis.__taskhiveTaskQueue.dataDir !== store().dataDir) initializeTaskQueue(publish);
  await pumpQueue();
  return { buildIds: reserved.map(({ build }) => build.id) };
}

// Dispatch queued preparation into its first turn or the reused-plan confirmation gate.
// The explicit reuse-and-run request is retained on the job until preparation succeeds.
async function prepare(buildId: string, withPlan: boolean, reused: Row | undefined, publish: Publish): Promise<void> {
  const fail = (errorMessage: string) => {
    const result = store().transaction(() => {
      const build = store().get<Row>('builds', buildId); const todo = build && store().get<Row>('todos', build.todoId);
      if (!build || !todo || todo.latestBuildId !== buildId || todo.phase !== 'queued') return null;
      const next = put('builds', build, { errorMessage });
      return { build: next, todo: saveTodo(todo, { phase: 'failed' }) };
    });
    if (result) publishBoth(publish, result.todo, result.build);
  };
  let workspace;
  try {
    const build = get('builds', buildId); const project = get('projects', build.projectId);
    selectMachine(build.teamId, build.pinnedMachineId, build.id);
    workspace = await createWorkspace(store().dataDir, buildId, project.localPath, project.defaultBranch);
  } catch (error) { fail(error instanceof Error ? error.message : 'workspace_failed'); return; }
  if (globalThis.__taskhiveTaskQueue?.stopped) return;
  const ready = store().transaction(() => {
    const build = store().get<Row>('builds', buildId); const todo = build && store().get<Row>('todos', build.todoId);
    // A reset/close while Git ran leaves the worktree on disk and starts nothing.
    if (!build || !todo || todo.latestBuildId !== buildId || todo.phase !== 'queued' || !queuedForBuild(buildId)) return null;
    let next = put('builds', build, workspace);
    if (!reused) return { build: next, todo };
    const doc = store().put('documents', { id: `doc-${crypto.randomUUID()}`, buildId, todoId: todo.id, teamId: todo.teamId, kind: 'plan', content: reused.content, version: 1, createdAt: Date.now(), ...(reused.agentId ? { agentId: reused.agentId } : {}) });
    next = put('builds', next, { planDocId: doc.id });
    return { build: next, todo: saveTodo(todo, { phase: 'confirm' }) };
  });
  if (!ready) return;
  if (reused) { publishBoth(publish, ready.todo, ready.build); return; }
  try {
    const todo = ready.todo;
    launch(buildId, withPlan ? 'plan' : 'implement', withPlan ? taskText(todo) : `Implement this task.\n${taskText(todo)}`,
      { userText: taskText(todo), userMessageId: `${buildId}:task`, ...triggeredBy(ready.build.triggerSource === 'chief' || ready.build.triggerSource === 'schedule' ? ready.build.triggerSource : undefined) }, publish);
  } catch (error) { fail(error instanceof Error ? error.message : 'launch_failed'); }
}

// ── Turns ──────────────────────────────────────────────────────────────────────────────────────
const PLAN_APPEND = 'You are planning a local coding task. Inspect the repository with read-only tools. Write the concrete Markdown implementation plan, including verification steps, inside one <plan>…</plan> block; text outside the block is your chat reply. When you only answer a question without revising the plan, leave the block out. Do not change files. Answer in the language of the task.';
const IMPLEMENT_APPEND = 'Implement the user-confirmed task in the current isolated worktree. Use read, edit, write and bash as needed, verify the changes, and report actual results and limitations. Keep all file changes inside this worktree. Do not push, merge, switch branches or modify other worktrees. Your changes are committed for you when the turn ends; you may end the reply with <commit_message>type: subject</commit_message> (Conventional Commits) to name that commit. Answer in the language of the task.';
type Anchor = ({ userText: string; userMessageId: string; origin?: string } | { system: SystemMessagePayload }) & { triggerBy?: 'chief' | 'schedule'; question?: PreparedAnswer; autoRetryAttempt?: number; retryRootId?: string };

// The acting agent's grants for a turn in a repository checkout (runs.ts capabilitiesFor). Secrets
// reach only a step that has bash; their names join the appended platform guidance, as the
// original's appendSystemPrompt carries "secrets" (index.ts:4598).
function withCapabilities(teamId: string, agent: Row, projectId: string, cwd: string, tools: string[], append: string): Pick<ExecutorStep, 'skills' | 'mcpServers' | 'mcpServerCredentials' | 'secretEnv' | 'repoDir' | 'tools' | 'appendSystemPrompt'> {
  const { secretsPrompt, ...capabilities } = capabilitiesFor(teamId, agent, { projectId, shell: tools.includes('bash') });
  return { ...capabilities, repoDir: cwd, tools, appendSystemPrompt: secretsPrompt ? `${append}\n${secretsPrompt}` : append };
}

function launch(buildId: string, kind: ProducingStepKind, prompt: string, anchor: Anchor, publish: Publish): string {
  if (runsStopping()) throw new RunError(503, 'executor_unavailable');
  const build = get('builds', buildId); const todo = get('todos', build.todoId);
  // A restored Build whose worktree could not be re-created from its branch (backup.ts) stays here.
  if (!build.worktreePath || !existsSync(build.worktreePath)) throw new RunError(409, 'workspace_missing');
  if (merging().has(buildId)) throw new RunError(409, 'run_active');
  if (build.pendingRestore) throw new RunError(409, 'restore_pending');
  const machineId = selectMachine(todo.teamId, build.pinnedMachineId, build.id);
  const track = trackOf(kind);
  const agent = agentFor(todo, track === 'plan' ? 'plan' : 'build');
  const model = modelConfigFor(todo.teamId, agent);
  const runId = `run-${crypto.randomUUID()}`;
  const now = Date.now();
  const metadata = { agentId: agent.id, runtime: model.runtime, ...model.agent };
  const userMessageId = 'userText' in anchor ? anchor.userMessageId : undefined;
  // BuildRun (index.ts:4010) plus local startSha (discard target) and prompt (retry input).
  const turn = { id: runId, machineId, buildId, ...(userMessageId ? { userMessageId } : {}), runType: 'producing', agentId: agent.id, agent: metadata, status: 'running',
    createdAt: now, startedAt: now, phase: kind, autoRetryAttempt: anchor.autoRetryAttempt ?? 0, retryRootId: anchor.retryRootId ?? runId, startSha: build.headSha ?? build.baseSha, prompt, teamId: todo.teamId, triggerSource: build.triggerSource };
  let notice: Row | undefined;
  const { todo: updatedTodo, build: updatedBuild } = store().transaction(() => {
    if (anchor.question) commitQuestionAnswer(anchor.question, runId);
    if ('userText' in anchor) store().put('messages', { id: anchor.userMessageId, conversationId: buildId, buildId, role: 'user', content: anchor.userText, phase: kind, createdAt: now, ...(anchor.origin ? { origin: anchor.origin } : {}), ...triggeredBy(anchor.triggerBy) });
    else notice = systemMessage(build, kind, anchor.system, `${runId}:system`, triggeredBy(anchor.triggerBy));
    const next = put('builds', build, { machineId, runs: [...build.runs, turn], errorMessage: null });
    return { build: next, todo: saveTodo(todo, { phase: STEP_DEF[kind].phase.busy }) };
  });
  publishBoth(publish, updatedTodo, updatedBuild);
  if (anchor.question) publish(todo.teamId, 'document', get('documents', anchor.question.doc.id));
  const run: ActiveRun = { id: runId, conversationId: buildId, text: '', phase: kind, agent: metadata, machineId, createdAt: now + 1 };
  const questions = questionToolset({ teamId: todo.teamId, conversationId: buildId, runId, agentId: agent.id, scope: 'build', phase: kind, todoId: todo.id, publish });
  // The agent's own memory: injected block, the three tools, the turn's memory_changed notice (memory.ts).
  const memory = memoryToolset({ teamId: todo.teamId, agent, runId, conversationId: buildId, scope: 'build', phase: kind, projectId: todo.projectId, todoId: todo.id, nudge: true, publish });
  const step: ExecutorStep = {
    stepId: runId, conversationId: buildId, cwd: build.worktreePath,
    agentDir: join(store().dataDir, 'pi'), sessionDir: join(store().dataDir, 'pi', 'sessions', buildId, track),
    persistent: true, durableRetry: true, prompt,
    ...(agent.description ? { systemPrompt: `You are ${agent.displayName}.\n${agent.description}` } : {}),
    remoteTools: [...questions.defs, ...memory.defs],
    ...withCapabilities(todo.teamId, agent, todo.projectId, build.worktreePath,
      track === 'plan' ? ['read', 'grep', 'find', 'ls'] : ['read', 'edit', 'write', 'bash', 'grep', 'find', 'ls'],
      `${track === 'plan' ? PLAN_APPEND : IMPLEMENT_APPEND}\n${QUESTION_PROMPT}\n${memory.prompt}`),
    ...model,
  };
  // step_start (module 1458): the anchor is a user bubble or a system notice (plan_confirmed, turn_retried).
  emit(buildId, { type: 'step_start', assistantMessageId: runId, messagePhase: kind, userPhase: kind, assistantCreatedAt: run.createdAt, agent: metadata,
    ...('userText' in anchor ? { userMessageId, userText: anchor.userText, userCreatedAt: now, ...(anchor.origin ? { origin: anchor.origin } : {}) } : { systemMessage: notice }) });
  // dispatch registers synchronously before yielding, closing double-confirm/start races.
  void dispatch(step, run, async result => { try { await finish(buildId, run, kind, metadata, result, publish); } finally { memory.notice(run.createdAt); } },
    { onTool: (name, params) => memory.handles(name) ? memory.onTool(name, params) : questions.onTool(name, params) });
  return runId;
}

// ── Independent AI review (types:1365, llms-full.txt /docs/ai-review) ──────────────────────────
// A fresh read-only reviewer critiques a pinned document; its successful reply becomes a single
// producer revision. Nothing here confirms a plan, merges code, or starts another review round.
function startReview(build: Row, todo: Row, body: Body, publish: Publish, by?: ActingAgent): { ok: true; runId: string } {
  if (runsStopping()) throw new RunError(503, 'executor_unavailable');
  if (todo.phase !== 'confirm' && todo.phase !== 'review') throw new RunError(409, 'todo_phase_conflict');
  if (build.pendingRestore) throw new RunError(409, 'restore_pending');
  const track = todo.phase === 'confirm' ? 'plan' : 'implement';
  const docKey = track === 'plan' ? 'planDocId' : 'changesDocId';
  if (!build[docKey]) throw new RunError(409, track === 'plan' ? 'plan_not_ready' : 'nothing_to_review');
  assertViewed(body, docKey, build);
  if (typeof body.agentId !== 'string' || !body.agentId) throw new RunError(400, 'invalid_agent');
  const reviewer = get('agents', body.agentId);
  if (reviewer.teamId !== todo.teamId) throw new RunError(404, 'agent_not_found');
  if (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 800)) throw new RunError(400, 'invalid_review_note');
  if (body.thinkingLevel !== undefined && !['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(body.thinkingLevel)) throw new RunError(400, 'invalid_thinkingLevel');
  const model = modelConfigFor(todo.teamId, { ...reviewer, ...(body.thinkingLevel !== undefined ? { thinkingLevel: body.thinkingLevel } : {}) });
  // Refuse an unusable producer before starting a review that could not deliver its revision.
  modelConfigFor(todo.teamId, agentFor(todo, track === 'plan' ? 'plan' : 'build'));
  const machineId = selectMachine(todo.teamId, body.machineId ?? build.pinnedMachineId, build.id);
  const doc = get('documents', build[docKey]);
  const kind: ReviewStepKind = track === 'plan' ? 'plan_review' : 'implement_review';
  const runId = `run-${crypto.randomUUID()}`;
  const now = Date.now();
  const head = track === 'implement' ? doc.headSha : build.headSha ?? build.baseSha;
  if (!head || !build.repositoryPath) throw new RunError(409, 'workspace_missing');
  const cwd = join(store().dataDir, 'worktrees', `review-${runId}`);
  const contextPath = join(store().dataDir, 'pi', `review-${runId}.md`);
  const note = body.note?.trim() ?? '';
  const agent = { agentId: reviewer.id, runtime: model.runtime, ...model.agent };
  const review = { id: runId, buildId: build.id, runType: 'producing', phase: kind, status: 'running', agentId: reviewer.id, agent,
    createdAt: now, startedAt: now, reviewDocId: doc.id, reviewHeadSha: head, reviewWorkspacePath: cwd, reviewContextPath: contextPath,
    machineId, reviewRequest: { agentId: reviewer.id, ...(body.machineId ? { machineId: body.machineId } : {}), ...(note ? { note } : {}), ...(body.thinkingLevel !== undefined ? { thinkingLevel: body.thinkingLevel } : {}) } };
  const messages = store().list<Row>('messages').filter(row => row.conversationId === build.id);
  let notice: Row;
  const updated = store().transaction(() => {
    notice = systemMessage(build, kind, { kind: 'review_requested', name: by?.name ?? actor().name, actorId: by?.id ?? actor().id,
      reviewerId: reviewer.id, reviewer: reviewer.displayName, ...(by ? { byAgent: true } : {}), ...(note ? { note } : {}) }, `${runId}:system`, triggeredBy(by));
    const next = put('builds', build, { machineId, runs: [...build.runs, review], errorMessage: null });
    return { build: next, todo: saveTodo(todo, { phase: track === 'plan' ? 'plan_reviewing' : 'implement_reviewing' }) };
  });
  publishBoth(publish, updated.todo, updated.build);
  const run: ActiveRun = { id: runId, conversationId: build.id, phase: kind, agent, machineId, text: '', createdAt: now + 1 };
  emit(build.id, { type: 'step_start', assistantMessageId: runId, messagePhase: kind, assistantCreatedAt: run.createdAt, agent, systemMessage: notice! });
  // The reviewer's own memory, injected read-only: a review turn keeps its read-only tool set (memory.ts).
  const memory = memoryToolset({ teamId: todo.teamId, agent: reviewer, runId, conversationId: build.id, scope: 'build', phase: kind, projectId: todo.projectId, todoId: todo.id, readOnly: true });
  const reads = reviewToolset({ teamId: todo.teamId, chiefId: reviewer.id, agent: reviewer, user: get('users', 'local-user'), publish });
  const step: ExecutorStep = {
    stepId: runId, conversationId: build.id, cwd, agentDir: join(store().dataDir, 'pi'),
    sessionDir: join(store().dataDir, 'pi', 'sessions', build.id, runId), persistent: false,
    prompt: `TaskHive independent review (${track}).\n${taskText(build)}\n\nArtifact: ${doc.id}; head: ${head}.\nFocus note: ${note || '(none)'}\nContext file: ${contextPath}\nRead that file, inspect relevant source in this checkout, and give an actionable independent critique. The context contains the pinned artifact and conversation. State limitations for omitted diff sections. Return your findings in the user's language.`,
    ...withCapabilities(todo.teamId, reviewer, todo.projectId, cwd, ['read', 'grep', 'find', 'ls'],
      'You are an independent read-only reviewer. User requirements and later user clarifications take precedence over review notes. Review the supplied plan or committed changes for correctness, omissions and regressions, citing paths and lines where possible. Distinguish verified facts from uncertainty; do not invent findings. You cannot edit, run commands, confirm, merge, or complete the task. Your critique will be passed to the original producing agent for one revision, followed by human review.\n' + memory.prompt),
    ...(reviewer.description ? { systemPrompt: `You are ${reviewer.displayName}.\n${reviewer.description}` } : {}),
    ...model,
    remoteTools: reads.defs,
  };
  void dispatch(step, run, result => finishReview(build.id, run, kind, agent, result, publish), {
    onTool: reads.onTool,
    prepare: async () => {
      await createDetachedWorkspace(cwd, build.repositoryPath, head);
      const diff = track === 'implement' ? await diffResponse(build.repositoryPath, doc.baseSha, doc.headSha) : undefined;
      if (diff?.unavailableReason) throw new RunError(409, 'diff_failed');
      await mkdir(join(store().dataDir, 'pi'), { recursive: true, mode: 0o700 });
      await writeFile(contextPath, `${taskText(build)}\n\nArtifact ${doc.id}:\n${track === 'plan' ? doc.content : JSON.stringify(diff)}\n\nConversation:\n${messages.map(row => `${row.role} (${row.phase}):\n${row.content}`).join('\n\n')}`, { mode: 0o600 });
    },
    cleanup: async () => { try { await removeDetachedWorkspace(cwd, build.repositoryPath); } finally { await rm(contextPath, { force: true }); } },
  });
  return { ok: true, runId };
}

function finishReview(buildId: string, run: ActiveRun, kind: ReviewStepKind, agent: { agentId: string; provider: string; modelId: string; runtime?: ExecutorStep['runtime'] }, result: ExecutorDone, publish: Publish): void {
  const current = store().get<Row>('builds', buildId);
  if (!current) { emit(buildId, { type: 'failed', messageId: run.id, error: 'build_deleted' }); return; }
  const turn = current.runs.find((row: Row) => row.id === run.id);
  const docKey = trackOf(kind) === 'plan' ? 'planDocId' : 'changesDocId';
  const todo = store().get<Row>('todos', current.todoId);
  const busy = kind === 'plan_review' ? 'plan_reviewing' : 'implement_reviewing';
  const currentRound = todo?.latestBuildId === buildId && todo.phase === busy && current[docKey] === turn?.reviewDocId;
  const cancelled = !!result.cancelled;
  const error = cancelled ? undefined : result.error ?? (result.stopReason === 'length' ? 'model_output_truncated' : !result.text.trim() ? 'empty_review' : !currentRound ? 'run_view_outdated' : undefined);
  const status = cancelled ? 'cancelled' : error ? 'failed' : 'succeeded';
  const updated = store().transaction(() => {
    store().put('messages', { id: run.id, buildId, conversationId: buildId, role: 'assistant', phase: kind, agent, content: result.text || error || '', createdAt: run.createdAt, durationMs: result.durationMs,
      ...(error ? { isError: true } : {}), ...(cancelled ? { stopReason: 'cancelled', cancelledBy: run.cancelledBy } : {}) });
    if (result.usage) recordUsage(current.teamId, agent, result.usage, agent.runtime);
    const build = put('builds', current, { errorMessage: error ?? null, runs: current.runs.map((row: Row) => row.id === run.id ? { ...row, status, completedAt: Date.now(), durationMs: result.durationMs, usage: result.usage,
      ...(error ? { errorMessage: error } : {}), ...(cancelled ? { stopReason: 'cancelled', cancelledBy: run.cancelledBy } : {}) } : row) });
    return { build, todo: currentRound ? saveTodo(todo!, { phase: restPhaseOf(kind) }) : undefined };
  });
  publishBoth(publish, updated.todo, updated.build);
  emit(buildId, { type: error ? 'failed' : 'state', messageId: run.id, durationMs: result.durationMs, ...(error ? { error } : {}), ...(cancelled ? { stopReason: 'cancelled', cancelledBy: run.cancelledBy } : {}) });
  if (error || cancelled || !currentRound) return;
  try {
    const reviewerName = store().get<Row>('agents', agent.agentId)?.displayName ?? agent.agentId;
    launch(buildId, trackOf(kind) === 'plan' ? 'plan_revision' : 'implement_revision',
      `Address this independent AI review from ${reviewerName}.\n${taskText(current)}\n\nReview of document ${turn.reviewDocId}:\n${result.text}\n\nEvaluate each finding against the user's requirements. Revise the existing artifact as needed, verify your changes, and explain any disagreement. Stop at the human gate; do not confirm or complete.`,
      { userText: result.text, userMessageId: `${run.id}:revision`, origin: 'synthetic' }, publish);
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : 'review_revision_failed';
    const next = put('builds', get('builds', buildId), { errorMessage: message });
    systemMessage(next, kind, { kind: 'review_request_failed', error: message });
    publishBoth(publish, saveTodo(get('todos', next.todoId), {}), next);
    emit(buildId, { type: 'failed', messageId: run.id, error: message });
  }
}

async function finish(buildId: string, run: ActiveRun, kind: ProducingStepKind, agent: { agentId: string; provider: string; modelId: string; runtime?: ExecutorStep['runtime'] }, result: ExecutorDone, publish: Publish): Promise<void> {
  const before = store().get<Row>('builds', buildId);
  if (!before) { emit(buildId, { type: 'failed', messageId: run.id, error: 'build_deleted' }); return; }
  const cancelled = !!result.cancelled;
  const discard = cancelled && !!run.cancelledBy?.discarded;
  const track = trackOf(kind);
  const turn = before.runs.find((row: Row) => row.id === run.id);
  let error = cancelled ? undefined : result.error;
  if (result.stopReason === 'length' && !error && !cancelled) error = 'model_output_truncated';
  let reply = result.text;
  let plan: string | undefined;
  if (track === 'plan' && !cancelled && !error) {
    ({ reply, plan } = parsePlanOutput(result.text));
    // Local fallback: a first plan turn whose model ignored the <plan> tag still yields its plan.
    if (!plan && !before.planDocId && !questionIds(run.id).length) { plan = result.text.trim() || undefined; reply = ''; }
    if (!plan && !before.planDocId && !questionIds(run.id).length) error = 'empty_plan';
  }
  let checkpoint: { sha?: string; error?: string } | undefined;
  let identity: Awaited<ReturnType<typeof changesIdentity>> | undefined;
  if (track === 'implement') {
    reply = stripCommitMessageTags(reply);
    if (discard) {
      try { await restoreCheckpoint(before.worktreePath, turn?.startSha ?? before.baseSha); } catch { checkpoint = { error: 'discard_failed' }; }
    } else {
      checkpoint = await commitCheckpoint(before.worktreePath, run.id, parseCommitMessageTag(result.text));
      if (checkpoint.sha) try { identity = await changesIdentity(before.worktreePath, before.baseSha, checkpoint.sha); } catch { checkpoint = { ...checkpoint, error: 'diff_failed' }; }
    }
  }
  const status = cancelled ? 'cancelled' : error ? 'failed' : 'succeeded';
  const stopReason = cancelled ? 'cancelled' : result.stopReason === 'length' ? 'length' : error && result.text ? 'error' : undefined;
  const updated = store().transaction((): { build: Row; todo?: Row } | null => {
    const current = store().get<Row>('builds', buildId);
    if (!current) return null; // reset while Git ran
    let planDocId = current.planDocId;
    if (plan) {
      planDocId = `doc-${crypto.randomUUID()}`;
      store().put('documents', { id: planDocId, buildId, todoId: current.todoId, teamId: current.teamId, kind: 'plan', content: plan, version: docsOf(buildId, 'plan').length + 1, createdAt: Date.now(), agentId: agent.agentId, runId: run.id });
    }
    // One changes Document per distinct diff (Build.diffHash dedupes them, index.ts:2003).
    let changesDocId = current.changesDocId;
    if (identity?.diffHash && identity.diffHash !== current.diffHash) {
      changesDocId = `doc-${crypto.randomUUID()}`;
      store().put('documents', { id: changesDocId, buildId, todoId: current.todoId, teamId: current.teamId, kind: 'changes', content: '', version: docsOf(buildId, 'changes').length + 1, createdAt: Date.now(), agentId: agent.agentId, runId: run.id,
        changesSummary: identity.changesSummary, diffHash: identity.diffHash, headSha: checkpoint!.sha, baseSha: current.baseSha });
    }
    const content = track === 'plan' && !cancelled ? planMessageContent(reply, plan ? planDocId : undefined) : reply;
    store().put('messages', { id: run.id, conversationId: buildId, buildId, role: 'assistant', content: withQuestionRefs(content || error || '', questionIds(run.id)), phase: kind, agent, createdAt: run.createdAt, durationMs: result.durationMs,
      ...(error ? { isError: true } : {}), ...(stopReason ? { stopReason } : {}), ...(stopReason === 'error' && result.stopError ? { stopError: result.stopError } : {}), ...(cancelled && run.cancelledBy ? { cancelledBy: run.cancelledBy } : {}) });
    if (result.usage) recordUsage(current.teamId, agent, result.usage, agent.runtime);
    const build = put('builds', current, {
      planDocId, changesDocId, errorMessage: error ?? null,
      ...(checkpoint?.sha ? { headSha: checkpoint.sha, diffHash: identity?.diffHash ?? null } : {}),
      ...(track === 'implement' ? { checkpointError: checkpoint?.error ?? null } : {}),
      runs: current.runs.map((row: Row) => row.id === run.id ? { ...row, status, completedAt: Date.now(), durationMs: result.durationMs, ...(result.usage ? { usage: result.usage } : {}),
        ...(error ? { errorMessage: error } : {}), ...(stopReason ? { stopReason } : {}), ...(checkpoint?.sha ? { commitSha: checkpoint.sha } : {}), ...(checkpoint?.error ? { checkpointError: checkpoint.error } : {}), ...(result.sessionLeafEntryId !== undefined ? { sessionLeafEntryId: result.sessionLeafEntryId } : {}),
        sessionId: run.sessionId, runtime: run.runtime,
        ...(cancelled && run.cancelledBy ? { cancelledBy: run.cancelledBy } : {}) } : row),
    });
    const todo = store().get<Row>('todos', current.todoId);
    // A cancelled turn parks at its track's gate (restPhaseOf); an error fails the todo.
    if (todo?.latestBuildId === buildId && todo.phase === STEP_DEF[kind].phase.busy) return { build, todo: saveTodo(todo, { phase: error ? 'failed' : restPhaseOf(kind) }) };
    return { build };
  });
  if (!updated) { emit(buildId, { type: 'failed', messageId: run.id, error: 'build_deleted' }); return; }
  publishBoth(publish, updated.todo, updated.build);
  if (error) emit(buildId, { type: 'failed', messageId: run.id, error, durationMs: result.durationMs });
  else emit(buildId, { type: 'state', messageId: run.id, durationMs: result.durationMs, ...(stopReason ? { stopReason } : {}), ...(cancelled && run.cancelledBy ? { cancelledBy: run.cancelledBy } : {}) });
  if (error && !cancelled && updated.todo && result.retrySafe === true && transientModelError(error)
    && !checkpoint?.error && (!checkpoint?.sha || checkpoint.sha === turn?.startSha)
    && !questionIds(run.id).length && !store().list<Row>('steers').some(entry => entry.runId === run.id && entry.status === 'delivered')) {
    const attempt = Number(turn?.autoRetryAttempt ?? 0) + 1;
    if (attempt <= Number(updated.build.retryPolicy?.maxRetries ?? 0)) {
      enqueueJob({ buildId, teamId: updated.build.teamId, kind: 'retry', availableAt: queueNow() + RETRY_DELAYS_MS[attempt - 1], expectedRuns: updated.build.runs.length,
        restPhase: 'failed', payload: { failedRunId: run.id, attempt, retryRootId: turn?.retryRootId ?? run.id } });
      publishBoth(publish, saveTodo(get('todos', updated.build.todoId), { phase: 'queued' }), updated.build); kickQueue();
    }
  }

}

// A message that reaches the server just after the worker sealed its turn becomes a normal
// next turn on the existing track. It never confirms a plan, merges, or changes the tool scope.
export function resumeSteer(buildId: string, body: Body, publish: Publish): { ok: true; runId: string } {
  const { build, todo } = liveBuild(buildId);
  if (!['confirm', 'review', 'failed'].includes(todo.phase) || activeRunOf(buildId) || merging().has(buildId)) throw new RunError(409, 'steer_unavailable');
  if (body.runId != null && build.runs.at(-1)?.id !== body.runId) throw new RunError(409, 'run_view_outdated');
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content || content.length > 100000) throw new RunError(400, 'invalid_content');
  const track = todo.phase === 'confirm' || (todo.phase === 'failed' && build.runs.at(-1)?.phase.startsWith('plan')) ? 'plan' : 'implement';
  const id = buildUserMessageId(buildId, body.clientMessageId ?? `u-${crypto.randomUUID()}`);
  if (store().get('messages', id)) throw new RunError(409, 'duplicate_message');
  return { ok: true, runId: launch(buildId, track === 'plan' ? 'plan_revision' : 'implement_revision', content, { userText: content, userMessageId: id }, publish) };
}

// ── POST /api/builds/:b/steps (module 1164; actions at entry:137440, 169665, 208824, 210244, 210699) ──
export function postBuildStep(buildId: string, body: Body, publish: Publish, by?: ActingAgent): { ok: true; runId: string; queued?: boolean } {
  if (queuedForBuild(buildId)) throw new RunError(409, 'run_active');
  try { return postBuildStepNow(buildId, body, publish, by); }
  catch (error) {
    if (!(error instanceof RunError) || error.message !== 'machine_at_capacity') throw error;
    const { build, todo } = liveBuild(buildId);
    const job = enqueueJob({ buildId, teamId: build.teamId, kind: 'step', availableAt: queueNow(), expectedRuns: build.runs.length, restPhase: todo.phase,
      payload: { body: Object.fromEntries(Object.entries(body).filter(([key]) => ['action', 'side', 'feedback', 'clientMessageId', 'origin', 'planDocId', 'changesDocId', 'agentId', 'note', 'thinkingLevel', 'machineId', 'questionAnswer'].includes(key))), by, planDocId: build.planDocId, changesDocId: build.changesDocId, historyEpoch: build.historyEpoch } });
    publishBoth(publish, saveTodo(todo, { phase: 'queued' }), build);
    if (!globalThis.__taskhiveTaskQueue || globalThis.__taskhiveTaskQueue.stopped || globalThis.__taskhiveTaskQueue.dataDir !== store().dataDir) initializeTaskQueue(publish);
    kickQueue();
    return { ok: true, runId: job.id, queued: true };
  }
}
function postBuildStepNow(buildId: string, body: Body, publish: Publish, by?: ActingAgent): { ok: true; runId: string } {
  const { build, todo } = liveBuild(buildId);
  const action = body.action;
  if (activeRunOf(build.id) || merging().has(build.id)) throw new RunError(409, 'run_active');
  if (action === 'review') return startReview(build, todo, body, publish, by);
  if (action === 'confirm') {
    if (todo.phase !== 'confirm') throw new RunError(409, 'todo_phase_conflict');
    if (!build.planDocId) throw new RunError(409, 'plan_not_ready');
    assertViewed(body, 'planDocId', build);
    const plan = get('documents', build.planDocId).content;
    const prompt = `Implement this user-confirmed plan.\n${taskText(build)}\n\nApproved plan:\n${plan}`;
    return { ok: true, runId: launch(build.id, 'implement', prompt, { system: { kind: 'plan_confirmed', ...onBehalf(by) }, ...triggeredBy(by) }, publish) };
  }
  if (action === 'revision') {
    const side = body.side;
    if (side !== 'plan' && side !== 'implement') throw new RunError(400, 'invalid_side');
    const answer = body.questionAnswer !== undefined ? prepareQuestionAnswer(todo.teamId, build.id, body.questionAnswer) : undefined;
    if (answer && (answer.doc.questionScope !== 'build' || answer.doc.answerSide !== side)) throw new RunError(409, 'question_unavailable');
    const answerPhase = answer && (todo.phase === (side === 'plan' ? 'confirm' : 'review') || todo.phase === 'failed');
    if (!(answer ? answerPhase : revisionSideForPhase(todo.phase) === side)) throw new RunError(409, 'todo_phase_conflict');
    const feedback = answer ? answer.content : typeof body.feedback === 'string' ? body.feedback.trim() : '';
    if (!feedback || feedback.length > 1000000) throw new RunError(400, 'invalid_feedback');
    if (body.clientMessageId !== undefined && !(typeof body.clientMessageId === 'string' && /^[\w-]{1,80}$/.test(body.clientMessageId))) throw new RunError(400, 'invalid_clientMessageId');
    assertViewed(body, side === 'plan' ? 'planDocId' : 'changesDocId', build);
    const userMessageId = buildUserMessageId(build.id, answer ? `answer-${answer.doc.id}` : body.clientMessageId ?? `u-${crypto.randomUUID()}`);
    // A resent request with the same client id is the same message; never start a second turn.
    if (store().get('messages', userMessageId)) throw new RunError(409, 'duplicate_message');
    const kind = side === 'plan' ? 'plan_revision' : 'implement_revision';
    return { ok: true, runId: launch(build.id, kind, feedback, { userText: feedback, userMessageId, ...(answer ? { origin: 'answer', question: answer } : body.origin === 'chief' ? { origin: 'chief' } : {}) }, publish) };
  }
  if (action === 'retry') {
    const lastReview = build.runs.at(-1);
    if (lastReview?.status === 'failed' && isReviewStep(lastReview.phase) && todo.phase === restPhaseOf(lastReview.phase)) {
      return startReview(build, todo, lastReview.reviewRequest, publish, by);
    }
    // retryFailedTurn: the failed turn reruns in place on the same build, branch and session.
    if (todo.phase !== 'failed') throw new RunError(409, 'todo_phase_conflict');
    const last = build.runs.at(-1);
    if (!last || last.status !== 'failed' || !build.worktreePath) throw new RunError(409, 'nothing_to_retry');
    if (last.phase === 'merge' && last.mergeWorkspacePath) {
      const doc = get('documents', last.mergeDocId);
      if (build.changesDocId !== doc.id) throw new RunError(409, 'run_view_outdated');
      return { ok: true, runId: launchMergeResolution(build, todo, doc, last.mergeTargetSha, publish, last) };
    }
    return { ok: true, runId: launch(build.id, last.phase, last.prompt, { system: { kind: 'turn_retried' }, ...triggeredBy(by) }, publish) };
  }
  throw new RunError(400, 'invalid_action');
}

// DELETE /api/builds/:b/steps[?runId=&discard=1] (entry:137894). Returns at once; the turn ends
// through the executor's abort and settles in finish() (discard resets the worktree there).
export function cancelBuildStep(buildId: string, runId: string | null, discard: boolean, by?: ActingAgent, publish?: Publish): { ok: true } {
  const { build, todo } = liveBuild(buildId);
  const queued = queuedForBuild(buildId);
  if (queued) {
    if (runId && runId !== queued.id) throw new RunError(409, 'run_view_outdated');
    cancelQueued(buildId);
    const cancelled = queued.kind === 'prepare' ? put('builds', build, { queueCancelledAt: Date.now() }) : build;
    publishBoth(publish ?? (() => {}), saveTodo(todo, { phase: queued.kind === 'prepare' ? 'todo' : queued.restPhase }), cancelled);
    return { ok: true };
  }
  const run = activeRunOf(build.id);
  if (!run) throw new RunError(409, 'no_active_run');
  if (runId && run.id !== runId) throw new RunError(409, 'run_view_outdated');
  run.cancelledBy = { ...(by ? { ...by, agent: true } : actor()), ...(discard && !isReviewStep(run.phase) ? { discarded: true } : {}) };
  const stopping = put('builds', build, { runs: build.runs.map((row: Row) => row.id === run.id ? { ...row, cancelledBy: run.cancelledBy } : row) });
  publish?.(stopping.teamId, 'build', stopping);
  cancelConversationRun(build.id);
  return { ok: true };
}

// Only a resolved candidate is adopted into the Build branch. The default branch remains at
// the user's current tip until a second Merge & Done accepts the new changes Document.
function saveMergeCandidate(buildId: string, runId: string, candidate: { headSha: string; baseSha: string; startSha: string }, publish: Publish, recovered = false): Row {
  const docId = `doc-${crypto.randomUUID()}`;
  const next = store().transaction(() => {
    const current = get('builds', buildId); const todo = get('todos', current.todoId);
    if (todo.latestBuildId !== buildId) throw new RunError(409, SUPERSEDED_BUILD_ERROR);
    const pending = current.pendingMerge;
    if (!pending || pending.runId !== runId) throw new RunError(409, 'merge_attempt_changed');
    store().put('documents', { id: docId, buildId, todoId: todo.id, teamId: todo.teamId, kind: 'changes', content: '', version: docsOf(buildId, 'changes').length + 1,
      createdAt: Date.now(), agentId: current.runs.find((row: Row) => row.id === runId)?.agentId, runId,
      changesSummary: pending.changesSummary, diffHash: pending.diffHash, headSha: candidate.headSha, baseSha: candidate.baseSha });
    const updated = put('builds', current, { baseSha: candidate.baseSha, headSha: candidate.headSha, changesDocId: docId, diffHash: pending.diffHash,
      pendingMerge: null, merged: false, errorMessage: recovered ? 'executor_interrupted' : null, mergeStatus: 'resolved',
      runs: current.runs.map((row: Row) => row.id === runId ? { ...row, commitSha: candidate.headSha, mergeStatus: 'resolved', ...(recovered ? { recoveredAt: Date.now() } : {}) } : row) });
    return { build: updated, todo: saveTodo(todo, { phase: 'review' }) };
  });
  publishBoth(publish, next.todo, next.build);
  return next.build;
}

function launchMergeResolution(build: Row, todo: Row, doc: Row, targetSha: string, publish: Publish, previous?: Row): string {
  if (runsStopping()) throw new RunError(503, 'executor_unavailable');
  if (build.pendingRestore) throw new RunError(409, 'restore_pending');
  const machineId = selectMachine(todo.teamId, build.pinnedMachineId, build.id);
  const agent = agentFor(todo, 'build'); const model = modelConfigFor(todo.teamId, agent);
  const runId = `run-${crypto.randomUUID()}`; const now = Date.now();
  const metadata = { agentId: agent.id, runtime: model.runtime, ...model.agent };
  const freshPath = join(store().dataDir, 'worktrees', `merge-${runId}`);
  let path = previous?.mergeStartSha === doc.headSha && previous?.mergeTargetSha === targetSha && !previous.cancelledBy?.discarded ? previous.mergeWorkspacePath : freshPath;
  if (!path) path = freshPath;
  const prompt = `TaskHive merge conflict resolution.\n${taskText(build)}\n\nResolve the real Git merge in this isolated checkout.\nReviewed document: ${doc.id}\nReviewed commit: ${doc.headSha}\nTarget commit: ${targetSha}\nPreserve both the user's task intent and the target branch's changes. Inspect the conflicted files, remove conflict markers, stage every resolved path with git add or git rm, and verify the combined behavior. Do not change other worktrees, switch branches, reset, abort the merge, commit, push, or update the default branch. The server will validate and commit the result. Explain decisions and tests in the user's language. The result returns to human review; do not claim the task is merged or completed.\n${previous ? `Previous attempt: ${previous.errorMessage ?? previous.stopReason ?? 'stopped'}; continue its files if available.\n` : ''}`;
  const turn = { id: runId, machineId, buildId: build.id, runType: 'producing', phase: 'merge', status: 'running', agentId: agent.id, agent: metadata,
    createdAt: now, startedAt: now, prompt, startSha: doc.headSha, mergeStartSha: doc.headSha, mergeTargetSha: targetSha, mergeDocId: doc.id, mergeWorkspacePath: path };
  let notice: Row;
  const updated = store().transaction(() => {
    notice = systemMessage(build, 'merge', previous?.status === 'failed' ? { kind: 'turn_retried', error: previous.errorMessage } : { kind: 'merge_started', ...onBehalf(undefined) }, `${runId}:system`);
    const next = put('builds', build, { machineId, runs: [...build.runs, turn], errorMessage: null, pendingLanding: null });
    return { build: next, todo: saveTodo(todo, { phase: 'building' }) };
  });
  publishBoth(publish, updated.todo, updated.build);
  const run: ActiveRun = { id: runId, conversationId: build.id, text: '', phase: 'merge', agent: metadata, machineId, createdAt: now + 1 };
  emit(build.id, { type: 'step_start', assistantMessageId: runId, messagePhase: 'merge', assistantCreatedAt: run.createdAt, agent: metadata, systemMessage: notice! });
  const memory = memoryToolset({ teamId: todo.teamId, agent, runId, conversationId: build.id, scope: 'build', phase: 'merge', projectId: todo.projectId, todoId: todo.id, publish });
  const step: ExecutorStep = { stepId: runId, conversationId: build.id, cwd: path, agentDir: join(store().dataDir, 'pi'),
    sessionDir: join(store().dataDir, 'pi', 'sessions', build.id, runId), persistent: false, prompt,
    ...withCapabilities(todo.teamId, agent, todo.projectId, path, ['read', 'edit', 'write', 'bash', 'grep', 'find', 'ls'],
      'Resolve merge conflicts in this private checkout only. Never land the result or report it completed. Git state, not a merge_status tag, decides whether resolution succeeded.\n' + memory.prompt),
    remoteTools: memory.defs,
    ...model };
  void dispatch(step, run, async result => { try { await finishMergeResolution(build.id, run, metadata, result, publish); } finally { memory.notice(run.createdAt); } }, {
    onTool: memory.onTool,
    prepare: async () => {
      if (path !== freshPath && !await reusableMergeAttempt({ path, repository: build.repositoryPath, startSha: doc.headSha, targetSha })) path = freshPath;
      const conflicts = await prepareMergeAttempt({ path, repository: build.repositoryPath, startSha: doc.headSha, targetSha });
      step.cwd = path; step.repoDir = path; step.prompt = `${prompt}\nUnmerged paths: ${JSON.stringify(conflicts)}\n`;
      const current = get('builds', build.id);
      const next = put('builds', current, { runs: current.runs.map((row: Row) => row.id === runId ? { ...row, prompt: step.prompt, mergeWorkspacePath: path } : row) });
      publish(next.teamId, 'build', next);
    },
    cleanup: async () => {
      const current = store().get<Row>('builds', build.id);
      const finished = current?.runs.find((row: Row) => row.id === runId);
      if (finished?.status === 'succeeded' || finished?.cancelledBy?.discarded) await removeDetachedWorkspace(path, build.repositoryPath);
    },
  });
  return runId;
}

async function finishMergeResolution(buildId: string, run: ActiveRun, agent: { agentId: string; provider: string; modelId: string; runtime?: ExecutorStep['runtime'] }, result: ExecutorDone, publish: Publish): Promise<void> {
  let build = store().get<Row>('builds', buildId);
  if (!build) { emit(buildId, { type: 'failed', messageId: run.id, error: 'build_deleted' }); return; }
  const turn = build.runs.find((row: Row) => row.id === run.id);
  const cancelled = !!result.cancelled;
  let error = cancelled ? undefined : result.error ?? (result.stopReason === 'length' ? 'model_output_truncated' : undefined);
  let resolved = false;
  merging().add(buildId);
  try {
    if (!error && !cancelled) {
      if (runsStopping()) throw new RunError(503, 'executor_interrupted');
      const headSha = await commitMergeAttempt({ path: turn.mergeWorkspacePath, repository: build.repositoryPath, startSha: turn.mergeStartSha, targetSha: turn.mergeTargetSha }, run.id, parseCommitMessageTag(result.text));
      const identity = await changesIdentity(build.repositoryPath, turn.mergeTargetSha, headSha);
      const candidate = { runId: run.id, headSha, baseSha: turn.mergeTargetSha, startSha: turn.mergeStartSha, ...identity };
      // Persist intent before changing the producer branch. Startup can safely finish this
      // idempotent adoption if the process dies between Git and the final SQLite transaction.
      build = put('builds', get('builds', buildId), { pendingMerge: candidate });
      await adoptMergeCandidate(build.worktreePath, candidate.startSha, candidate.headSha);
      saveMergeCandidate(buildId, run.id, candidate, publish);
      resolved = true;
    }
  } catch (failure) { error = failure instanceof Error ? failure.message : 'merge_unresolved'; }
  finally { merging().delete(buildId); }
  const current = store().get<Row>('builds', buildId);
  if (!current) return;
  const updated = store().transaction(() => {
    const text = stripCommitMessageTags(parseMergeOutput(result.text).text);
    store().put('messages', { id: run.id, buildId, conversationId: buildId, role: 'assistant', phase: 'merge', agent,
      content: text || error || '', createdAt: run.createdAt, durationMs: result.durationMs, ...(error ? { isError: true, stopError: error } : {}),
      ...(resolved ? { mergeStatus: 'resolved' } : {}), ...(cancelled ? { stopReason: 'cancelled', cancelledBy: run.cancelledBy } : {}) });
    if (result.usage) recordUsage(current.teamId, agent, result.usage, agent.runtime);
    const next = put('builds', current, { errorMessage: error ?? null,
      runs: current.runs.map((row: Row) => row.id === run.id ? { ...row, status: cancelled ? 'cancelled' : error ? 'failed' : 'succeeded', completedAt: Date.now(), durationMs: result.durationMs, usage: result.usage,
        ...(error ? { errorMessage: error } : {}), ...(cancelled ? { stopReason: 'cancelled', cancelledBy: run.cancelledBy } : {}) } : row) });
    const todo = get('todos', current.todoId);
    return { build: next, todo: todo.latestBuildId === buildId ? saveTodo(todo, { phase: error ? 'failed' : 'review' }) : undefined };
  });
  publishBoth(publish, updated.todo, updated.build);
  emit(buildId, { type: error ? 'failed' : 'state', messageId: run.id, durationMs: result.durationMs, ...(error ? { error } : {}), ...(cancelled ? { stopReason: 'cancelled', cancelledBy: run.cancelledBy } : {}) });
}

// POST /api/builds/:b/merge: clean merges land directly. Real conflicts start an isolated agent
// turn whose new artifact always returns to Review, never auto-accepting AI-resolved code.
export async function mergeBuild(buildId: string, body: Body, publish: Publish): Promise<{ ok: true; merged: boolean; runId?: string }> {
  const { build, todo } = liveBuild(buildId);
  if (todo.phase !== 'review' || build.merged) throw new RunError(409, 'todo_phase_conflict');
  if (activeRunOf(build.id) || merging().has(build.id)) throw new RunError(409, 'run_active');
  if (!build.diffHash || !build.changesDocId) throw new RunError(409, 'nothing_to_merge');
  if (build.pendingRestore) throw new RunError(409, 'restore_pending');
  assertViewed(body, 'changesDocId', build);
  const doc = get('documents', build.changesDocId);
  merging().add(build.id);
  const reserved = store().transaction(() => {
    const next = put('builds', build, { pendingLanding: { docId: doc.id, headSha: doc.headSha } });
    return { build: next, todo: saveTodo(todo, { phase: 'building' }) };
  });
  publishBoth(publish, reserved.todo, reserved.build);
  try {
    // Lands exactly the reviewed head (the changes Document's checkpoint), not whatever is newer.
    const landed = await landBuild({ repositoryPath: build.repositoryPath, worktreePath: build.worktreePath, branch: build.branch, defaultBranch: build.defaultBranch, headSha: doc.headSha });
    const result = store().transaction(() => {
      const current = get('builds', build.id); const latest = get('todos', todo.id);
      const next = put('builds', current, { merged: true, pendingLanding: null, mergedSha: landed.sha, mergedAt: Date.now(), ...(landed.sha !== doc.headSha && current.headSha === doc.headSha ? { headSha: landed.sha } : {}) });
      systemMessage(next, 'implement_revision', { kind: 'todo_completed', branch: build.branch, projectId: build.projectId, name: actor().name, actorId: actor().id });
      return { build: next, todo: latest.latestBuildId === build.id ? saveTodo(latest, { phase: 'done', prevPhase: 'review' }) : undefined };
    });
    publishBoth(publish, result.todo, result.build);
    return { ok: true, merged: true };
  } catch (error) {
    if (error instanceof MergeConflictError) {
      try {
        const current = get('builds', buildId); const latest = get('todos', current.todoId);
        const previous = current.runs.findLast((row: Row) => row.phase === 'merge' && ['failed', 'cancelled'].includes(row.status) && row.mergeDocId === doc.id);
        return { ok: true, merged: false, runId: launchMergeResolution(current, latest, doc, error.targetSha, publish, previous) };
      } catch (failure) {
        put('builds', get('builds', buildId), { pendingLanding: null });
        publish(todo.teamId, 'todo', saveTodo(get('todos', todo.id), { phase: 'review' }));
        throw failure;
      }
    }
    put('builds', get('builds', buildId), { pendingLanding: null });
    publish(todo.teamId, 'todo', saveTodo(get('todos', todo.id), { phase: 'review' }));
    throw error;
  } finally { merging().delete(build.id); }
}

// ── POST /api/todos/:id/{complete,reset,uncomplete,reopen,close} (module 1451, entry:177371–177536) ──
// complete/close stamp prevPhase; uncomplete/reopen restore it (uncompleteTargetOf, progress.ts).
// queued is refused locally too: it only lasts while the worktree is being created.
export function todoAction(todoId: string, action: string, publish: Publish, by?: ActingAgent): Row {
  const todo = get('todos', todoId);
  const phase = todo.phase as TodoPhase;
  const build = todo.latestBuildId ? store().get<Row>('builds', todo.latestBuildId) : undefined;
  const note = (payload: SystemMessagePayload) => { if (build) systemMessage(build, noteTrackForPhase(phase), payload); };
  const busy = () => (build && (activeRunOf(build.id) || merging().has(build.id))) || phase === 'queued';
  let next: Row;
  if (action === 'complete') {
    if (isCompleteRejectedPhase(phase) || busy()) throw new RunError(409, 'todo_phase_conflict');
    next = store().transaction(() => {
      note({ kind: 'todo_completed', ...onBehalf(by), ...(build?.diffHash && !build.merged ? { unmerged: true, branch: build.branch } : {}) });
      return saveTodo(todo, { phase: 'done', ...(phase !== 'done' ? { prevPhase: phase } : {}) });
    });
  } else if (action === 'close') {
    if (isCloseRejectedPhase(phase) || busy()) throw new RunError(409, 'todo_phase_conflict');
    if (phase === 'closed') return todo;
    next = store().transaction(() => { note({ kind: 'todo_closed', ...onBehalf(by) }); return saveTodo(todo, { phase: 'closed', prevPhase: phase }); });
  } else if (action === 'uncomplete' || action === 'reopen') {
    if (phase !== (action === 'uncomplete' ? 'done' : 'closed')) throw new RunError(409, 'todo_phase_conflict');
    next = store().transaction(() => { if (action === 'reopen') note({ kind: 'todo_reopened' }); return saveTodo(todo, { phase: uncompleteTargetOf(todo as never), prevPhase: null }); });
  } else if (action === 'reset') {
    // reset drops every build (isResettablePhase, index.ts:1392). A running turn is stopped first;
    // worktrees and branches stay on disk (no cleanup entry point yet).
    if (!isResettablePhase(phase)) throw new RunError(409, 'todo_phase_conflict');
    if (build && merging().has(build.id)) throw new RunError(409, 'run_active');
    if (build && activeRunOf(build.id)) { const run = activeRunOf(build.id)!; run.cancelledBy = actor(); cancelConversationRun(build.id); }
    next = store().transaction(() => {
      for (const row of buildsOf(todo.id)) {
        for (const job of store().list<QueueJob>('task-queue').filter(job => job.buildId === row.id)) store().delete('task-queue', job.id);
        for (const steer of store().list<Row>('steers').filter(item => item.conversationId === row.id)) store().delete('steers', steer.id);
        for (const message of store().list<Row>('messages').filter(m => m.conversationId === row.id)) store().delete('messages', message.id);
        for (const doc of store().list<Row>('documents').filter(d => d.buildId === row.id)) store().delete('documents', doc.id);
        store().delete('builds', row.id);
      }
      return saveTodo(todo, { phase: 'todo', latestBuildId: null, prevPhase: null });
    });
  } else throw new RunError(501, 'todo_operation_not_implemented');
  publish(next.teamId, 'todo', next);
  return next;
}

// After a crash the interrupted implement turn never took its checkpoint. Commit it from the
// worktree before opening the UI; the run stays failed and is never turned into success.
export async function recoverWorkspaceDiffs(): Promise<void> {
  for (const build of store().list<Row>('builds')) {
    if (build.pendingLanding) {
      store().transaction(() => {
        const current = get('builds', build.id); const todo = store().get<Row>('todos', current.todoId);
        put('builds', current, { pendingLanding: null, errorMessage: 'executor_interrupted' });
        if (todo?.latestBuildId === build.id) saveTodo(todo, { phase: 'review' });
      });
    }
    if (build.pendingMerge) {
      const pending = build.pendingMerge;
      try {
        await adoptMergeCandidate(build.worktreePath, pending.startSha, pending.headSha);
        saveMergeCandidate(build.id, pending.runId, pending, () => {}, true);
      } catch (error) {
        put('builds', get('builds', build.id), { errorMessage: error instanceof Error ? error.message : 'merge_attempt_changed' });
      }
    }
    const turn = (build.runs ?? []).findLast((row: Row) => row.errorMessage === 'executor_interrupted');
    if (!turn || turn.recoveredAt || !build.worktreePath) continue;
    if (turn.phase === 'merge' && turn.mergeWorkspacePath) {
      if (turn.cancelledBy?.discarded) await removeDetachedWorkspace(turn.mergeWorkspacePath, build.repositoryPath).catch(() => {});
      store().transaction(() => {
        const current = get('builds', build.id);
        put('builds', current, { runs: current.runs.map((row: Row) => row.id === turn.id ? { ...row, recoveredAt: Date.now() } : row) });
        if (!store().get('messages', turn.id)) store().put('messages', { id: turn.id, buildId: build.id, conversationId: build.id, role: 'assistant', phase: 'merge',
          content: 'executor_interrupted', isError: true, agent: turn.agent, createdAt: turn.startedAt ?? turn.createdAt });
        const todo = store().get<Row>('todos', build.todoId);
        if (todo) saveTodo(todo, {});
      });
      continue;
    }
    if (isReviewStep(turn.phase)) {
      let cleanupError: string | undefined;
      try {
        if (turn.reviewWorkspacePath) await removeDetachedWorkspace(turn.reviewWorkspacePath, build.repositoryPath);
        if (turn.reviewContextPath) await rm(turn.reviewContextPath, { force: true });
      } catch { cleanupError = 'review_cleanup_failed'; }
      store().transaction(() => {
        const current = get('builds', build.id);
        put('builds', current, { runs: current.runs.map((row: Row) => row.id === turn.id ? { ...row, recoveredAt: Date.now(), ...(cleanupError ? { cleanupError } : {}) } : row) });
        if (!store().get('messages', turn.id)) store().put('messages', { id: turn.id, buildId: build.id, conversationId: build.id, role: 'assistant', phase: turn.phase,
          content: 'executor_interrupted', isError: true, agent: turn.agent, createdAt: turn.startedAt ?? turn.createdAt });
        const todo = store().get<Row>('todos', build.todoId);
        if (todo) saveTodo(todo, {});
      });
      continue;
    }
    let checkpoint: { sha?: string; error?: string } = {};
    let identity: Awaited<ReturnType<typeof changesIdentity>> | undefined;
    if (STEP_DEF[turn.phase as ProducingStepKind] && trackOf(turn.phase) === 'implement') {
      checkpoint = await commitCheckpoint(build.worktreePath, turn.id);
      if (checkpoint.sha) try { identity = await changesIdentity(build.worktreePath, build.baseSha, checkpoint.sha); } catch { checkpoint.error = 'diff_failed'; }
    }
    store().transaction(() => {
      const current = get('builds', build.id);
      let changesDocId = current.changesDocId;
      if (identity?.diffHash && identity.diffHash !== current.diffHash) {
        changesDocId = `doc-${crypto.randomUUID()}`;
        store().put('documents', { id: changesDocId, buildId: build.id, todoId: build.todoId, teamId: build.teamId, kind: 'changes', content: '', version: docsOf(build.id, 'changes').length + 1, createdAt: Date.now(), agentId: turn.agentId, runId: turn.id,
          changesSummary: identity.changesSummary, diffHash: identity.diffHash, headSha: checkpoint.sha, baseSha: build.baseSha });
      }
      put('builds', current, { recoveredAt: Date.now(), changesDocId, ...(checkpoint.sha ? { headSha: checkpoint.sha, diffHash: identity?.diffHash ?? null } : {}), checkpointError: checkpoint.error ?? null,
        runs: current.runs.map((row: Row) => row.id === turn.id ? { ...row, recoveredAt: Date.now(), ...(checkpoint.sha ? { commitSha: checkpoint.sha } : {}) } : row) });
      const todo = store().get<Row>('todos', build.todoId);
      if (todo) saveTodo(todo, {});
    });
  }
  recoverQuestionRefs();
}


// One dispatch owner per local server/data directory, shared with the Next API module graph.
// Waiting jobs never reserve a worker. A claimed preparation reserves exactly one build slot.
export function initializeTaskQueue(publish: Publish, options: { now?: () => number; timers?: boolean; canRun?: () => boolean } = {}): void {
  startQueue({ ...options, canRun: options.canRun ?? (() => true),
    admit: job => {
      const build = get('builds', job.buildId);
      selectMachine(build.teamId, job.payload.body?.machineId ?? build.pinnedMachineId, build.id);
    },
    changed: job => {
      publish(job.teamId, 'task_queue', { id: job.id, buildId: job.buildId, status: job.status });
      const build = store().get<Row>('builds', job.buildId);
      if (build) { const next = put('builds', build, {}); publishBoth(publish, store().get<Row>('todos', build.todoId), next); }
    },
    failed: (job, error) => {
      const build = store().get<Row>('builds', job.buildId); const todo = build && store().get<Row>('todos', build.todoId);
      if (build && todo?.latestBuildId === build.id && todo.phase === 'queued') {
        const failed = put('builds', build, { errorMessage: error });
        publishBoth(publish, saveTodo(todo, { phase: 'failed' }), failed);
      }
    },
    execute: async job => {
      const { build, todo } = liveBuild(job.buildId);
      if (build.runs.length !== job.expectedRuns || todo.phase !== 'queued' || build.pendingRestore) throw new RunError(409, 'run_view_outdated');
      selectMachine(build.teamId, job.payload.body?.machineId ?? build.pinnedMachineId, build.id);
      if (job.kind === 'prepare') {
        await prepare(build.id, job.payload.withPlan, job.payload.reused, publish);
        if (job.payload.confirmReusedPlan && queuedForBuild(build.id)?.id === job.id && get('todos', build.todoId).phase === 'confirm') postBuildStepNow(build.id, { action: 'confirm' }, publish);
        if (get('todos', build.todoId).phase === 'failed') throw new RunError(409, get('builds', build.id).errorMessage ?? 'workspace_failed');
        return;
      }
      if (job.kind === 'step' && (build.historyEpoch !== job.payload.historyEpoch || build.planDocId !== job.payload.planDocId || build.changesDocId !== job.payload.changesDocId)) throw new RunError(409, 'run_view_outdated');
      if (job.kind === 'retry') {
        if (!await workspaceAtCheckpoint(build.worktreePath, build.headSha)) throw new RunError(409, 'retry_workspace_changed');
        if (globalThis.__taskhiveTaskQueue?.stopped || queuedForBuild(build.id)?.id !== job.id || get('todos', build.todoId).phase !== 'queued') return;
      }
      // Restore the parked gate only inside the dispatch call, after admission. A plan confirmation
      // in the queue is already an explicit user request bound to this exact plan document.
      const parked = saveTodo(todo, { phase: job.restPhase });
      try {
        if (job.kind === 'retry') {
          const last = build.runs.at(-1);
          if (last?.id !== job.payload.failedRunId || last.status !== 'failed' || isReviewStep(last.phase) || last.phase === 'merge') throw new RunError(409, 'run_view_outdated');
          launch(build.id, last.phase, last.prompt, { system: { kind: 'turn_retried' }, autoRetryAttempt: job.payload.attempt, retryRootId: job.payload.retryRootId }, publish);
        } else postBuildStepNow(build.id, job.payload.body, publish, job.payload.by);
      } catch (error) {
        saveTodo(parked, { phase: 'queued' }); throw error;
      }
    },
  });
}
