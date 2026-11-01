// Read-only browsing of a project's bound local repository: the original's platform repo-browser
// routes (web entry modules 1487 ProjectFilesView, 1417 FileSource, 1369 usePreviewToken, 1418
// downloadRepoFile; wire shapes packages/types/src/repository.ts). The original reads its hosted
// Git; locally every answer comes from committed objects of the user's own repository
// (for-each-ref / ls-tree / log / cat-file at a resolved commit). The working tree is never read,
// so a path cannot leave the repository: `..` is refused, and symlinks resolve inside the commit's
// tree through git's own `cat-file --follow-symlinks`, which reports a target outside it instead
// of following it. Nothing here writes to the repository.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { getStore } from './store';
import { RunError } from './runs';
import {
  REPO_COMMITS_PAGE, REPO_FILE_MAX_BYTES, REPO_PREVIEW_TOKEN_TTL_MS, REPO_RAW_MAX_BYTES, REPO_TREE_MAX_ENTRIES,
  type BranchTodoRef, type ProjectBranchesResponse, type ProjectCommit, type ProjectCommitsResponse, type ProjectTreeResponse, type RepoTreeEntry,
} from '../../packages/types/src/repository';

type Row = { id: string; [key: string]: any };
const BASE = ['--no-pager', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', '-c', 'log.showSignature=false'];
const SHA = /^[0-9a-f]{40}$/i;

function git(cwd: string, args: string[], input?: string, limit = 64 * 1024 * 1024): Promise<{ code: number; stdout: Buffer }> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', [...BASE, ...args], {
      cwd, timeout: 30000, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' },
    });
    const chunks: Buffer[] = []; let length = 0, over = false;
    child.stdout!.on('data', (chunk: Buffer) => { length += chunk.length; if (length > limit) { over = true; child.kill(); } else chunks.push(chunk); });
    child.on('error', error => reject((error as NodeJS.ErrnoException).code === 'ENOENT' ? new RunError(409, existsSync(cwd) ? 'git_missing' : 'repository_not_found') : error));
    child.on('close', code => (over ? reject(new RunError(413, 'too_large')) : resolve({ code: code ?? -1, stdout: Buffer.concat(chunks) })));
    if (input !== undefined) { child.stdin!.on('error', () => {}); child.stdin!.end(input); }
  });
}
async function gitText(cwd: string, args: string[]): Promise<string> {
  const result = await git(cwd, args);
  if (result.code !== 0) throw new RunError(409, 'git_operation_failed');
  return result.stdout.toString('utf8');
}

// The original's FileSource reads `repo_not_linked` for a project without a repository.
function repoOf(project: Row): string {
  if (!project.localPath) throw new RunError(409, 'repo_not_linked');
  return project.localPath;
}

async function branchList(repo: string): Promise<{ name: string; time: number }[]> {
  const out = await gitText(repo, ['for-each-ref', '--format=%(refname)%00%(committerdate:unix)', 'refs/heads']);
  return out.split('\n').filter(Boolean).map(line => {
    const [ref, time] = line.split('\0');
    return { name: ref.slice('refs/heads/'.length), time: Number(time) * 1000 };
  });
}

