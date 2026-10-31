// Recovered from the original web bundle (todos/web-beautified/entry-1d22ce31….js, Metro module
// 707; dep module 689 supplied the phase predicates and marker regexes). Behaviour is transcribed
// verbatim; types added. The minified local names map: t→todoSearchMatcher, r→TODO_SORT_KEYS,
// o→outOfScope, n→matchPhaseFilter, s→recentRunAt, a→boardCardAt, c→sortTodos, l→isCompletable,
// u→isClosable, p→isDeletable, h→isReopenable, f→isMergeable, b→BULK_SUCCESS_KEY.
import { BUSY_PHASES, isCloseRejectedPhase, isCompleteRejectedPhase, type Todo } from '../../types/src/todo'
import { ATTACHMENT_MARKER_RE, SKILL_MARKER_RE } from '../../types/src/attachments'

// A spec's chip-free one-liner: attachment markers become image glyphs, skill markers plain @names.
export const specPreview = (spec: string): string =>
  spec
    .replace(ATTACHMENT_MARKER_RE, (_marker, name: string) => (name ? `🖼 ${name}` : '🖼'))
    .replace(SKILL_MARKER_RE, (_marker, name: string) => `@${name}`)
    .trim()

// A plain search box over todos. A bare number (with or without #) also matches the seq number.
export const todoSearchMatcher = (search: string): ((todo: Todo) => boolean) => {
  const seq = /^#?\d+$/.test(search) ? Number(search.replace('#', '')) : null
  return (todo) =>
    !search ||
    todo.seqNum === seq ||
    todo.title.toLowerCase().includes(search) ||
    (todo.spec ?? '').toLowerCase().includes(search)
}

export const TODO_SORT_KEYS = ['default', 'created', 'last_run'] as const
export type TodoSortKey = (typeof TODO_SORT_KEYS)[number]

export type TodoPhaseFilter = 'todo' | 'active' | 'confirm' | 'review' | 'failed' | 'done' | 'closed'

export const matchPhaseFilter = (todo: Todo, phases: ReadonlySet<string>): boolean =>
  (phases.has('todo') && (todo.phase === 'todo' || todo.phase === 'queued')) ||
  (phases.has('active') && BUSY_PHASES.includes(todo.phase)) ||
  (phases.has('confirm') && todo.phase === 'confirm') ||
  (phases.has('review') && todo.phase === 'review') ||
  (phases.has('failed') && todo.phase === 'failed') ||
  (phases.has('done') && todo.phase === 'done') ||
  (phases.has('closed') && todo.phase === 'closed')

// With no phase filter, done/closed rows leave the list's scope entirely.
const outOfScope = (todo: Todo): boolean => todo.phase !== 'done' && todo.phase !== 'closed'

// When the work actually last moved (a run), not when the text was last edited.
export const recentRunAt = (todo: Pick<Todo, 'lastRunAt' | 'phaseAt' | 'updatedAt'>): number =>
  todo.lastRunAt ?? todo.phaseAt ?? todo.updatedAt

// When the card's clock should read: phase first (it moved even when no turn ran), then runs.
export const boardCardAt = (todo: Pick<Todo, 'phaseAt' | 'lastRunAt' | 'updatedAt'>): number =>
  todo.phaseAt ?? todo.lastRunAt ?? todo.updatedAt

export const sortTodos = (todos: Todo[], sort: TodoSortKey): Todo[] =>
  sort === 'default'
    ? todos
    : [...todos].sort((a, b) =>
        sort === 'created' ? b.createdAt - a.createdAt : (b.lastRunAt ?? 0) - (a.lastRunAt ?? 0))

export interface TodoListFilter {
  phase: ReadonlySet<string>
  search: string
  tags: ReadonlySet<string>
  owner: ReadonlySet<string>
  sort: TodoSortKey
}

