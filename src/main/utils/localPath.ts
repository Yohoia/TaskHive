import { extname, isAbsolute, join } from 'node:path'

// A path in a message is the agent's text, so one click must never run anything: these open
// something the OS would execute (or install) rather than show, and are revealed in the file
// manager instead.
const RUNNABLE = new Set([
  '.exe', '.com', '.bat', '.cmd', '.msi', '.msix', '.appx', '.scr', '.pif', '.cpl', '.lnk', '.url',
  '.ps1', '.psm1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.hta', '.jar', '.reg', '.inf',
  '.app', '.command', '.tool', '.pkg', '.mpkg', '.dmg', '.terminal', '.workflow', '.scpt', '.applescript',
  '.sh', '.bash', '.zsh', '.csh', '.desktop', '.appimage', '.run', '.deb', '.rpm',
])

// The candidates a span's text may name on disk, in the order to try them: `~/` expanded, and a
// trailing `:line[:col]` dropped as a second guess. Empty when the text is no absolute path here.
export function localPathCandidates(text: string, home: string): string[] {
  const raw = text.trim()
  if (!raw || raw.includes('\n') || raw.includes('\0')) return []
  const path = raw.startsWith('~/') ? join(home, raw.slice(2)) : raw
  if (!isAbsolute(path)) return []
  const bare = path.replace(/:\d+(?::\d+)?$/, '')
  return bare === path ? [path] : [path, bare]
}

export function revealsInstead(path: string, stat: { isDirectory(): boolean; mode: number }, platform: NodeJS.Platform): boolean {
  if (RUNNABLE.has(extname(path).toLowerCase())) return true
  if (stat.isDirectory()) return false
  return platform !== 'win32' && (stat.mode & 0o111) !== 0
}
