// A task uses one agent with a pi planning configuration and a Codex build preset;
// changes between turns re-resolve the selected configuration without changing identity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { modelServer } from './task-model.mjs';
import { enrollTestMachine } from './setup-fixture.mjs';
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const scratch = mkdtempSync(join(tmpdir(), 'taskhive-presets-'));
const bin = join(scratch, 'codex');
writeFileSync(bin, `#!${process.execPath}\n${readFileSync(join(root, 'tests/integration/fixtures/fake-codex.mjs'), 'utf8')}`); chmodSync(bin, 0o755);
process.env.TASKHIVE_RUNTIME_DISCOVERY = 'override'; process.env.TASKHIVE_CODEX_BIN = bin;
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

test('saved run configs: validation, per-phase resolution, external execution, default fallback and machine pin guards', { timeout: 120000 }, async () => {
  const repo = join(scratch, 'repo'); mkdirSync(repo);
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git(['init', '-q', '-b', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n'); git(['add', '.']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'initial']);
  const store = initializeStore(join(scratch, 'data'));
  const seen = []; const model = modelServer(seen);
  const server = createServer((req, res) => { void handleApi(req, res); });
  try {
    const modelPort = await listen(model); const base = `http://127.0.0.1:${await listen(server)}`;
    const request = async (path, method = 'GET', body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, data: await res.json() }; };
    const ok = async (...args) => { const res = await request(...args); assert.ok(res.status < 300, `${args[0]}: ${JSON.stringify(res)}`); return res.data; };
    const phase = async (todoId, expected) => { for (let i = 0; i < 600; i++) { const todo = await ok(`/api/todos/${todoId}`); if (todo.phase === expected) return todo; if (todo.phase === 'failed') assert.fail(JSON.stringify(await ok(`/api/builds/${todo.latestBuildId}`))); await new Promise(resolve => setTimeout(resolve, 50)); } assert.fail(`did not reach ${expected}`); };
    await enrollTestMachine(base);
    await ok('/api/teams/team-local/runtimes/refresh', 'POST', {});
    await ok('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', apiKey: 'test', api: 'openai-completions', baseUrl: `http://127.0.0.1:${modelPort}/v1`, models: [{ id: 'task-model' }] });
    const preset = { id: 'alternate', runtime: 'codex', provider: 'codex', modelId: 'gpt-fake', thinkingLevel: 'high' };
    const agent = await ok('/api/teams/team-local/agents', 'POST', { displayName: 'Preset coder', runtime: 'pi', provider: 'fixture', modelId: 'task-model', runPresets: [preset], skills: [] });
    const agentPath = `/api/teams/team-local/agents/${agent.id}`;
    assert.deepEqual(agent.runPresets, [preset]);
    for (const runPresets of [[preset, preset], Array.from({ length: 9 }, (_, i) => ({ ...preset, id: String(i) })), [{ ...preset, provider: '' }], [{ ...preset, unexpected: true }]]) {
      assert.equal((await request(agentPath, 'PATCH', { runPresets })).status, 400);
      assert.deepEqual((await ok(agentPath)).runPresets, [preset], 'invalid updates do not mutate the agent');
    }
    assert.deepEqual(await request(agentPath, 'PATCH', { runPresets: [{ ...preset, runtime: 'unknown' }] }), { status: 409, data: { error: 'runtime_not_supported' } });
    assert.deepEqual(await request(agentPath, 'PATCH', { runPresets: [{ ...preset, modelId: 'missing-model' }] }), { status: 409, data: { error: 'runtime_model_unavailable' } });
    await ok('/api/projects/project-local/repository', 'POST', { localPath: repo });
    const todo = await ok('/api/projects/project-local/todos', 'POST', { title: 'Preset fixture', spec: 'Create result.txt and verify it.' });
    const assignment = { build: { agentId: agent.id, presetId: preset.id, thinkingLevel: 'low' }, plan: { agentId: agent.id } };
    await ok(`/api/todos/${todo.id}`, 'PATCH', { assignment });
    assert.equal((await request(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id, presetId: 123 } } })).status, 400);
    const { buildIds: [buildId] } = await ok('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan: true });
    await phase(todo.id, 'confirm');
    let build = await ok(`/api/builds/${buildId}`);
    assert.equal(build.runs[0].agent.provider, 'fixture'); assert.equal(build.runs[0].agent.runtime, 'pi');
    const [machine] = await ok('/api/teams/team-local/machines');
    assert.equal((await request(`/api/builds/${buildId}`, 'PATCH', { pinnedMachineId: 'not-a-machine' })).status, 404);
    assert.equal((await request(`/api/builds/${buildId}`, 'PATCH', { pinnedMachineId: '' })).status, 400);
    assert.equal((await ok(`/api/builds/${buildId}`, 'PATCH', { pinnedMachineId: machine.id })).pinnedMachineId, machine.id);
    await ok(`/api/builds/${buildId}/steps`, 'POST', { action: 'confirm' });
    await phase(todo.id, 'review'); build = await ok(`/api/builds/${buildId}`);
    const external = build.runs.at(-1).agent;
    assert.equal(external.agentId, agent.id); assert.equal(external.runtime, 'codex'); assert.equal(external.provider, 'codex'); assert.equal(external.modelId, 'gpt-fake'); assert.equal(external.thinkingLevel, 'low');
    assert.equal((await ok(agentPath)).runtime, 'pi', 'task configuration never changes the agent default');
    // A deleted preset degrades to the current agent default on the next turn.
    await ok(agentPath, 'PATCH', { runPresets: [] });
    await ok(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id, presetId: 'alternate' } } });
    await ok(`/api/builds/${buildId}`, 'PATCH', { pinnedMachineId: null });
    await ok(`/api/builds/${buildId}/steps`, 'POST', { action: 'revision', side: 'implement', feedback: 'Implement the requested file changes now', clientMessageId: 'fallback' });
    await phase(todo.id, 'review'); build = await ok(`/api/builds/${buildId}`);
    assert.equal(build.runs.at(-1).agent.runtime, 'pi'); assert.equal(build.runs.at(-1).agent.provider, 'fixture');
    assert.equal(readFileSync(join(build.worktreePath, 'result.txt'), 'utf8'), 'first\n');
    assert.equal(store.get('agents', agent.id).runPresets.length, 0);
    const holding = await ok('/api/projects/project-local/todos', 'POST', { title: 'slow task', spec: 'Wait for a stop.' });
    await ok(`/api/todos/${holding.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
    const { buildIds: [holdingBuild] } = await ok('/api/projects/project-local/builds', 'POST', { todoIds: [holding.id], withPlan: true });
    let streamed = false;
    for (let i = 0; i < 200; i++) {
      if ((await ok(`/api/conversations/${holdingBuild}/messages`)).activeRun?.text) { streamed = true; break; }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(streamed, 'the guard is exercised during an actual streaming model turn');
    assert.deepEqual(await request(`/api/builds/${holdingBuild}`, 'PATCH', { pinnedMachineId: machine.id }), { status: 409, data: { error: 'run_active' } });
    assert.equal((await request(`/api/todos/${holding.id}`, 'PATCH', { assignment: { build: { agentId: agent.id, presetId: 'alternate' } } })).status, 409);
    await ok(`/api/builds/${holdingBuild}/steps`, 'DELETE');

  } finally {
    await closeStreams(); await new Promise(resolve => server.close(resolve)); await new Promise(resolve => model.close(resolve)); closeStore(); rmSync(scratch, { recursive: true, force: true });
  }
});
