// Narrow recovery of the inline chip markers from the evidence barrel `index.ts` (unimportable).
// Every chip rides in message/spec text as a `[label](scheme:id)` markdown link. Line references
// point at index.ts. Consumed by the local server (chip resolution, chief tool results) and the
// renderer (chip rendering).

// index.ts:3408–3428 (doc: lives in build.ts DOC_MARKER_RE)
export const SKILL_MARKER_RE = /@?\[([^\]]*)\]\(skill:([A-Za-z0-9_-]+)\)/g
export const TODO_MARKER_RE = /\[([^\]]*)\]\(todo:([A-Za-z0-9_-]+)\)/g
export const PROJECT_MARKER_RE = /\[([^\]]*)\]\(project:([A-Za-z0-9_-]+)\)/g
export const MACHINE_MARKER_RE = /\[([^\]]*)\]\(machine:([A-Za-z0-9_-]+)\)/g

// index.ts:3445–3451. `todoRefMarker`'s label is `#<seq>` (the chip shows the seq number).
export const projectRefMarker = (name: string, id: string): string => `[${name}](project:${id})`
export const todoRefMarker = (label: string, id: string): string => `[${label}](todo:${id})`

// The schemes a marker may carry (web entry module 689 `sr`, the barrel's LOCAL_MARKER_SCHEMES).
export const LOCAL_MARKER_SCHEMES = ['attachment', 'doc', 'skill', 'todo', 'project', 'machine', 'agent', 'member'] as const

// index.ts:3453–3458: a marker a model wrapped in backticks is unwrapped before rendering.
const CODE_WRAPPED_MARKER_RE = new RegExp(`\`(@?\\[[^\\]\`]*\\]\\((?:${LOCAL_MARKER_SCHEMES.join('|')}):[A-Za-z0-9_-]+\\))\``, 'g')
export const unwrapCodeWrappedMarkers = (content: string): string => content.replace(CODE_WRAPPED_MARKER_RE, '$1')

// web entry module 974 todoRefSeq / todoRefSeqLabel: the seq number a todo chip's label carries.
export const todoRefSeq = (label: string): string | undefined => label.match(/#?(\d+)/)?.[1]
