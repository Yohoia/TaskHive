import { enrollTestMachine } from './setup-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');

const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const delay = ms => new Promise(ok => setTimeout(ok, ms));
const textOf = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(part => part.text ?? '').join('') : '';

function steeringModel(requests) {
  return createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw); requests.push(body);
      const userTexts = body.messages.filter(message => message.role === 'user').map(message => textOf(message.content));
      const latestUser = userTexts.at(-1) ?? '';
      const tools = body.tools.map(tool => tool.function.name);
      const frame = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'steering-test', object: 'chat.completion.chunk', created: 1, model: 'steering-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      const complete = () => { frame({}, 'stop'); res.end('data: [DONE]\n\n'); };
      res.writeHead(200, { 'content-type': 'text/event-stream' }); frame({ role: 'assistant' });

      // Hold every Chief request in the topic, including those after a delivered steer, so the
      // queue fills while the turn stays in flight.
      if (userTexts.includes('hold chief')) {
        frame({ content: 'Chief response is in flight' });
        const timer = setInterval(() => frame({ content: '.' }), 100);
        res.on('close', () => clearInterval(timer));
        return;
      }
      if (!tools.includes('bash')) {
        frame({ content: `Plan ready.\n<plan># Plan\n\n${latestUser}\n</plan>` }); complete(); return;
      }
      const toolReplies = body.messages.filter(message => message.role === 'tool');
      if (!toolReplies.length) {
        frame({ tool_calls: [{ index: 0, id: 'steering-bash', type: 'function', function: { name: 'bash', arguments: JSON.stringify({ command: 'printf started > steering-started.txt; sleep 30; printf late > steering-late.txt' }) } }] });
        frame({}, 'tool_calls'); res.end('data: [DONE]\n\n'); return;
      }
      if (toolReplies.length < 2) {
        const notes = userTexts.filter(value => /^note-\d+$/.test(value));
        frame({ tool_calls: [{ index: 0, id: 'steering-write', type: 'function', function: { name: 'write', arguments: JSON.stringify({ path: 'steering-result.txt', content: notes.join(',') }) } }] });
        frame({}, 'tool_calls'); res.end('data: [DONE]\n\n'); return;
      }
      frame({ content: 'Received the queued instructions and continued.' }); complete();
    });
  });
}

function eventReader(response) {
  const events = [];
  // A locked body can only be cancelled through its reader; body.cancel() would reject and the
  // read loop would wait on the server's pings forever.
  const reader = response.body.getReader();
  const task = (async () => {
    const decoder = new TextDecoder(); let buffer = '';
    try {
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value); const frames = buffer.split('\n\n'); buffer = frames.pop() ?? '';
        for (const frame of frames) if (frame.startsWith('data: ')) events.push(JSON.parse(frame.slice(6)));
      }
    } catch { /* Stream cancellation is expected during fixture cleanup. */ }
  })();
  return { events, close: async () => { await reader.cancel().catch(() => {}); await task; } };
}

