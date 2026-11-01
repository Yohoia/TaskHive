// TaskHive-only: password-encrypted backup and restore of all local data (Settings → General →
// Data). The original Todos app keeps its data in its own cloud and has no user-facing backup, so
// there is no original module behind this; the file format lives in backupFormat.ts.
//
// A backup holds (relative to the data dir):
//   taskhive.sqlite  consistent snapshot taken with node:sqlite backup() while the server runs —
//                    every collection: users/teams/members, projects, todos, builds (+ runs,
//                    branches, checkpoints), messages, documents (plans, question/confirm cards),
//                    agents, memories, schedules, providers, secrets, skills, connections, machines
//                    and the machine identity (local-runtime), attachments index, usage
//   secrets.key      the AES key of every encrypted field, so secrets and model API keys work
//                    after a restore without re-entry
//   attachments/     uploaded files;  pi/sessions/  persistent agent sessions (Chief topics, Build
//                    plan/implement tracks);  pi/attachments/  the per-conversation document copies
//                    those sessions name by path;  chief/  the Chief's working folders
// Left out: worktrees/ (git worktrees of the user's repositories; a Build's branch holds its
// committed checkpoints and the worktree is re-created from it), pi/step-skills/ and
// pi/review-*.md (per-step scratch), tmp/, the SQLite -wal/-shm files (folded into the snapshot),
// and anything outside the data dir (logs, Electron caches, window/UI preferences).
//
// Restore: the upload streams through decrypt → gunzip → extract into a staging dir next to the
// data dir; it is validated (manifest, key length, integrity_check, schema, row counts, the staged
// key opens the staged secrets) before anything live is touched, then renamed to a pending dir. The
// swap itself happens at the next server start, before the store opens (applyPendingRestore): the
// current data dir is renamed to <backups>/pre-restore-<stamp>/ (kept, as sensitive as the data dir)
// and the pending dir takes its place. finishRestore then rewrites stored paths if the data dir
// moved and re-creates missing Build worktrees from their branches (workspace.ts recreateWorkspace).
// Under Electron main relaunches the app (globalThis.__taskhiveRelaunch); `npm run server` answers
// restart_required. Refused (409) while any run, merge, checkpoint restore or other restore is active.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, chmodSync, openSync, readSync, closeSync, lstatSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip, createGunzip } from 'node:zlib';
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite';
import { getStore, decryptWith } from './store';
import { executorSnapshot } from './runs';
import { merging } from './taskRuns';
import { BUSY_TODO_PHASES } from './todos';
import { pauseScheduler } from './schedules';
import { recreateWorkspace } from './workspace';
import { BACKUP_FORMAT, BACKUP_VERSION, BackupError, ByteReader, SCRYPT_DEFAULTS, decryptBackup, encryptBackup, extractArchive, writeArchive, type ArchiveEntry, type KdfParams } from './backupFormat';

type Row = { id: string; [key: string]: any };
const store = () => getStore();
const APP_VERSION = '0.1.0';
export const BACKUP_EXTENSION = '.taskhive-backup';
export const MIN_PASSWORD = 10;
const MAX_PASSWORD = 1024;
const EXPORT_TTL_MS = 10 * 60 * 1000;
const MAX_RESTORE_BYTES = 256 * 1024 ** 3;
const ROOTS = { files: ['manifest.json', 'taskhive.sqlite', 'secrets.key'], dirs: ['attachments', 'pi/sessions', 'pi/attachments', 'chief'] };
const PLAN = 'restore-plan.json';

// Where things live: backups/ beside the data dir (Electron: <userData>/backups), staging and pending
// as hidden siblings of the data dir so the final swap is a rename on one filesystem.
const dataDirOf = () => store().dataDir;
const backupsDirFor = (dataDir: string) => join(dirname(dataDir), 'backups');
const pendingDirFor = (dataDir: string) => join(dirname(dataDir), `.${basename(dataDir)}.restore-pending`);
const stagingDirFor = (dataDir: string) => join(dirname(dataDir), `.${basename(dataDir)}.restore-staging`);

