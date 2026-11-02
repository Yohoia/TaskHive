// Local adaptation of executor/src/lib/workspace.ts's conversation-worktree contract. Read-only
// repository browsing (branches/tree/commits/file/raw) lives in repository.ts.
// The recovered implementation requires cloud clones/auth/fetch; local projects instead bind
// an existing repository and branch from its committed HEAD, without resetting the user's tree.
// Per-turn checkpoints (commitCheckpoint ~:274), the diff the change review reads (DiffResponse,
// packages/types/src/build.ts) and the merge landing (landBranch ~:473) all run on real Git.
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { existsSync } from 'node:fs';
import { RunError } from './runs';
import { CHANGES_DIFF_MAX_BYTES, CHANGES_DIFF_MAX_FILE_BYTES, type ChangesSummary, type DiffFile, type DiffResponse } from '../../packages/types/src/build';

const exec = promisify(execFile);
// The original's CHECKPOINT_IDENTITY (workspace.ts:236), named for this app. Hooks are off for
// every call (core.hooksPath), the original's MERGE_CONFIG/--no-verify doctrine.
const IDENTITY = ['-c', 'user.name=TaskHive', '-c', 'user.email=noreply@taskhive.local'];
const MAX_OUTPUT = 64 * 1024 * 1024;
type GitResult = { code: number; stdout: string; overflow?: boolean };
async function run(cwd: string, args: string[]): Promise<GitResult> {
  try {
    const { stdout } = await exec('git', ['--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', ...args], {
      cwd, timeout: 60000, maxBuffer: MAX_OUTPUT,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
    });
    return { code: 0, stdout };
  } catch (error) {
    const failure = error as { code?: number | string; stdout?: string };
    if (failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return { code: -1, stdout: '', overflow: true };
    return { code: typeof failure.code === 'number' ? failure.code : -1, stdout: failure.stdout ?? '' };
  }
}
async function git(cwd: string, args: string[], ok: number[] = [0]): Promise<string> {
  const result = await run(cwd, args);
  if (result.overflow) throw new RunError(413, 'diff_too_large');
  if (!ok.includes(result.code)) throw new RunError(409, 'git_operation_failed');
  return result.stdout;
}
const splitNul = (out: string) => out.split('\0').filter(Boolean);

export async function inspectRepository(path: unknown) {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) throw new RunError(400, 'invalid_repository_path');
  let localPath: string;
  try { localPath = await realpath(path); } catch { throw new RunError(400, 'repository_not_found'); }
  // The import screen's checks (local_import.* in web entry module 1150), as codes: a folder that
  // is no repository, not its top level, or a repository without a commit to branch from.
  const top = await run(localPath, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0) throw new RunError(409, 'not_a_git_repository');
  if (await realpath(top.stdout.trim()) !== localPath) throw new RunError(400, 'repository_root_required');
  const commit = await run(localPath, ['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  if (commit.code !== 0) throw new RunError(409, 'repository_no_commits');
  const head = commit.stdout.trim();
  const defaultBranch = (await git(localPath, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  return { localPath, defaultBranch, head };
}

// A build starts from the project's default branch (the branch checked out when it was bound),
// whatever the user's folder has checked out now; a repository bound on a detached HEAD uses HEAD.
export async function createWorkspace(dataDir: string, buildId: string, localPath: string, defaultBranch: string) {
  const repo = await inspectRepository(localPath);
  const tip = defaultBranch && defaultBranch !== 'HEAD' ? await run(repo.localPath, ['rev-parse', '--verify', '-q', `refs/heads/${defaultBranch}^{commit}`]) : null;
  if (tip && tip.code !== 0) throw new RunError(409, 'default_branch_missing');
  const baseSha = tip ? tip.stdout.trim() : repo.head;
  const root = join(dataDir, 'worktrees');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const worktreePath = join(root, buildId);
  const branch = `taskhive/${buildId}`;
  if (existsSync(worktreePath)) {
    // Restart during queue preparation: reuse only this build's verified worktree, never reset it.
    const top = (await git(worktreePath, ['rev-parse', '--show-toplevel'])).trim();
    if (await realpath(top) !== await realpath(worktreePath) || (await git(worktreePath, ['symbolic-ref', '-q', 'HEAD'])).trim() !== `refs/heads/${branch}`) throw new RunError(409, 'workspace_mismatch');
    const head = (await git(worktreePath, ['rev-parse', 'HEAD'])).trim();
    return { worktreePath, branch, baseSha: head, headSha: head, repositoryPath: repo.localPath, defaultBranch };
  }
  await git(repo.localPath, ['worktree', 'add', '-q', '-b', branch, worktreePath, baseSha]);
  return { worktreePath, branch, baseSha, headSha: baseSha, repositoryPath: repo.localPath, defaultBranch };
}

// A durable automatic retry may outlive edits made by the user or a backup restore. Never
// replay it over a moved branch or a dirty worktree, even if its original turn used no tools.
export async function workspaceAtCheckpoint(path: string, sha: string): Promise<boolean> {
  if (!path || !sha || !existsSync(path)) return false;
  const head = await run(path, ['rev-parse', 'HEAD']);
  const status = await run(path, ['status', '--porcelain']);
  return head.code === 0 && head.stdout.trim() === sha && status.code === 0 && !status.stdout.trim();
}

// TaskHive-only (backup restore, backup.ts): a backup carries no worktrees, so a restored Build gets
// its worktree back by checking out its own existing branch `taskhive/<buildId>` at the same place
// createWorkspace uses. Nothing else in the repository moves: no new branch, no reset, no prune.
// The only registration replaced is a stale one for this branch whose directory is gone (`git
// worktree add --force`); a branch checked out in a directory that still exists is left alone.
export type RecreateOutcome = 'recreated' | 'repository_missing' | 'branch_missing' | 'branch_checked_out' | 'failed';
export async function recreateWorkspace(dataDir: string, build: { id: string; branch?: string; repositoryPath?: string }): Promise<{ outcome: RecreateOutcome; worktreePath?: string; tip?: string }> {
  const branch = build.branch;
  if (!branch || !/^taskhive\/[\w-]+$/.test(branch)) return { outcome: 'branch_missing' };
  let repository: string;
  try { repository = (await inspectRepository(build.repositoryPath)).localPath; } catch { return { outcome: 'repository_missing' }; }
  const tip = await run(repository, ['rev-parse', '--verify', '-q', `refs/heads/${branch}^{commit}`]);
  if (tip.code !== 0) return { outcome: 'branch_missing' };
  const root = join(dataDir, 'worktrees');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const worktreePath = join(await realpath(root), build.id);
  if (existsSync(worktreePath)) return { outcome: 'failed' };
  const listed = await run(repository, ['worktree', 'list', '--porcelain', '-z']);
  if (listed.code !== 0) return { outcome: 'failed' };
  // `-z` records: fields separated by NUL, records by an empty field.
  let stale = false;
  for (const record of listed.stdout.split('\0\0')) {
    const fields = record.split('\0');
    const path = fields.find(f => f.startsWith('worktree '))?.slice(9);
    if (!path || !fields.includes(`branch refs/heads/${branch}`)) continue;
    if (existsSync(path)) return { outcome: 'branch_checked_out' };
    stale = true;
  }
  const added = await run(repository, ['worktree', 'add', '-q', ...(stale ? ['--force'] : []), worktreePath, branch]);
  return added.code === 0 ? { outcome: 'recreated', worktreePath, tip: tip.stdout.trim() } : { outcome: 'failed' };
}

// Independent reviews and conflict resolution use private detached checkouts. Persistent Build
// worktrees never use the remove helper.
export async function createDetachedWorkspace(path: string, repository: string, sha: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await git(repository, ['worktree', 'add', '--detach', '-q', path, sha]);
}
export async function removeDetachedWorkspace(path: string, repository: string): Promise<void> {
  if (existsSync(path)) await git(repository, ['worktree', 'remove', '--force', path]);
}

// commitCheckpoint (workspace.ts:274): stage the whole worktree and commit when anything changed;
// answer HEAD as the turn's code anchor. Runs only inside the build's own worktree and branch.
// Not carried over: nested commit-less repository skipping and the ignored-file index prune.
export async function commitCheckpoint(cwd: string, stepId: string, message?: string): Promise<{ sha?: string; error?: string }> {
  try {
    await git(cwd, ['add', '-A']);
    if ((await git(cwd, ['status', '--porcelain', '--untracked-files=no'])).trim()) {
      await git(cwd, [...IDENTITY, 'commit', '--no-verify', '-q', '-m', message ?? `chore: checkpoint ${stepId}`]);
    }
    return { sha: (await git(cwd, ['rev-parse', 'HEAD'])).trim() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'checkpoint_failed' };
  }
}

// The stop dialog's discard (chat.stop_discard_label): the worktree goes back to the checkpoint
// the turn started from. Ignored files the turn created are left in place.
export async function restoreCheckpoint(cwd: string, sha: string): Promise<void> {
  await git(cwd, ['reset', '-q', '--hard', sha]);
  await git(cwd, ['clean', '-fdq']);
}

// Diff identity vs base: Build.diffHash is sha256 of `git diff --raw` (index.ts:2003), null when
// identical; ChangesSummary from numstat (binary files count 0/0).
export async function changesIdentity(cwd: string, base: string, head: string): Promise<{ diffHash: string | null; changesSummary: ChangesSummary }> {
  const raw = await git(cwd, ['diff', '--raw', '--no-ext-diff', base, head]);
  const parts = splitNul(await git(cwd, ['diff', '--numstat', '-z', '-M', base, head]));
  const files: ChangesSummary['files'] = [];
  for (let i = 0; i < parts.length; i++) {
    const [adds, dels, path] = parts[i].split('\t');
    const name = path || (i += 2, parts[i]);
    files.push({ path: name, additions: Number(adds) || 0, deletions: Number(dels) || 0 });
  }
  return {
    diffHash: raw.trim() ? createHash('sha256').update(raw).digest('hex') : null,
    changesSummary: { files, additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0) },
  };
}

function patchPath(chunk: string): string {
  return /^\+\+\+ b\/(.*)$/m.exec(chunk)?.[1] ?? /^rename to (.*)$/m.exec(chunk)?.[1]
    ?? /^--- a\/(.*)$/m.exec(chunk)?.[1] ?? /^diff --git a\/.* b\/(.*)$/m.exec(chunk)?.[1] ?? '';
}
// One `diff --git` section → DiffFile. Counts come from the hunks, so an omitted file keeps them.
function toDiffFile(chunk: string): DiffFile & { hunked: boolean } {
  const start = chunk.search(/^@@/m);
  let additions = 0, deletions = 0;
  if (start >= 0) for (const line of chunk.slice(start).split('\n')) {
    if (line[0] === '+') additions++;
    else if (line[0] === '-') deletions++;
  }
  return { path: patchPath(chunk), additions, deletions, patch: chunk.replace(/\n$/, ''), hunked: start >= 0 };
}
const sections = (out: string) => out.split(/^(?=diff --git )/m).filter(part => part.startsWith('diff --git '));
const headerOf = (patch: string) => { const at = patch.search(/^@@/m); return at < 0 ? patch : patch.slice(0, at).replace(/\n$/, ''); };

// DiffResponse (index.ts:2735–2765) of base..head at standard context. A file past
// CHANGES_DIFF_MAX_FILE_BYTES keeps only its header lines (omitted 'too_large'); once the response
// passes CHANGES_DIFF_MAX_BYTES the rest are 'budget' and load on demand through diffFile.
export async function diffResponse(cwd: string, base: string, head: string): Promise<DiffResponse> {
  const shas = { mergeBaseSha: base, headSha: head };
  const result = await run(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-M', '-U3', base, head]);
  if (result.overflow) return { isGit: true, files: [], ...shas, unavailableReason: 'too_large', limitBytes: CHANGES_DIFF_MAX_BYTES };
  if (result.code !== 0) return { isGit: true, files: [], ...shas, unavailableReason: 'unavailable' };
  let used = 0;
  const files = sections(result.stdout).map(chunk => {
    const { hunked, ...file } = toDiffFile(chunk);
    const bytes = Buffer.byteLength(file.patch);
    if (bytes > CHANGES_DIFF_MAX_FILE_BYTES) return { ...file, patch: headerOf(file.patch), omitted: 'too_large' as const };
    if (used + bytes > CHANGES_DIFF_MAX_BYTES) return { ...file, patch: headerOf(file.patch), omitted: 'budget' as const, canExpand: true };
    used += bytes;
    return hunked ? { ...file, canExpand: true } : file;
  });
  return { isGit: true, files, ...shas };
}

// GET /api/documents/:id/diff/file — one file at full context (no canExpand).
export async function diffFile(cwd: string, base: string, head: string, path: string): Promise<DiffFile> {
  const out = await git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-M', '-U100000000', base, head, '--', path]);
  const chunk = sections(out)[0];
  if (!chunk) throw new RunError(404, 'file_not_found');
  const { hunked: _hunked, ...file } = toDiffFile(chunk);
  return file;
}

// Plan versions are Markdown, not commits: compare them with git's own --no-index diff over two
// temporary files under the data directory (path shown as plan.md).
export async function textDiff(dataDir: string, before: string, after: string): Promise<DiffResponse> {
  const dir = join(dataDir, 'tmp', randomUUID());
  try {
    await mkdir(join(dir, 'a'), { recursive: true, mode: 0o700 }); await mkdir(join(dir, 'b'));
    // Plans are stored trimmed; a final newline keeps an appended step from rewriting the last line.
    const line = (value: string) => value.endsWith('\n') ? value : `${value}\n`;
    await writeFile(join(dir, 'a', 'plan.md'), line(before)); await writeFile(join(dir, 'b', 'plan.md'), line(after));
    const out = await git(dir, ['diff', '--no-index', '--no-prefix', '--no-color', '-U3', '--', 'a/plan.md', 'b/plan.md'], [0, 1]);
    return { isGit: false, files: sections(out).map(chunk => { const { hunked: _hunked, ...file } = toDiffFile(chunk); return { ...file, path: 'plan.md' }; }) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

// ── Merge landing ────────────────────────────────────────────────────────────────────────────
// landBranch (workspace.ts:473) lands a merge with git's fast-forward rule as the compare-and-set:
// a default branch that moved is refused, never overwritten. Locally the merge commit is built
// with `git merge-tree --write-tree` (Git ≥ 2.38) so no worktree is touched until it is known to
// be clean; landing then fast-forwards the default branch. Where that branch is checked out
// (normally the user's own folder) git itself does the fast-forward, after refusing a dirty tree;
// elsewhere update-ref with the expected old value. A conflict carries the pinned target SHA
// to the separate resolution turn; this function leaves both branches untouched on conflict.
interface WorktreeEntry { path: string; branch?: string }
export class MergeConflictError extends RunError {
  constructor(readonly targetSha: string) { super(409, 'merge_conflict'); }
}
async function worktrees(repo: string): Promise<WorktreeEntry[]> {
  return (await git(repo, ['worktree', 'list', '--porcelain'])).split('\n\n').map(block => ({
    path: /^worktree (.*)$/m.exec(block)?.[1] ?? '',
    branch: /^branch (.*)$/m.exec(block)?.[1],
  })).filter(entry => entry.path);
}
const isAncestor = async (cwd: string, a: string, b: string) => (await run(cwd, ['merge-base', '--is-ancestor', a, b])).code === 0;

export async function landBuild(input: { repositoryPath: string; worktreePath: string; branch: string; defaultBranch: string; headSha: string }): Promise<{ sha: string; base: string }> {
  const { repositoryPath: repo, defaultBranch } = input;
  if (!defaultBranch || defaultBranch === 'HEAD') throw new RunError(409, 'merge_target_missing');
  const ref = `refs/heads/${defaultBranch}`;
  const tip = await run(repo, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
  if (tip.code !== 0) throw new RunError(409, 'merge_target_missing');
  const base = tip.stdout.trim();
  const checkedOut = (await worktrees(repo)).find(entry => entry.branch === ref);
  if (checkedOut && (await git(checkedOut.path, ['status', '--porcelain', '--untracked-files=no'])).trim()) throw new RunError(409, 'merge_worktree_dirty');
  let sha = input.headSha;
  if (await isAncestor(repo, sha, base)) sha = base; // an earlier landing already succeeded
  else if (!await isAncestor(repo, base, sha)) {
    const merged = await run(repo, ['merge-tree', '--write-tree', base, sha]);
    if (merged.code === 1) throw new MergeConflictError(base);
    if (merged.code !== 0) throw new RunError(409, 'git_operation_failed');
    const tree = merged.stdout.split('\n')[0].trim();
    sha = (await git(repo, [...IDENTITY, 'commit-tree', tree, '-p', base, '-p', input.headSha, '-m', `Merge branch '${input.branch}' into ${defaultBranch}`])).trim();
  }
  if (checkedOut) {
    // Never touch the user's uncommitted work: staged or unstaged tracked changes refuse the
    // landing; git's own ff refuses to overwrite untracked files.
    if ((await git(checkedOut.path, ['status', '--porcelain', '--untracked-files=no'])).trim()) throw new RunError(409, 'merge_worktree_dirty');
    if ((await git(checkedOut.path, ['rev-parse', 'HEAD'])).trim() !== base) throw new RunError(409, 'merge_base_moved');
    if ((await run(checkedOut.path, ['merge', '--ff-only', '--no-edit', '-q', sha])).code !== 0) throw new RunError(409, 'merge_worktree_dirty');
  } else if ((await run(repo, ['update-ref', '-m', `taskhive: merge ${input.branch}`, ref, sha, base])).code !== 0) {
    throw new RunError(409, 'merge_base_moved');
  }
  // Bring the build branch to the landed commit too (its worktree is clean between turns); a
  // failure here leaves the default branch landed and the build branch where it was.
  if (sha !== input.headSha) await run(input.worktreePath, ['merge', '--ff-only', '-q', sha]);
  return { sha, base };
}

export interface MergeAttempt { path: string; repository: string; startSha: string; targetSha: string }

// Reuse a stopped/failed attempt only when its Git anchors still match. Unknown contents are
// never reset or removed here; the caller can preserve them and allocate another checkout.
export async function reusableMergeAttempt(input: MergeAttempt): Promise<boolean> {
  if (!existsSync(input.path)) return false;
  try {
    const head = (await git(input.path, ['rev-parse', 'HEAD'])).trim();
    const merge = await run(input.path, ['rev-parse', '--verify', '-q', 'MERGE_HEAD']);
    return (head === input.startSha && merge.code === 0 && merge.stdout.trim() === input.targetSha)
      || (merge.code !== 0 && head !== input.startSha && await isAncestor(input.path, input.startSha, head) && await isAncestor(input.path, input.targetSha, head));
  } catch { return false; }
}

export async function prepareMergeAttempt(input: MergeAttempt): Promise<string[]> {
  if (!await reusableMergeAttempt(input)) {
    if (existsSync(input.path)) throw new RunError(409, 'merge_attempt_changed');
    await createDetachedWorkspace(input.path, input.repository, input.startSha);
    const merged = await run(input.path, [...IDENTITY, 'merge', '--no-commit', '--no-ff', '--no-edit', input.targetSha]);
    if (![0, 1].includes(merged.code)) throw new RunError(409, 'git_operation_failed');
  }
  return splitNul(await git(input.path, ['diff', '--name-only', '--diff-filter=U', '-z']));
}

// No model claim can make a merge succeed: verify Git's actual parents and reject remaining
// conflict markers/index entries before making a checkpoint. The default branch is untouched.
export async function commitMergeAttempt(input: MergeAttempt, stepId: string, message?: string): Promise<string> {
  const head = (await git(input.path, ['rev-parse', 'HEAD'])).trim();
  const merge = await run(input.path, ['rev-parse', '--verify', '-q', 'MERGE_HEAD']);
  const pendingMerge = head === input.startSha && merge.code === 0 && merge.stdout.trim() === input.targetSha;
  const committedMerge = merge.code !== 0 && head !== input.startSha && await isAncestor(input.path, input.startSha, head) && await isAncestor(input.path, input.targetSha, head);
  if (!pendingMerge && !committedMerge) throw new RunError(409, 'merge_attempt_changed');
  if ((await git(input.path, ['ls-files', '-u'])).trim()) throw new RunError(409, 'merge_unresolved');
  await git(input.path, ['add', '-A']);
  // Compare with the pinned target, not HEAD: an agent may have committed despite the
  // prompt. Include new files too, without silently staging unresolved index entries.
  const check = await run(input.path, ['diff', '--check', input.targetSha, '--']);
  if (/leftover conflict marker/.test(check.stdout)) throw new RunError(409, 'merge_unresolved');
  // Whitespace warnings do not decide merge validity; conflict markers above always fail.
  if (![0, 1, 2].includes(check.code)) throw new RunError(409, 'git_operation_failed');
  if (pendingMerge || (await git(input.path, ['status', '--porcelain'])).trim()) {
    await git(input.path, [...IDENTITY, 'commit', '--no-verify', '--allow-empty', '-q', '-m', message ?? `chore: resolve merge ${stepId}`]);
  }
  const sha = (await git(input.path, ['rev-parse', 'HEAD'])).trim();
  if (!await isAncestor(input.path, input.startSha, sha) || !await isAncestor(input.path, input.targetSha, sha)) throw new RunError(409, 'merge_unresolved');
  return sha;
}

// Idempotent adoption: handles a restart after the ff succeeded but before SQLite was updated.
// No reset/force is used, and manually changed producer files or commits are never discarded.
export async function adoptMergeCandidate(worktree: string, startSha: string, candidate: string): Promise<void> {
  if ((await git(worktree, ['status', '--porcelain'])).trim()) throw new RunError(409, 'merge_worktree_dirty');
  const head = (await git(worktree, ['rev-parse', 'HEAD'])).trim();
  if (head === candidate) return;
  if (head !== startSha) throw new RunError(409, 'merge_base_moved');
  if ((await run(worktree, ['merge', '--ff-only', '--no-edit', '-q', candidate])).code !== 0) throw new RunError(409, 'merge_base_moved');
  if ((await git(worktree, ['rev-parse', 'HEAD'])).trim() !== candidate) throw new RunError(409, 'merge_base_moved');
}
