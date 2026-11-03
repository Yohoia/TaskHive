// Checkpoint rewind of a Build: POST /api/conversations/:id/restore {toMessageId, documentId?}
// (web module 718 postRestore, entry:70581; message control module 1614 entry:166697, version
// picker module 1441 entry:175165 and its caller entry:210333). Behaviour from llms-full.txt
// "Conversations › Rewinding" and "Plans and diffs": available at confirm/review/failed only
// (canRestoreInPhase, index.ts:1466), refused while a turn runs (409) and once merged; the
// conversation, the worktree and the agent session return to the checkpoint; agent memory stays.
// The original's lazy rewind (Build.pendingRestore, index.ts:2015) truncates history at once and
// lands the worktree/session in a pure restore step (machine executeRestore, machine-dist.js:25400
// = prepareConversationWorkspace restoreTo → git reset --hard + clean -fd, workspace.ts:729, and
// truncateSessionFile, machine-dist.js:5476). Locally the restore step runs right away on this
// computer and, after a failure, again before the next turn, giving up after MAX_RESTORE_ATTEMPTS
// with a restore_failed notice. Only the Build's own worktree and branch move: the bound repository,
// its checked-out branch and every other Build are never touched. Chief topics rewind their transcript and pi session via restoreChief below; resource effects remain.
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve, sep } from 'node:path';
import { getStore } from './store';
import { activeRunOf, emit, messagesOf, RunError } from './runs';
import { isExternalRuntime, type ExternalRuntime } from '../../packages/core/src/runtime';
import { restoreNative } from '../runtime/nativeSession';
import { replayAfterRestore } from './runtimeSessions';
import { changesIdentity } from './workspace';
import { liveBuild, merging, publishBoth, saveTodo, systemMessage, type Publish } from './taskRuns';
import { isReviewStep, restPhaseOf, STEP_DEF, trackOf, type ProducingStepKind } from '../../packages/types/src/build';
import { canRestoreInPhase, MAX_RESTORE_ATTEMPTS, restoreAnchors, runAnchorId, versionRestorePoint, type LocalRestoreCheckpoint } from '../../packages/types/src/restore';

type Row = { id: string; [key: string]: any };
type Body = Record<string, any>;
const store = () => getStore();
const exec = promisify(execFile);
const sessionTrack = (phase: string): 'plan' | 'implement' | null => (STEP_DEF[phase as ProducingStepKind] && 'phase' in STEP_DEF[phase as ProducingStepKind] ? trackOf(phase as ProducingStepKind) : null);

// GET /api/documents/:id/versions rows gain restoreMessageId (module 1441 reads it per version).
export function withRestorePoints(versions: Row[]): Row[] {
  const build = versions[0] ? store().get<Row>('builds', versions[0].buildId) : undefined;
  if (!build) return versions;
  return versions.map(row => { const point = versionRestorePoint(build.id, build.runs ?? [], row as { runId?: string }); return point ? { ...row, restoreMessageId: point } : row; });
}