type Phase = 'idle' | 'creating' | 'restoring' | 'pending';
interface Pending { safetyCopyPath: string; backupCreatedAt: number | null; stagedAt: number; files: number; bytes: number }
interface Export { path: string; dir: string; name: string; size: number; timer: ReturnType<typeof setTimeout> }
interface State { dataDir: string; phase: Phase; pending?: Pending; exports: Map<string, Export>; resume?: () => void }
declare global {
  var __taskhiveBackup: State | undefined;
  // Set by the Electron main process: relaunch the app (the swap runs at the next start).
  var __taskhiveRelaunch: (() => void) | undefined;
  // Test-only: cheaper scrypt/chunking for the integration test. Production never sets it.
  var __taskhiveBackupTestKdf: (KdfParams & { chunkSize?: number }) | undefined;
}
function state(): State {
  const dataDir = dataDirOf();
  const current = globalThis.__taskhiveBackup;
  if (current?.dataDir === dataDir) return current;
  for (const item of current?.exports.values() ?? []) clearTimeout(item.timer);
  const next: State = { dataDir, phase: 'idle', exports: new Map() };
  // A restore staged by an earlier process is still pending until the next start applies it.
  const plan = readPlan(pendingDirFor(dataDir));
  if (plan) { next.phase = 'pending'; next.pending = plan.pending; }
  return globalThis.__taskhiveBackup = next;
}

// ── Guards ──────────────────────────────────────────────────────────────────────────────────────
// While a restore stages or waits for the restart, nothing may change the data it will replace.
export function backupMutationBlock(method: string, path: string): string | null {
  if (method === 'GET' || method === 'HEAD' || path.startsWith('/api/local/backup')) return null;
  const phase = state().phase;
  return phase === 'pending' ? 'restore_pending_restart' : phase === 'restoring' ? 'restore_in_progress' : null;
}
function activeWork(): boolean {
  return executorSnapshot().runs.length > 0 || merging().size > 0
    || store().list<Row>('threads').some(row => row.activeRun)
    || store().list<Row>('todos').some(row => BUSY_TODO_PHASES.includes(row.phase));
}

// ── Routes ──────────────────────────────────────────────────────────────────────────────────────
// GET  /api/local/backup                → info
// POST /api/local/backup                {password, confirmPassword} → {name, size, downloadUrl}
// GET  /api/local/backup/download/:tok  the encrypted file (attachment)
// POST /api/local/backup/restore        raw body = the file; x-taskhive-backup-password = base64(UTF-8)
// POST /api/local/backup/restore/cancel drop a staged restore that has not been applied yet
export async function handleBackup(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  if (!path.startsWith('/api/local/backup')) return false;
  try {
    if (path === '/api/local/backup' && method === 'GET') json(res, info());
    else if (path === '/api/local/backup' && method === 'POST') json(res, await createBackup(await readJson(req)), 201);
    else if (path.startsWith('/api/local/backup/download/') && (method === 'GET' || method === 'HEAD')) download(res, path.slice('/api/local/backup/download/'.length), method);
    else if (path === '/api/local/backup/restore' && method === 'POST') await restore(req, res);
    else if (path === '/api/local/backup/restore/cancel' && method === 'POST') json(res, cancelRestore());
    else throw new BackupError(405, 'method_not_allowed');
  } catch (error) {
    if (res.headersSent) { res.end(); return true; }
    if (error instanceof BackupError) json(res, { error: error.message }, error.status);
    else {
      // Only the error class/code: messages from deep inside a failed pipeline are not echoed.
      const code = (error as { code?: unknown })?.code;
      console.error('[TaskHive backup]', error instanceof Error ? error.name : 'Error', typeof code === 'string' ? code : '');
      json(res, { error: 'backup_failed' }, 500);
    }
  }
  return true;
}
function json(res: ServerResponse, value: unknown, status = 200): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []; let length = 0;
  for await (const chunk of req) { length += chunk.length; if (length > 16 * 1024) throw new BackupError(413, 'body_too_large'); chunks.push(chunk); }
  try { const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); if (value && typeof value === 'object' && !Array.isArray(value)) return value; } catch { /* below */ }
  throw new BackupError(400, 'invalid_body');
}
function password(value: unknown, confirm?: unknown): string {
  if (typeof value !== 'string' || !value) throw new BackupError(400, 'backup_password_required');
  if ([...value].length > MAX_PASSWORD) throw new BackupError(400, 'backup_password_too_long');
  if (confirm !== undefined) {
    if ([...value].length < MIN_PASSWORD) throw new BackupError(400, 'backup_password_too_short');
    if (confirm !== value) throw new BackupError(400, 'backup_password_mismatch');
  }
  return value;
}
const lastRestore = () => { try { return store().get<Row>('local-runtime', 'last-restore') ?? null; } catch { return null; } };
function info() {
  const s = state();
  return { kdf: { name: 'scrypt', ...SCRYPT_DEFAULTS }, cipher: 'aes-256-gcm', minPasswordLength: MIN_PASSWORD, extension: BACKUP_EXTENSION,
    phase: s.phase, pending: s.pending ?? null, lastRestore: lastRestore(), backupsDir: backupsDirFor(s.dataDir), canRelaunch: typeof globalThis.__taskhiveRelaunch === 'function' };
}

