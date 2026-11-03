// Runtime switching end to end with a fake Codex CLI (fixtures/fake-codex.mjs) and a fake
// OpenAI-compatible model for pi: discovery and the per-runtime catalog, validation, the Chief's
// pi → codex → pi handoffs (a new native session with the bounded transcript, resumed on the next
// turn, never reusing the stale pi session), and the MCP bridge carrying platform tools to the CLI.
import { enrollTestMachine } from './setup-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const scratch = mkdtempSync(join(tmpdir(), 'taskhive-runtime-switch-'));
const fakeCodex = join(scratch, 'codex');
writeFileSync(fakeCodex, `#!${process.execPath}\n${readFileSync(join(root, 'tests/integration/fixtures/fake-codex.mjs'), 'utf8')}`);
chmodSync(fakeCodex, 0o755);
const codexLog = join(scratch, 'codex.log');
// Only explicit *_BIN paths count, so the developer's own CLIs are never launched by this test.
process.env.TASKHIVE_RUNTIME_DISCOVERY = 'override';
process.env.TASKHIVE_CODEX_BIN = fakeCodex;
process.env.FAKE_CODEX_LOG = codexLog;
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');

const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
function fakeModel(seen) {
  return createServer((req, res) => {
    let raw = ''; req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      seen.push(raw ? JSON.parse(raw) : null);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'fake-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      res.write(chunk({ role: 'assistant', content: 'pi reply' })); res.write(chunk({}, 'stop')); res.end('data: [DONE]\n\n');
    });
  });
}

