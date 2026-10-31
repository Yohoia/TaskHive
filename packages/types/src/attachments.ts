// Narrow recovery of the attachment MIME/kind tables from the evidence barrel `index.ts`
// (line refs below; verbatim, including the prototype-safety `own` helper). Consumed by
// packages/core/src/attachments.ts and todoList.ts (specPreview).

// index.ts:3180–3185
export const IMAGE_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png':  'png',
  'image/webp': 'webp',
  'image/gif':  'gif',
}

// index.ts:3194–3214
const DOC_EXT: Record<string, string> = {
  'text/x-markdown':                                                           'md',
  'text/markdown':                                                             'md',
  'text/plain':                                                                'txt',
  'text/html':                                                                 'html',
  'text/csv':                                                                  'csv',
  'text/tab-separated-values':                                                 'tsv',
  'application/json':                                                          'json',
  'application/x-yaml':                                                        'yaml',
  'text/yaml':                                                                 'yaml',
  'text/xml':                                                                  'xml',
  'application/xml':                                                           'xml',
  'application/pdf':                                                           'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':   'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':         'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/msword':                                                        'doc',
  'application/vnd.ms-excel':                                                  'xls',
  'application/vnd.ms-powerpoint':                                             'ppt',
}

export const ATTACHMENT_EXT: Record<string, string> = { ...IMAGE_EXT, ...DOC_EXT }

// index.ts:3220–3222 — every table lookup goes through hasOwn: the keys are attacker-controlled.
function own<T>(table: Record<string, T>, key: string | undefined): T | undefined {
  return key && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined
}

export function isImageMime(mimeType: string | undefined): boolean {
  return own(IMAGE_EXT, mimeType) !== undefined
}

// index.ts:3229–3231
export function extForMime(mimeType: string | undefined): string | undefined {
  return own(ATTACHMENT_EXT, mimeType)
}

// index.ts:3256–3258
export function mimeByFileName(fileName: string): string | undefined {
  const dot = fileName.lastIndexOf('.')
  return dot === -1 ? undefined : own(MIME_BY_EXT, fileName.slice(dot + 1).toLowerCase())
}

// index.ts:3245–3252
export const MIME_BY_EXT: Record<string, string> = {
  ...Object.fromEntries(Object.entries(ATTACHMENT_EXT).map(([mime, ext]) => [ext, mime])),
  jpeg: 'image/jpeg',
  htm: 'text/html',
  yml: 'text/yaml',
}

// index.ts:3265–3270
export type AttachmentKind = 'image' | 'pdf' | 'sheet' | 'slides' | 'text' | 'file'

// index.ts:3272–3276
const KIND_BY_EXT: Record<string, AttachmentKind> = {
  pdf: 'pdf',
  xls: 'sheet', xlsx: 'sheet', csv: 'sheet', tsv: 'sheet',
  ppt: 'slides', pptx: 'slides',
  doc: 'text', docx: 'text', md: 'text', txt: 'text', html: 'text', json: 'text', yaml: 'text', xml: 'text',
}

// index.ts:3278–3283
export function attachmentKind(fileName: string): AttachmentKind {
  const mimeType = mimeByFileName(fileName)
  if (!mimeType) return 'file'
  if (isImageMime(mimeType)) return 'image'
  return own(KIND_BY_EXT, extForMime(mimeType)) ?? 'file'
}

// index.ts:3408 / 3412 — capture 1 = display name, capture 2 = token.
export const ATTACHMENT_MARKER_RE = /!\[([^\]]*)\]\(attachment:([^)\s]+)\)/g
export const SKILL_MARKER_RE = /@?\[([^\]]*)\]\(skill:([A-Za-z0-9_-]+)\)/g

// index.ts:3330
export const MAX_ATTACHMENTS_PER_MESSAGE = 5
