// Message/spec attachments on local disk, after the original's attachment pipeline (types
// index.ts:3170–3400; web entry modules 1117 upload client and 1210 preview client). Attachments
// ride inside text as `![name](attachment:<key>)` markers, the key being
// `attachments/<teamId>/<token>.<ext>` (ATTACHMENT_KEY_RE). The original stores bytes in an object
// store behind signed upload/read grants; here they live under <dataDir>/attachments/<teamId>/,
// with the same wire shapes: POST /api/uploads/grant → UploadTarget (index.ts:3383), the legacy
// multipart POST /api/teams/:t/attachments → `201 {key}`, GET /api/attachments/preview?key&name →
// the preview meta the client reads (mode/downloadUrl/sizeBytes/createdAt/token, module 1210 `l`),
// and GET /api/attachments/raw/<token>/<key> serving the bytes under a short read grant
// (DOWNLOAD_GRANT_TTL_SECONDS). Limits and the MIME whitelist are the original's; content is
// checked against the declared type (magic bytes / UTF-8) the way the upload route's content check
// does (index.ts:3346 "the Buffer the content check reads").
// Lifecycle: a row in `attachments` per stored file. Deleting a thread, todo or project releases the
// keys its rows held once nothing else references them, and drops the per-conversation copies the
// executor made; an unreferenced upload older than a day (a composer that never sent) is swept
// lazily, standing in for the original's referenceStatus 'pending' → 'orphaned' sweep (index.ts:2117).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { getStore } from './store';
import {
  ATTACHMENT_KEY_RE, DOWNLOAD_GRANT_TTL_SECONDS, MAX_UPLOAD_BYTES, attachmentPreview, extForMime, isImageMime,
  maxBytesForExt, mimeByFileName, resolveUploadMimeType,
} from '../../packages/types/src/attachments';

type Row = { id: string; [key: string]: any };
const store = () => getStore();
export class AttachmentError extends Error {
  readonly status: number; readonly extra?: Record<string, unknown>;
  constructor(status: number, code: string, extra?: Record<string, unknown>) { super(code); this.status = status; this.extra = extra; }
}

// ── Paths ───────────────────────────────────────────────────────────────────────────────────────
const root = () => join(store().dataDir, 'attachments');
// Only a key matching ATTACHMENT_KEY_RE ever becomes a path: no `..`, no separators beyond the two.
export function attachmentPath(key: string): string | null {
  if (!ATTACHMENT_KEY_RE.test(key)) return null;
  const path = resolve(root(), key.slice('attachments/'.length));
  return path.startsWith(root() + sep) ? path : null;
}
// The executor's per-conversation copies of documents (machine-dist.js:9645 attachmentsDir).
export function conversationAttachmentsDir(conversationId: string): string | null {
  return /^[A-Za-z0-9_:-]{1,200}$/.test(conversationId) ? join(store().dataDir, 'pi', 'attachments', conversationId.replace(/:/g, '_')) : null;
}

// ── Content check ───────────────────────────────────────────────────────────────────────────────
const TEXT_EXT = new Set(['md', 'txt', 'html', 'csv', 'tsv', 'json', 'yaml', 'xml']);
const starts = (bytes: Buffer, magic: number[], at = 0) => magic.every((byte, i) => bytes[at + i] === byte);
const ZIP = [0x50, 0x4b, 0x03, 0x04], OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
function contentMatches(ext: string, bytes: Buffer): boolean {
  switch (ext) {
    case 'png': return starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'jpg': return starts(bytes, [0xff, 0xd8, 0xff]);
    case 'gif': return starts(bytes, [0x47, 0x49, 0x46, 0x38]);
    case 'webp': return starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8);
    case 'pdf': return starts(bytes, [0x25, 0x50, 0x44, 0x46]);
    case 'docx': case 'xlsx': case 'pptx': return starts(bytes, ZIP);
    case 'doc': case 'xls': case 'ppt': return starts(bytes, OLE);
  }
  if (!TEXT_EXT.has(ext)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return !bytes.includes(0); } catch { return false; }
}

