// Protocol contracts for dsh/ZCode without installing either CLI or calling a model.
// The fixtures exercise real executor dispatch, private native stores and the MCP bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { enrollTestMachine } from './setup-fixture.mjs';
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const scratch = mkdtempSync(join(tmpdir(), 'taskhive-protocols-'));
const owner = join(scratch, 'owner'); mkdirSync(join(owner, '.zcode/v2'), { recursive: true });
const dshCredentials = join(owner, '.credentials.yaml'); writeFileSync(dshCredentials, 'DEEPSEEK_API_KEY: fixture-only-key\n');
const zcodeConfig = join(owner, '.zcode/v2/provider_config.json');
writeFileSync(zcodeConfig, JSON.stringify({ config: { defaultModelSelection: { providerId: 'fixture', modelId: 'z-model' }, providerConfigRules: { providerRules: [{ providerId: 'fixture', config: { access: { apiKey: 'fixture-only-key' }, personalModelIds: ['z-model'] } }] } } }));
process.env.DSH_HOME = owner; process.env.ZCODE_DATA_BASE_DIR = owner; process.env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE = zcodeConfig;
process.env.TASKHIVE_RUNTIME_DISCOVERY = 'override';
process.env.FAKE_DSH_LOG = join(scratch, 'dsh.log'); process.env.FAKE_ZCODE_LOG = join(scratch, 'zcode.log');
for (const runtime of ['dsh', 'zcode']) {
  const bin = join(scratch, runtime); writeFileSync(bin, `#!${process.execPath}\nimport ${JSON.stringify(pathToFileURL(join(root, `tests/integration/fixtures/fake-${runtime}.mjs`)).href)};\n`); chmodSync(bin, 0o755);
  process.env[`TASKHIVE_${runtime.toUpperCase()}_BIN`] = bin;
}
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

