// SKILL.md name/description. Top-level scalars only, but in every form skill authors write them:
// plain, quoted, multi-line plain, and `|` / `>` block scalars.

const BLOCK = /^---\r?\n([\s\S]*?)\r?\n---/

function scalar(lines: string[], key: string): string | undefined {
  const at = lines.findIndex(l => l.startsWith(`${key}:`))
  if (at < 0) return undefined
  const head = lines[at].slice(key.length + 1).trim()
  const rest: string[] = []
  for (const l of lines.slice(at + 1)) {
    if (l.trim() && !/^\s/.test(l)) break
    rest.push(l)
  }
  while (rest.length && !rest[rest.length - 1].trim()) rest.pop()

  const block = head.match(/^([|>])[-+]?\d*$/)
  if (block) {
    const indent = Math.min(...rest.filter(l => l.trim()).map(l => l.match(/^\s*/)![0].length))
    const body = rest.map(l => l.slice(indent))
    return (block[1] === '|' ? body.join('\n') : body.map(l => l.trim()).join(' ')).trim()
  }
  const value = [head, ...rest.map(l => l.trim())].filter(Boolean).join(' ')
  const quoted = value.match(/^(["'])([\s\S]*)\1$/)
  return quoted ? quoted[2] : value
}

export function parseSkillFrontmatter(content: string): { name?: string; description?: string } {
  const match = content.match(BLOCK)
  if (!match) return {}
  const lines = match[1].split(/\r?\n/)
  return { name: scalar(lines, 'name'), description: scalar(lines, 'description') }
}

export type FrontmatterValue = string | string[] | FrontmatterEntry[]
export type FrontmatterEntry = { key: string; value: FrontmatterValue }

const KEY = /^([^\s#:-][^:]*?):(?:\s+(.*))?$/

function unquote(s: string): string {
  const quoted = s.trim().match(/^(["'])([\s\S]*)\1$/)
  return quoted ? quoted[2] : s.trim()
}

// The YAML subset frontmatter is written in, for display: scalars, `- item` and `[a, b]` lists,
// and nested maps. Anything else stays as its raw text.
function entries(lines: string[]): FrontmatterEntry[] {
  const out: FrontmatterEntry[] = []
  lines.forEach((line, at) => {
    const key = line.match(KEY)
    if (!key) return
    const head = (key[2] ?? '').trim()
    const rest: string[] = []
    for (const l of lines.slice(at + 1)) {
      if (l.trim() && !/^\s/.test(l) && !/^-(\s|$)/.test(l)) break
      rest.push(l)
    }
    const body = rest.filter(l => l.trim() && !l.trim().startsWith('#'))
    const indent = Math.min(...body.map(l => l.match(/^\s*/)![0].length))
    const inner = body.map(l => l.slice(indent))
    let value: FrontmatterValue
    if (!head && inner.length && inner.every(l => /^-(\s|$)/.test(l) || /^\s/.test(l))) {
      value = inner.filter(l => l.startsWith('-')).map(l => unquote(l.slice(1)))
    } else if (!head && inner.some(l => KEY.test(l))) {
      value = entries(inner)
    } else if (/^\[.*\]$/.test(head)) {
      value = head.slice(1, -1).split(',').map(unquote).filter(Boolean)
    } else {
      value = scalar([`k:${key[2] ?? ''}`, ...rest], 'k') ?? ''
    }
    out.push({ key: unquote(key[1]), value })
  })
  return out
}

// A markdown file's leading frontmatter as display entries, and the body after it.
export function splitFrontmatter(content: string): { entries: FrontmatterEntry[]; body: string } | null {
  const match = content.match(BLOCK)
  if (!match) return null
  const parsed = entries(match[1].split(/\r?\n/))
  return parsed.length ? { entries: parsed, body: content.slice(match[0].length).replace(/^\s*\n/, '') } : null
}
