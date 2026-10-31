// Narrow recovery of chief-thread constants/types. Constants are verbatim from the evidence
// barrel `index.ts` (line refs below); ChiefThread is the wire shape the client reads
// (docs/API-CONTRACTS.md §4, module 1070).

// index.ts:2255–2256
export const CHIEF_THREADS_PER_CHIEF_MAX = 50
export const CHIEF_THREAD_TITLE_MAX_CHARS = 120

// index.ts:2294
export const chiefThreadIdOf = (nonce: string): string => `chief-${nonce}`

export interface ChiefThread {
  id: string
  teamId: string
  title: string | null
  createdAt: number
  updatedAt: number
  lastTurnAt: number | null
  lastUserAt: number | null
  activeRun: boolean
  lastTurnFailed: boolean
  historyEpoch: number
  v?: number
}