export async function restoreBuild(buildId: string, body: Body, publish: Publish): Promise<{ ok: true; historyEpoch: number; restored: boolean; error?: string }> {
  const { build, todo } = liveBuild(buildId);
  if (activeRunOf(build.id) || merging().has(build.id)) throw new RunError(409, 'run_active');
  if (build.merged) throw new RunError(409, 'restore_submitted');
  if (!canRestoreInPhase(todo.phase)) throw new RunError(409, todo.phase === 'done' ? 'restore_task_completed' : 'todo_phase_conflict');
  if (typeof body.toMessageId !== 'string' || !body.toMessageId) throw new RunError(400, 'invalid_restore_point');
  const runs: Row[] = build.runs ?? [];
  const runId = restoreAnchors(build.id, runs as never).get(body.toMessageId);
  if (!runId) throw new RunError(400, 'invalid_restore_point');
  if (body.documentId != null) {
    const doc = store().get<Row>('documents', String(body.documentId));
    if (!doc || doc.buildId !== build.id || !['plan', 'changes'].includes(doc.kind)) throw new RunError(404, 'document_not_found');
    if (versionRestorePoint(build.id, runs as never, doc as { runId?: string }) !== body.toMessageId) throw new RunError(409, 'run_view_outdated');
  }
  const cut = runs.findIndex(run => run.id === runId);
  const kept = runs.slice(0, cut); const dropped = runs.slice(cut);
  const droppedIds = new Set(dropped.map(run => run.id));
  if (!kept.length && !build.planDocId) throw new RunError(400, 'invalid_restore_point');

  // Code checkpoint: the newest kept turn's commit (a discarded or failed turn ends where it
  // started). The fork base is the first changes version's base, since a merge resolution moves
  // build.baseSha onto the target it absorbed.
  const docs = store().list<Row>('documents').filter(d => d.buildId === build.id);
  const firstChanges = docs.filter(d => d.kind === 'changes').sort((a, b) => a.version - b.version)[0];
  const forkBase = firstChanges?.baseSha ?? build.baseSha;
  let head: string | undefined;
  for (const run of [...kept].reverse()) { head = run.commitSha ?? (isReviewStep(run.phase) ? undefined : run.mergeStartSha ?? run.startSha); if (head) break; }
  head ??= forkBase;
  const keptDocs = docs.filter(d => !(d.runId && droppedIds.has(d.runId)));
  const latest = (kind: string) => keptDocs.filter(d => d.kind === kind).sort((a, b) => b.version - a.version)[0];
  const changes = latest('changes'); const plan = latest('plan');
  const keptMerge = [...kept].reverse().find(run => run.phase === 'merge' && run.status === 'succeeded' && run.commitSha);
  const base = keptMerge ? keptMerge.mergeTargetSha ?? build.baseSha : forkBase;
  const identity = await changesIdentity(build.worktreePath && existsSync(build.worktreePath) ? build.worktreePath : build.repositoryPath, base, head!);

  // Session checkpoint per track: the leaf the last kept turn of that track ended on. A track the
  // dropped turns never touched keeps its session; one with no kept turn is rewound to empty.
  const sessions: LocalRestoreCheckpoint['sessions'] = { ...(build.pendingRestore?.sessions ?? {}) };
  for (const track of ['plan', 'implement'] as const) {
    if (!dropped.some(run => sessionTrack(run.phase) === track)) continue;
    const last = [...kept].reverse().find(run => sessionTrack(run.phase) === track && (run.sessionLeafEntryId !== undefined || run.status === 'succeeded'));
    sessions[track] = last?.sessionLeafEntryId ?? null;
  }
  const last = kept.at(-1);
  const phase = !last ? 'confirm' : isReviewStep(last.phase) ? restPhaseOf(last.phase) : last.status === 'failed' ? 'failed' : last.phase === 'merge' ? 'review' : restPhaseOf(last.phase);

  // The cut is the cut turn's own anchor (for a review's revision anchor, the review notice).
  const anchor = store().get<Row>('messages', runAnchorId(dropped[0] as never));
  const before = build.v;
  const result = store().transaction(() => {
    const current = store().get<Row>('builds', build.id);
    if (!current || current.v !== before || activeRunOf(build.id)) throw new RunError(409, 'run_view_outdated');
    const messages = store().list<Row>('messages').filter(m => m.conversationId === build.id);
    const cutAt = Math.min(anchor?.createdAt ?? dropped[0].createdAt, dropped[0].createdAt);
    // Everything from the cut on, plus anything a dropped turn wrote (its reply `${runId}`, notices
    // and memory line `${runId}:…`, its anchor) wherever its timestamp sorts.
    const ownedByDropped = (id: string) => dropped.some(run => id === run.id || id.startsWith(`${run.id}:`) || id === run.userMessageId);
    for (const m of messages) if (m.createdAt >= cutAt || m.id === body.toMessageId || ownedByDropped(m.id)) store().delete('messages', m.id);
    for (const steer of store().list<Row>('steers').filter(s => s.conversationId === build.id)) if ((steer.runId && droppedIds.has(steer.runId)) || steer.createdAt >= cutAt) store().delete('steers', steer.id);
    for (const doc of docs) {
      if (doc.runId && droppedIds.has(doc.runId)) store().delete('documents', doc.id);
      // A rewind past the turn an answer sent reopens the card (index.ts:2079–2085).
      else if (doc.kind === 'question' && doc.answerRunId && droppedIds.has(doc.answerRunId)) { const { answer: _a, answeredAt: _t, answerRunId: _r, ...rest } = doc; store().put('documents', rest as Row); }
    }
    // Only the legacy pi session file (pi/sessions/<build>/<track>) is truncated in place. A track
    // whose session belongs to an external runtime, or a pi session opened by a handoff, cannot be
    // cut at a pi leaf: as the original's cross-session restore, it keeps the code checkpoint only
    // and the next turn opens a fresh session from the rewound history (runtimeSessions.ts).
    const runtimeSessions = { ...(current.runtimeSessions ?? {}) }; const retired: Row[] = [];
    for (const track of Object.keys(sessions) as (keyof typeof sessions)[]) {
      const session = runtimeSessions[track];
      if (!session || session.directory === join(store().dataDir, 'pi', 'sessions', build.id, track)) continue;
      retired.push(session); delete runtimeSessions[track]; delete sessions[track];
    }
    const pendingRestore: LocalRestoreCheckpoint = { commitSha: head!, sessions, at: Date.now() };
    const next = store().put('builds', { ...current, ...(retired.length ? { runtimeSessions, pastRuntimeSessions: [...(current.pastRuntimeSessions ?? []), ...retired] } : {}), runs: kept, rewoundRuns: [...(current.rewoundRuns ?? []), ...dropped], planDocId: plan?.id ?? null, changesDocId: changes?.id ?? null,
      headSha: head, baseSha: base, diffHash: identity.diffHash, errorMessage: last?.status === 'failed' ? last.errorMessage ?? null : null, checkpointError: last?.checkpointError ?? null,
      mergeStatus: keptMerge ? 'resolved' : null, pendingRestore, restoreAttempts: 0, historyEpoch: Number(current.historyEpoch ?? 0) + 1, updatedAt: Date.now(), v: Number(current.v ?? 0) + 1 });
    return { build: next, todo: saveTodo(store().get<Row>('todos', todo.id)!, { phase }) };
  });
  publishBoth(publish, result.todo, result.build);
  for (const doc of docs) if (doc.kind === 'question' && doc.answerRunId && droppedIds.has(doc.answerRunId) && !(doc.runId && droppedIds.has(doc.runId))) publish(build.teamId, 'document', store().get<Row>('documents', doc.id)!);
  const applied = await ensurePhysicalRestore(build.id, publish);
  return { ok: true, historyEpoch: result.build.historyEpoch, restored: applied.ok, ...(applied.error ? { error: applied.error } : {}) };
}