test('steering queues, delivers in order, retracts safely, interrupts only a command, and holds every unsent Chief message', { timeout: 20000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-steering-')); const dataDir = join(directory, 'data');
  let store = initializeStore(dataDir);
  const repo = join(directory, 'repo'); mkdirSync(repo);
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-qb', 'main']); writeFileSync(join(repo, 'README.md'), '# Steering fixture\n'); git(['add', '.']);
  git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'initial']);
  const requests = []; const model = steeringModel(requests); const api = createServer((req, res) => { void handleApi(req, res); });
  let stream;
  try {
    const modelPort = await listen(model); const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => {
      const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(3000) });
      return { status: response.status, data: await response.json() };
    };
    const data = async (...args) => { const response = await request(...args); assert.ok(response.status < 300, `${args[0]} ${JSON.stringify(response)}`); return response.data; };
    const until = async (fn, label) => { for (let i = 0; i < 600; i++) { const value = await fn(); if (value) return value; await delay(25); } assert.fail(`Timed out: ${label}`); };

    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'steering', label: 'Steering', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'local-test', models: [{ id: 'steering-model' }] });
    const agent = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Steering agent', provider: 'steering', modelId: 'steering-model' });
    const todo = await data('/api/projects/project-local/todos', 'POST', { title: 'steering fixture', spec: 'Continue after a command is explicitly interrupted.' });
    await data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
    const { buildIds: [buildId] } = await data('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan: false });

    const streamResponse = await fetch(`${base}/api/conversations/${buildId}/stream`); stream = eventReader(streamResponse);
    const active = await until(async () => { const run = (await data(`/api/conversations/${buildId}/messages`)).activeRun; return run?.tool?.toolName === 'bash' ? run : null; }, 'long bash command');
    const steerPath = `/api/conversations/${buildId}/steer`;
    const queued = [];
    for (let i = 0; i < 20; i++) {
      const value = await data(steerPath, 'POST', { content: `note-${String(i).padStart(2, '0')}`, runId: active.id, clientMessageId: `note-${String(i).padStart(2, '0')}` });
      queued.push(value.messageId);
      assert.ok(value.messageId);
    }
    const overflow = await request(steerPath, 'POST', { content: 'one too many', runId: active.id, clientMessageId: 'overflow' });
    assert.equal(overflow.status, 409); assert.equal(overflow.data.error, 'steer_queue_full');
    assert.deepEqual(await data(steerPath, 'POST', { content: 'note-00', runId: active.id, clientMessageId: 'note-00' }), { messageId: queued[0], createdAt: (await data(`/api/conversations/${buildId}/messages`)).steerPending[0].createdAt }, 'retrying the same client ID is idempotent');

    await data(steerPath, 'DELETE', { messageId: queued[5] });
    const final = await data(steerPath, 'POST', { content: 'note-20', interrupt: true, runId: active.id, clientMessageId: 'note-20' });
    assert.ok(final.messageId);
    await until(async () => { const state = await data(`/api/todos/${todo.id}`); if (state.phase === 'failed') assert.fail(JSON.stringify(await data(`/api/builds/${buildId}`))); return state.phase === 'review'; }, 'interrupted command and resumed turn');

    assert.equal(existsSync(join((await data(`/api/builds/${buildId}`)).worktreePath, 'steering-late.txt')), false, 'explicit interrupt stops the active command');
    const worktree = (await data(`/api/builds/${buildId}`)).worktreePath;
    assert.equal(readFileSync(join(worktree, 'steering-started.txt'), 'utf8'), 'started');
    const expected = Array.from({ length: 21 }, (_, i) => i).filter(i => i !== 5).map(i => `note-${String(i).padStart(2, '0')}`).join(',');
    assert.equal(readFileSync(join(worktree, 'steering-result.txt'), 'utf8'), expected, 'the resumed model received queued notes in creation order');
    const conversation = await data(`/api/conversations/${buildId}/messages`);
    const delivered = conversation.messages.filter(message => message.origin === 'steer');
    assert.deepEqual(delivered.map(message => message.content), expected.split(','));
    assert.ok(delivered.every(message => message.role === 'user' && message.runId === active.id));
    assert.ok(delivered.every((message, index) => index === 0 || message.createdAt > delivered[index - 1].createdAt), 'delivery timestamps are strictly increasing');
    const steerEvents = stream.events.filter(event => event.type === 'steer');
    assert.deepEqual(steerEvents.map(event => event.content), expected.split(','));
    assert.ok(stream.events.some(event => event.type === 'steer_retract' && event.messageId === queued[5]));
    assert.equal((await request(`/api/conversations/${buildId}/steer`, 'DELETE', { messageId: queued[0] })).status, 410, 'delivered messages cannot be retracted');

    const rerun = await data('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan: true });
    const nextBuildId = rerun.buildIds[0];
    await until(async () => (await data(`/api/todos/${todo.id}`)).phase === 'confirm', 'new Build plan');
    const stale = await request(`/api/conversations/${buildId}/steer`, 'POST', { content: 'stale build message', runId: active.id, clientMessageId: 'stale' });
    assert.equal(stale.status, 409); assert.equal(stale.data.error, 'run_view_outdated');
    const nextRun = (await data(`/api/conversations/${nextBuildId}/messages`)).activeRun;
    if (nextRun) await data(`/api/builds/${nextBuildId}/steps`, 'DELETE');
    await until(async () => !(await data(`/api/conversations/${nextBuildId}/messages`)).activeRun, 'new plan settles');

    await data('/api/teams/team-local/chief', 'PATCH', { agent: { agentId: agent.id } });
    const { thread } = await data('/api/teams/team-local/chief/threads', 'POST');
    const threadId = thread.id; const chiefPath = `/api/teams/team-local/chief/threads/${threadId}/steps`;
    await data(chiefPath, 'POST', { content: 'hold chief' });
    const chiefRun = await until(async () => (await data(`/api/conversations/${threadId}/messages`)).activeRun, 'Chief response in flight');
    const chiefStreamResponse = await fetch(`${base}/api/conversations/${threadId}/stream`); const chiefStream = eventReader(chiefStreamResponse);
    const chiefSteer = `/api/conversations/${threadId}/steer`;
    // pi takes a queued steer at its next model request, so during a text-only Chief turn notes
    // are usually delivered before the queue can fill (the cap is covered by the build above).
    // Stopping the turn must leave every note either delivered or held, never dropped.
    const sent = [];
    for (let i = 0; i < 3; i++) sent.push((await data(chiefSteer, 'POST', { content: `chief-note-${i}`, runId: chiefRun.id, clientMessageId: `chief-note-${i}` })).messageId);
    await data(chiefPath, 'DELETE');
    await until(async () => !(await data(`/api/conversations/${threadId}/messages`)).activeRun, 'cancelled Chief turn settles');
    const chiefMessages = await data(`/api/conversations/${threadId}/messages`);
    const deliveredIds = new Set(chiefMessages.messages.filter(message => message.origin === 'steer').map(message => message.id));
    const held = chiefMessages.steerPending;
    assert.ok(held.every(row => row.status === 'held' && row.reason === 'run_cancelled'), JSON.stringify(held));
    assert.deepEqual([...sent].sort(), [...deliveredIds, ...held.map(row => row.messageId)].sort(), 'every Chief note is delivered or held');
    await until(() => chiefStream.events.filter(event => event.type === 'steer_pending' && event.status === 'held').length === held.length, 'all held queue events broadcast');
    assert.deepEqual(chiefStream.events.filter(event => event.type === 'steer_pending' && event.status === 'held').map(event => event.messageId), held.map(row => row.messageId));
    await chiefStream.close();
  } finally {
    await stream?.close(); await closeStreams(); api.closeAllConnections(); model.closeAllConnections();
    await new Promise(ok => api.close(ok)); await new Promise(ok => model.close(ok)); closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
