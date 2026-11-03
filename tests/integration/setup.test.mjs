import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleApi, closeStreams } from '../../out/server/api.js';
import { initializeStore, closeStore } from '../../out/server/store.js';

test('setup gates protect writes and recommended models follow the documented local policy', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'taskhive-setup-'));
  const store = initializeStore(dir);
  const server = createServer((req, res) => { void handleApi(req, res); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, method = 'GET', body) => {
    const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json() };
  };
  const data = async (...args) => { const response = await request(...args); assert.ok(response.status < 300, JSON.stringify(response)); return response.data; };
  const chief = '/api/teams/team-local/chief';
  try {
    assert.deepEqual(await data('/api/teams/team-local/models'), { models: [], recommended: null });
    const thread = (await data(`${chief}/threads`, 'POST')).thread;
    const say = () => request(`${chief}/threads/${thread.id}/steps`, 'POST', { content: 'Keep this draft' });
    assert.deepEqual(await say(), { status: 409, data: { error: 'setup_required' } });
    assert.equal(store.list('messages').length, 0);
    assert.equal(store.get('threads', thread.id).title, null);
    const todo = await data('/api/projects/project-local/todos', 'POST', { title: 'Setup test' });
    assert.deepEqual(await request('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id] }), { status: 409, data: { error: 'setup_required' } });
    assert.equal(store.list('builds').length, 0);
    const provider = (name, ids) => data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: name, label: name, baseUrl: 'http://127.0.0.1:1/v1', api: 'openai-completions', apiKey: 'fixture', models: ids.map(id => ({ id })) });
    const first = await provider('first', ['model-a', 'model-b']);
    store.put('providers', { ...store.get('providers', first.id), createdAt: 10 });
    const second = await provider('second', ['model-c']);
    store.put('providers', { ...store.get('providers', second.id), createdAt: 20 });
    assert.deepEqual((await data('/api/teams/team-local/models')).recommended, { provider: 'first', modelId: 'model-a' });
    assert.equal((await say()).data.error, 'setup_required', 'models alone do not replace machine registration');
    const identity = await data('/api/machine/identity');
    const enrollment = await data('/api/machine/enroll', 'POST', { teamId: 'team-local', ...identity });
    assert.ok(enrollment.machineId);
    // Setup is complete enough to dispatch, but the registered worker is still offline.
    assert.equal((await say()).data.error, 'No agent configured for the chief');
    const agent = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Chief', runtime: 'pi', provider: 'first', modelId: 'model-a' });
    await data(chief, 'PATCH', { agent: { agentId: agent.id } });
    assert.equal((await say()).data.error, 'machine_offline', 'temporary offline state must not restart setup');
    await data(`/api/teams/team-local/providers/${first.id}`, 'DELETE');
    assert.deepEqual((await data('/api/teams/team-local/models')).recommended, { provider: 'second', modelId: 'model-c' });
    await data(`/api/teams/team-local/providers/${second.id}`, 'DELETE');
    assert.equal((await say()).data.error, 'setup_required');
    assert.equal(store.list('messages').length, 0, 'blocked sends never persist optimistic text');
    const other = await data('/api/teams', 'POST', { name: 'Other' });
    assert.deepEqual(await data(`/api/teams/${other.id}/models`), { models: [], recommended: null });
  } finally {
    await closeStreams(); closeStore(); await new Promise(resolve => server.close(resolve)); rmSync(dir, { recursive: true, force: true });
  }
});
