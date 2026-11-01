// TaskHive-only: the `.taskhive-backup` file format (the original Todos app keeps its data in its
// own cloud and has no user-facing backup, so nothing here is extracted from it). Node built-ins only.
//
//   file    = MAGIC(8) "THBACKUP" | headerLen u32be | header (UTF-8 JSON, plaintext) | record* (until EOF)
//   record  = len u32be | ciphertext(len) | tag(16)
//   header  = { format, version, appVersion, createdAt, kdf: {name:'scrypt', N, r, p, salt},
//               cipher: {name:'aes-256-gcm', chunkSize, noncePrefix}, keyCheck }
//
// Key: scrypt(password, salt, 64, {N, r, p}) → bytes 0–31 encrypt (AES-256-GCM), bytes 32–63 only
// produce keyCheck = HMAC-SHA256(k2, "taskhive-backup key check")[0..16], which tells a wrong password
// apart from a damaged file. The payload (archive below, gzip-compressed) is cut into chunkSize
// plaintext chunks; chunk i is sealed with nonce = noncePrefix(7) | i u32be | final u8 and
// AAD = the exact header bytes, so the header cannot be edited, chunks cannot be reordered (counter),
// and the stream cannot be cut short or extended (only the last record decrypts with final = 1).
// Nothing is released downstream before its chunk's tag has verified.
//
//   archive = AMAGIC(8) "THARCH01" | entry* | 0x00
//   entry   = 0x01 dir  | pathLen u16be | path
//           | 0x02 file | pathLen u16be | path | mtimeMs f64be | size u64be | bytes(size)
// Paths are relative POSIX paths under a fixed set of roots; extraction refuses anything else.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { open, mkdir, utimes } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

export class BackupError extends Error { readonly status: number; constructor(status: number, code: string) { super(code); this.status = status; } }

export const BACKUP_FORMAT = 'taskhive-backup';
export const BACKUP_VERSION = 1;
const MAGIC = Buffer.from('THBACKUP', 'ascii');
const AMAGIC = Buffer.from('THARCH01', 'ascii');
const TAG = 16, MAX_HEADER = 16 * 1024;
// Production KDF cost: 2^18 × 8 × 128 B = 256 MiB of memory, ~0.4 s (node) / ~0.55 s (Electron's
// Node) per derivation on the development Mac (Apple Silicon). Files may only name parameters inside
// the bounds below, so a crafted header cannot make the app allocate unbounded memory.
export const SCRYPT_DEFAULTS = { N: 2 ** 18, r: 8, p: 1 } as const;
const SCRYPT_BOUNDS = { minN: 2 ** 10, maxN: 2 ** 20, maxR: 16, maxP: 4, maxMem: 1024 * 1024 * 1024 };
export const DEFAULT_CHUNK = 1024 * 1024;
const MIN_CHUNK = 1024, MAX_CHUNK = 8 * 1024 * 1024;

export interface KdfParams { N: number; r: number; p: number }
export interface BackupHeader {
  format: string; version: number; appVersion: string; createdAt: number;
  kdf: { name: 'scrypt'; N: number; r: number; p: number; salt: string };
  cipher: { name: 'aes-256-gcm'; chunkSize: number; noncePrefix: string };
  keyCheck: string;
}

const scrypt = (password: string, salt: Buffer, params: KdfParams) => new Promise<Buffer>((done, fail) => {
  const options: ScryptOptions = { N: params.N, r: params.r, p: params.p, maxmem: Math.max(32 * 1024 * 1024, 256 * params.N * params.r) };
  scryptCb(password.normalize('NFC'), salt, 64, options, (error, key) => error ? fail(error) : done(key));
});
const keyCheckOf = (k2: Buffer) => createHmac('sha256', k2).update('taskhive-backup key check').digest().subarray(0, 16);
const nonce = (prefix: Buffer, index: number, final: boolean) => {
  const out = Buffer.alloc(12); prefix.copy(out, 0); out.writeUInt32BE(index, 7); out[11] = final ? 1 : 0; return out;
};

