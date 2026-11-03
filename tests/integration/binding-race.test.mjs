import { enrollTestMachine } from './setup-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { modelServer } from './task-model.mjs';
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const delay = ms => new Promise(done => setTimeout(done, ms));
const listen = server => new Promise(done => server.listen(0, '127.0.0.1', () => done(server.address().port)));
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";

test('rebinding rechecks running tasks after async Git inspection', { timeout: 20000, skip: process.platform === 'win32' }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-bind-race-'));
  const originalPath = process.env.PATH;
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  const repoA = join(directory, 'a'), repoB = join(directory, 'b');
  for (const cwd of [repoA, repoB]) {
    mkdirSync(cwd); execFileSync(realGit, ['init', '-b', 'main'], { cwd });
    writeFileSync(join(cwd, 'README.md'), '# Fixture\n');
    execFileSync(realGit, ['add', '.'], { cwd });
    execFileSync(realGit, ['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-m', 'fixture'], { cwd });
  }
  const store = initializeStore(join(directory, 'data'));
  const model = modelServer([]), server = createServer((req, res) => { void handleApi(req, res); });
  let binding;
  try {
    const modelPort = await listen(model), base = `http://127.0.0.1:${await listen(server)}`;
    await enrollTestMachine(base);
    const call = async (path, method = 'GET', body) => {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, data: await res.json() };
    };
    await call('/api/projects/project-local/repository', 'POST', { localPath: repoA });
    await call('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'test', models: [{ id: 'task-model' }] });
    const agent = (await call('/api/teams/team-local/agents', 'POST', { displayName: 'Fixture', provider: 'fixture', modelId: 'task-model' })).data;
    const todo = (await call('/api/projects/project-local/todos', 'POST', { title: 'Concurrent task' })).data;
    await call(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
    // Gate the actual B inspection until the actual start endpoint reserves its queued task.
    // No mocked Todo states or timing-dependent sleeps determine the race ordering.
    const shim = join(directory, 'bin'); mkdirSync(shim);
    const entered = join(directory, 'entered'), release = join(directory, 'release');
    writeFileSync(join(shim, 'git'), `#!/bin/sh\nif [ "$(pwd -P)" = ${quote(realpathSync(repoB))} ]; then\n  touch ${quote(entered)}\n  while [ ! -f ${quote(release)} ]; do sleep 0.01; done\nfi\nexec ${quote(realGit)} "$@"\n`, { mode: 0o755 });
    process.env.PATH = shim + ':' + originalPath;
    const put = store.put.bind(store);
    store.put = (collection, row) => { const value = put(collection, row); if (collection === 'todos' && row.phase === 'queued') writeFileSync(release, 'queued'); return value; };
    binding = call('/api/projects/project-local/repository', 'POST', { localPath: repoB });
    // Wait for the actual handshake, with room for parallel worker startup under load.
    // Keep the request alive through cleanup even if this deadline expires.
    void binding.catch(() => {});
    const deadline = Date.now() + 10000;
    while (!existsSync(entered) && Date.now() < deadline) await delay(10);
    assert.ok(existsSync(entered), 'binding is inside the asynchronous Git inspection');
    const started = await call('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan: true, withChecklist: false });
    const rebound = await binding;
    assert.equal(started.status, 200);
    assert.equal(rebound.status, 409, 'a task started while repository inspection awaited');
    assert.equal(store.get('projects', 'project-local').localPath, realpathSync(repoA));
    assert.equal(store.get('builds', started.data.buildIds[0]).repositoryPath, realpathSync(repoA));
  } finally {
    writeFileSync(join(directory, 'release'), 'cleanup');
    process.env.PATH = originalPath;
    await binding?.catch(() => {});
    await closeStreams(); server.closeAllConnections(); model.closeAllConnections();
    await new Promise(done => server.close(done)); await new Promise(done => model.close(done));
    closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