// ── Team scope ──────────────────────────────────────────────────────────────────────────────────
// The local user must belong to the team the key names (the preview route's team-member gate).
function assertMember(teamId: string): void {
  if (!store().get('teams', teamId) || !store().list<Row>('members').some(m => m.teamId === teamId && m.actorId === 'local-user')) throw new AttachmentError(404, 'team_not_found');
}
function ownedKey(key: unknown): { key: string; teamId: string; path: string } {
  const match = typeof key === 'string' ? ATTACHMENT_KEY_RE.exec(key) : null;
  const path = match && attachmentPath(match[0]);
  if (!match || !path) throw new AttachmentError(400, 'invalid_key');
  assertMember(match[1]);
  if (!existsSync(path) || !store().get('attachments', match[0])) throw new AttachmentError(404, 'attachment_not_found');
  return { key: match[0], teamId: match[1], path };
}
// The team a conversation (chief thread or build) belongs to: the executor resolves markers in
// that team's namespace only, so a marker naming another team's key reaches no step.
export function conversationTeam(conversationId: string): string | null {
  const thread = store().get<Row>('threads', conversationId);
  if (thread) return thread.teamId ?? null;
  const build = store().get<Row>('builds', conversationId);
  return build?.teamId ?? (build?.todoId ? store().get<Row>('todos', build.todoId)?.teamId ?? null : null);
}

// The step's attachment scope (ExecutorStep.attachments) for its conversation, or none when the
// conversation has no team.
export function attachmentScope(conversationId: string): { root: string; teamId: string; dir: string } | undefined {
  const teamId = conversationTeam(conversationId); const dir = conversationAttachmentsDir(conversationId);
  return teamId && dir ? { root: root(), teamId, dir } : undefined;
}

// ── Read grants ─────────────────────────────────────────────────────────────────────────────────
declare global { var __taskhiveAttachmentSecret: Buffer | undefined; var __taskhiveAttachmentSweep: number | undefined; }
const secret = () => globalThis.__taskhiveAttachmentSecret ??= randomBytes(32);
const sign = (key: string, exp: number) => createHmac('sha256', secret()).update(`${key}\n${exp}`).digest('base64url').slice(0, 32);
export function readGrant(key: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + DOWNLOAD_GRANT_TTL_SECONDS;
  return `${exp.toString(36)}.${sign(key, exp)}`;
}
function grantValid(token: string, key: string): boolean {
  const [expPart, mac] = token.split('.');
  const exp = parseInt(expPart ?? '', 36);
  if (!mac || !Number.isFinite(exp) || exp * 1000 < Date.now()) return false;
  const want = Buffer.from(sign(key, exp)); const got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got);
}
const encodeKey = (key: string) => key.split('/').map(encodeURIComponent).join('/');