// Exact-length reads over an async byte source (a request, a file stream, a decrypted stream).
export class ByteReader {
  private readonly it: AsyncIterator<Buffer | Uint8Array | string>;
  private chunks: Buffer[] = []; private length = 0; private ended = false;
  constructor(source: AsyncIterable<Buffer | Uint8Array | string>) { this.it = source[Symbol.asyncIterator](); }
  private async fill(n: number): Promise<void> {
    while (this.length < n && !this.ended) {
      const next = await this.it.next();
      if (next.done) { this.ended = true; break; }
      const value = typeof next.value === 'string' ? Buffer.from(next.value) : Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
      if (value.length) { this.chunks.push(value); this.length += value.length; }
    }
    if (this.chunks.length > 1) this.chunks = [Buffer.concat(this.chunks, this.length)];
  }
  // Exactly n bytes, or null at a clean end; a partial read is a truncated stream.
  async read(n: number, what = 'backup_corrupted'): Promise<Buffer | null> {
    if (n === 0) return Buffer.alloc(0);
    await this.fill(n);
    if (this.length === 0) return null;
    if (this.length < n) throw new BackupError(422, what);
    const all = this.chunks[0]; const out = all.subarray(0, n);
    const rest = all.subarray(n); this.chunks = rest.length ? [rest] : []; this.length = rest.length;
    return out;
  }
  async need(n: number, what = 'backup_corrupted'): Promise<Buffer> { const out = await this.read(n, what); if (!out) throw new BackupError(422, what); return out; }
  async atEnd(): Promise<boolean> { await this.fill(1); return this.length === 0; }
  // Read and discard the rest (a refused upload), so the client gets the answer rather than a reset.
  async drain(): Promise<void> { this.chunks = []; this.length = 0; while (!this.ended) { const next = await this.it.next().catch(() => ({ done: true as const, value: undefined })); if (next.done) this.ended = true; } }
}

// ── Encrypt ─────────────────────────────────────────────────────────────────────────────────────
export async function* encryptBackup(payload: AsyncIterable<Buffer>, password: string, meta: { appVersion: string; createdAt: number; kdf?: KdfParams; chunkSize?: number }): AsyncGenerator<Buffer> {
  const kdf = meta.kdf ?? SCRYPT_DEFAULTS; const chunkSize = meta.chunkSize ?? DEFAULT_CHUNK;
  const salt = randomBytes(16); const noncePrefix = randomBytes(7);
  const key = await scrypt(password, salt, kdf);
  const k1 = key.subarray(0, 32);
  const header: BackupHeader = { format: BACKUP_FORMAT, version: BACKUP_VERSION, appVersion: meta.appVersion, createdAt: meta.createdAt,
    kdf: { name: 'scrypt', N: kdf.N, r: kdf.r, p: kdf.p, salt: salt.toString('base64') },
    cipher: { name: 'aes-256-gcm', chunkSize, noncePrefix: noncePrefix.toString('base64') }, keyCheck: keyCheckOf(key.subarray(32)).toString('base64') };
  const aad = Buffer.from(JSON.stringify(header), 'utf8');
  const length = Buffer.alloc(4); length.writeUInt32BE(aad.length);
  yield Buffer.concat([MAGIC, length, aad]);
  let index = 0;
  const seal = (plain: Buffer, final: boolean) => {
    if (index > 0xffffffff) throw new BackupError(413, 'backup_too_large');
    const cipher = createCipheriv('aes-256-gcm', k1, nonce(noncePrefix, index++, final)); cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    return Buffer.concat([len, body, cipher.getAuthTag()]);
  };
  // One full chunk is held back so the last one, and only it, is sealed with final = 1.
  let pending: Buffer[] = []; let pendingLength = 0; let held: Buffer | null = null;
  for await (const piece of payload) {
    pending.push(piece); pendingLength += piece.length;
    while (pendingLength >= chunkSize) {
      const all = Buffer.concat(pending, pendingLength);
      if (held) yield seal(held, false);
      held = Buffer.from(all.subarray(0, chunkSize));
      const rest = all.subarray(chunkSize); pending = rest.length ? [rest] : []; pendingLength = rest.length;
    }
  }
  const tail = Buffer.concat(pending, pendingLength);
  if (held && tail.length) { yield seal(held, false); yield seal(tail, true); }
  else yield seal(held ?? tail, true);
  key.fill(0);
}

