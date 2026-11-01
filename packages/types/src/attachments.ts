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

// index.ts:3236–3237 / 3260–3263 — picker `accept` lists (extensions ride along: pickers report
// `.md`/`.csv` as text/plain or octet-stream).
export const IMAGE_ACCEPT = Object.keys(IMAGE_EXT).join(',')
export const ATTACHMENT_ACCEPT = [...Object.keys(ATTACHMENT_EXT), ...Object.keys(MIME_BY_EXT).map(ext => `.${ext}`)].join(',')

// index.ts:3289–3304 — how a viewer can render an attachment (null: download only).
export type AttachmentPreview = 'image' | 'pdf' | 'sheet' | 'word' | 'markdown' | 'text' | null
const PREVIEW_BY_EXT: Record<string, Exclude<AttachmentPreview, 'image' | null>> = {
  pdf: 'pdf',
  xlsx: 'sheet', xls: 'sheet',
  docx: 'word', doc: 'word',
  md: 'markdown',
  txt: 'text', html: 'text', csv: 'text', tsv: 'text', json: 'text', yaml: 'text', xml: 'text',
}
export function attachmentPreview(fileName: string): AttachmentPreview {
  const mimeType = mimeByFileName(fileName)
  if (!mimeType) return null
  if (isImageMime(mimeType)) return 'image'
  return own(PREVIEW_BY_EXT, extForMime(mimeType)) ?? null
}

// index.ts:3313–3318 — filename first, declared type second; the whitelist decides.
export function resolveUploadMimeType(fileName: string | null | undefined, declaredType: string | undefined): string | undefined {
  return mimeByFileName(fileName ?? '') ?? (extForMime(declaredType) ? declaredType : undefined)
}

// index.ts:3337–3352 — 5MB per image (headroom past the client compressor), 20MB per document.
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
export const MAX_UPLOAD_BYTES = MAX_DOCUMENT_BYTES
export function maxBytesForExt(ext: string | undefined): number {
  return isImageMime(own(MIME_BY_EXT, ext ?? '')) ? MAX_ATTACHMENT_BYTES : MAX_DOCUMENT_BYTES
}
export const megabytes = (bytes: number): number => Math.round(bytes / 1024 ** 2)

// index.ts:3366 — a full storage key; capture 1 is the owning team. Bounded to attachments/.
export const ATTACHMENT_KEY_RE = /^attachments\/([A-Za-z0-9_-]+)\/[A-Za-z0-9_-]+\.[a-z]+$/

// index.ts:3379–3381 — read grant lifetime (the client caches previews for 480s, module 1210).
export const DOWNLOAD_GRANT_TTL_SECONDS = 600

// Web client upload knobs (entry module ~71956: long edge, JPEG quality, as-is threshold).
export const UPLOAD_MAX_EDGE = 1568
export const UPLOAD_JPEG_QUALITY = 0.75
export const UPLOAD_ASIS_MAX_BYTES = 300_000