// The restore step: land the Build's worktree on the checkpoint and truncate its sessions.
// Idempotent; holds the build's merge lock so no turn starts meanwhile.
export async function ensurePhysicalRestore(buildId: string, publish: Publish = () => {}): Promise<{ ok: boolean; error?: string }> {
  const build = store().get<Row>('builds', buildId);
  const pending = build?.pendingRestore as LocalRestoreCheckpoint | null | undefined;
  if (!build || !pending) return { ok: true };
  if (activeRunOf(buildId) || merging().has(buildId)) return { ok: false, error: 'run_active' };
  merging().add(buildId);
  try {
    await rewindWorktree(build, pending.commitSha);
    for (const [track, leaf] of Object.entries(pending.sessions ?? {})) truncateSession(join(store().dataDir, 'pi', 'sessions', build.id, track), leaf ?? null);
    const next = store().transaction(() => {
      const current = store().get<Row>('builds', buildId);
      if (!current || current.pendingRestore?.at !== pending.at) return null;
      return store().put<Row>('builds', { ...current, pendingRestore: null, restoreAttempts: 0, updatedAt: Date.now(), v: Number(current.v ?? 0) + 1 });
    });
    if (next) publish(next.teamId, 'build', next);
    return { ok: true };
  } catch (failure) {
    const error = failure instanceof Error ? failure.message : 'restore_failed';
    const next = store().transaction(() => {
      const current = store().get<Row>('builds', buildId);
      if (!current || current.pendingRestore?.at !== pending.at) return null;
      const attempts = Number(current.restoreAttempts ?? 0) + 1;
      // recordRestoreFailure: give up so the thread is not blocked; the notice says only the
      // conversation was rewound (restore_failed, index.ts:3572).
      if (attempts < MAX_RESTORE_ATTEMPTS) return store().put<Row>('builds', { ...current, restoreAttempts: attempts, updatedAt: Date.now(), v: Number(current.v ?? 0) + 1 });
      systemMessage(current, current.runs?.at(-1)?.phase ?? 'implement_revision', { kind: 'restore_failed', error });
      return store().put<Row>('builds', { ...current, pendingRestore: null, restoreAttempts: 0, updatedAt: Date.now(), v: Number(current.v ?? 0) + 1 });
    });
    if (next) publish(next.teamId, 'build', next);
    return { ok: false, error };
  } finally { merging().delete(buildId); }
}

