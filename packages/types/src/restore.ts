// Checkpoint rewind. Narrow recovery of index.ts:1464–1467 (canRestoreInPhase), 1941–1951
// (RestoreCheckpoint) and 2015–2027 (Build.pendingRestore / historyEpoch), plus the restore points
// the web client offers: a turn's anchor message (module 1614 restore control → POST
// /api/conversations/:id/restore {toMessageId}) and a document version's `restoreMessageId` (module
// 1441 version picker → {toMessageId, documentId}). The original computes restoreMessageId on its
// server (source not recovered); here it is the anchor of the turn after the one that produced the
// version, reconstructed from the hint "restorable once the conversation moves on".
export const canRestoreInPhase = (p: string | null | undefined): boolean => p === 'confirm' || p === 'review' || p === 'failed';
// Local extension of RestoreCheckpoint: a Build keeps a plan and an implement pi session, so the
// checkpoint carries one session leaf per track (null = rewind that session to empty).
export interface LocalRestoreCheckpoint { commitSha: string; sessions: Partial<Record<'plan' | 'implement', string | null>>; at: number }
// The original gives a failing machine-side rewind 3 attempts before the restore_failed notice.
export const MAX_RESTORE_ATTEMPTS = 3;
export interface RestoreRun { id: string; phase: string; userMessageId?: string; createdAt: number }
// The message that opened a turn: its user bubble, or the system notice written as `${runId}:system`
// (plan_confirmed, turn_retried, review_requested, merge_started).
export const runAnchorId = (run: RestoreRun): string => run.userMessageId ?? `${run.id}:system`;
const taskAnchor = (buildId: string) => `${buildId}:task`;
// Every turn's anchor except the build's opening task message: rewinding to before the first turn
// would rewind the whole conversation, which the local build does not offer.
// An AI review's revision turn opens on a synthetic `${reviewRunId}:revision` message; rewinding it
// goes back to just before the review notice (llms-full.txt "Rewinding"), i.e. drops the round.
export function restoreAnchors(buildId: string, runs: RestoreRun[]): Map<string, string> {
  const anchors = new Map<string, string>();
  for (const run of runs) {
    const anchor = runAnchorId(run);
    if (anchor === taskAnchor(buildId) || anchors.has(anchor)) continue;
    const review = anchor.endsWith(':revision') ? runs.find(r => `${r.id}:revision` === anchor && (r.phase === 'plan_review' || r.phase === 'implement_review')) : undefined;
    anchors.set(anchor, review?.id ?? run.id);
  }
  return anchors;
}
// A version's restore point: the anchor of the first turn after the one that produced it (a plan
// reused from an earlier build has no producing turn, so the build's first turn). None for the
// newest version until the conversation moves on.
export function versionRestorePoint(buildId: string, runs: RestoreRun[], doc: { runId?: string }): string | undefined {
  const index = doc.runId ? runs.findIndex(run => run.id === doc.runId) : -1;
  if (doc.runId && index < 0) return undefined;
  const next = runs[index + 1];
  if (!next) return undefined;
  const anchor = runAnchorId(next);
  return anchor === taskAnchor(buildId) ? undefined : anchor;
}