// ── References and cleanup ──────────────────────────────────────────────────────────────────────
const MARKER_KEY_RE = /\]\(attachment:(attachments\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.[a-z]+)\)/g;
export const attachmentKeysIn = (text: string): string[] => [...new Set([...text.matchAll(MARKER_KEY_RE)].map(m => m[1]))];
// A conversation row counts while its conversation does: a thread, or a build whose todo is alive
// (deleting a todo leaves its build rows behind, and those must not pin the files).
function conversationAlive(id: unknown): boolean {
  if (typeof id !== 'string') return false;
  if (store().get('threads', id)) return true;
  const build = store().get<Row>('builds', id);
  return !!build && !!store().get('todos', build.todoId);
}
function rowAlive(collection: string, row: Row): boolean {
  if (collection === 'messages' || collection === 'steers') return conversationAlive(row.conversationId ?? row.buildId);
  if (collection === 'documents') return conversationAlive(row.buildId);
  if (collection === 'builds') return !!store().get('todos', row.todoId);
  return true;
}
// Every key some live row's text still names (todo specs, messages, steers, documents, build
// prompts, schedule templates, …), from one scan of the document table.
export function referencedKeys(): Set<string> {
  const keys = new Set<string>();
  const rows = store().db.prepare("SELECT collection, body FROM documents WHERE collection <> 'attachments' AND instr(body, '](attachment:attachments/') > 0").all();
  for (const { collection, body } of rows as { collection: string; body: string }[]) {
    let row: Row; try { row = JSON.parse(body); } catch { continue; }
    if (rowAlive(collection, row)) for (const key of attachmentKeysIn(body)) keys.add(key);
  }
  return keys;
}
function removeKey(key: string): void {
  const path = attachmentPath(key);
  if (path) rmSync(path, { force: true });
  store().delete('attachments', key);
}
export interface Held { keys: string[]; conversations: string[] }
// What a delete is about to orphan: the keys its rows name and the conversations whose executor
// copies go with it. Collected before the delete, released after it (api.ts).
export function heldBy(kind: 'thread' | 'todo' | 'project', id: string): Held {
  const keys = new Set<string>(); const conversations = new Set<string>();
  const scan = (row: unknown) => { for (const key of attachmentKeysIn(JSON.stringify(row ?? ''))) keys.add(key); };
  const todo = (todoId: string) => {
    scan(store().get('todos', todoId));
    for (const build of store().list<Row>('builds').filter(b => b.todoId === todoId)) { scan(build); conversations.add(build.id); }
  };
  if (kind === 'thread') conversations.add(id);
  if (kind === 'todo') todo(id);
  if (kind === 'project') {
    for (const row of store().list<Row>('todos').filter(t => t.projectId === id)) todo(row.id);
    for (const row of store().list<Row>('schedules').filter(s => s.projectId === id)) scan(row);
  }
  for (const collection of ['messages', 'steers', 'documents']) {
    for (const row of store().list<Row>(collection)) if (conversations.has(row.conversationId ?? row.buildId)) scan(row);
  }
  return { keys: [...keys], conversations: [...conversations] };
}
// Copy directories whose conversation is gone (a reset drops a todo's builds, taskRuns todoAction).
function pruneCopies(): void {
  const base = join(store().dataDir, 'pi', 'attachments');
  if (!existsSync(base)) return;
  for (const name of readdirSync(base)) if (!conversationAlive(name)) rmSync(join(base, name), { recursive: true, force: true });
}
export function releaseAttachments(held: Held): void {
  for (const id of held.conversations) { const dir = conversationAttachmentsDir(id); if (dir) rmSync(dir, { recursive: true, force: true }); }
  pruneCopies();
  if (!held.keys.length) return;
  const live = referencedKeys();
  for (const key of held.keys) if (!live.has(key)) removeKey(key);
}
// Uploads no live row names after a day: a composer that never sent, a spec edit that dropped one.
const PENDING_TTL_MS = 24 * 3600_000;
export function sweepAttachments(now = Date.now()): number {
  pruneCopies();
  const live = referencedKeys(); let removed = 0;
  for (const row of store().list<Row>('attachments')) if (!live.has(row.id) && now - Number(row.createdAt ?? 0) > PENDING_TTL_MS) { removeKey(row.id); removed++; }
  return removed;
}
function maybeSweep(): void {
  const now = Date.now();
  if (now - (globalThis.__taskhiveAttachmentSweep ?? 0) < 3600_000) return;
  globalThis.__taskhiveAttachmentSweep = now;
  try { sweepAttachments(now); } catch (error) { console.error('[TaskHive attachments] sweep failed', error instanceof Error ? error.message : ''); }
}