test('runtime switch: discovery, validation, pi → codex → pi handoffs and the MCP tool bridge', { timeout: 120000 }, async () => {
  const store = initializeStore(join(scratch, 'data'));
  const seen = []; const model = fakeModel(seen);
  const api = createServer((req, res) => { void handleApi(req, res); });
  try {
    const modelPort = await listen(model);
    const base = `http://127.0.0.1:${await listen(api)}`;
    const request = async (path, method = 'GET', body) => {
      const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    };
    const ok = async (...args) => { const response = await request(...args); assert.ok(response.status < 300, `${args[0]}: ${JSON.stringify(response)}`); return response.data; };
    const team = '/api/teams/team-local';
    await enrollTestMachine(base);

    // Discovery: the fake CLI is found, signed in, and reports its catalog; the others are absent.
    const readings = (await ok(`${team}/runtimes/refresh`, 'POST', {})).runtimes;
    const codex = readings.find(row => row.runtime === 'codex');
    assert.equal(codex.status, 'ok'); assert.equal(codex.version, 'codex-cli 0.0.0-fake');
    assert.deepEqual(codex.models.map(m => [m.id, m.supportedThinkingLevels]), [['gpt-fake', ['low', 'high']]]);
    assert.equal(readings.find(row => row.runtime === 'claude-code').status, 'not_installed');
    const [machine] = await ok(`${team}/machines`);
    assert.deepEqual(machine.runtimes, ['codex']);
    assert.equal(machine.runtimeUsage.codex.models[0].id, 'gpt-fake');
    assert.equal(machine.runtimeUsage.codex.windows[0].utilization, 25);
    assert.deepEqual(await ok(`${team}/runtime-usage/refresh`, 'POST', { runtime: 'codex', machineIds: [machine.id] }), { machines: 1 });
    assert.equal((await request(`${team}/runtime-usage/refresh`, 'POST', { machineIds: ['another-team-machine'] })).status, 400);
    // The team catalog stays the built-in runtime's: external models are a machine reading.
    assert.deepEqual((await ok(`${team}/models`)).models, []);

    await ok(`${team}/providers`, 'POST', { kind: 'custom', providerId: 'fake', label: 'Fake', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'sk-test', models: [{ id: 'fake-model' }] });
    const agent = await ok(`${team}/agents`, 'POST', { displayName: 'Chief', runtime: 'pi', provider: 'fake', modelId: 'fake-model' });
    await ok(`${team}/chief`, 'PATCH', { agent: { agentId: agent.id, thinkingLevel: 'medium' } });
    const thread = (await ok(`${team}/chief/threads`, 'POST')).thread;
    const say = async content => {
      const before = (await ok(`/api/conversations/${thread.id}/messages`)).messages.filter(m => m.role === 'assistant').length;
      await ok(`${team}/chief/threads/${thread.id}/steps`, 'POST', { content });
      for (let i = 0; i < 300; i++) {
        const view = await ok(`/api/conversations/${thread.id}/messages`);
        const replies = view.messages.filter(m => m.role === 'assistant');
        if (!view.activeRun && replies.length > before) return replies.at(-1);
        await new Promise(done => setTimeout(done, 100));
      }
      throw new Error(`no reply to ${content}`);
    };
    const session = () => store.get('threads', thread.id).session;

    assert.equal((await say('first on pi')).content.trim(), 'pi reply');
    assert.equal(session().runtime, 'pi');
    assert.equal(session().id, `${thread.id}:chief`, 'an existing pi conversation keeps its legacy session');

    // Validation: unknown runtime, a model the CLI did not report.
    assert.deepEqual(await request(`${team}/agents/${agent.id}`, 'PATCH', { runtime: 'cursor', provider: 'cursor', modelId: 'x' }), { status: 409, data: { error: 'runtime_not_supported' } });
    assert.deepEqual(await request(`${team}/agents/${agent.id}`, 'PATCH', { runtime: 'codex', provider: 'codex', modelId: 'nope' }), { status: 409, data: { error: 'runtime_model_unavailable' } });
    // An edit that does not touch the run configuration is not re-validated.
    await ok(`${team}/agents/${agent.id}`, 'PATCH', { description: 'routes work' });

    await ok(`${team}/agents/${agent.id}`, 'PATCH', { runtime: 'codex', provider: 'codex', modelId: 'gpt-fake', thinkingLevel: null });
    assert.equal(store.get('chiefs', 'team-local').agent.thinkingLevel, null, 'a runtime change clears the chief thinking override');

    const handoff = await say('second on codex');
    assert.match(handoff.content, /^codex reply tools=\d+ providers=ok handoff=yes$/);
    assert.ok(Number(/tools=(\d+)/.exec(handoff.content)[1]) > 5, 'the chief platform tools reach the CLI over MCP');
    const codexSession = session();
    assert.equal(codexSession.runtime, 'codex');
    assert.notEqual(codexSession.id, `${thread.id}:chief`);
    const calls = () => readFileSync(codexLog, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const firstTurn = calls().find(c => c.method === 'turn/start');
    assert.ok(firstTurn.params.text.includes('first on pi') && firstTurn.params.text.includes('pi reply'), 'the handoff carries the transcript');
    assert.ok(firstTurn.params.text.includes('check current state with your tools'));
    assert.ok(firstTurn.params.text.trim().endsWith('second on codex'));

    const resumed = await say('third on codex');
    assert.match(resumed.content, /handoff=no$/);
    assert.equal(session().id, codexSession.id);
    assert.ok(calls().some(c => c.method === 'thread/resume'), 'the next turn resumes the native thread');
    const usage = await ok(`${team}/runtime-usage/tokens`);
    assert.ok(usage.runtimes.includes('codex'), 'external usage retains its runtime identity');
    assert.ok(usage.week.byModel.some(row => row.runtime === 'codex'));

    // Back to pi: a fresh pi session from the transcript, not the stale first one.
    await ok(`${team}/agents/${agent.id}`, 'PATCH', { runtime: 'pi', provider: 'fake', modelId: 'fake-model', thinkingLevel: null });
    seen.length = 0;
    assert.equal((await say('fourth on pi')).content.trim(), 'pi reply');
    const piPrompt = JSON.stringify(seen.at(-1).messages);
    assert.ok(piPrompt.includes('Previous conversation context') && piPrompt.includes('third on codex'));
    assert.equal(session().runtime, 'pi');
    assert.notEqual(session().id, `${thread.id}:chief`);
    assert.equal(store.get('threads', thread.id).pastRuntimeSessions.length, 2);

    // Switched off on the machine: the runtime leaves the catalog and validation refuses it.
    await ok(`${team}/machines/${machine.id}`, 'PATCH', { disabledRuntimes: ['codex'] });
    assert.deepEqual((await ok(`${team}/machines`))[0].disabledRuntimes, ['codex']);
    assert.deepEqual(await request(`${team}/agents/${agent.id}`, 'PATCH', { runtime: 'codex', provider: 'codex', modelId: 'gpt-fake' }), { status: 409, data: { error: 'runtime_disabled' } });
  } finally {
    await closeStreams();
    api.closeAllConnections(); model.closeAllConnections();
    await new Promise(done => api.close(done)); await new Promise(done => model.close(done));
    closeStore(); rmSync(scratch, { recursive: true, force: true });
  }
});
