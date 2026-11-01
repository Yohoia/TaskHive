// Agent memory, extracted from the evidence barrel packages/types/src/index.ts: the "Agent memory"
// section (lines 2648–2688), the memory_changed system notice (3555–3559, parseSystemMessage
// 3625–3626), summarizeMemoryOps (3581–3609), BuildRun.memoryOps (4066–4069) and ProjectCommit
// (1653–1660, the shape SkillHistoryResponse 2788 carries). Comments condensed.

// Per-entry memory owned by one agent. The original keeps one file per entry in the team's
// `_agents` git repo (memories/<agentId>/<id>.md); written only through save_memory/delete_memory
// on the agent's own turns. An admin edits or deletes entries from the agent's page, never authors
// new ones. No projectId = applies to every project the agent works in; set = that project only.
export const MEMORY_ENTRY_TITLE_MAX_CHARS = 80
// Sized so two merged entries still fit, else the consolidation the cap demands is impossible.
export const MEMORY_ENTRY_CONTENT_MAX_CHARS = 1200
// At the cap save_memory refuses new entries and demands consolidation.
export const MAX_MEMORY_ENTRIES_PER_AGENT = 100
export const MAX_MEMORY_IDS_PER_CALL = 20
// Per-turn budget for the injected <memory> block; entries past it degrade to title-only index
// lines the agent can fetch with `memories`.
export const MEMORY_INJECT_BUDGET_CHARS = 10_000
// Pressure threshold against either cap: the save/delete usage hint and the tidy nudge start here.
export const MEMORY_PRESSURE_PCT = 80

export interface AgentMemoryEntry {
  id: string
  agentId: string
  teamId: string
  projectId?: string
  title: string
  content: string
  // Best-effort provenance for the audit UI — where this was learned.
  sourceTodoId?: string
  sourceBuildId?: string
  // Past this instant the entry stops being injected and is purged on the agent's next save.
  expiresAt?: number
  createdAt: number
  updatedAt: number
}

export interface ProjectCommit {
  sha: string
  shortSha: string
  authorName: string
  authorEmail: string
  authoredAt: number // unix seconds
  subject: string
}

// One entry's version list, newest first (AgentMemoryHistoryResponse = SkillHistoryResponse).
export interface AgentMemoryHistoryResponse {
  commits: ProjectCommit[]
  nextCursor: string | null
}

// The notice a turn that touched memory ends with; the link opens the agent's memory tab.
export interface MemoryChangedNotice { kind: 'memory_changed'; agentId: string; created: number; updated: number; deleted: number }

// One turn's memory bookkeeping (`<op>:<memoryId>`, op c|u|d, in call order) collapsed to the
// notice's three counts. Per entry the LAST op decides its fate; an entry created earlier in the
// turn stays "created", and one created AND deleted inside the turn nets out to nothing.
export function summarizeMemoryOps(ops: string[]): { created: number; updated: number; deleted: number } {
  const fate = new Map<string, { created: boolean; last: string }>()
  for (const op of ops) {
    const sep = op.indexOf(':')
    if (sep < 1) continue
    const kind = op.slice(0, sep)
    const id = op.slice(sep + 1)
    if (!id || (kind !== 'c' && kind !== 'u' && kind !== 'd')) continue
    fate.set(id, { created: fate.get(id)?.created || kind === 'c', last: kind })
  }
  let created = 0
  let updated = 0
  let deleted = 0
  for (const f of fate.values()) {
    if (f.last === 'd') {
      if (!f.created) deleted++
    } else if (f.created) created++
    else updated++
  }
  return { created, updated, deleted }
}