// `?ref=` is a branch of this repository or a full commit SHA (the History tab's snapshot);
// empty means the project's default branch. Anything else is not a ref here (404, which the
// files page shows as "this branch or commit no longer exists").
async function resolveRef(repo: string, project: Row, ref: string | null | undefined): Promise<string> {
  const name = ref || project.defaultBranch || 'HEAD';
  if (name.length > 255 || name.startsWith('-') || /[\0-\x20\x7f~^:?*[\\]/.test(name)) throw new RunError(404, 'not_found');
  const target = name === 'HEAD' ? 'HEAD^{commit}' : SHA.test(name) ? `${name}^{commit}` : `refs/heads/${name}^{commit}`;
  const result = await git(repo, ['rev-parse', '--verify', '-q', target]);
  if (result.code !== 0) throw new RunError(404, 'not_found');
  return result.stdout.toString('utf8').trim();
}

// A repo-relative path as the client sends it (tree entries, `?path=`, raw URL tail).
export function repoPath(raw: unknown): string {
  if (typeof raw !== 'string' || !raw || raw.length > 4096 || /[\0-\x1f\x7f]/.test(raw)) throw new RunError(400, 'invalid_path');
  const parts = raw.split('/').filter(part => part && part !== '.');
  if (!parts.length || parts.includes('..')) throw new RunError(400, 'invalid_path');
  return parts.join('/');
}

// The blob at `path` in `sha`, following symlinks only within that commit's tree.
async function locate(repo: string, sha: string, path: string): Promise<{ oid: string; size: number }> {
  const result = await git(repo, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)', '--follow-symlinks'], `${sha}:${path}\n`);
  const line = result.stdout.toString('utf8').split('\n')[0] ?? '';
  const found = /^([0-9a-f]{40,64}) (\w+) (\d+)$/.exec(line);
  if (found) {
    if (found[2] !== 'blob') throw new RunError(404, 'not_found'); // a directory or submodule
    return { oid: found[1], size: Number(found[3]) };
  }
  if (line.startsWith('symlink ')) throw new RunError(403, 'symlink_outside_repository');
  throw new RunError(404, 'not_found'); // missing, dangling, loop, notdir
}

// GET /branches[?resolve=] — ProjectBranchesResponse. Local build branches are `taskhive/<buildId>`
// (workspace.ts createWorkspace), the counterpart of the original's tds/conv-<id>; branchTodos and
// staleRef resolve them through this server's builds.
export async function repoBranches(project: Row, resolve: string | null): Promise<ProjectBranchesResponse> {
  const repo = repoOf(project);
  const list = await branchList(repo);
  const branches = list.map(row => row.name);
  const branchTimes = Object.fromEntries(list.map(row => [row.name, row.time]));
  const store = getStore();
  const builds = store.list<Row>('builds').filter(row => row.projectId === project.id && row.repositoryPath === repo && row.branch);
  const todoRef = (todoId: string): BranchTodoRef | null => {
    const todo = store.get<Row>('todos', todoId);
    return todo ? { seqNum: todo.seqNum, title: todo.title, updatedAt: todo.updatedAt ?? todo.createdAt } : null;
  };
  const branchTodos: Record<string, BranchTodoRef> = {};
  for (const build of builds) if (branches.includes(build.branch)) { const ref = todoRef(build.todoId); if (ref) branchTodos[build.branch] = ref; }
  let staleRef: ProjectBranchesResponse['staleRef'];
  if (resolve && !branches.includes(resolve)) {
    const stale = builds.find(row => row.branch === resolve);
    const latest = stale && store.get<Row>('todos', stale.todoId)?.latestBuildId;
    const current = latest && store.get<Row>('builds', latest);
    const todo = stale && todoRef(stale.todoId);
    if (current?.branch && branches.includes(current.branch) && todo) staleRef = { requested: resolve, currentBranch: current.branch, todo };
  }
  return { branches, defaultBranch: project.defaultBranch || '', branchTodos, branchTimes, ...(staleRef ? { staleRef } : {}) };
}

// GET /tree?ref= — every leaf of the commit (`ls-tree -r -l`); directories are rebuilt by the client.
export async function repoTree(project: Row, ref: string | null): Promise<ProjectTreeResponse> {
  const repo = repoOf(project);
  const sha = await resolveRef(repo, project, ref);
  const entries: RepoTreeEntry[] = [];
  let truncated = false;
  for (const record of (await gitText(repo, ['ls-tree', '-r', '-l', '-z', sha])).split('\0')) {
    const match = /^(\d+) (blob|commit) [0-9a-f]+ +(\S+)\t([\s\S]+)$/.exec(record);
    if (!match) continue;
    if (entries.length >= REPO_TREE_MAX_ENTRIES) { truncated = true; break; }
    entries.push({ path: match[4], type: match[2] as RepoTreeEntry['type'], mode: match[1], size: match[3] === '-' ? null : Number(match[3]) });
  }
  return { sha, truncated, entries };
}

// GET /commits?ref= — one page of `git log` from the ref; nextCursor is the next page's ?ref=.
export async function repoCommits(project: Row, ref: string | null): Promise<ProjectCommitsResponse> {
  const repo = repoOf(project);
  const resolvedSha = await resolveRef(repo, project, ref);
  const out = await gitText(repo, ['log', '-n', String(REPO_COMMITS_PAGE + 1), '--format=%H%x00%h%x00%an%x00%ae%x00%at%x00%s', resolvedSha, '--']);
  const rows: ProjectCommit[] = out.split('\n').filter(Boolean).map(line => {
    const [sha, shortSha, authorName, authorEmail, at, subject] = line.split('\0');
    return { sha, shortSha, authorName, authorEmail, authoredAt: Number(at), subject: subject ?? '' };
  });
  return { resolvedSha, commits: rows.slice(0, REPO_COMMITS_PAGE), nextCursor: rows[REPO_COMMITS_PAGE]?.sha ?? null };
}

// GET /file?path=[&ref=] — UTF-8 text. Past REPO_FILE_MAX_BYTES 413 `too_large`; a NUL in the
// first 8000 bytes (git's own binary heuristic, xdiff buffer_is_binary) 422 `binary`.
export async function repoFile(project: Row, ref: string | null, rawPath: unknown): Promise<string> {
  const repo = repoOf(project);
  const path = repoPath(rawPath);
  const sha = await resolveRef(repo, project, ref);
  const { oid, size } = await locate(repo, sha, path);
  if (size > REPO_FILE_MAX_BYTES) throw new RunError(413, 'too_large');
  const blob = await git(repo, ['cat-file', 'blob', oid]);
  if (blob.code !== 0) throw new RunError(409, 'git_operation_failed');
  if (blob.stdout.subarray(0, 8000).includes(0)) throw new RunError(422, 'binary');
  return blob.stdout.toString('utf8');
}

// ── Preview tokens and raw serving ────────────────────────────────────────────────────────────
// The raw route is what <img>, <video> and preview iframes load, so it carries no session of its
// own: an unguessable token (192 random bits) minted for one project, repository and commit,
// valid for REPO_PREVIEW_TOKEN_TTL_MS. Kept in memory; a restart invalidates every token and the
// client mints a new one. `isolatedHtmlPath` (the original's per-file HTML isolation) is not read.
interface PreviewGrant { projectId: string; repo: string; sha: string; expiresAt: number }
const grants = new Map<string, PreviewGrant>();
const MAX_GRANTS = 5000;

export async function previewToken(project: Row, ref: string | null): Promise<{ token: string; expiresAt: number }> {
  const repo = repoOf(project);
  const sha = await resolveRef(repo, project, ref);
  const now = Date.now();
  for (const [key, grant] of grants) if (grant.expiresAt <= now) grants.delete(key);
  while (grants.size >= MAX_GRANTS) grants.delete(grants.keys().next().value!);
  const token = randomBytes(24).toString('base64url');
  const expiresAt = now + REPO_PREVIEW_TOKEN_TTL_MS;
  grants.set(token, { projectId: project.id, repo, sha, expiresAt });
  return { token, expiresAt };
}

const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  svg: 'image/svg+xml', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
};
const typeOf = (path: string) => TYPES[/\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream';
// Repository HTML/SVG may carry scripts. Served sandboxed (opaque origin, no network APIs), so a
// previewed page can neither read this origin nor call the local API with its session. PDFs need
// the browser's viewer, which a sandbox blocks; they get no script grants instead.
function rawPolicy(type: string): string {
  if (type === 'application/pdf') return "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'";
  return "sandbox allow-scripts; default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'none'; form-action 'none'; frame-ancestors 'self'";
}

async function streamBlob(res: ServerResponse, repo: string, sha: string, path: string, headers: Record<string, string>): Promise<void> {
  const { oid, size } = await locate(repo, sha, path);
  if (size > REPO_RAW_MAX_BYTES) throw new RunError(413, 'too_large');
  const child = spawn('git', [...BASE, 'cat-file', 'blob', oid], { cwd: repo, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } });
  res.writeHead(200, { 'Content-Length': String(size), 'Cache-Control': 'private, max-age=60', 'X-Content-Type-Options': 'nosniff', ...headers });
  try { await pipeline(child.stdout!, res); } catch { child.kill(); res.destroy(); }
}

