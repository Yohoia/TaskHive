import { enrollTestMachine } from './setup-fixture.mjs';
// A real chief turn end to end: the local server forks the executor, pi calls a fake
// OpenAI-compatible endpoint, the reply streams on the conversation stream and is persisted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');

// Minimal chat-completions stream: two content chunks, a finish chunk with usage, [DONE].
function fakeModelServer(seen) {
  return createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      seen.push({ url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, finish = null, usage) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'fake-model', choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`;
      res.write(chunk({ role: 'assistant', content: 'Hello' }));
      if (seen.at(-1).body?.messages?.some(message => JSON.stringify(message.content).includes('slow please'))) {
        // Keeps the stream open until the client goes away, so the turn can be stopped mid-reply.
        const timer = setInterval(() => res.write(chunk({ content: '.' })), 100);
        res.on('close', () => clearInterval(timer));
        return;
      }
      res.write(chunk({ content: ' world' }));
      res.write(chunk({}, 'stop', { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 }));
      res.end('data: [DONE]\n\n');
    });
  });
}

const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });

test('a chief turn runs on a user-configured model and streams to the conversation', { timeout: 60000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-runs-test-'));
  initializeStore(directory);
  const seen = [];
  const model = fakeModelServer(seen);
  const api = createServer((req, res) => { void handleApi(req, res); });
  const abort = new AbortController();
  try {
    const modelPort = await listen(model);
    const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => {
      const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    };
    const thread = (await request('/api/teams/team-local/chief/threads', 'POST')).data.thread;
    assert.equal((await request(`/api/teams/team-local/chief/threads/${thread.id}/steps`, 'POST', { content: 'hi' })).data.error, 'setup_required');

    await request('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'fake', label: 'Fake', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'sk-local-test', models: [{ id: 'fake-model', name: 'Fake model' }] });
    const agent = (await request('/api/teams/team-local/agents', 'POST', { displayName: 'Chief agent', provider: 'fake', modelId: 'fake-model' })).data;
    await request('/api/teams/team-local/chief', 'PATCH', { agent: { agentId: agent.id, thinkingLevel: null } });

    const stream = await fetch(`${base}/api/conversations/${thread.id}/stream`, { signal: abort.signal });
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    const sent = await request(`/api/teams/team-local/chief/threads/${thread.id}/steps`, 'POST', { content: 'hi there', clientMessageId: 'c1' });
    assert.equal(sent.status, 200);
    assert.ok(sent.data.runId && !('status' in sent.data));

    const events = [];
    let buffer = '';
    while (!events.some(event => event.type === 'state' || event.type === 'failed')) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value);
      const frames = buffer.split('\n\n'); buffer = frames.pop();
      for (const frame of frames) if (frame.startsWith('data: ')) events.push(JSON.parse(frame.slice(6)));
    }
    await reader.cancel();
    const types = events.map(event => event.type).filter(type => type !== 'ping');
    assert.equal(types[0], 'step_start');
    assert.equal(events.find(event => event.type === 'step_start').assistantMessageId, sent.data.runId);
    assert.equal(events.filter(event => event.type === 'delta').map(event => event.text).join('').trim(), 'Hello world');
    assert.equal(types.at(-1), 'state', JSON.stringify(events.filter(event => event.type === 'failed')));

    assert.equal(seen[0].auth, 'Bearer sk-local-test');
    assert.equal(seen[0].body.model, 'fake-model');
    assert.ok(JSON.stringify(seen[0].body.messages).includes('hi there'));

    const messages = (await request(`/api/conversations/${thread.id}/messages`)).data;
    assert.deepEqual(messages.messages.map(message => message.role), ['user', 'assistant']);
    assert.equal(messages.messages[0].id, `${thread.id}:c1`);
    assert.equal(messages.messages[1].content.trim(), 'Hello world');
    assert.equal(messages.messages[1].agent.modelId, 'fake-model');
    assert.equal(messages.activeRun, null);
    const threads = (await request('/api/teams/team-local/chief/threads')).data.threads;
    assert.equal(threads[0].title, 'hi there');
    assert.equal(threads[0].activeRun, false);
    assert.ok(threads[0].lastTurnAt);
    const usage = (await request('/api/teams/team-local/runtime-usage/tokens?tz=UTC')).data;
    assert.equal(usage.week.calls, 1);
    assert.equal(usage.week.byModel[0].modelId, 'fake-model');

    // Stopping a running turn keeps the partial reply and marks it cancelled.
    await request(`/api/teams/team-local/chief/threads/${thread.id}/steps`, 'POST', { content: 'slow please' });
    for (let i = 0; i < 50 && !(await request(`/api/conversations/${thread.id}/messages`)).data.activeRun?.text; i++) await new Promise(done => setTimeout(done, 100));
    assert.equal((await request(`/api/teams/team-local/chief/threads/${thread.id}/steps`, 'DELETE')).data.ok, true);
    let stopped;
    for (let i = 0; i < 50 && !stopped; i++) {
      await new Promise(done => setTimeout(done, 100));
      stopped = (await request(`/api/conversations/${thread.id}/messages`)).data.messages.find(message => message.role === 'assistant' && message.stopReason === 'cancelled');
    }
    assert.ok(stopped, 'cancelled reply persisted');
    assert.ok(stopped.content.startsWith('Hello'));
  } finally {
    abort.abort();
    await closeStreams();
    api.closeAllConnections(); model.closeAllConnections();
    await new Promise(done => api.close(done)); await new Promise(done => model.close(done));
    closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