// The Build's own worktree only: it must sit on the Build's branch inside the data directory's
// worktrees folder, never the bound repository's checkout.
async function rewindWorktree(build: Row, sha: string): Promise<void> {
  if (!build.worktreePath || !existsSync(build.worktreePath)) throw new Error('workspace_missing');
  const root = realpathSync(resolve(store().dataDir, 'worktrees')) + sep; const path = realpathSync(build.worktreePath);
  if (!path.startsWith(root)) throw new Error('workspace_missing');
  const git = (args: string[]) => exec('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: build.worktreePath, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).then(r => r.stdout.trim());
  if (realpathSync(await git(['rev-parse', '--show-toplevel'])) !== path) throw new Error('workspace_missing');
  if (await git(['symbolic-ref', '-q', 'HEAD']) !== `refs/heads/${build.branch}`) throw new Error('branch_moved');
  await git(['cat-file', '-e', `${sha}^{commit}`]).catch(() => { throw new Error('checkpoint commit no longer available — cannot restore code'); });
  await git(['reset', '-q', '--hard', sha]);
  await git(['clean', '-fdq']);
}

// truncateSessionFile (machine-dist.js:5476) on the session pi continues (its newest .jsonl,
// SessionManager.continueRecent): keep the header and the entries up to the checkpoint leaf; no
// leaf, or a leaf no longer in the file, leaves the header only (a fresh session).
function truncateSession(dir: string, leaf: string | null): void {
  if (!existsSync(dir)) return;
  const files = readdirSync(dir).filter(name => name.endsWith('.jsonl')).map(name => join(dir, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  const file = files[0];
  if (!file) return;
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  if (!lines.length) return;
  const kept = [lines[0]];
  let found = false;
  if (leaf) for (const line of lines.slice(1)) { kept.push(line); let id: unknown; try { id = JSON.parse(line).id; } catch {} if (id === leaf) { found = true; break; } }
  writeFileSync(file, (found ? kept : [lines[0]]).join('\n') + '\n');
}

// Startup: a rewind interrupted between history truncation and the restore step lands now.
export async function recoverRestores(): Promise<void> {
  for (const build of store().list<Row>('builds')) if (build.pendingRestore) await ensurePhysicalRestore(build.id);
  for (const thread of store().list<Row>('threads')) if (thread.pendingRestore) await applyChiefRestore(thread.id);
}
export { runAnchorId };


// Chief has no Git worktree: restore its transcript and persistent pi session, leaving effects
// already performed by tools (created/deleted resources, memory, schedules) in place.
export function chiefRestorePoints(threadId: string): string[] {
  return messagesOf(threadId).filter(m => m.role === 'user' && m.origin !== 'steer' && !m.automatic).map(m => m.id);
}
function chiefSessionFile(threadId: string): string | undefined {
  const dir = store().get<Row>('threads', threadId)?.runtimeSessions?.chief?.directory ?? join(store().dataDir, 'pi', 'sessions', threadId);
  if (!existsSync(dir)) return undefined;
  return readdirSync(dir).filter(name => name.endsWith('.jsonl')).map(name => join(dir, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}
// New turns persist their exact leaf. Older histories use the pi entry timestamps before the
// target user turn; do not match by content (the same message may have been sent several times).
function chiefLeafBefore(threadId: string, target: Row, kept: Row[]): string | null {
  const previous = [...kept].reverse().find(m => m.role === 'assistant');
  if (previous && previous.sessionLeafEntryId !== undefined) return previous.sessionLeafEntryId;
  const file = chiefSessionFile(threadId);
  if (!file) { if (kept.some(m => m.role !== 'system')) throw new RunError(409, 'restore_session_missing'); return null; }
  let leaf: string | null = null;
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(1)) {
    const entry = JSON.parse(line);
    if (typeof entry.id === 'string' && Date.parse(entry.timestamp) < target.createdAt) leaf = entry.id;
  }
  if (!leaf && kept.some(m => m.role !== 'system')) throw new RunError(409, 'restore_session_missing');
  return leaf;
}
export function ensureChiefRestore(threadId: string, publish: Publish = () => {}): boolean {
  const thread = store().get<Row>('threads', threadId);
  if (!thread?.pendingRestore) return true;
  if (activeRunOf(threadId)) return false;
  if (thread.pendingRestore.native) return false;
  try {
    const file = thread.pendingRestore.replay ? undefined : chiefSessionFile(threadId); const leaf = thread.pendingRestore.leaf as string | null;
    if (!file && leaf) throw new Error('restore_session_missing');
    if (file) {
      const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
      const end = leaf ? lines.findIndex((line, index) => index > 0 && JSON.parse(line).id === leaf) : 0;
      if (end < 0 || !lines.length) throw new Error('restore_session_missing');
      // Atomic same-directory replacement: a failed write never leaves a half JSONL session.
      const temp = `${file}.restore-tmp`;
      writeFileSync(temp, lines.slice(0, end + 1).join('\n') + '\n', { mode: 0o600 });
      renameSync(temp, file);
    }
    const next = store().put('threads', { ...thread, pendingRestore: null, restoreError: null, updatedAt: Date.now(), v: Number(thread.v ?? 0) + 1 });
    publish(thread.teamId, 'chief_thread', next); return true;
  } catch {
    const next = store().put('threads', { ...thread, restoreError: 'restore_session_missing', v: Number(thread.v ?? 0) + 1 });
    publish(thread.teamId, 'chief_thread', next); return false;
  }
}
async function applyChiefRestore(threadId: string, publish: Publish = () => {}): Promise<boolean> {
  const thread = store().get<Row>('threads', threadId); const native = thread?.pendingRestore?.native;
  if (!native) return ensureChiefRestore(threadId, publish);
  if (activeRunOf(threadId)) return false;
  try {
    if (!isExternalRuntime(native.runtime)) throw new Error('restore_session_missing');
    await restoreNative(native.directory, native.runtime, native.leaf);
    const current = store().get<Row>('threads', threadId)!;
    const next = store().put('threads', { ...current, pendingRestore: null, restoreError: null, v: Number(current.v ?? 0) + 1 }); publish(thread!.teamId, 'chief_thread', next); return true;
  } catch { const current = store().get<Row>('threads', threadId)!; const next = store().put('threads', { ...current, restoreError: 'restore_session_missing' }); publish(thread!.teamId, 'chief_thread', next); return false; }
}
export async function restoreChief(threadId: string, body: Body, publish: Publish): Promise<{ ok: true; historyEpoch: number; restored: boolean; error?: string }> {
  const thread = store().get<Row>('threads', threadId);
  if (!thread) throw new RunError(404, 'thread_not_found');
  if (activeRunOf(threadId) || thread.activeRun) throw new RunError(409, 'run_active');
  if (!await applyChiefRestore(threadId, publish)) throw new RunError(409, 'restore_pending');
  const messages = messagesOf(threadId); const cut = messages.findIndex(m => m.id === body.toMessageId && m.role === 'user' && m.origin !== 'steer' && !m.automatic);
  if (cut < 0 || body.documentId != null) throw new RunError(400, 'invalid_restore_point');
  const kept = messages.slice(0, cut); const dropped = messages.slice(cut); const dropIds = new Set(dropped.map(m => m.id));
  const previous = [...kept].reverse().find(m => m.role === 'assistant');
  const session = thread.runtimeSessions?.chief;
  const crossSession = !!session && !!previous && (previous.sessionId !== session.id || (previous.runtime ?? 'pi') !== session.runtime);
  const native = !crossSession && isExternalRuntime(session?.runtime) ? { directory: session.directory, runtime: session.runtime, leaf: previous?.sessionLeafEntryId ?? null } : undefined;
  const leaf = crossSession || native ? null : chiefLeafBefore(threadId, messages[cut], kept);
  const docs = store().list<Row>('documents').filter(d => d.buildId === threadId);
  const reopened: Row[] = [];
  const next = store().transaction(() => {
    for (const message of dropped) store().delete('messages', message.id);
    for (const steer of store().list<Row>('steers').filter(s => s.conversationId === threadId)) if (dropIds.has(steer.runId) || dropIds.has(steer.id) || steer.createdAt >= messages[cut].createdAt) store().delete('steers', steer.id);
    for (const doc of docs) {
      if (dropIds.has(doc.runId)) store().delete('documents', doc.id);
      else if (doc.kind === 'question' && dropIds.has(doc.answerRunId)) {
        const { answer: _a, answeredAt: _t, answerRunId: _r, ...rest } = doc;
        reopened.push(store().put('documents', rest as Row));
      }
      // Decided confirm/input cards stay decided: rewinding chat never repeats their effects.
    }
    const last = [...kept].reverse().find(m => m.role === 'assistant');
    const lastUser = [...kept].reverse().find(m => m.role === 'user');
    return store().put('threads', { ...thread, historyEpoch: Number(thread.historyEpoch ?? 0) + 1,
      ...(crossSession ? replayAfterRestore(thread) : {}),
      pendingRestore: { leaf, at: Date.now(), ...(native ? { native } : {}), ...(crossSession ? { replay: true } : {}) }, lastTurnAt: last?.createdAt ?? null, lastUserAt: lastUser?.createdAt ?? null,
      lastTurnFailed: !!last?.isError, activeRun: false, updatedAt: Date.now(), v: Number(thread.v ?? 0) + 1 });
  });
  publish(thread.teamId, 'chief_thread', next);
  for (const doc of reopened) publish(thread.teamId, 'document', doc);
  const restored = await applyChiefRestore(threadId, publish);
  emit(threadId, { type: 'history_restored', historyEpoch: next.historyEpoch });
  return { ok: true, historyEpoch: next.historyEpoch, restored, ...(!restored ? { error: 'restore_session_missing' } : {}) };
}
