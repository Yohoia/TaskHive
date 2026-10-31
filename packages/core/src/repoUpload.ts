// What one "add files" commit may carry, and the path rules every file in it must meet — shared by
// the dialog (which refuses before the POST) and the upload route (which refuses whatever a client
// didn't). The rules mirror git-host's validTreePath so the two ends refuse the same names.

export const MAX_REPO_COMMIT_FILES = 100
// git-host lands the set from one JSON body of base64 content capped at 50MB; 32MB of raw bytes
// leaves that cap room for the encoding.
export const MAX_REPO_COMMIT_BYTES = 32 * 1024 * 1024

// A repo-relative file or directory path git would accept: no empty, `.` or `..` segments, no
// `.git` component, no NUL. The empty string is the root and valid only as a directory.
export function isValidRepoPath(path: string): boolean {
  if (path.includes('\0')) return false
  return path.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..' && seg.toLowerCase() !== '.git')
}

// A directory as a user typed it, as git would name it: backslashes read as separators, repeated
// and surrounding slashes dropped. Validity is the caller's question (isValidRepoPath).
export function normalizeRepoDir(input: string): string {
  return input.trim().replace(/\\/g, '/').split('/').filter((seg) => seg !== '' && seg !== '.').join('/')
}

export function joinRepoPath(dir: string, rel: string): string {
  return dir ? `${dir}/${rel}` : rel
}

// Every directory a flat recursive listing implies (ls-tree emits only leaves), sorted, each once.
export function repoDirsOf(entries: { path: string }[]): string[] {
  const dirs = new Set<string>()
  for (const { path } of entries) {
    const segs = path.split('/')
    for (let i = 1; i < segs.length; i++) dirs.add(segs.slice(0, i).join('/'))
  }
  return [...dirs].sort((a, b) => a.localeCompare(b))
}

export function defaultRepoCommitMessage(paths: string[]): string {
  return paths.length === 1 ? `Add ${paths[0]}` : `Add ${paths.length} files`
}
