import { enrollTestMachine } from './setup-fixture.mjs';
// Real API, pi, SQLite and Git. Model responses are deterministic; follow-up polling is manual.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
process.env.TASKHIVE_EXECUTOR_ENTRY = resolve('out/executor/index.js');
const { handleApi, closeStreams, startChiefFollowups, sweepFollowups } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const wait = ms => new Promise(ok => setTimeout(ok, ms));
test('Chief follows tasks: durable notices, read-only wakes, filters, failures, unread, restart and cleanup', { timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'taskhive-followups-')), dataDir = join(dir, 'data'); let store = initializeStore(dataDir);
  const repo = join(dir, 'repo'); mkdirSync(repo); writeFileSync(join(repo, 'README.md'), '# Fixture\n');
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-qb', 'main']); git(['add', '.']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'initial']); const initial = git(['rev-parse', 'HEAD']);
  const seen = [];
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); seen.push(body); const user = body.messages.findLast(m => m.role === 'user');
    const text = typeof user.content === 'string' ? user.content : user.content.map(c => c.text ?? '').join('');
    const automatic = text.startsWith('Automatic watched-task update.');
    if (automatic) {
      assert.ok(body.tools.every(t => ['projects', 'todos', 'agents', 'conversation', 'watches', 'schedules'].includes(t.function.name)), `automatic wakes can only read: ${body.tools.map(t => t.function.name).join(', ')}`);
      assert.ok(!JSON.stringify(body).includes('connection-credential'));
    }
    if (!automatic && (text.includes('Fail task') || text.includes('review fixture failure'))) {
      const status = text.includes('review fixture failure') ? 400 : 503;
      res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: `${status} fixture failure` } })); return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const content = automatic ? 'Watched task update received. Waiting for your decision.' : '<plan># Verified plan\nRead and verify the fixture.</plan>';
    res.end(`data: ${JSON.stringify({ id: 'followup', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ id: 'followup', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  const api = createServer((req, res) => void handleApi(req, res));
  try {
    startChiefFollowups({ timers: false });
    const base = `http://127.0.0.1:${await listen(api)}`, port = await listen(model), team = '/api/teams/team-local';
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, value: await res.json() }; };
    const call = async (...args) => { const r = await request(...args); assert.ok(r.status < 300, `${args[0]}: ${JSON.stringify(r)}`); return r.value; };
    const until = async (fn, label) => { for (let i = 0; i < 600; i++) { const value = await fn(); if (value) return value; await wait(20); } assert.fail(label); };
    await call('/api/projects/project-local/repository', 'POST', { localPath: repo });
    await call(`${team}/providers`, 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'fixture', models: [{ id: 'fixture' }] });
    const agent = await call(`${team}/agents`, 'POST', { displayName: 'Watcher', provider: 'fixture', modelId: 'fixture' });
    const connection = await call(`${team}/mcp-servers`, 'POST', { label: 'Unavailable', slug: 'unused', transport: 'http', url: 'http://127.0.0.1:1/mcp', headers: { Authorization: 'connection-credential' } });
    // Automatic follow-ups must never connect this granted MCP or offer its tools.
    const chiefAgent = await call(`${team}/agents`, 'POST', { displayName: 'Chief', provider: 'fixture', modelId: 'fixture' });
    await call(`${team}/agents/${chiefAgent.id}`, 'PATCH', { mcpServers: [connection.id] });
    await call(`${team}/chief`, 'PATCH', { agent: { agentId: chiefAgent.id } });
    const { thread } = await call(`${team}/chief/threads`, 'POST'), threadPath = `${team}/chief/threads/${thread.id}`;
    const make = async (title, wakeOn = ['gate', 'done']) => {
      const todo = await call('/api/projects/project-local/todos', 'POST', { title });
      await call(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
      await call(`${threadPath}/watches`, 'POST', { todoId: todo.id, wakeOn, reason: 'Follow this work' });
      return todo;
    };
    const start = async todo => { const { buildIds: [id] } = await call('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan: true, retryPolicy: { maxRetries: 0 } });
      return until(async () => { const build = await call(`/api/builds/${id}`); return build.runs.length && !build.runs.some(r => r.status === 'running') && build; }, 'task turn ends'); };
    const reports = () => seen.filter(b => JSON.stringify(b.messages.findLast(m => m.role === 'user')?.content).includes('Automatic watched-task update.'));
    const finishChief = () => until(async () => !(await call(`/api/conversations/${thread.id}/messages`)).activeRun, 'Chief settles');
    const todo = await make('Watched task'); const build = await start(todo); await sweepFollowups(); await finishChief();
    assert.equal(reports().length, 1); assert.equal((await call(`/api/todos/${todo.id}`)).phase, 'confirm');
    assert.equal((await call(`/api/builds/${build.id}`)).runs.length, 1, 'automatic reporting never approves the plan');
    const messages = await call(`/api/conversations/${thread.id}/messages`);
    assert.ok(messages.messages.some(m => m.watchNotice)); assert.ok(messages.messages.some(m => m.automatic));
    assert.ok(messages.messages.filter(m => m.automatic).every(m => !messages.restoreMessageIds.includes(m.id)));
    const noticeCount = (await call(`${team}/notifications`)).items.length;
    assert.ok((await call(`${team}/notifications`)).items.every(n => !n.snippet.includes('(todo:')), 'plain notification previews contain no chip protocol markup');
    assert.ok((await call(`${team}/notifications`)).unreadThreadIds.includes(thread.id));
    await sweepFollowups(); await sweepFollowups(); assert.equal(reports().length, 1); assert.equal((await call(`${team}/notifications`)).items.length, noticeCount);
    await call(`${team}/notifications`, 'PATCH', { threadId: thread.id }); assert.deepEqual((await call(`${team}/notifications`)).unreadThreadIds, []);
    // A filtered gate posts a persistent notice, without invoking the Chief model.
    const quiet = await make('Quiet task', []); await start(quiet); await sweepFollowups(); assert.equal(reports().length, 1);
    assert.ok((await call(`/api/conversations/${thread.id}/messages`)).messages.some(m => m.watchNotice && m.content.includes(quiet.id)));
    // Failures override the filter, and consume a non-scheduled watch after delivery.
    const failed = await make('Fail task', []); await start(failed); await sweepFollowups(); await finishChief(); assert.equal(reports().length, 2);
    assert.ok(!(await call(`${threadPath}/watches`)).todos.some(w => w.todoId === failed.id));
    assert.ok((await call(`${team}/notifications`)).items.some(n => n.type === 'build_failed' && n.entityId === failed.id));
    // No configured Chief: notice and pending report survive a full store restart.
    await call(`${team}/chief`, 'PATCH', { agent: null }); const deferred = await make('Deferred task'); await start(deferred); await sweepFollowups();
    assert.equal(reports().length, 2); assert.ok(store.list('followup-events').some(e => e.todoId === deferred.id && e.status === 'pending'));
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); startChiefFollowups({ timers: false });
    await call(`${team}/chief`, 'PATCH', { agent: { agentId: chiefAgent.id } }); await sweepFollowups(); await finishChief(); assert.equal(reports().length, 3);
    await sweepFollowups(); assert.equal(reports().length, 3);
    // Unwatch suppresses already-pending reports; same-team rewatch moves to the chosen topic.
    await call(`${team}/chief`, 'PATCH', { agent: null }); const cancelled = await make('Unwatched task'); await start(cancelled); await sweepFollowups();
    await call(`${threadPath}/watches`, 'DELETE', { todoId: cancelled.id }); await call(`${team}/chief`, 'PATCH', { agent: { agentId: chiefAgent.id } }); await sweepFollowups(); assert.equal(reports().length, 3);
    const other = await call('/api/teams', 'POST', { name: 'Other team' }); const otherThread = (await call(`/api/teams/${other.id}/chief/threads`, 'POST')).thread;
    assert.equal((await request(`/api/teams/${other.id}/chief/threads/${otherThread.id}/watches`, 'POST', { todoId: todo.id })).status, 404);
    assert.equal((await request(`${threadPath}/watches`, 'POST', { todoId: todo.id, wakeOn: ['invalid'] })).status, 400);
    const secondThread = (await call(`${team}/chief/threads`, 'POST')).thread;
    await call(`${team}/chief/threads/${secondThread.id}/watches`, 'POST', { todoId: todo.id });
    assert.equal((await call(`${threadPath}/watches`)).todos.some(w => w.todoId === todo.id), false);
    await call(`${team}/chief/threads/${secondThread.id}`, 'DELETE'); assert.ok(!store.list('todo-watches').some(w => w.threadId === secondThread.id));
    // Schedule dispatch failures are durable local notifications, once per failed cycle.
    const schedule = await call('/api/schedules', 'POST', { todoId: quiet.id, kind: 'daily', minute: 0, hour: 8, tz: 'UTC' });
    await sweepFollowups(); store.put('schedules', { ...schedule, lastFiredAt: Date.now(), lastOutcome: 'failed', lastError: 'machine_offline' }); await sweepFollowups();
    const failures = (await call(`${team}/notifications`)).items.filter(n => n.type === 'schedule_failed'); assert.equal(failures.length, 1); await sweepFollowups(); assert.equal((await call(`${team}/notifications`)).items.filter(n => n.type === 'schedule_failed').length, 1);
    // Failed AI review remains watched at its gate (failure wakes even with an empty filter).
    const quietBuild = (await call(`/api/todos/${quiet.id}`)).latestBuildId;
    await call(`/api/builds/${quietBuild}/steps`, 'POST', { action: 'review', agentId: agent.id, note: 'review fixture failure' });
    await until(async () => !(await call(`/api/conversations/${quietBuild}/messages`)).activeRun, 'review fails');
    const beforeReviewReport = reports().length; await sweepFollowups(); await finishChief(); assert.equal(reports().length, beforeReviewReport + 1);
    assert.ok((await call(`${threadPath}/watches`)).todos.some(w => w.todoId === quiet.id), 'review failure is not a terminal watch');
    // A scheduled task keeps its watch after completion, ready for the next run.
    await call(`/api/todos/${quiet.id}/complete`, 'POST'); await sweepFollowups();
    assert.ok((await call(`${threadPath}/watches`)).todos.some(w => w.todoId === quiet.id));
    // An uncertain dispatch after a crash is never replayed; the durable notice is retained.
    await call(`${team}/chief`, 'PATCH', { agent: null }); const interrupted = await make('Interrupted report'); await start(interrupted); await sweepFollowups();
    const uncertain = store.list('followup-events').find(e => e.todoId === interrupted.id && e.status === 'pending');
    store.put('followup-events', { ...uncertain, status: 'claimed' }); const priorReports = reports().length;
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); startChiefFollowups({ timers: false });
    await call(`${team}/chief`, 'PATCH', { agent: { agentId: chiefAgent.id } }); await sweepFollowups(); assert.equal(reports().length, priorReports);
    assert.ok(store.get('followup-events', uncertain.id).interrupted);
    assert.ok((await call(`/api/conversations/${thread.id}/messages`)).messages.some(m => m.watchNotice && m.content.includes(interrupted.id)));
    assert.equal(git(['status', '--porcelain']), ''); assert.equal(git(['rev-parse', 'HEAD']), initial);
  } finally { await closeStreams(); api.closeAllConnections(); model.closeAllConnections(); await Promise.all([api, model].map(s => new Promise(ok => s.close(ok)))); closeStore(); rmSync(dir, { recursive: true, force: true }); }
});