// ── Create ──────────────────────────────────────────────────────────────────────────────────────
const SAFE_NAME = /^[^/\\\0]{1,255}$/;
// The persistent files under one root, sorted; symlinks and special files are not followed or kept.
function walk(dataDir: string, root: string, entries: ArchiveEntry[]): { files: number; bytes: number; skipped: number } {
  const totals = { files: 0, bytes: 0, skipped: 0 };
  const visit = (rel: string) => {
    const full = join(dataDir, ...rel.split('/'));
    let stat; try { stat = lstatSync(full); } catch { return; }
    if (stat.isDirectory()) {
      entries.push({ kind: 'dir', path: rel });
      for (const name of readdirSync(full).sort()) { if (SAFE_NAME.test(name) && name !== '.' && name !== '..') visit(`${rel}/${name}`); else totals.skipped++; }
    } else if (stat.isFile()) { entries.push({ kind: 'file', path: rel, source: full }); totals.files++; totals.bytes += stat.size; }
    else totals.skipped++;
  };
  if (existsSync(join(dataDir, ...root.split('/')))) visit(root);
  return totals;
}
const stamp = (at: Date) => { const p = (n: number) => String(n).padStart(2, '0'); return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}`; };

async function createBackup(body: Record<string, unknown>) {
  const s = state();
  if (s.phase !== 'idle') throw new BackupError(409, 'backup_busy');
  const secret = password(body.password, body.confirmPassword ?? null);
  s.phase = 'creating';
  const dataDir = s.dataDir; const backups = backupsDirFor(dataDir);
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  const work = join(backups, `.export-${randomBytes(8).toString('hex')}`);
  mkdirSync(work, { mode: 0o700 });
  try {
    // Consistent snapshot of the live WAL database, then a self-contained rollback-journal file.
    const snapshot = join(work, 'snapshot.sqlite');
    await sqliteBackup(store().db, snapshot);
    chmodSync(snapshot, 0o600);
    const counts: Record<string, number> = {};
    const db = new DatabaseSync(snapshot);
    try {
      db.exec('PRAGMA journal_mode = DELETE');
      for (const row of db.prepare('SELECT collection, COUNT(*) AS n FROM documents GROUP BY collection ORDER BY collection').all()) counts[String(row.collection)] = Number(row.n);
    } finally { db.close(); }
    const entries: ArchiveEntry[] = [{ kind: 'file', path: 'taskhive.sqlite', source: snapshot }, { kind: 'file', path: 'secrets.key', source: join(dataDir, 'secrets.key') }];
    const roots: Record<string, { files: number; bytes: number; skipped: number }> = {};
    for (const root of ROOTS.dirs) roots[root] = walk(dataDir, root, entries);
    const createdAt = Date.now();
    const manifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, appVersion: APP_VERSION, createdAt, sourceDataDir: dataDir, documents: counts, roots, excluded: ['worktrees', 'pi/step-skills', 'pi/review-*.md', 'tmp', 'taskhive.sqlite-wal', 'taskhive.sqlite-shm'] };
    entries.unshift({ kind: 'data', path: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) });
    const name = `TaskHive-${stamp(new Date(createdAt))}${BACKUP_EXTENSION}`;
    const file = join(work, name);
    const test = globalThis.__taskhiveBackupTestKdf;
    await pipeline(writeArchive(entries), createGzip({ level: 6 }),
      (gzipped: AsyncIterable<Buffer>) => encryptBackup(gzipped, secret, { appVersion: APP_VERSION, createdAt, ...(test ? { kdf: test, chunkSize: test.chunkSize } : {}) }),
      createWriteStream(file, { mode: 0o600, flags: 'wx' }));
    rmSync(snapshot, { force: true });
    // Ready for the save dialog; kept for EXPORT_TTL_MS so a cancelled dialog can be retried.
    for (const token of [...s.exports.keys()]) dropExport(token);
    const token = randomBytes(18).toString('base64url');
    s.exports.set(token, { path: file, dir: work, name, size: statSync(file).size, timer: setTimeout(() => dropExport(token), EXPORT_TTL_MS) });
    s.exports.get(token)!.timer.unref?.();
    return { name, size: statSync(file).size, createdAt, downloadUrl: `/api/local/backup/download/${token}`, documents: counts, roots };
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  } finally { s.phase = s.phase === 'creating' ? 'idle' : s.phase; }
}
function dropExport(token: string): void {
  const s = globalThis.__taskhiveBackup; const item = s?.exports.get(token);
  if (!s || !item) return;
  clearTimeout(item.timer); s.exports.delete(token);
  rmSync(item.dir, { recursive: true, force: true });
}
// Server shutdown (api.ts closeStreams): prepared files do not outlive the process.
export function closeBackups(): void { for (const token of [...globalThis.__taskhiveBackup?.exports.keys() ?? []]) dropExport(token); }

function download(res: ServerResponse, token: string, method: string): void {
  const item = /^[\w-]{10,64}$/.test(token) ? state().exports.get(token) : undefined;
  if (!item || !existsSync(item.path)) throw new BackupError(404, 'backup_expired');
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(item.size), 'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="${item.name}"` });
  if (method === 'HEAD') { res.end(); return; }
  void pipeline(createReadStream(item.path), res).catch(() => {});
}