// ── Routes ──────────────────────────────────────────────────────────────────────────────────────
function json(res: ServerResponse, value: unknown, status = 200): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
async function readCapped(req: IncomingMessage, max: number, tooLarge: () => AttachmentError): Promise<Buffer> {
  const chunks: Buffer[] = []; let length = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > max) throw tooLarge();
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}
// Multipart framing on top of the largest file the whitelist admits.
const FORM_SLACK = 64 * 1024;
const tooLarge = (maxBytes: number) => new AttachmentError(413, 'attachment_too_large', { maxBytes });
const cleanName = (name: string) => name.replace(/[\x00-\x1f\\/"]/g, '').trim().slice(0, 255);

async function upload(req: IncomingMessage, res: ServerResponse, teamId: string): Promise<void> {
  assertMember(teamId);
  if (Number(req.headers['content-length'] ?? 0) > MAX_UPLOAD_BYTES + FORM_SLACK) throw tooLarge(MAX_UPLOAD_BYTES);
  const type = req.headers['content-type'] ?? '';
  const bytes = await readCapped(req, MAX_UPLOAD_BYTES + FORM_SLACK, () => tooLarge(MAX_UPLOAD_BYTES));
  if (!type.startsWith('multipart/form-data')) throw new AttachmentError(400, 'file_required');
  let file: FormDataEntryValue | null;
  try { file = (await new Request('http://local/', { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(bytes) }).formData()).get('file'); }
  catch { throw new AttachmentError(400, 'invalid_body'); }
  if (!file || typeof file === 'string') throw new AttachmentError(400, 'file_required');
  const fileName = cleanName(file.name ?? '') || 'file';
  const mimeType = resolveUploadMimeType(fileName, file.type || undefined);
  const ext = extForMime(mimeType);
  if (!mimeType || !ext) throw new AttachmentError(415, 'attachment_unsupported');
  const maxBytes = maxBytesForExt(ext);
  if (file.size > maxBytes) throw tooLarge(maxBytes);
  const data = Buffer.from(await file.arrayBuffer());
  if (!data.length) throw new AttachmentError(400, 'file_required');
  if (!contentMatches(ext, data)) throw new AttachmentError(415, 'attachment_unsupported', { reason: 'content_mismatch' });
  const key = `attachments/${teamId}/${randomBytes(12).toString('base64url')}.${ext}`;
  const path = attachmentPath(key);
  if (!path) throw new AttachmentError(400, 'invalid_key');
  mkdirSync(join(root(), teamId), { recursive: true, mode: 0o700 });
  writeFileSync(path, data, { mode: 0o600, flag: 'wx' });
  store().put('attachments', { id: key, teamId, fileName, mimeType, sizeBytes: data.length, createdAt: Date.now(), createdBy: 'local-user' });
  maybeSweep();
  json(res, { key }, 201);
}

// UploadGrantRequest → UploadTarget (index.ts:3383–3389). With no upload Worker the target is the
// same-origin legacy route with `grant: null`; that route mints the key, so `key` is left empty.
async function grant(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: Record<string, any>;
  try { body = JSON.parse((await readCapped(req, 64 * 1024, () => new AttachmentError(413, 'body_too_large'))).toString('utf8') || '{}'); }
  catch (error) { if (error instanceof AttachmentError) throw error; throw new AttachmentError(400, 'invalid_body'); }
  if (body.kind !== 'attachment') throw new AttachmentError(501, 'upload_kind_not_supported');
  if (typeof body.teamId !== 'string') throw new AttachmentError(400, 'invalid_teamId');
  assertMember(body.teamId);
  const ext = extForMime(resolveUploadMimeType(typeof body.fileName === 'string' ? body.fileName : '', typeof body.mimeType === 'string' ? body.mimeType : undefined));
  if (!ext) throw new AttachmentError(415, 'attachment_unsupported');
  if (typeof body.size === 'number' && body.size > maxBytesForExt(ext)) throw tooLarge(maxBytesForExt(ext));
  json(res, { uploadUrl: `/api/teams/${encodeURIComponent(body.teamId)}/attachments`, grant: null, key: '' });
}

function preview(res: ServerResponse, url: URL): void {
  const { key } = ownedKey(url.searchParams.get('key'));
  const row = store().get<Row>('attachments', key)!;
  const token = readGrant(key);
  const name = url.searchParams.get('name');
  json(res, {
    key, mode: attachmentPreview(key) ?? 'download', token, sizeBytes: row.sizeBytes, createdAt: row.createdAt, fileName: row.fileName,
    downloadUrl: `/api/attachments/raw/${token}/${encodeKey(key)}?download=1${name ? `&name=${encodeURIComponent(name)}` : ''}`,
  });
}

// The bytes, under a read grant. As the original's raw route: images inline under their own type,
// PDFs inline for the viewer frame, every text kind as sandboxed text/plain (so html previews as
// its source), Office formats only as a download.
function raw(req: IncomingMessage, res: ServerResponse, url: URL, token: string, encodedKey: string): void {
  let key: string;
  try { key = encodedKey.split('/').map(decodeURIComponent).join('/'); } catch { throw new AttachmentError(400, 'invalid_key'); }
  if (!grantValid(token, key)) throw new AttachmentError(403, 'grant_expired');
  const { path } = ownedKey(key);
  const row = store().get<Row>('attachments', key)!;
  const mime = mimeByFileName(key) ?? 'application/octet-stream';
  const ext = key.slice(key.lastIndexOf('.') + 1);
  const kind = isImageMime(mime) ? 'image' : ext === 'pdf' ? 'pdf' : TEXT_EXT.has(ext) ? 'text' : 'binary';
  const name = cleanName(url.searchParams.get('name') || row.fileName || key.slice(key.lastIndexOf('/') + 1)) || 'file';
  const inline = url.searchParams.get('download') !== '1' && kind !== 'binary';
  const ascii = name.replace(/[^\x20-\x7e]/g, '_');
  const size = statSync(path).size;
  res.writeHead(200, {
    'Content-Type': kind === 'image' ? mime : kind === 'pdf' ? 'application/pdf' : kind === 'text' ? 'text/plain; charset=utf-8' : 'application/octet-stream',
    'Content-Length': String(size),
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Cache-Control': 'private, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': kind === 'pdf' ? "frame-ancestors 'self'" : "default-src 'none'; sandbox; frame-ancestors 'self'",
  });
  if (req.method === 'HEAD') { res.end(); return; }
  res.end(readFileSync(path));
}

// The attachment routes, ahead of api.ts's own body parsing (which reads multipart files as text).
// Returns false for every other path.
export async function handleAttachments(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://local');
  const path = url.pathname.replace(/\/$/, '');
  const method = req.method ?? 'GET';
  const team = /^\/api\/teams\/([^/]+)\/attachments$/.exec(path);
  const rawMatch = /^\/api\/attachments\/raw\/([^/]+)\/(.+)$/.exec(path);
  if (!team && !rawMatch && path !== '/api/uploads/grant' && path !== '/api/attachments/preview') return false;
  try {
    if (team && method === 'POST') await upload(req, res, decodeURIComponent(team[1]));
    else if (path === '/api/uploads/grant' && method === 'POST') await grant(req, res);
    else if (path === '/api/attachments/preview' && method === 'GET') preview(res, url);
    else if (rawMatch && (method === 'GET' || method === 'HEAD')) raw(req, res, url, rawMatch[1], rawMatch[2]);
    else throw new AttachmentError(405, 'method_not_allowed');
  } catch (error) {
    if (res.headersSent) { res.end(); return true; }
    if (error instanceof AttachmentError) json(res, { error: error.message, ...error.extra }, error.status);
    else { console.error('[TaskHive attachments]', error instanceof Error ? error.message : 'unexpected'); json(res, { error: 'internal_error' }, 500); }
  }
  return true;
}