// Rows matching the filter, plus done/closed rows that only the search/tags/owner dragged in —
// the second bucket is what "out of scope" notices are built from.
export const filterTodos = (todos: Todo[], filter: TodoListFilter): { visible: Todo[]; outOfScope: Todo[] } => {
  const phaseMatch = filter.phase.size === 0 ? outOfScope : (todo: Todo) => matchPhaseFilter(todo, filter.phase)
  const searchMatch = todoSearchMatcher(filter.search)
  const scopeMatch = (todo: Todo) =>
    (filter.tags.size === 0 || todo.tagIds.some(tagId => filter.tags.has(tagId))) &&
    (filter.owner.size === 0 || filter.owner.has(todo.ownerId)) &&
    searchMatch(todo)
  const visible = sortTodos(todos.filter(todo => phaseMatch(todo) && scopeMatch(todo)), filter.sort)
  const out = filter.search.length > 0 || filter.tags.size > 0 || filter.owner.size > 0
    ? sortTodos(todos.filter(todo => !phaseMatch(todo) && scopeMatch(todo)), filter.sort)
    : []
  return { visible, outOfScope: out }
}

export const todoPhaseCounts = (todos: Todo[]): Record<TodoPhaseFilter | 'active', number> => {
  const count = (predicate: (todo: Todo) => boolean): number => todos.filter(predicate).length
  return {
    todo: count(todo => todo.phase === 'todo'),
    active: count(todo => BUSY_PHASES.includes(todo.phase)),
    confirm: count(todo => todo.phase === 'confirm'),
    review: count(todo => todo.phase === 'review'),
    failed: count(todo => todo.phase === 'failed'),
    done: count(todo => todo.phase === 'done'),
    closed: count(todo => todo.phase === 'closed'),
  }
}

export const resolveSelectedTodos = (todos: Todo[], selected: Iterable<string>, keep: (todo: Todo) => boolean = () => true): Todo[] =>
  [...selected]
    .map(id => todos.find(todo => todo.id === id))
    .filter((todo): todo is Todo => !!todo && keep(todo))

export const isCompletable = (todo: Todo): boolean => todo.phase !== 'done' && !isCompleteRejectedPhase(todo.phase)
export const isClosable = (todo: Todo): boolean => todo.phase !== 'closed' && !isCloseRejectedPhase(todo.phase)
export const isDeletable = (todo: Todo): boolean => !BUSY_PHASES.includes(todo.phase)
export const isReopenable = (todo: Todo): boolean => todo.phase === 'closed'
export const isMergeable = (todo: Todo): boolean => todo.phase === 'todo'

export const mergedTodoDraft = (todos: Todo[]): { title: string; spec: string } => ({
  title: todos.map(todo => todo.title).join(' + '),
  spec: todos
    .map(todo => `## #${todo.seqNum} ${todo.title}\n\n${todo.spec ?? ''}`.trimEnd())
    .join('\n\n'),
})

export type BulkDisposition = 'close' | 'delete'

// Merge N todos into one new todo, then close or delete the sources. `api` is the caller's fetch
// wrapper so this stays transport-agnostic.
export const mergeTodos = async ({ api, projectId, mergeable, title, spec, disposition }: {
  api: (path: string, init?: { method?: string; body?: string }) => Promise<unknown>
  projectId: string
  mergeable: Todo[]
  title: string
  spec: string
  disposition: BulkDisposition
}): Promise<{ created: boolean; error?: string; failed?: number }> => {
  const tagIds = [...new Set(mergeable.flatMap(todo => todo.tagIds))]
  const orderIndex = Math.min(...mergeable.map(todo => todo.orderIndex))
  try {
    await api(`/api/projects/${projectId}/todos`, {
      method: 'POST',
      body: JSON.stringify({ title, spec, tagIds, orderIndex }),
    })
  } catch (error) {
    return { created: false, error: error instanceof Error ? error.message : 'failed' }
  }
  return {
    created: true,
    failed: (await Promise.allSettled(
      mergeable.map(todo =>
        disposition === 'delete'
          ? api(`/api/todos/${todo.id}`, { method: 'DELETE' })
          : api(`/api/todos/${todo.id}/close`, { method: 'POST' }),
      ),
    )).filter(result => result.status === 'rejected').length,
  }
}

// Toast keys the original bulk actions resolved after a merge.
export const BULK_SUCCESS_KEY = {
  complete: 'todos.bulk_completed',
  reopen: 'todos.bulk_reopened',
  owner: 'todos.bulk_owner_set',
  delete: 'todos.bulk_deleted',
} as const