// ── Restore: stage and validate ─────────────────────────────────────────────────────────────────
interface Plan { format: string; sourceDataDir: string; pending: Pending }
function readPlan(dir: string): Plan | null {
  try { const plan = JSON.parse(readFileSync(join(dir, PLAN), 'utf8')); return plan?.format === `${BACKUP_FORMAT}-plan` && plan.pending?.safetyCopyPath ? plan : null; } catch { return null; }
}
const safetyStamp = (at: Date) => `${stamp(at)}${String(at.getSeconds()).padStart(2, '0')}-${randomBytes(3).toString('hex')}`;

async function restore(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const input = new ByteReader(req);
  const s = state(); const dataDir = s.dataDir;
  const refuse = async (status: number, code: string) => { await input.drain(); throw new BackupError(status, code); };
  if (s.phase === 'pending') return refuse(409, 'restore_pending_restart');
  if (s.phase !== 'idle') return refuse(409, 'backup_busy');
  const header = req.headers['x-taskhive-backup-password'];
  let secret: string;
  try { secret = password(typeof header === 'string' && header.length <= 4 * MAX_PASSWORD ? Buffer.from(header, 'base64').toString('utf8') : ''); }
  catch (error) { await input.drain(); throw error; }
  // Stop the schedule sweep first, so nothing starts between the check and the staging.
  const resume = await pauseScheduler();
  if (activeWork()) { resume(); return refuse(409, 'restore_blocked_active'); }
  s.phase = 'restoring';
  const staging = stagingDirFor(dataDir);
  try {
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging, { recursive: true, mode: 0o700 });
    let extracted: { files: number; dirs: number; bytes: number } | undefined;
    try {
      await pipeline(decryptBackup(input, secret), createGunzip(), async (plain: AsyncIterable<Buffer>) => { extracted = await extractArchive(plain, staging, ROOTS, MAX_RESTORE_BYTES); });
    } catch (error) {
      if (error instanceof BackupError) throw error;
      const code = (error as { code?: string })?.code ?? '';
      throw new BackupError(422, code.startsWith('Z_') || code === 'ERR_STREAM_PREMATURE_CLOSE' ? 'backup_corrupted' : 'backup_invalid_contents');
    }
    const manifest = validateStaged(staging);
    if (activeWork()) throw new BackupError(409, 'restore_blocked_active');
    const now = new Date();
    const pending: Pending = { safetyCopyPath: join(backupsDirFor(dataDir), `pre-restore-${safetyStamp(now)}`), backupCreatedAt: Number(manifest.createdAt) || null, stagedAt: now.getTime(), files: extracted?.files ?? 0, bytes: extracted?.bytes ?? 0 };
    writeFileSync(join(staging, PLAN), JSON.stringify({ format: `${BACKUP_FORMAT}-plan`, sourceDataDir: String(manifest.sourceDataDir ?? ''), pending } satisfies Plan), { mode: 0o600 });
    const pendingDir = pendingDirFor(dataDir);
    rmSync(pendingDir, { recursive: true, force: true });
    renameSync(staging, pendingDir);
    s.phase = 'pending'; s.pending = pending; s.resume = resume;
  } catch (error) {
    await input.drain();
    rmSync(staging, { recursive: true, force: true });
    s.phase = 'idle'; resume();
    throw error;
  }
  // The sweep stays held until the restart; mutations are refused (backupMutationBlock).
  const relaunch = globalThis.__taskhiveRelaunch;
  res.setHeader('Connection', 'close');
  json(res, { ok: true, restart: relaunch ? 'relaunching' : 'restart_required', ...s.pending });
  if (relaunch) res.once('finish', () => { setTimeout(() => relaunch(), 1500); });
}

