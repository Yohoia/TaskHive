import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { parseSkillFrontmatter } from '../../../packages/types/src/skill-frontmatter'
import type { DesktopSkillCandidate, DesktopSkillFile, DesktopSkillRoot } from '@tds/types/desktop'

// Local skill folders → importable skills. No electron here, so it runs under plain node in tests;
// the IPC wiring lives in skillImportIpc.ts.

// Same list as SKILL_SCAN_ROOTS in apps/app/lib/skillUpload.ts; keep the two in step.
export const SKILL_SCAN_ROOTS = ['.claude/skills', '.agents/skills', '.codex/skills', '.cursor/skills']

const IGNORED = new Set(['.git', 'node_modules', '.DS_Store'])

const isSkillMd = (name: string) => name.toUpperCase() === 'SKILL.MD'

async function isDir(path: string): Promise<boolean> {
  return stat(path).then((s) => s.isDirectory(), () => false)
}

// stat, not lstat: skill folders are often symlinks into a checkout.
export async function walkSkillFiles(dir: string, prefix = ''): Promise<{ path: string; size: number }[]> {
  const out: { path: string; size: number }[] = []
  for (const name of await readdir(dir)) {
    if (IGNORED.has(name)) continue
    const full = join(dir, name)
    const st = await stat(full).catch(() => null)
    if (!st) continue
    if (st.isDirectory()) out.push(...await walkSkillFiles(full, `${prefix}${name}/`))
    else if (st.isFile()) out.push({ path: prefix + name, size: st.size })
  }
  return out
}

async function readCandidate(dir: string): Promise<DesktopSkillCandidate | null> {
  const files = await walkSkillFiles(dir)
  const skillMd = files.find((f) => isSkillMd(f.path))
  if (!skillMd) return null
  const fm = parseSkillFrontmatter(await readFile(join(dir, skillMd.path), 'utf8'))
  const folder = basename(dir)
  return {
    dir,
    folder,
    name: fm.name || folder,
    description: fm.description ?? '',
    fileCount: files.length,
    sizeBytes: files.reduce((n, f) => n + f.size, 0),
  }
}

// The folder itself when it is a skill, otherwise each direct subfolder that is one.
export async function scanSkillRoot(dir: string, label = dir): Promise<DesktopSkillRoot> {
  if (!(await isDir(dir))) return { dir, label, exists: false, skills: [] }
  const names = await readdir(dir)
  if (names.some(isSkillMd)) {
    const self = await readCandidate(dir)
    return { dir, label, exists: true, skills: self ? [self] : [] }
  }
  const found = await Promise.all(names
    .filter((n) => !IGNORED.has(n))
    .map(async (n) => (await isDir(join(dir, n))) ? readCandidate(join(dir, n)) : null))
  const skills = found.filter((s): s is DesktopSkillCandidate => s !== null).sort((a, b) => a.name.localeCompare(b.name))
  return { dir, label, exists: true, skills }
}

export function scanDefaultRoots(home: string): Promise<DesktopSkillRoot[]> {
  return Promise.all(SKILL_SCAN_ROOTS.map((root) => scanSkillRoot(join(home, root), `~/${root}`)))
}

export async function readSkillFiles(dir: string): Promise<DesktopSkillFile[]> {
  const files = await walkSkillFiles(dir)
  return Promise.all(files.map(async (f) => ({ path: f.path, data: new Uint8Array(await readFile(join(dir, f.path))) })))
}