// ── Decrypt ─────────────────────────────────────────────────────────────────────────────────────
export async function readHeader(input: ByteReader): Promise<{ header: BackupHeader; aad: Buffer }> {
  const magic = await input.read(MAGIC.length, 'backup_not_a_backup_file');
  if (!magic || !magic.equals(MAGIC)) throw new BackupError(422, 'backup_not_a_backup_file');
  const size = (await input.need(4, 'backup_not_a_backup_file')).readUInt32BE(0);
  if (size < 2 || size > MAX_HEADER) throw new BackupError(422, 'backup_corrupted');
  const aad = await input.need(size);
  let header: BackupHeader;
  try { header = JSON.parse(aad.toString('utf8')); } catch { throw new BackupError(422, 'backup_corrupted'); }
  if (!header || header.format !== BACKUP_FORMAT) throw new BackupError(422, 'backup_not_a_backup_file');
  if (header.version !== BACKUP_VERSION) throw new BackupError(422, 'backup_unsupported_version');
  const { kdf, cipher } = header;
  const isPow2 = (n: number) => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
  if (kdf?.name !== 'scrypt' || !isPow2(kdf.N) || kdf.N < SCRYPT_BOUNDS.minN || kdf.N > SCRYPT_BOUNDS.maxN
    || !Number.isInteger(kdf.r) || kdf.r < 1 || kdf.r > SCRYPT_BOUNDS.maxR || !Number.isInteger(kdf.p) || kdf.p < 1 || kdf.p > SCRYPT_BOUNDS.maxP
    || 128 * kdf.N * kdf.r > SCRYPT_BOUNDS.maxMem || typeof kdf.salt !== 'string' || Buffer.from(kdf.salt, 'base64').length !== 16) throw new BackupError(422, 'backup_corrupted');
  if (cipher?.name !== 'aes-256-gcm' || !Number.isInteger(cipher.chunkSize) || cipher.chunkSize < MIN_CHUNK || cipher.chunkSize > MAX_CHUNK
    || typeof cipher.noncePrefix !== 'string' || Buffer.from(cipher.noncePrefix, 'base64').length !== 7
    || typeof header.keyCheck !== 'string' || Buffer.from(header.keyCheck, 'base64').length !== 16) throw new BackupError(422, 'backup_corrupted');
  return { header, aad };
}

// The verified plaintext (the compressed archive), chunk by chunk.
export async function* decryptBackup(input: ByteReader, password: string): AsyncGenerator<Buffer> {
  const { header, aad } = await readHeader(input);
  const key = await scrypt(password, Buffer.from(header.kdf.salt, 'base64'), header.kdf);
  const k1 = Buffer.from(key.subarray(0, 32));
  const check = keyCheckOf(key.subarray(32)); key.fill(0);
  if (!timingSafeEqual(check, Buffer.from(header.keyCheck, 'base64'))) throw new BackupError(400, 'backup_wrong_password');
  const prefix = Buffer.from(header.cipher.noncePrefix, 'base64');
  try {
    for (let index = 0; ; index++) {
      const lengthBytes = await input.read(4);
      if (!lengthBytes) throw new BackupError(422, 'backup_corrupted');
      const length = lengthBytes.readUInt32BE(0);
      if (length > header.cipher.chunkSize) throw new BackupError(422, 'backup_corrupted');
      const body = await input.need(length + TAG);
      const final = await input.atEnd();
      const decipher = createDecipheriv('aes-256-gcm', k1, nonce(prefix, index, final)); decipher.setAAD(aad);
      decipher.setAuthTag(body.subarray(length));
      let plain: Buffer;
      try { plain = Buffer.concat([decipher.update(body.subarray(0, length)), decipher.final()]); } catch { throw new BackupError(422, 'backup_corrupted'); }
      yield plain;
      if (final) return;
    }
  } finally { k1.fill(0); }
}

// ── Archive ─────────────────────────────────────────────────────────────────────────────────────
export type ArchiveEntry = { kind: 'dir'; path: string } | { kind: 'file'; path: string; source: string } | { kind: 'data'; path: string; data: Buffer; mtimeMs?: number };
const pathBytes = (path: string) => { const b = Buffer.from(path, 'utf8'); if (b.length > 4096) throw new BackupError(500, 'backup_path_too_long'); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return [l, b]; };
const fileHead = (path: string, mtimeMs: number, size: number) => { const meta = Buffer.alloc(16); meta.writeDoubleBE(mtimeMs, 0); meta.writeBigUInt64BE(BigInt(size), 8); return Buffer.concat([Buffer.from([2]), ...pathBytes(path), meta]); };

