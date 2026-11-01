// Client side of the repository browser: the original's preview-kind table (web entry module
// 1381), raw-URL token cache (1369 usePreviewToken / encodePathSegments, 1420 useRawFileUrl),
// downloadRepoFile (1418), repoPathMatches (1419) and the file source's error codes (1417).
// Written against the local routes in src/server/repository.ts.
import { useEffect, useState } from 'react';
import { ApiError, api } from './api';
import type { RepoFileError } from '../../../packages/types/src/repository';
import type { DesktopFolderInspection } from '../../../packages/types/src/desktop';
export type { ProjectBranchesResponse, ProjectCommit, ProjectCommitsResponse, ProjectTreeResponse, RepoTreeEntry } from '../../../packages/types/src/repository';

export type PreviewKind = 'svg' | 'md' | 'html' | 'tex' | 'csv';
export type RawPreviewKind = 'pdf' | 'video' | 'audio' | 'sheet' | 'word';
export function previewKind(path: string): PreviewKind | null {
  return /\.svg$/i.test(path) ? 'svg' : /\.(md|mdx|markdown)$/i.test(path) ? 'md' : /\.html?$/i.test(path) ? 'html'
    : /\.tex$/i.test(path) ? 'tex' : /\.(csv|tsv)$/i.test(path) ? 'csv' : null;
}
export function rawPreviewKind(path: string): RawPreviewKind | null {
  return /\.pdf$/i.test(path) ? 'pdf' : /\.(mp4|webm)$/i.test(path) ? 'video' : /\.(mp3|wav|ogg)$/i.test(path) ? 'audio'
    : /\.xlsx?$/i.test(path) ? 'sheet' : /\.docx?$/i.test(path) ? 'word' : null;
}
export const isImagePath = (path: string): boolean => /\.(png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(path);
export const fileCanPreview = (path: string | undefined): boolean => !!path && previewKind(path) != null;
export const encodePathSegments = (path: string): string => path.split('/').map(encodeURIComponent).join('/');
// The History tab pins a commit by its full SHA (module 1487 `Q`).
export const isCommitRef = (ref: string): boolean => /^[0-9a-f]{40}$/i.test(ref);
// Local build branches (workspace.ts createWorkspace) play the original's tds/conv-<id> role.
export const isBuildBranch = (branch: string): boolean => branch.startsWith('taskhive/') || branch.startsWith('tds/conv-');

export function repoPathMatches(paths: string[], wanted: string): string[] {
  const name = wanted.replace(/^\.?\/+/, '');
  if (!name) return [];
  if (paths.includes(name)) return [name];
  return paths.filter(path => path.endsWith(`/${name}`)).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
}

// GET /file answers text, or a JSON error the page shows by code (the original's `C` table).
// `symlink_outside_repository` is the local server's own refusal (repository.ts locate).
export type FileStatus = RepoFileError | 'symlink_outside_repository' | 'error';
export type FileLoad = { status: 'loading' } | { status: 'ok'; content: string } | { status: FileStatus };
export const FILE_ERROR_KEYS = {
  not_found: 'file_viewer.not_found', binary: 'file_viewer.no_preview', repo_not_linked: 'file_viewer.repo_not_linked',
  too_large: 'file_viewer.too_large', symlink_outside_repository: 'file_viewer_symlink_outside', error: 'file_viewer.error',
} as const;
export async function fetchRepoFile(projectId: string, path: string, ref?: string): Promise<string> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/file?path=${encodeURIComponent(path)}${ref ? `&ref=${encodeURIComponent(ref)}` : ''}`);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(res.status, body?.error, body);
  }
  return res.text();
}
export function fileErrorOf(error: unknown): FileStatus {
  const code = error instanceof ApiError ? error.code : undefined;
  return code && code in FILE_ERROR_KEYS ? code as FileStatus : 'error';
}

// One token per project+ref, reused until a minute before it expires (module 1369).
const REFRESH_MS = 60_000, MIN_DELAY_MS = 30_000;
const tokens = new Map<string, { promise: Promise<{ token: string; expiresAt: number }>; expiresAt?: number }>();
function previewToken(projectId: string, ref: string | undefined) {
  const key = `${projectId}?${ref ?? ''}`;
  const hit = tokens.get(key);
  if (hit && (hit.expiresAt === undefined || Date.now() < hit.expiresAt - REFRESH_MS)) return hit.promise;
  const entry: { promise: Promise<{ token: string; expiresAt: number }>; expiresAt?: number } = {
    promise: api<{ token: string; expiresAt: number }>(`/api/projects/${encodeURIComponent(projectId)}/preview-token${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`).then(
      value => { entry.expiresAt = value.expiresAt; return value; },
      error => { if (tokens.get(key) === entry) tokens.delete(key); throw error; },
    ),
  };
  tokens.set(key, entry);
  return entry.promise;
}
export type TokenState = { status: 'loading' | 'error'; token: null } | { status: 'ok'; token: string };
export function usePreviewToken(projectId: string | undefined, ref: string | undefined, enabled = true): TokenState {
  const [state, setState] = useState<TokenState>({ status: 'loading', token: null });
  useEffect(() => {
    if (!enabled || !projectId) return;
    let gone = false; let timer: ReturnType<typeof setTimeout> | undefined;
    setState({ status: 'loading', token: null });
    const load = () => {
      previewToken(projectId, ref).then(value => {
        if (gone) return;
        setState({ status: 'ok', token: value.token });
        timer = setTimeout(load, Math.max(value.expiresAt - Date.now() - REFRESH_MS, MIN_DELAY_MS));
      }).catch(() => { if (!gone) setState({ status: 'error', token: null }); });
    };
    load();
    return () => { gone = true; if (timer) clearTimeout(timer); };
  }, [projectId, ref, enabled]);
  return state;
}
export const rawRoot = (projectId: string, token: string): string => `/api/projects/${encodeURIComponent(projectId)}/raw/${token}/`;
export function useRawFileUrl(projectId: string, path: string, ref: string | undefined, enabled = true): { status: 'loading' | 'error' } | { status: 'ok'; uri: string } {
  const token = usePreviewToken(projectId, ref, enabled);
  return token.status === 'ok' ? { status: 'ok', uri: rawRoot(projectId, token.token) + encodePathSegments(path) } : { status: token.status };
}

// downloadRepoFile (module 1418): fetch as a Blob, then save through an anchor (the desktop
// shell routes it into the system save dialog).
export async function downloadRepoFile(projectId: string, ref: string, path: string): Promise<void> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/download?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const url = URL.createObjectURL(await res.blob());
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = path.split('/').pop() || 'file';
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// What a picked folder needs before it can be bound (local adaptation of localFolderReady, module
// 1150): an existing repository's top level with a commit, on a branch, with no uncommitted
// changes (a task starts from the committed HEAD, so pending edits would silently stay out).
export type FolderProblem = 'empty' | 'plain' | 'unborn' | 'dirty' | 'detached';
export function folderProblem(folder: DesktopFolderInspection): FolderProblem | null {
  if (folder.kind === 'empty') return 'empty';
  if (folder.kind === 'plain') return 'plain';
  if (!folder.hasCommits) return 'unborn';
  if (folder.dirty) return 'dirty';
  if (!folder.branch) return 'detached';
  return null;
}
// formatBytes (web entry module 686).
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return '0 B';
  let value = bytes, unit = 0;
  for (; value >= 1024 && unit < UNITS.length - 1; unit++) value /= 1024;
  return `${unit === 0 ? value : Math.round(10 * value) / 10} ${UNITS[unit]}`;
}
