import { enrollTestMachine } from './setup-fixture.mjs';
// TaskHive-only password-encrypted backup and restore (src/server/backup.ts, backupFormat.ts) end to
// end on real data: Chief and Build turns through the forked executor and pi on a deterministic
// local endpoint, then backup → restore → simulated restart (the same startup steps index.ts runs).
// Covers the round trip of every collection, attachments and pi sessions; secrets and provider keys
// after a restore into a fresh data dir; rejection of wrong password / tampering / truncation /
// reordering / wrong magic or version without touching live data; the 409 while a run is active;
// the safety copy; worktrees re-created from their branches (or left honestly missing); and that
// the password appears in no file written and no server output. The KDF is cheapened through the
// test-only global; the production parameters are asserted to be the default.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams, startSchedules, applyPendingRestore, finishRestore } = await import('../../out/server/api.js');
const { initializeStore, closeStore, getStore } = await import('../../out/server/store.js');
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const delay = ms => new Promise(done => setTimeout(done, ms));
const textOf = content => (typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join(''));
const PASSWORD = 'Correct-Horse-Battery-77';
const SECRET_VALUE = 'secret-value-for-backup-123';
const PROVIDER_KEY = 'sk-provider-key-for-backup-456';

// Chief turns echo the user text plus how many user turns the model saw (session continuity);
// "hold" streams until cancelled; Build turns write <title>.txt and finish with a commit message.
function backupModel(seen) {
  return createServer((req, res) => {
    let raw = ''; req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw); seen.push(body);
      const users = body.messages.filter(m => m.role === 'user').map(m => textOf(m.content));
      const last = users.at(-1) ?? '';
      const toolReply = body.messages.at(-1)?.role === 'tool';
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'b', object: 'chat.completion.chunk', created: 1, model: 'backup-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      frame({ role: 'assistant' });
      if (last === 'hold') { frame({ content: 'Holding' }); const timer = setInterval(() => frame({ content: '.' }), 50); res.on('close', () => clearInterval(timer)); return; }
      const coding = body.tools?.some(t => t.function.name === 'write');
      if (coding && !toolReply) {
        const file = /File: (\S+)/.exec(last)?.[1] ?? 'out.txt';
        frame({ tool_calls: [{ index: 0, id: 'w', type: 'function', function: { name: 'write', arguments: JSON.stringify({ path: file, content: `${file}\n` }) } }] });
        frame({}, 'tool_calls'); res.end('data: [DONE]\n\n'); return;
      }
      frame({ content: coding ? 'Done.\n<commit_message>Add file</commit_message>' : `Noted (${users.length}): ${last}` }); frame({}, 'stop'); res.end('data: [DONE]\n\n');
    });
  });
}

// Every file under dir, recursively (for the password scan).
function files(dir) { const out = []; const visit = d => { for (const name of readdirSync(d)) { const full = join(d, name); const st = statSync(full, { throwIfNoEntry: false }); if (!st) continue; if (st.isDirectory()) visit(full); else if (st.isFile()) out.push(full); } }; if (existsSync(dir)) visit(dir); return out; }
// The record layout of a .taskhive-backup file (backupFormat.ts), for the tampering cases.
function parse(bytes) {
  const headerLen = bytes.readUInt32BE(8); const head = 12 + headerLen; const records = [];
  for (let at = head; at < bytes.length;) { const len = bytes.readUInt32BE(at); records.push(bytes.subarray(at, at + 4 + len + 16)); at += 4 + len + 16; }
  return { header: JSON.parse(bytes.subarray(12, head).toString('utf8')), prefix: bytes.subarray(0, head), records };
}

