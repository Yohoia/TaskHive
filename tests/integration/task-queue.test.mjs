import { enrollTestMachine } from './setup-fixture.mjs';
// Real API, SQLite, pi and Git. Only the model is controlled; the queue clock is injected so
// durable backoff can be checked without sleeping for its 2/4/8s delays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
process.env.TASKHIVE_EXECUTOR_ENTRY = resolve('out/executor/index.js');
const { handleApi, closeStreams, startTaskQueue, pumpQueue } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const { recoverWorkspaceDiffs } = await import('../../out/server/index.js');
const listen = s => new Promise(ok => s.listen(0, '127.0.0.1', () => ok(s.address().port)));
const pause = ms => new Promise(ok => setTimeout(ok, ms));
const text = value => typeof value === 'string' ? value : (value ?? []).map(p => p.text ?? '').join('');

test('durable task queue: FIFO capacity, cancel, pause/restart, interrupted preparation, explicit gates and safe bounded retries', { timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'taskhive-queue-')); const dataDir = join(dir, 'data'); let store = initializeStore(dataDir);
  const repo = join(dir, 'repo'); mkdirSync(repo);
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-qb', 'main']); writeFileSync(join(repo, 'README.md'), '# Queue fixture\n'); git(['add', '.']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'initial']);
  const initial = git(['rev-parse', 'HEAD']); let clock = Date.now(); const requests = []; const counts = new Map();
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk; const body = JSON.parse(raw); requests.push(body);
    const prompt = text(body.messages.findLast(m => m.role === 'user')?.content);
    const label = ['Hold A', 'Hold C', 'Queued B', 'Queued D', 'Durable', 'Prepared', 'RetryOnce', 'RetryImplement', 'WriteFailure', 'RetryAlways', 'WorkspaceChanged', 'AuthFailure', 'ToolFailure', 'NoRetry', 'StopRetry'].find(t => prompt.includes(t)) ?? 'Other';
    const count = (counts.get(label) ?? 0) + 1; counts.set(label, count);
    const toolReply = body.messages.at(-1)?.role === 'tool';
    const failing = label === 'RetryAlways' || label === 'WorkspaceChanged' || label === 'StopRetry' || label === 'NoRetry' || (['RetryOnce', 'RetryImplement'].includes(label) && count === 1) || label === 'AuthFailure' || (['ToolFailure', 'WriteFailure'].includes(label) && toolReply);
    if (failing) { res.writeHead(label === 'AuthFailure' ? 401 : 503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: label === 'AuthFailure' ? '401 Unauthorized' : '503 Service unavailable' } })); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const frame = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    if (label.startsWith('Hold')) { frame({ content: 'Holding queued test' }); const timer = setInterval(() => frame({ content: '.' }), 100); res.on('close', () => clearInterval(timer)); return; }
    if (['ToolFailure', 'WriteFailure'].includes(label) && !toolReply) { frame({ tool_calls: [{ index: 0, id: 'read-before-failure', type: 'function', function: label === 'WriteFailure' ? { name: 'write', arguments: JSON.stringify({ path: 'partial.txt', content: 'written exactly once\n' }) } : { name: 'read', arguments: JSON.stringify({ path: 'README.md' }) } }] }); frame({}, 'tool_calls'); }
    else { frame({ content: body.tools.some(t => t.function.name === 'bash') ? 'Completed without changes.' : `<plan># ${label}\nRead and verify.</plan>` }); frame({}, 'stop'); }
    res.end('data: [DONE]\n\n');
  });
  const api = createServer((req, res) => void handleApi(req, res));
  try {
    const base = `http://127.0.0.1:${await listen(api)}`; const modelPort = await listen(model);
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, data: await res.json() }; };
    const data = async (...args) => { const r = await request(...args); assert.ok(r.status < 300, `${args[0]}: ${JSON.stringify(r)}`); return r.data; };
    const until = async (fn, label) => { for (let n = 0; n < 700; n++) { const value = await fn(); if (value) return value; await pause(15); } assert.fail(label); };
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    startTaskQueue({ now: () => clock, timers: false });
    await data('/api/local/task-queue/settings', 'PATCH', { maxConcurrentTasks: 1 });
    assert.equal((await request('/api/local/task-queue/settings', 'PATCH', { maxRetries: 4 })).status, 400);
    await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'local-test', models: [{ id: 'fixture' }] });
    const agent = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Queue tester', provider: 'fixture', modelId: 'fixture' });
    const make = async (title, maxRetries, withPlan = true) => {
      const todo = await data('/api/projects/project-local/todos', 'POST', { title });
      await data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
      const { buildIds: [id] } = await data('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan, ...(maxRetries == null ? {} : { retryPolicy: { maxRetries } }) });
      return { id, todoId: todo.id, path: `/api/builds/${id}`, steps: `/api/builds/${id}/steps` };
    };
    const settled = async (b, phase) => until(async () => { const build = await data(b.path); const todo = await data(`/api/todos/${b.todoId}`); return todo.phase === phase && !(await data(`/api/conversations/${b.id}/messages`)).activeRun && build; }, `${b.id} ${phase}`);
    const a = await make('Hold A'); await until(async () => (await data(`/api/conversations/${a.id}/messages`)).activeRun?.text, 'A runs');
    const b = await make('Queued B'); const c = await make('Hold C'); const d = await make('Queued D');
    assert.deepEqual([await data(b.path), await data(c.path), await data(d.path)].map(b => [b.runs.length, b.queue.position]), [[0, 1], [0, 2], [0, 3]]);
    assert.equal(existsSync(join(dataDir, 'worktrees', b.id)), false, 'waiting work has no checkout yet');
    await data(d.steps, 'DELETE'); assert.equal((await data(d.path)).queue, null); assert.equal((await data(`/api/todos/${d.todoId}`)).phase, 'todo');
    await data(a.steps, 'DELETE'); await settled(a, 'confirm'); await pumpQueue(); await settled(b, 'confirm');
    assert.equal((await data(b.path)).runs.length, 1, 'planning stops at Confirm, never auto executes');
    await pumpQueue(); await until(async () => (await data(`/api/conversations/${c.id}/messages`)).activeRun?.text, 'C runs after B');
    const confirm = await data(b.steps, 'POST', { action: 'confirm', planDocId: (await data(b.path)).planDocId }); assert.equal(confirm.queued, true);
    assert.equal((await data(b.path)).queue.kind, 'step'); assert.equal((await data(b.path)).runs.length, 1);
    await data(c.steps, 'DELETE'); await settled(c, 'confirm'); await pumpQueue(); await settled(b, 'review');
    assert.deepEqual((await data(b.path)).runs.map(r => r.phase), ['plan', 'implement']);
    assert.equal(git(['rev-parse', 'HEAD']), initial, 'queue never merges automatically');

    // Queued jobs survive normal shutdown and startup without creating a new Build or losing FIFO.
    await data('/api/local/task-queue/settings', 'PATCH', { paused: true });
    const durable = await make('Durable'); const prepared = await make('Prepared');
    const claimed = store.list('task-queue').find(j => j.buildId === prepared.id); store.put('task-queue', { ...claimed, status: 'claimed' });
    mkdirSync(join(dataDir, 'worktrees'), { recursive: true }); git(['worktree', 'add', '-qb', `taskhive/${prepared.id}`, join(dataDir, 'worktrees', prepared.id)]);
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    assert.equal(store.get('todos', durable.todoId).phase, 'queued'); assert.equal(store.get('todos', prepared.todoId).phase, 'queued');
    startTaskQueue({ now: () => clock, timers: false });
    assert.equal((await data(durable.path)).queue.position, 1); assert.equal((await data(prepared.path)).queue.position, 2);
    await data('/api/local/task-queue/settings', 'PATCH', { paused: false }); await pumpQueue(); await settled(durable, 'confirm'); await pumpQueue(); await settled(prepared, 'confirm');
    assert.equal((await data(prepared.path)).runs.length, 1, 'interrupted Git preparation is reused, never reset');

    const retry = await make('RetryOnce', 2); await settled(retry, 'queued');
    let failure = await data(retry.path); assert.equal(failure.runs.length, 1); assert.equal(failure.queue.kind, 'retry'); assert.equal(failure.queue.attempt, 1);
    await pumpQueue(); assert.equal(counts.get('RetryOnce'), 1);
    clock += 1999; await pumpQueue(); assert.equal(counts.get('RetryOnce'), 1);
    clock += 1; await pumpQueue(); await settled(retry, 'confirm'); assert.equal(counts.get('RetryOnce'), 2);
    assert.deepEqual((await data(retry.path)).runs.map(r => r.status), ['failed', 'succeeded']);
    const always = await make('RetryAlways', 2); await settled(always, 'queued'); clock += 2000; await pumpQueue();
    await until(async () => (await data(always.path)).queue?.attempt === 2 && !(await data(`/api/conversations/${always.id}/messages`)).activeRun, 'second retry queued');
    clock += 4000; await pumpQueue(); await settled(always, 'failed'); assert.equal(counts.get('RetryAlways'), 3); assert.equal((await data(always.path)).queue, null);
    const noRetry = await make('NoRetry'); await settled(noRetry, 'failed'); assert.equal(counts.get('NoRetry'), 1);
    const auth = await make('AuthFailure', 3); await settled(auth, 'failed'); assert.equal(counts.get('AuthFailure'), 1);
    const tools = await make('ToolFailure', 3); await settled(tools, 'failed'); assert.equal(counts.get('ToolFailure'), 2, 'a tool was used, so the whole turn is never auto replayed');
    const implementation = await make('RetryImplement', 2, false); await settled(implementation, 'queued'); clock += 2000; await pumpQueue(); await settled(implementation, 'review');
    assert.equal(counts.get('RetryImplement'), 2); assert.equal((await data(implementation.path)).merged, false);
    const writes = await make('WriteFailure', 3, false); const written = await settled(writes, 'failed');
    assert.equal(counts.get('WriteFailure'), 2, 'an executed write must never be repeated automatically'); assert.ok(written.changesDocId);
    assert.equal(existsSync(join(repo, 'partial.txt')), false);
    const moved = await make('WorkspaceChanged', 2); const queuedRetry = await settled(moved, 'queued');
    writeFileSync(join(queuedRetry.worktreePath, 'user-note.txt'), 'Preserve external changes.'); clock += 2000; await pumpQueue();
    assert.equal((await settled(moved, 'failed')).errorMessage, 'retry_workspace_changed'); assert.equal(counts.get('WorkspaceChanged'), 1);
    const stop = await make('StopRetry', 2); await settled(stop, 'queued'); await data(stop.steps, 'DELETE'); clock += 10000; await pumpQueue(); assert.equal(counts.get('StopRetry'), 1); assert.equal((await data(`/api/todos/${stop.todoId}`)).phase, 'failed');
    assert.equal(git(['status', '--porcelain']), ''); assert.equal(git(['rev-parse', 'HEAD']), initial);
    assert.equal((await data('/api/teams/team-local/queue')).items.length, 0);
  } finally { await closeStreams(); api.closeAllConnections(); model.closeAllConnections(); await new Promise(ok => api.close(ok)); await new Promise(ok => model.close(ok)); closeStore(); rmSync(dir, { recursive: true, force: true }); }
});