export async function* writeArchive(entries: Iterable<ArchiveEntry>): AsyncGenerator<Buffer> {
  yield AMAGIC;
  for (const entry of entries) {
    if (entry.kind === 'dir') { yield Buffer.concat([Buffer.from([1]), ...pathBytes(entry.path)]); continue; }
    if (entry.kind === 'data') { yield fileHead(entry.path, entry.mtimeMs ?? Date.now(), entry.data.length); yield entry.data; continue; }
    // The size is fixed when the file is opened; a file that shrinks meanwhile fails the backup,
    // one that grows (an append-only session log) is captured up to that size.
    const handle = await open(entry.source, 'r');
    try {
      const stat = await handle.stat();
      yield fileHead(entry.path, stat.mtimeMs, stat.size);
      let left = stat.size; let position = 0;
      while (left > 0) {
        const buffer = Buffer.allocUnsafe(Math.min(left, 1024 * 1024));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
        if (bytesRead === 0) throw new BackupError(500, 'backup_source_changed');
        yield buffer.subarray(0, bytesRead); left -= bytesRead; position += bytesRead;
      }
    } finally { await handle.close(); }
  }
  yield Buffer.from([0]);
}

// Extract into `dest`, accepting only paths under `roots` (exact files or directory prefixes).
// Files are created exclusively (no overwrite, no symlink following) as 0600, directories 0700.
export async function extractArchive(source: AsyncIterable<Buffer>, dest: string, roots: { files: string[]; dirs: string[] }, maxBytes: number): Promise<{ files: number; dirs: number; bytes: number }> {
  const input = new ByteReader(source); const base = resolve(dest);
  const magic = await input.read(AMAGIC.length);
  if (!magic || !magic.equals(AMAGIC)) throw new BackupError(422, 'backup_corrupted');
  const seen = new Set<string>(); let files = 0, dirs = 0, bytes = 0;
  const target = (path: string) => {
    const parts = path.split('/');
    if (!path || path.length > 4096 || path.includes('\0') || path.includes('\\') || path.startsWith('/') || parts.some(p => !p || p === '.' || p === '..')) throw new BackupError(422, 'backup_invalid_contents');
    const allowed = roots.files.includes(path) || roots.dirs.some(root => path === root || path.startsWith(`${root}/`));
    if (!allowed || seen.has(path)) throw new BackupError(422, 'backup_invalid_contents');
    seen.add(path);
    const full = resolve(base, ...parts);
    if (!full.startsWith(base + sep)) throw new BackupError(422, 'backup_invalid_contents');
    return full;
  };
  for (;;) {
    const kind = (await input.need(1))[0];
    if (kind === 0) break;
    if (kind !== 1 && kind !== 2) throw new BackupError(422, 'backup_corrupted');
    const path = (await input.need((await input.need(2)).readUInt16BE(0))).toString('utf8');
    const full = target(path);
    if (kind === 1) { await mkdir(full, { recursive: true, mode: 0o700 }); dirs++; continue; }
    const meta = await input.need(16);
    const mtimeMs = meta.readDoubleBE(0); const size = Number(meta.readBigUInt64BE(8));
    if (!Number.isSafeInteger(size) || bytes + size > maxBytes) throw new BackupError(413, 'backup_too_large');
    await mkdir(dirname(full), { recursive: true, mode: 0o700 });
    const handle = await open(full, 'wx', 0o600);
    try {
      let left = size;
      while (left > 0) { const piece = await input.need(Math.min(left, 1024 * 1024)); await handle.write(piece); left -= piece.length; }
    } finally { await handle.close(); }
    if (Number.isFinite(mtimeMs) && mtimeMs > 0) await utimes(full, Date.now() / 1000, mtimeMs / 1000);
    files++; bytes += size;
  }
  if (!await input.atEnd()) throw new BackupError(422, 'backup_corrupted');
  return { files, dirs, bytes };
}
