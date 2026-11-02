import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

export type Document = { id: string; [field: string]: unknown };
export class Store {
  readonly db: DatabaseSync;
  readonly dataDir: string;
  private readonly key: Buffer;
  constructor(dataDir: string) {
    this.dataDir = resolve(dataDir);
    mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    const keyFile = join(this.dataDir, 'secrets.key');
    if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: 'wx' });
    this.key = readFileSync(keyFile);
    if (this.key.length !== 32) throw new Error('Invalid TaskHive encryption key');
    chmodSync(keyFile, 0o600);
    const dbFile = join(this.dataDir, 'taskhive.sqlite');
    this.db = new DatabaseSync(dbFile);
    chmodSync(dbFile, 0o600);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS documents (collection TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(collection,id));');
  }
  list<T = Document>(collection: string): T[] {
    return this.db.prepare('SELECT body FROM documents WHERE collection = ? ORDER BY rowid').all(collection).map(row => JSON.parse(String(row.body)) as T);
  }
  get<T = Document>(collection: string, id: string): T | undefined {
    const row = this.db.prepare('SELECT body FROM documents WHERE collection = ? AND id = ?').get(collection, id);
    return row ? JSON.parse(String(row.body)) as T : undefined;
  }
  put<T extends { id: string }>(collection: string, doc: T): T {
    this.db.prepare('INSERT INTO documents(collection,id,body) VALUES(?,?,?) ON CONFLICT(collection,id) DO UPDATE SET body=excluded.body').run(collection, doc.id, JSON.stringify(doc));
    return doc;
  }
  delete(collection: string, id: string): boolean {
    return Number(this.db.prepare('DELETE FROM documents WHERE collection = ? AND id = ?').run(collection, id).changes) > 0;
  }
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  encrypt(value: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ciphertext.toString('base64')].join(':');
  }
  decrypt(value: string): string { return decryptWith(this.key, value); }
  close(): void { this.db.close(); }
}

// Also used by backup restore (backup.ts) to prove a staged secrets.key opens the staged secrets.
export function decryptWith(key: Buffer, value: string): string {
  const [version, iv, tag, body] = value.split(':');
  if (version !== 'v1' || !iv || !tag || body === undefined) throw new Error('Invalid encrypted secret');
  const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  cipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([cipher.update(Buffer.from(body, 'base64')), cipher.final()]).toString('utf8');
}

declare global { var __taskhiveStore: Store | undefined; }
export function initializeStore(dataDir: string): Store {
  const previous = globalThis.__taskhiveStore;
  if (previous) {
    if (previous.dataDir !== resolve(dataDir)) throw new Error('TaskHive store is already initialized with another data directory');
    return previous;
  }
  const store = new Store(dataDir);
  globalThis.__taskhiveStore = store;
  const now = Date.now();
  if (!store.get('users', 'local-user')) store.transaction(() => {
    store.put('users', { id: 'local-user', type: 'user', displayName: 'Local User', name: 'Local User', email: 'local@taskhive.local', avatarUrl: null, createdAt: now, pinnedProjectIds: [] });
    store.put('teams', { id: 'team-local', name: 'TaskHive', plan: 'local', avatarStyle: 'notionists', createdAt: now, trialing: false });
    store.put('members', { id: 'member-local', teamId: 'team-local', actorId: 'local-user', memberType: 'user', role: 'admin', joinedAt: now, v: 1 });
    store.put('projects', { id: 'project-local', teamId: 'team-local', name: 'TaskHive', provider: 'none', defaultBranch: '', repoUrl: '', repoFullName: '', installationId: null, nextSeqNum: 1, iconUrl: null, createdAt: now, updatedAt: now, description: '' });
  });
  const localProject = store.get<Document>('projects', 'project-local');
  if (localProject && !localProject.localPath && (!localProject.repoFullName || !localProject.repoUrl)) {
    store.put('projects', { ...localProject, provider: 'none', defaultBranch: '', repoUrl: '', repoFullName: '', installationId: null, nextSeqNum: Number(localProject.nextSeqNum ?? 1) });
  }
  // A server restart cannot resume an in-flight child/session safely. Preserve files and
  // history, mark the interrupted run explicitly, and let the user start a fresh attempt.
  // Build carries no status (index.ts:1962); in-flight work is a queued/running run or a todo
  // left in a pipeline phase. Taskruns' recoverWorkspaceDiffs then checkpoints what was written.
  store.transaction(() => {
    const message = 'executor_interrupted';
    for (const build of store.list<Document>('builds')) {
      const runs = Array.isArray(build.runs) ? build.runs : [];
      if (!runs.some(run => run.status === 'running' || run.status === 'queued')) continue;
      store.put('builds', { ...build, errorMessage: message, updatedAt: now, v: Number(build.v ?? 0) + 1,
        runs: runs.map(run => run.status === 'running' || run.status === 'queued' ? { ...run, status: 'failed', errorMessage: message, completedAt: now } : run) });
    }
    for (const todo of store.list<Document>('todos')) {
      if (!['queued', 'planning', 'building', 'plan_reviewing', 'implement_reviewing'].includes(String(todo.phase))) continue;
      const build = todo.latestBuildId ? store.get<Document>('builds', String(todo.latestBuildId)) : undefined;
      const pending = store.list<Document>('task-queue').find(job => job.buildId === build?.id && ['waiting', 'claimed'].includes(String(job.status)));
      if (todo.phase === 'queued' && pending && Array.isArray(build?.runs) && build.runs.length === pending.expectedRuns) continue;
      if (build && !build.errorMessage) store.put('builds', { ...build, errorMessage: message, updatedAt: now, v: Number(build.v ?? 0) + 1 });
      const phase = todo.phase === 'plan_reviewing' ? 'confirm' : todo.phase === 'implement_reviewing' ? 'review' : 'failed';
      store.put('todos', { ...todo, phase, phaseAt: now, updatedAt: now, v: Number(todo.v ?? 0) + 1,
        buildHistory: Array.isArray(todo.buildHistory) ? todo.buildHistory.map(entry => entry.id === todo.latestBuildId ? { ...entry, outcome: 'failed', errorMessage: message } : entry) : [] });
    }
    for (const queued of store.list<Document>('steers').filter(row => row.status === 'queued')) store.put('steers', { ...queued, status: 'held', reason: message });
    for (const thread of store.list<Document>('threads')) {
      if (thread.activeRun) store.put('threads', { ...thread, activeRun: false, lastTurnFailed: true, updatedAt: now, v: Number(thread.v ?? 0) + 1 });
    }
  });
  return store;
}
export function getStore(): Store {
  if (!globalThis.__taskhiveStore) throw new Error('TaskHive store has not been initialized');
  return globalThis.__taskhiveStore;
}
export function closeStore(): void { globalThis.__taskhiveStore?.close(); globalThis.__taskhiveStore = undefined; }