test('backup and restore: round trip, secrets, tampering, active-run refusal, safety copy, worktrees', { timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-backup-'));
  const dataDir = join(directory, 'user', 'data');
  const repo = join(directory, 'repo'); mkdirSync(repo);
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git(['init', '-q', '-b', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n');
  git(['add', 'README.md']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-q', '-m', 'initial']);
  // Everything this process prints, for the password check at the end.
  let output = '';
  const writes = [process.stdout, process.stderr].map(stream => { const original = stream.write.bind(stream); stream.write = (chunk, ...rest) => { output += String(chunk); return original(chunk, ...rest); }; return [stream, original]; });
  initializeStore(dataDir); startSchedules({ timers: false });
  const seen = []; const model = backupModel(seen);
  const api = createServer((req, res) => { void handleApi(req, res); });
  try {
    const port = await listen(model);
    const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, data: r.status === 204 ? null : await r.json() }; };
    const data = async (path, method, body) => { const r = await request(path, method, body); assert.ok(r.status < 300, `${method ?? 'GET'} ${path} ${JSON.stringify(r)}`); return r.data; };
    const until = async (fn, label) => { for (let i = 0; i < 600; i++) { const v = await fn(); if (v) return v; await delay(25); } assert.fail(label); };
    const restore = async (bytes, password = PASSWORD) => { const r = await fetch(`${base}/api/local/backup/restore`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-taskhive-backup-password': Buffer.from(password).toString('base64') }, body: bytes }); return { status: r.status, data: await r.json() }; };
    const restart = async () => { await closeStreams(); const dir = getStore().dataDir; closeStore(); applyPendingRestore(dir); initializeStore(dir); await finishRestore(); await enrollTestMachine(base); startSchedules({ timers: false }); };
    const team = '/api/teams/team-local';

    // ── Data in every area ──
    await data(`${team}/providers`, 'POST', { kind: 'custom', providerId: 'bk', label: 'bk', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: PROVIDER_KEY, models: [{ id: 'backup-model', name: 'backup-model' }] });
    const agent = await data(`${team}/agents`, 'POST', { displayName: 'Keeper', provider: 'bk', modelId: 'backup-model' });
    const secret = await data(`${team}/secrets`, 'POST', { name: 'BACKUP_TOKEN', value: SECRET_VALUE });
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    getStore().put('memories', { id: 'mem-backup', teamId: 'team-local', agentId: agent.id, title: 'Remember', content: 'Backups are encrypted.', createdAt: 1, updatedAt: 1, v: 1 });
    const form = new FormData(); form.append('file', new Blob([Buffer.from('attachment bytes\n')], { type: 'text/plain' }), 'note.txt');
    const attachment = await (await fetch(`${base}${team}/attachments`, { method: 'POST', body: form })).json();
    assert.match(attachment.key, /^attachments\/team-local\//);
    await data(`${team}/chief`, 'PATCH', { agent: { agentId: agent.id, thinkingLevel: null } });
    const thread = (await data(`${team}/chief/threads`, 'POST')).thread;
    await data(`${team}/chief/threads/${thread.id}/steps`, 'POST', { content: 'hello backup', clientMessageId: 'c1' });
    await until(async () => (await data(`/api/conversations/${thread.id}/messages`)).messages.some(m => m.role === 'assistant'), 'chief reply');
    const builds = {};
    for (const name of ['alpha', 'beta']) {
      const todo = await data('/api/projects/project-local/todos', 'POST', { title: `Task ${name}`, spec: `File: ${name}.txt` });
      await data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
      const buildId = (await data('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withChecklist: false, withPlan: false })).buildIds[0];
      await until(async () => (await data(`/api/todos/${todo.id}`)).phase === 'review', `${name} review`);
      builds[name] = { todo, build: await data(`/api/builds/${buildId}`) };
    }
    const schedule = await data('/api/schedules', 'POST', { todoId: builds.alpha.todo.id, kind: 'daily', hour: 9, minute: 30, tz: 'Asia/Shanghai', machineId: null, agent: null });
    const before = Object.fromEntries(['todos', 'messages', 'agents', 'memories', 'schedules', 'attachments', 'threads', 'builds', 'secrets', 'providers'].map(c => [c, getStore().list(c).length]));
    for (const [c, n] of Object.entries(before)) assert.ok(n > 0, `fixture has ${c}`);
    const sessionDir = join(dataDir, 'pi', 'sessions', builds.alpha.build.id, 'implement');
    const sessionFile = join(sessionDir, readdirSync(sessionDir).find(n => n.endsWith('.jsonl')));
    const session = { content: readFileSync(sessionFile, 'utf8'), mtime: statSync(sessionFile).mtimeMs };
    assert.ok(existsSync(join(builds.alpha.build.worktreePath, 'alpha.txt')));

    // ── Info and password rules: production KDF is the default ──
    const info = await data('/api/local/backup');
    assert.deepEqual(info.kdf, { name: 'scrypt', N: 2 ** 18, r: 8, p: 1 });
    assert.equal(info.minPasswordLength, 10); assert.equal(info.phase, 'idle'); assert.equal(info.canRelaunch, false);
    assert.equal(info.backupsDir, join(directory, 'user', 'backups'));
    assert.equal((await request('/api/local/backup', 'POST', { password: 'short', confirmPassword: 'short' })).data.error, 'backup_password_too_short');
    assert.equal((await request('/api/local/backup', 'POST', { password: PASSWORD, confirmPassword: `${PASSWORD}x` })).data.error, 'backup_password_mismatch');
    assert.equal((await request('/api/local/backup', 'POST', { password: PASSWORD })).data.error, 'backup_password_mismatch');
    const fetchBackup = async () => {
      const made = await data('/api/local/backup', 'POST', { password: PASSWORD, confirmPassword: PASSWORD });
      assert.match(made.name, /^TaskHive-\d{4}-\d{2}-\d{2}-\d{4}\.taskhive-backup$/);
      const response = await fetch(base + made.downloadUrl);
      assert.equal(response.status, 200); assert.match(response.headers.get('content-disposition'), /attachment; filename="TaskHive-/);
      const bytes = Buffer.from(await response.arrayBuffer()); assert.equal(bytes.length, made.size);
      return { made, bytes };
    };
    // One file with the production parameters (header check only; deriving costs ~0.5 s).
    const production = parse((await fetchBackup()).bytes);
    assert.deepEqual({ ...production.header.kdf, salt: undefined }, { name: 'scrypt', N: 2 ** 18, r: 8, p: 1, salt: undefined });
    assert.equal(production.header.cipher.name, 'aes-256-gcm'); assert.equal(production.header.format, 'taskhive-backup'); assert.equal(production.header.version, 1);
    // The rest use the test-only cheap KDF and small chunks (several records to reorder).
    globalThis.__taskhiveBackupTestKdf = { N: 1024, r: 8, p: 1, chunkSize: 4096 };
    const { made, bytes } = await fetchBackup();
    const parsed = parse(bytes);
    assert.equal(parsed.header.kdf.N, 1024); assert.ok(parsed.records.length >= 3, `records: ${parsed.records.length}`);
    assert.ok(made.documents.todos === before.todos && made.roots['pi/sessions'].files >= 3 && made.roots.attachments.files === 1, JSON.stringify(made));
    writeFileSync(join(directory, 'downloaded.taskhive-backup'), bytes);
    assert.equal((await fetch(base + made.downloadUrl)).status, 200, 'still available for a retried save dialog');

    // ── Changes after the backup, which the restore must undo ──
    const later = await data('/api/projects/project-local/todos', 'POST', { title: 'After the backup' });
    await data(`${team}/secrets/${secret.id}`, 'PATCH', { value: 'changed-after-backup' });
    // Beta's branch disappears (the worktree it would be re-created from): it must stay missing.
    git(['worktree', 'remove', '--force', builds.beta.build.worktreePath]); git(['branch', '-D', builds.beta.build.branch]);
    const liveTodos = () => getStore().list('todos').length;
    const todosNow = liveTodos();
    const pendingDir = join(directory, 'user', '.data.restore-pending');
    const untouched = async label => {
      assert.equal(liveTodos(), todosNow, label); assert.ok(!existsSync(pendingDir), label);
      assert.ok(!existsSync(join(directory, 'user', '.data.restore-staging')), label);
      assert.equal((await data('/api/local/backup')).phase, 'idle', label);
    };

    // ── Rejected files: nothing live changes ──
    const reject = async (label, file, code, password) => { const r = await restore(file, password); assert.equal(r.data.error, code, `${label}: ${JSON.stringify(r)}`); await untouched(label); };
    await reject('wrong password', bytes, 'backup_wrong_password', 'Not-The-Password-1');
    await reject('empty password', bytes, 'backup_password_required', '');
    const flipped = Buffer.from(bytes); flipped[parsed.prefix.length + parsed.records[0].length + 40] ^= 1;
    await reject('flipped byte', flipped, 'backup_corrupted');
    await reject('truncated mid-record', bytes.subarray(0, bytes.length - 100), 'backup_corrupted');
    await reject('truncated at a record boundary', Buffer.concat([parsed.prefix, ...parsed.records.slice(0, -1)]), 'backup_corrupted');
    await reject('reordered chunks', Buffer.concat([parsed.prefix, parsed.records[1], parsed.records[0], ...parsed.records.slice(2)]), 'backup_corrupted');
    await reject('extended past the final chunk', Buffer.concat([bytes, parsed.records[1]]), 'backup_corrupted');
    const magic = Buffer.from(bytes); magic[0] = 0x58;
    await reject('wrong magic', magic, 'backup_not_a_backup_file');
    const swapHeader = (from, to) => { const head = parsed.prefix.toString('latin1'); assert.ok(head.includes(from)); const next = Buffer.from(head.replace(from, to), 'latin1'); assert.equal(next.length, parsed.prefix.length); return Buffer.concat([next, ...parsed.records]); };
    await reject('wrong version', swapHeader('"version":1,', '"version":9,'), 'backup_unsupported_version');
    await reject('edited header', swapHeader('"appVersion":"0.1.0"', '"appVersion":"0.1.1"'), 'backup_corrupted');
    await reject('not a backup at all', Buffer.from('hello'), 'backup_not_a_backup_file');

    // ── Refused while a run is active, before reading the file ──
    await data(`${team}/chief/threads/${thread.id}/steps`, 'POST', { content: 'hold', clientMessageId: 'c2' });
    await until(async () => (await data(`/api/conversations/${thread.id}/messages`)).messages.length > 0 && getStore().get('threads', thread.id).activeRun, 'chief running');
    await reject('active run', bytes, 'restore_blocked_active');
    await data(`${team}/chief/threads/${thread.id}/steps`, 'DELETE');
    await until(async () => !getStore().get('threads', thread.id).activeRun, 'chief stopped');

    // ── A valid restore stages, blocks changes until the restart, and can be cancelled ──
    let staged = await restore(bytes);
    assert.equal(staged.status, 200, JSON.stringify(staged)); assert.equal(staged.data.restart, 'restart_required');
    assert.ok(existsSync(pendingDir)); assert.equal(liveTodos(), todosNow, 'live data untouched while pending');
    assert.equal((await request('/api/projects/project-local/todos', 'POST', { title: 'blocked' })).data.error, 'restore_pending_restart');
    assert.equal((await restore(bytes)).data.error, 'restore_pending_restart');
    assert.equal((await request('/api/local/backup', 'POST', { password: PASSWORD, confirmPassword: PASSWORD })).data.error, 'backup_busy');
    assert.equal((await data('/api/local/backup')).phase, 'pending');
    await data('/api/local/backup/restore/cancel', 'POST', {});
    await untouched('cancelled');
    staged = await restore(bytes);
    assert.equal(staged.status, 200, JSON.stringify(staged));
    const safety = staged.data.safetyCopyPath;
    assert.match(safety, /[/\\]user[/\\]backups[/\\]pre-restore-\d{4}-\d{2}-\d{2}-\d{6}-[0-9a-f]{6}$/);

    // ── Restart: swap, safety copy, worktree re-creation ──
    await restart();
    assert.ok(!existsSync(pendingDir));
    assert.ok(existsSync(join(safety, 'taskhive.sqlite')) && existsSync(join(safety, 'secrets.key')), 'safety copy holds the replaced data');
    assert.ok(readdirSync(join(safety, 'worktrees')).length >= 1, 'the replaced worktrees are kept in the safety copy');
    const after = Object.fromEntries(Object.keys(before).map(c => [c, getStore().list(c).length]));
    assert.deepEqual(after, before);
    assert.equal(getStore().get('todos', later.id), undefined, 'the post-backup todo is gone');
    assert.equal(getStore().get('memories', 'mem-backup').content, 'Backups are encrypted.');
    assert.equal(getStore().get('schedules', schedule.id).todoId, builds.alpha.todo.id);
    assert.equal(getStore().decrypt(getStore().get('secrets', secret.id).encryptedValue), SECRET_VALUE);
    assert.equal(getStore().decrypt(getStore().list('providers')[0].encryptedApiKey), PROVIDER_KEY);
    assert.equal(readFileSync(join(dataDir, 'attachments', attachment.key.slice('attachments/'.length)), 'utf8'), 'attachment bytes\n');
    assert.equal(readFileSync(sessionFile, 'utf8'), session.content); assert.equal(statSync(sessionFile).mtimeMs, session.mtime);
    assert.ok(!existsSync(join(dataDir, 'restore-plan.json')) && !existsSync(join(dataDir, 'manifest.json')));
    const report = (await data('/api/local/backup')).lastRestore;
    assert.equal(report.safetyCopyPath, safety); assert.equal(report.worktrees.recreated, 1); assert.equal(report.worktrees.missing, 1);
    assert.deepEqual(report.worktrees.items.map(i => [i.buildId, i.outcome]).sort(), [[builds.alpha.build.id, 'recreated'], [builds.beta.build.id, 'branch_missing']].sort());
    const alphaPath = getStore().get('builds', builds.alpha.build.id).worktreePath;
    assert.equal(readFileSync(join(alphaPath, 'alpha.txt'), 'utf8'), 'alpha.txt\n', 'checkpoint commit is in the re-created worktree');
    assert.equal(execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: alphaPath, encoding: 'utf8' }).trim(), builds.alpha.build.branch);
    assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD']), 'main', "the user's checkout is untouched");
    assert.equal(git(['status', '--porcelain']), '');
    assert.equal((await request(`/api/builds/${builds.beta.build.id}/steps`, 'POST', { action: 'revision', side: 'implement', feedback: 'again' })).data.error, 'workspace_missing');
    // The Chief resumes its restored pi session: the model sees the turn from before the backup.
    await data(`${team}/chief/threads/${thread.id}/steps`, 'POST', { content: 'after restore', clientMessageId: 'c3' });
    await until(async () => (await data(`/api/conversations/${thread.id}/messages`)).messages.some(m => m.role === 'assistant' && m.content.includes('after restore')), 'chief after restore');
    assert.ok(textOf(JSON.stringify(seen.at(-1).messages)).includes('hello backup'), 'session continues');

    // ── Into a fresh data dir (another location): secrets and keys work, paths follow ──
    await closeStreams(); closeStore();
    const freshDir = join(directory, 'fresh', 'data');
    initializeStore(freshDir); startSchedules({ timers: false });
    assert.equal(getStore().list('providers').length, 0);
    staged = await restore(bytes);
    assert.equal(staged.status, 200, JSON.stringify(staged));
    await restart();
    assert.equal(getStore().dataDir, freshDir);
    assert.equal(getStore().decrypt(getStore().get('secrets', secret.id).encryptedValue), SECRET_VALUE);
    assert.equal(getStore().decrypt(getStore().list('providers')[0].encryptedApiKey), PROVIDER_KEY);
    assert.ok(getStore().get('builds', builds.alpha.build.id).worktreePath.startsWith(join(freshDir, 'worktrees')), 'stored paths follow the data dir');
    const freshReport = (await data('/api/local/backup')).lastRestore;
    assert.equal(freshReport.sourceDataDir, dataDir);
    // Alpha's branch is still checked out in the first data dir: left alone, reported missing.
    assert.deepEqual(freshReport.worktrees.items.map(i => i.outcome).sort(), ['branch_checked_out', 'branch_missing']);
    await data(`${team}/chief/threads/${thread.id}/steps`, 'POST', { content: 'fresh dir', clientMessageId: 'c4' });
    await until(async () => (await data(`/api/conversations/${thread.id}/messages`)).messages.some(m => m.role === 'assistant' && m.content.includes('fresh dir')), 'chief in fresh dir');
    assert.ok(JSON.stringify(seen.at(-1).messages).includes('hello backup'), 'session found under the rewritten cwd');
    assert.ok(existsSync(join(directory, 'fresh', 'backups')) && readdirSync(join(directory, 'fresh', 'backups')).some(n => n.startsWith('pre-restore-')));

    // ── The password is in no file written and no output ──
    for (const file of files(directory)) {
      const content = readFileSync(file);
      for (const needle of [PASSWORD, Buffer.from(PASSWORD).toString('base64')]) assert.ok(!content.includes(needle), `password found in ${file}`);
    }
    for (const needle of [PASSWORD, Buffer.from(PASSWORD).toString('base64')]) assert.ok(!output.includes(needle), 'password in server output');
  } finally {
    globalThis.__taskhiveBackupTestKdf = undefined;
    for (const [stream, original] of writes) stream.write = original;
    await closeStreams();
    await new Promise(done => api.close(done)); await new Promise(done => model.close(done));
    closeStore();
    rmSync(directory, { recursive: true, force: true });
  }
});
