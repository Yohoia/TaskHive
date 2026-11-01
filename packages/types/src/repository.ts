// Narrow recovery of the repo-browsing wire shapes from the evidence barrel `index.ts`
// (unimportable); line references point at that file. Consumed by the local server
// (src/server/repository.ts) and the renderer (lib/repository.ts).

// index.ts:1235–1254 (GithubBranchesResponse, BranchTodoRef) — GET /api/projects/:id/branches
export interface BranchTodoRef { seqNum: number; title: string; updatedAt: number }
export interface ProjectBranchesResponse {
  branches: string[]
  defaultBranch: string
  branchTodos?: Record<string, BranchTodoRef>
  branchTimes?: Record<string, number>
  staleRef?: { requested: string; currentBranch: string; todo: BranchTodoRef }
}

// index.ts:1636–1666 (RepoTreeEntry, ProjectTreeResponse, ProjectCommit, ProjectCommitsResponse)
export interface RepoTreeEntry {
  path: string
  type: 'blob' | 'commit'
  mode: string
  size: number | null  // null for submodules
}
export interface ProjectTreeResponse { sha: string; truncated: boolean; entries: RepoTreeEntry[] }
export interface ProjectCommit {
  sha: string
  shortSha: string
  authorName: string
  authorEmail: string
  authoredAt: number  // unix seconds
  subject: string
}
export interface ProjectCommitsResponse { resolvedSha: string; commits: ProjectCommit[]; nextCursor: string | null }

// Web entry module 1369 (usePreviewToken): GET /api/projects/:id/preview-token[?ref=] → the token
// the raw route takes, refreshed a minute before `expiresAt` (epoch ms).
export interface PreviewTokenResponse { token: string; expiresAt: number }

// The file source's error codes (web entry module 1417, the `C` table): what GET /file answers
// instead of text. `repo_not_linked` is the unbound project.
export type RepoFileError = 'not_found' | 'binary' | 'repo_not_linked' | 'too_large'

// Local limits. The original's file-route cap is not in the evidence; this matches its full-file
// diff expansion cap (llms-full.txt changelog: "full-file expansion still capped at 1 MB").
export const REPO_FILE_MAX_BYTES = 1_000_000
// Raw serving streams the blob; this bounds what one request may carry.
export const REPO_RAW_MAX_BYTES = 200 * 1024 * 1024
export const REPO_TREE_MAX_ENTRIES = 20_000
export const REPO_COMMITS_PAGE = 30
export const REPO_PREVIEW_TOKEN_TTL_MS = 15 * 60_000