function cancelRestore() {
  const s = state();
  if (s.phase !== 'pending') throw new BackupError(409, 'restore_not_pending');
  rmSync(pendingDirFor(s.dataDir), { recursive: true, force: true });
  s.phase = 'idle'; s.pending = undefined;
  // The sweep held by this process's staging starts again (none when an earlier process staged it).
  s.resume?.(); s.resume = undefined;
  return { ok: true };
}

// Everything a restore needs, checked on the staged copy only.
function validateStaged(dir: string): Record<string, any> {
  const bad = () => new BackupError(422, 'backup_invalid_contents');
  let manifest: Record<string, any>;
  try { manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')); } catch { throw bad(); }
  if (manifest?.format !== BACKUP_FORMAT || manifest.version !== BACKUP_VERSION) throw bad();
  let key: Buffer;
  try { key = readFileSync(join(dir, 'secrets.key')); } catch { throw bad(); }
  if (key.length !== 32) throw bad();
  if (!existsSync(join(dir, 'taskhive.sqlite'))) throw bad();
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(join(dir, 'taskhive.sqlite'));
    if (String(Object.values(db.prepare('PRAGMA integrity_check').get() ?? {})[0]) !== 'ok') throw bad();
    const columns = db.prepare("SELECT name FROM pragma_table_info('documents') ORDER BY cid").all().map(row => String(row.name));
    if (columns.join(',') !== 'collection,id,body') throw bad();
    const counts: Record<string, number> = {};
    for (const row of db.prepare('SELECT collection, COUNT(*) AS n FROM documents GROUP BY collection').all()) counts[String(row.collection)] = Number(row.n);
    const expected = manifest.documents ?? {};
    if (Object.keys(expected).length !== Object.keys(counts).length || Object.entries(expected).some(([name, n]) => counts[name] !== n)) throw bad();
    if (!db.prepare("SELECT 1 FROM documents WHERE collection = 'users' AND id = 'local-user'").get() || !counts.teams) throw bad();
    // Every encrypted field must open with the staged key (else secrets would be lost silently).
    for (const row of db.prepare("SELECT body FROM documents WHERE body LIKE '%\"encrypted%'").all()) {
      const doc = JSON.parse(String(row.body)) as Row;
      for (const [field, value] of Object.entries(doc)) if (field.startsWith('encrypted') && typeof value === 'string') decryptWith(key, value);
    }
  } catch (error) { throw error instanceof BackupError ? error : bad(); }
  finally { db?.close(); }
  return manifest;
}

// ── Restore: apply at startup ───────────────────────────────────────────────────────────────────
// Before the store opens. Each step is a rename, so an interrupted start finishes on the next one.
export function applyPendingRestore(dataDir: string): void {
  const target = resolve(dataDir);
  rmSync(stagingDirFor(target), { recursive: true, force: true });
  const backups = backupsDirFor(target);
  if (existsSync(backups)) for (const name of readdirSync(backups)) if (name.startsWith('.export-')) rmSync(join(backups, name), { recursive: true, force: true });
  const pendingDir = pendingDirFor(target);
  if (!existsSync(pendingDir)) return;
  const plan = readPlan(pendingDir);
  const safety = plan?.pending.safetyCopyPath;
  if (!plan || !safety || dirname(safety) !== backups || !basename(safety).startsWith('pre-restore-')) { rmSync(pendingDir, { recursive: true, force: true }); return; }
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  if (existsSync(target)) {
    if (existsSync(safety)) throw new Error('TaskHive restore: the safety copy folder already exists');
    renameSync(target, safety);
  }
  renameSync(pendingDir, target);
  globalThis.__taskhiveBackup = undefined;
  console.log(`TaskHive: restored data from backup; previous data kept at ${safety}`);
}