// GET /raw/:token/<path> — the file's bytes under its extension's type.
export async function serveRaw(res: ServerResponse, project: Row, token: string, rawPath: string): Promise<void> {
  const grant = grants.get(token);
  if (!grant || grant.expiresAt <= Date.now() || grant.projectId !== project.id || grant.repo !== project.localPath) throw new RunError(404, 'preview_token_invalid');
  const path = repoPath(rawPath);
  const type = typeOf(path);
  await streamBlob(res, grant.repo, grant.sha, path, { 'Content-Type': type, 'Content-Security-Policy': rawPolicy(type) });
}

// GET /download?ref=&path= (downloadRepoFile, module 1418) — the file as an attachment.
// `bundle=1` (inlining an HTML file's same-repo references) is not available locally.
export async function serveDownload(res: ServerResponse, project: Row, ref: string | null, rawPath: unknown, bundle: boolean): Promise<void> {
  if (bundle) throw new RunError(501, 'html_bundle_not_available');
  const repo = repoOf(project);
  const path = repoPath(rawPath);
  const sha = await resolveRef(repo, project, ref);
  const name = path.split('/').pop()!;
  await streamBlob(res, repo, sha, path, {
    'Content-Type': 'application/octet-stream', 'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
  });
}

// PATCH /api/projects/:id {defaultBranch}: a bound project's base branch must be a branch of its
// repository (the original's settings picker offers only /branches, module 1514).
export async function assertBaseBranch(project: Row, branch: unknown): Promise<void> {
  if (!project.localPath) return;
  if (typeof branch !== 'string' || !(await branchList(project.localPath)).some(row => row.name === branch)) throw new RunError(400, 'invalid_branch');
}

// Dispatch for the project routes above (api.ts projectMatch); false when `action` is not one.
export async function handleRepository(req: IncomingMessage, res: ServerResponse, project: Row, action: string, url: URL): Promise<boolean> {
  if (req.method !== 'GET') return false;
  const query = (key: string) => url.searchParams.get(key);
  const send = (value: unknown) => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); return true; };
  if (action === 'branches') return send(await repoBranches(project, query('resolve')));
  if (action === 'tree') return send(await repoTree(project, query('ref')));
  if (action === 'commits') return send(await repoCommits(project, query('ref')));
  if (action === 'preview-token') return send(await previewToken(project, query('ref')));
  if (action === 'file') {
    const content = await repoFile(project, query('ref'), query('path'));
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(content); return true;
  }
  if (action === 'download') { await serveDownload(res, project, query('ref'), query('path'), query('bundle') === '1'); return true; }
  const raw = /^raw\/([A-Za-z0-9_-]{16,64})\/([\s\S]+)$/.exec(action);
  if (raw) { await serveRaw(res, project, raw[1], raw[2]); return true; }
  if (/^raw(\/|$)/.test(action)) throw new RunError(404, 'preview_token_invalid');
  return false;
}
