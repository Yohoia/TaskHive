import { enrollTestMachine } from './setup-fixture.mjs';
// Exercise the real server → forked executor → pi compaction path. Only provider replies
// are scripted; long persisted conversations and usage thresholds trigger pi's own compactor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = process.env.TASKHIVE_TEST_APP_ROOT ?? resolve(fileURLToPath(new URL('../../', import.meta.url)));
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import(pathToFileURL(join(root, 'out/server/api.js')));
const { initializeStore, closeStore } = await import(pathToFileURL(join(root, 'out/server/store.js')));
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const content = message => typeof message?.content === 'string' ? message.content : (message?.content ?? []).map(part => part.text ?? '').join('');

test('Chief settings affect live prompts and pi compaction, survive restart, fall back safely and cancel', { timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-chief-settings-'));
  let store = initializeStore(directory);
  const seen = []; let hangingClosed = false;
  const provider = createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw), summary = !body.tools?.length;
      seen.push({ body, summary, auth: req.headers.authorization });
      if (summary && body.model === 'broken') { res.writeHead(400); res.end(JSON.stringify({ error: { message: 'Summary model unavailable', type: 'invalid_request_error' } })); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, finish = null, usage) => res.write(`data: ${JSON.stringify({ id: 'settings', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`);
      chunk({ role: 'assistant' });
      if (summary && body.model === 'hanging') {
        chunk({ content: 'Unfinished summary' });
        const timer = setInterval(() => res.write(': heartbeat\n\n'), 100);
        res.on('close', () => { clearInterval(timer); hangingClosed = true; });
        return;
      }
      const trigger = content(body.messages.at(-1)).startsWith('trigger:');
      chunk({ content: summary ? `SUMMARY-${body.model}-${seen.length}` : 'Chief reply.' });
      chunk({}, 'stop', { prompt_tokens: summary ? 91 : trigger ? 50000 : 12, completion_tokens: 7, total_tokens: summary ? 98 : trigger ? 50007 : 19 });
      res.end('data: [DONE]\n\n');
    });
  });
  const api = createServer((req, res) => { void handleApi(req, res); });
  const streamAbort = new AbortController(); let stream = '';
  try {
    const providerPort = await listen(provider), base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: response.status, data: await response.json() }; };
    const data = async (...args) => { const result = await request(...args); assert.ok(result.status < 300, `${args[0]}: ${JSON.stringify(result)}`); return result.data; };
    const chief = '/api/teams/team-local/chief';
    const until = async (check, label) => { for (let i = 0; i < 500; i++) { const value = await check(); if (value) return value; await wait(20); } assert.fail(label); };
    const newThread = async () => (await data(`${chief}/threads`, 'POST')).thread;
    const idle = thread => until(async () => !(await data(`/api/conversations/${thread.id}/messages`)).activeRun && !(await data(`${chief}/threads`)).threads.find(row => row.id === thread.id)?.activeRun, 'Chief idle');
    const say = async (thread, text) => { const result = await data(`${chief}/threads/${thread.id}/steps`, 'POST', { content: text }); await idle(thread); return result; };
    const summaries = () => seen.filter(item => item.summary);
    const entries = thread => {
      const dir = join(directory, 'pi', 'sessions', thread.id);
      return readdirSync(dir).filter(name => name.endsWith('.jsonl')).flatMap(name => readFileSync(join(dir, name), 'utf8').trim().split('\n').map(line => JSON.parse(line)));
    };
    const fill = async thread => { await say(thread, `older:${'a'.repeat(60000)}`); await say(thread, `recent:${'b'.repeat(60000)}`); };
    const trigger = thread => say(thread, `trigger:${'c'.repeat(60000)}`);
    const model = id => ({ id, name: id, contextWindow: 60000, maxTokens: 1024, cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } });
    await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'primary', label: 'Primary', baseUrl: `http://127.0.0.1:${providerPort}/v1`, api: 'openai-completions', apiKey: 'primary-key', models: [model('chief-model')] });
    const summaryProvider = await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'summaries', label: 'Summaries', baseUrl: `http://127.0.0.1:${providerPort}/v1`, api: 'openai-completions', apiKey: 'summary-key', models: ['summary-a', 'summary-b', 'broken', 'hanging'].map(model) });
    const agent = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Chief', provider: 'primary', modelId: 'chief-model' });
    await data(chief, 'PATCH', { agent: { agentId: agent.id }, charter: 'Charter version one: use concise Chinese.', compactionModel: { provider: 'summaries', modelId: 'summary-a' } });
    for (const [patch, status, error] of [
      [{ charter: null }, 400, 'invalid_charter'], [{ charter: 'x'.repeat(20001) }, 400, 'invalid_charter'],
      [{ compactionModel: 'summary-a' }, 400, 'invalid_compaction_model'], [{ compactionModel: [] }, 400, 'invalid_compaction_model'],
      [{ compactionModel: { provider: 'summaries' } }, 400, 'invalid_compaction_model'],
      [{ charter: 'Must not save', compactionModel: { provider: 'summaries', modelId: 'absent' } }, 409, 'model_unavailable'],
    ]) { const result = await request(chief, 'PATCH', patch); assert.equal(result.status, status); assert.equal(result.data.error, error); }
    store.put('providers', { id: 'foreign-provider', teamId: 'foreign-team', providerId: 'foreign', baseUrl: `http://127.0.0.1:${providerPort}/v1`, models: [model('private')] });
    assert.equal((await request(chief, 'PATCH', { compactionModel: { provider: 'foreign', modelId: 'private' } })).status, 409);
    assert.equal((await data(chief)).chief.charter, 'Charter version one: use concise Chinese.');

    const thread = await newThread();
    void fetch(`${base}/api/conversations/${thread.id}/stream`, { signal: streamAbort.signal }).then(async response => { for await (const chunk of response.body) stream += Buffer.from(chunk).toString(); }).catch(() => {});
    await fill(thread); await trigger(thread);
    assert.ok(summaries().length > 0, 'pi really summarized the persisted history');
    assert.ok(summaries().every(item => item.body.model === 'summary-a' && item.auth === 'Bearer summary-key'));
    assert.ok(seen.filter(item => !item.summary).every(item => item.body.model === 'chief-model' && item.auth === 'Bearer primary-key'));
    assert.match(content(seen.find(item => !item.summary).body.messages.find(message => message.role === 'system')), /## Team charter\nCharter version one/);
    assert.ok(entries(thread).some(entry => entry.type === 'compaction' && entry.summary.includes('SUMMARY-summary-a')));
    await until(() => stream.includes('"type":"compact","active":false'), 'compaction events streamed');
    assert.ok(stream.includes('"type":"compact","active":true'));
    const usage = (await data('/api/teams/team-local/runtime-usage/tokens?tz=UTC')).week;
    assert.ok(usage.byModel.some(row => row.modelId === 'summary-a' && row.inputTokens === 91 && row.outputTokens === 7), JSON.stringify(usage));

    // New settings take effect in the existing persistent conversation, including after restart.
    await data(chief, 'PATCH', { charter: 'Charter version two: explain decisions.', compactionModel: { provider: 'summaries', modelId: 'summary-b' } });
    await closeStreams(); closeStore(); store = initializeStore(directory); await enrollTestMachine(base);
    await say(thread, 'continue');
    const latest = seen.filter(item => !item.summary).at(-1);
    const system = content(latest.body.messages.find(message => message.role === 'system'));
    assert.match(system, /Charter version two/); assert.doesNotMatch(system, /Charter version one/);
    assert.ok(JSON.stringify(latest.body.messages).includes('SUMMARY-summary-a'), 'next prompt uses pi checkpoint');
    let before = summaries().length;
    await fill(thread); await trigger(thread);
    assert.ok(summaries().length > before); assert.ok(summaries().slice(before).every(item => item.body.model === 'summary-b'));

    await data(chief, 'PATCH', { charter: '   ', compactionModel: null });
    before = summaries().length;
    const defaultThread = await newThread(); await fill(defaultThread); await trigger(defaultThread);
    assert.ok(summaries().length > before); assert.ok(summaries().slice(before).every(item => item.body.model === 'chief-model' && item.auth === 'Bearer primary-key'));
    assert.doesNotMatch(content(seen.filter(item => !item.summary).at(-1).body.messages.find(message => message.role === 'system')), /## Team charter|Charter version/);

    // Failure falls back to pi's normal model, without writing a partial summary.
    await data(chief, 'PATCH', { compactionModel: { provider: 'summaries', modelId: 'broken' } });
    before = summaries().length;
    const failedThread = await newThread(); await fill(failedThread); await trigger(failedThread);
    assert.ok(summaries().slice(before).some(item => item.body.model === 'broken'));
    assert.ok(summaries().slice(before).some(item => item.body.model === 'chief-model'));
    assert.ok(entries(failedThread).some(entry => entry.type === 'compaction' && entry.summary.includes('SUMMARY-chief-model')));

    await data(chief, 'PATCH', { compactionModel: { provider: 'summaries', modelId: 'hanging' } });
    const abortedThread = await newThread(); await fill(abortedThread);
    before = summaries().length;
    await data(`${chief}/threads/${abortedThread.id}/steps`, 'POST', { content: `trigger:${'d'.repeat(60000)}` });
    await until(() => summaries().slice(before).some(item => item.body.model === 'hanging'), 'selected compactor started');
    const cancelAt = Date.now(); await data(`${chief}/threads/${abortedThread.id}/steps`, 'DELETE'); await idle(abortedThread);
    assert.ok(Date.now() - cancelAt < 3000, 'stop aborts the active summary request');
    await until(() => hangingClosed, 'summary connection closed');
    assert.ok(!summaries().slice(before).some(item => item.body.model === 'chief-model'), 'abort does not launch fallback');
    assert.ok(!entries(abortedThread).some(entry => entry.type === 'compaction'), 'partial summary is never a checkpoint');
    assert.equal((await data(`/api/conversations/${abortedThread.id}/messages`)).messages.at(-1).stopReason, 'cancelled');

    // Provider deletion leaves a stale saved selection; only delivered team models are used.
    await data(`/api/teams/team-local/providers/${summaryProvider.id}`, 'DELETE');
    before = summaries().length;
    const removedThread = await newThread(); await fill(removedThread); await trigger(removedThread);
    assert.ok(summaries().length > before); assert.ok(summaries().slice(before).every(item => item.body.model === 'chief-model'));
    const allUsage = (await data('/api/teams/team-local/runtime-usage/tokens?tz=UTC')).week.byModel;
    assert.ok(!allUsage.some(row => ['broken', 'hanging', 'private'].includes(row.modelId)), 'failed/aborted/foreign models do not receive successful summary usage');
  } finally {
    streamAbort.abort(); await closeStreams();
    api.closeAllConnections(); provider.closeAllConnections();
    await new Promise(done => api.close(done)); await new Promise(done => provider.close(done));
    closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