// After the store opens: paths and worktrees. Idempotent until the plan file is removed.
export async function finishRestore(): Promise<void> {
  const dataDir = dataDirOf();
  const planPath = join(dataDir, PLAN);
  const plan = readPlan(dataDir);
  if (!plan) return;
  const source = plan.sourceDataDir ? resolve(plan.sourceDataDir) : dataDir;
  if (source !== dataDir) { rewriteDocumentPaths(source, dataDir); rewriteSessionHeaders(join(dataDir, 'pi', 'sessions'), source, dataDir); }
  const worktrees = await recreateWorktrees(dataDir);
  store().put('local-runtime', { id: 'last-restore', restoredAt: Date.now(), backupCreatedAt: plan.pending.backupCreatedAt, safetyCopyPath: plan.pending.safetyCopyPath,
    sourceDataDir: source === dataDir ? null : source, worktrees });
  rmSync(join(dataDir, 'manifest.json'), { force: true });
  rmSync(planPath, { force: true });
  console.log(`TaskHive: restore finished; worktrees re-created ${worktrees.recreated}, missing ${worktrees.missing}`);
}

// Stored absolute paths inside the old data dir (Build worktreePath, review/merge scratch paths)
// follow the data dir; only whole string values that start with it change.
function rewriteDocumentPaths(from: string, to: string): void {
  const swap = (value: unknown): unknown => {
    if (typeof value === 'string') return value === from || value.startsWith(from + sep) ? to + value.slice(from.length) : value;
    if (Array.isArray(value)) return value.map(swap);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swap(v)]));
    return value;
  };
  const db = store().db;
  const rows = db.prepare('SELECT collection, id, body FROM documents WHERE instr(body, ?) > 0').all(JSON.stringify(from).slice(1, -1));
  const update = db.prepare('UPDATE documents SET body = ? WHERE collection = ? AND id = ?');
  store().transaction(() => { for (const row of rows) update.run(JSON.stringify(swap(JSON.parse(String(row.body)))), row.collection, row.id); });
}
// pi resumes the newest session whose header cwd matches the step's cwd (SessionManager
// continueRecent → findMostRecentSession), so headers naming the old data dir are rewritten; the
// file's mtime is kept because it decides which session is newest.
function rewriteSessionHeaders(root: string, from: string, to: string): void {
  if (!existsSync(root)) return;
  const visit = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name); const stat = lstatSync(full);
      if (stat.isDirectory()) { visit(full); continue; }
      if (!stat.isFile() || !name.endsWith('.jsonl')) continue;
      const head = Buffer.alloc(Math.min(stat.size, 64 * 1024)); const fd = openSync(full, 'r');
      try { readSync(fd, head, 0, head.length, 0); } finally { closeSync(fd); }
      const end = head.indexOf(10); if (end < 0) continue;
      let header: Row; try { header = JSON.parse(head.subarray(0, end).toString('utf8')); } catch { continue; }
      if (header?.type !== 'session' || typeof header.cwd !== 'string' || !(header.cwd === from || header.cwd.startsWith(from + sep))) continue;
      const content = readFileSync(full);
      writeFileSync(full, Buffer.concat([Buffer.from(JSON.stringify({ ...header, cwd: to + header.cwd.slice(from.length) })), content.subarray(end)]));
      utimesSync(full, stat.atimeMs / 1000, stat.mtimeMs / 1000);
    }
  };
  visit(root);
}
// Builds of live todos whose worktree is gone get it back from their branch; the rest keep the
// honest workspace_missing state (taskRuns.ts launch refuses a missing worktree).
async function recreateWorktrees(dataDir: string) {
  const items: { buildId: string; todoId: string; outcome: string; branchMoved?: boolean }[] = [];
  for (const build of store().list<Row>('builds')) {
    if (!build.worktreePath || !build.todoId || !store().get('todos', build.todoId) || existsSync(build.worktreePath)) continue;
    let result: Awaited<ReturnType<typeof recreateWorkspace>>;
    try { result = await recreateWorkspace(dataDir, build); } catch { result = { outcome: 'failed' }; }
    if (result.outcome === 'recreated' && result.worktreePath) {
      const current = store().get<Row>('builds', build.id)!;
      store().put('builds', { ...current, worktreePath: result.worktreePath });
    }
    const recorded = build.headSha ?? build.baseSha;
    items.push({ buildId: build.id, todoId: build.todoId, outcome: result.outcome, ...(result.tip && recorded && result.tip !== recorded ? { branchMoved: true } : {}) });
  }
  return { recreated: items.filter(i => i.outcome === 'recreated').length, missing: items.filter(i => i.outcome !== 'recreated').length, items: items.slice(0, 200) };
}