for (const runtime of ['dsh', 'zcode']) test(`${runtime}: Chief start/resume, MCP tools, native checkpoint rewind and stop in app-owned storage`, { timeout: 90000 }, async () => {
  const dataDir = join(scratch, `data-${runtime}`); const store = initializeStore(dataDir);
  const baselineDsh = readFileSync(dshCredentials, 'utf8'); const baselineZcode = readFileSync(zcodeConfig, 'utf8');
  const server = createServer((req, res) => { void handleApi(req, res); });
  try {
    const base = `http://127.0.0.1:${await listen(server)}`;
    const ok = async (path, method = 'GET', body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); const value = await res.json(); assert.ok(res.ok, `${path}: ${res.status} ${JSON.stringify(value)}`); return value; };
    await enrollTestMachine(base);
    const readings = (await ok('/api/teams/team-local/runtimes/refresh', 'POST', {})).runtimes;
    const reading = readings.find(row => row.runtime === runtime);
    assert.ok(['ok', 'no_limits'].includes(reading.status), JSON.stringify(reading));
    const modelId = runtime === 'dsh' ? 'deepseek-official/fixture-model' : 'fixture/z-model';
    assert.equal(reading.models[0].id, modelId);
    await ok('/api/teams/team-local/providers', 'POST', { kind: 'custom', label: 'Fake', providerId: 'fixture', baseUrl: 'http://127.0.0.1:9/v1', api: 'openai-completions', models: [{ id: 'never-called' }] });
    const agent = await ok('/api/teams/team-local/agents', 'POST', { displayName: `${runtime} Chief`, runtime, provider: runtime, modelId, ...(runtime === 'dsh' ? { thinkingLevel: 'high' } : {}) });
    await ok('/api/teams/team-local/chief', 'PATCH', { agent: { agentId: agent.id } });
    const { thread } = await ok('/api/teams/team-local/chief/threads', 'POST', {});
    const steps = `/api/teams/team-local/chief/threads/${thread.id}/steps`;
    const view = () => ok(`/api/conversations/${thread.id}/messages`);
    const until = async (predicate, label) => { for (let i = 0; i < 400; i++) { const value = await view(); if (predicate(value)) return value; await delay(50); } assert.fail(label); };
    const say = async (content, clientMessageId) => { const before = (await view()).messages.filter(row => row.role === 'assistant').length; await ok(steps, 'POST', { content, clientMessageId }); const result = await until(value => !value.activeRun && value.messages.filter(row => row.role === 'assistant').length > before, `no completed reply to ${content}`); const reply = result.messages.filter(row => row.role === 'assistant').at(-1); assert.ok(!reply.isError, JSON.stringify(reply)); return reply; };
    const first = await say('first fixture turn', 'first');
    assert.match(first.content, new RegExp(`^${runtime} reply turns=1 tools=\\d+ providers=ok$`));
    assert.ok(Number(/tools=(\d+)/.exec(first.content)[1]) > 5);
    const initial = store.get('threads', thread.id).runtimeSessions.chief;
    assert.equal(initial.runtime, runtime); assert.ok(initial.directory.startsWith(dataDir));
    const state1 = JSON.parse(readFileSync(join(initial.directory, 'state.json'), 'utf8'));
    const second = await say('second fixture turn', 'second');
    assert.match(second.content, /turns=2 /); assert.equal(store.get('threads', thread.id).session.id, initial.id);
    const state2 = JSON.parse(readFileSync(join(initial.directory, 'state.json'), 'utf8'));
    assert.equal(state2.id, state1.id); assert.notEqual(state2.leaf, state1.leaf);
    const nativeFile = runtime === 'dsh' ? join(initial.directory, 'native/sessions', `${state1.id}.json`) : join(initial.directory, 'db.sqlite');
    assert.equal(JSON.parse(readFileSync(nativeFile, 'utf8')).turns, 2);
    const restored = await ok(`/api/conversations/${thread.id}/restore`, 'POST', { toMessageId: `${thread.id}:second` });
    assert.equal(restored.restored, true, JSON.stringify(restored));
    assert.equal(JSON.parse(readFileSync(nativeFile, 'utf8')).turns, 1, 'rewind restores the previous native store bytes');
    assert.match((await say('after rewind fixture', 'rewound')).content, /turns=2 /);
    await ok(steps, 'POST', { content: 'hold fixture', clientMessageId: 'hold' });
    await until(value => !!value.activeRun?.text, 'no streamed text before stopping');
    await ok(steps, 'DELETE');
    const stopped = await until(value => !value.activeRun, 'stop never completed');
    assert.equal(stopped.messages.filter(row => row.role === 'assistant').at(-1).stopReason, 'cancelled');
    const logPath = runtime === 'dsh' ? process.env.FAKE_DSH_LOG : process.env.FAKE_ZCODE_LOG;
    const log = readFileSync(logPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    if (runtime === 'dsh') {
      assert.ok(log.some(row => row.method === 'session/resume' && row.sessionId === state1.id));
      assert.ok(log.some(row => row.method === 'session/set_config_option' && row.configId === 'thought_level' && row.value === 'high'));
      assert.ok(log.filter(row => row.mcp).every(row => row.home.startsWith(dataDir)), 'all dsh execution homes belong to this test app');
    } else {
      assert.ok(log.some(row => row.resume === state1.id));
      assert.ok(log.every(row => row.home.startsWith(scratch) && row.home.includes('/sessions/zcode/')));
      assert.ok(log.every(row => row.file.startsWith(scratch) && row.file.endsWith('/db.sqlite')));
      assert.ok(log.every(row => row.providerFile !== zcodeConfig), 'ZCode receives an app-owned provider config copy');
    }
    assert.equal(readFileSync(dshCredentials, 'utf8'), baselineDsh); assert.equal(readFileSync(zcodeConfig, 'utf8'), baselineZcode);
  } finally { await closeStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); closeStore(); }
});
test.after(() => rmSync(scratch, { recursive: true, force: true }));
