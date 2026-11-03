import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { handleApi, closeStreams } from '../../out/server/api.js';
import { initializeStore, closeStore } from '../../out/server/store.js';

test('local API preserves original contracts, persists CRUD and rejects unavailable execution', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-api-test-'));
  const store = initializeStore(directory);
  const server = createServer((req, res) => { void handleApi(req, res); });
  let reader;
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = async (path, method = 'GET', body, options = {}) => {
      const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...options.headers }, body: body === undefined ? undefined : options.raw ? body : JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    };
    await t.test('original startup response shapes and honest empty resources', async () => {
      assert.equal((await request('/api/auth/session')).data.esUserId, 'local-user');
      assert.equal((await request('/api/teams')).data[0].plan, 'local');
      assert.equal((await request('/api/teams/team-local/members')).data[0].actor.type, 'user');
      assert.deepEqual((await request('/api/teams/team-local/providers')).data, { providers: [], presets: [] });
      assert.deepEqual((await request('/api/teams/team-local/models')).data, { models: [], recommended: null });
      assert.deepEqual((await request('/api/teams/team-local/machines')).data, []);
      assert.deepEqual((await request('/api/teams/team-local/chief/threads')).data, { threads: [] });
      assert.equal((await request('/api/teams/team-local/chief')).data.chief.agent, null);
      assert.deepEqual((await request('/api/teams/team-local/runtime-usage/tokens')).data.week.byModel, []);
    });
    const project = (await request('/api/projects', 'POST', { teamId: 'team-local', name: 'API project' })).data;
    assert.equal(project.provider, 'none');
    assert.equal(project.repoFullName, '');
    const todo = (await request(`/api/projects/${project.id}/todos`, 'POST', { title: 'Persistent Todo', spec: 'Local spec' })).data;
    await t.test('real CRUD and monotonically increasing todo references', async () => {
      assert.equal(todo.phase, 'todo'); assert.equal(todo.seqNum, 1); assert.equal(todo.createdBy, 'local-user');
      assert.equal((await request(`/api/todos/${todo.id}`, 'PATCH', { title: 'Updated Todo' })).data.title, 'Updated Todo');
      assert.equal((await request(`/api/todos/${todo.id}/close`, 'POST')).data.phase, 'closed');
      assert.equal((await request(`/api/todos/${todo.id}/reopen`, 'POST')).data.phase, 'todo');
      const disposable = (await request(`/api/projects/${project.id}/todos`, 'POST', { title: 'Disposable' })).data;
      await request(`/api/todos/${disposable.id}`, 'DELETE');
      assert.equal((await request(`/api/projects/${project.id}/todos`, 'POST', { title: 'Third' })).data.seqNum, 3);
      const agent = (await request('/api/teams/team-local/agents', 'POST', { displayName: 'Local Agent' })).data;
      assert.equal((await request('/api/teams/team-local/members')).data.some(member => member.actor?.id === agent.id), true);
      const assignment = { build: { agentId: agent.id } };
      assert.deepEqual((await request(`/api/todos/${todo.id}`, 'PATCH', { assignment })).data.assignment, assignment);
      assert.equal((await request(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: 'missing' } } })).status, 404);
      assert.equal((await request(`/api/todos/${todo.id}`, 'PATCH', { ownerId: 'local-user' })).data.ownerId, 'local-user');
      const badOwner = await request(`/api/todos/${todo.id}`, 'PATCH', { ownerId: agent.id });
      assert.equal(badOwner.status, 400); assert.equal(badOwner.data.error, 'owner_not_team_member');
      const icon = 'data:image/png;base64,iVBORw0KGgo=';
      assert.equal((await request(`/api/projects/${project.id}`, 'PATCH', { iconUrl: icon })).data.iconUrl, icon);
      assert.equal((await request(`/api/projects/${project.id}`, 'PATCH', { iconUrl: 'https://example.com/x.png' })).status, 400);
      assert.equal((await request(`/api/projects/${project.id}`, 'PATCH', { iconUrl: null })).data.iconUrl, null);
    });
    await t.test('secrets remain encrypted and resource IDs stay team scoped', async () => {
      const secret = await request('/api/teams/team-local/secrets', 'POST', { name: 'API_TOKEN', value: 'private-api-secret-123' });
      assert.equal(secret.status, 201);
      assert.equal(JSON.stringify(secret.data).includes('private-api-secret-123'), false);
      assert.equal(JSON.stringify(store.list('secrets')).includes('private-api-secret-123'), false);
      const provider = await request('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'local', label: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', api: 'openai-completions', apiKey: 'private-provider-key-456', models: [{ id: 'model', name: 'Model' }], verify: false });
      assert.equal(provider.status, 201); assert.equal('apiKey' in provider.data, false); assert.equal('encryptedApiKey' in provider.data, false);
      assert.equal(JSON.stringify(store.list('providers')).includes('private-provider-key-456'), false);
      assert.equal((await request('/api/teams/team-local/models')).data.models[0].modelId, 'model');
      const other = (await request('/api/teams', 'POST', { name: 'Other team' })).data;
      assert.equal((await request(`/api/teams/${other.id}/secrets/${secret.data.id}`)).status, 404);
      assert.equal((await request('/api/teams/team-local/secrets', 'POST', { name: 'BAD-TOKEN', value: 'x' })).status, 400);
    });
    await t.test('board, search, tags and phase transitions follow the original contracts', async () => {
      const done = (await request(`/api/projects/${project.id}/todos`, 'POST', { title: 'Landed search target' })).data;
      store.put('todos', { ...store.get('todos', done.id), phase: 'done', updatedAt: Date.now() });
      const progress = (await request('/api/teams/team-local/progress')).data.todos;
      assert.ok(progress.some(row => row.id === done.id), 'recent done tasks stay on the board');
      assert.equal((await request(`/api/todos/${done.id}/close`, 'POST')).status, 409);
      assert.equal((await request(`/api/todos/${done.id}/uncomplete`, 'POST')).data.phase, 'todo');
      assert.equal((await request(`/api/todos/${done.id}/reopen`, 'POST')).status, 409);
      assert.ok((await request('/api/todos?teamId=team-local&q=landed')).data.some(row => row.id === done.id));
      const hits = (await request(`/api/teams/team-local/search?q=%23${done.seqNum}&kind=todo`)).data.hits;
      assert.equal(hits[0].id, done.id);
      const tag = (await request(`/api/projects/${project.id}/tags`, 'POST', { name: 'bug', color: 'red' })).data;
      await request(`/api/todos/${done.id}`, 'PATCH', { tagIds: [tag.id] });
      assert.equal((await request(`/api/tags/${tag.id}`, 'PATCH', { name: 'defect' })).data.name, 'defect');
      await request(`/api/tags/${tag.id}`, 'DELETE');
      assert.deepEqual((await request(`/api/todos/${done.id}`)).data.tagIds, []);
    });
    await t.test('deleted skills leave agents saveable; provider ids are validated', async () => {
      const skill = (await request('/api/skills', 'POST', { teamId: 'team-local', name: 'temp', files: [{ name: 'SKILL.md', content: '# t' }] })).data;
      const agent = (await request('/api/teams/team-local/agents', 'POST', { displayName: 'Skilled', skills: [skill.id] })).data;
      await request(`/api/teams/team-local/skills/${skill.id}`, 'DELETE');
      assert.deepEqual((await request(`/api/teams/team-local/agents/${agent.id}`)).data.skills, []);
      assert.equal((await request(`/api/teams/team-local/agents/${agent.id}`, 'PATCH', { description: 'ok' })).status, 200);
      const base = { kind: 'custom', label: 'X', baseUrl: 'http://127.0.0.1:1/v1', api: 'openai-completions', models: [{ id: 'm', reasoning: true }] };
      assert.equal((await request('/api/teams/team-local/providers', 'POST', { ...base, providerId: 'Bad Id' })).status, 400);
      assert.equal((await request('/api/teams/team-local/providers', 'POST', { ...base, providerId: 'local' })).data.error, 'duplicate_provider');
      assert.equal((await request('/api/teams/team-local/providers', 'POST', { ...base, providerId: 'empty', models: [] })).status, 400);
      const reasoning = (await request('/api/teams/team-local/providers', 'POST', { ...base, providerId: 'thinker' })).data;
      const model = (await request('/api/teams/team-local/models')).data.models.find(row => row.provider === 'thinker');
      assert.deepEqual(model.supportedThinkingLevels, ['off', 'minimal', 'low', 'medium', 'high']);
      assert.equal((await request(`/api/teams/team-local/providers/${reasoning.id}`, 'PATCH', { providerId: 'renamed' })).data.providerId, 'thinker');
    });
    await t.test('agent tool grants persist; MCP credentials merge by key and expose only key names', async () => {
      const agent = (await request('/api/teams/team-local/agents', 'POST', { displayName: 'Toolsmith' })).data;
      assert.deepEqual((await request(`/api/teams/team-local/agents/${agent.id}`, 'PATCH', { tools: ['push_branch'], secrets: ['*'] })).data.tools, ['push_branch']);
      assert.deepEqual((await request(`/api/teams/team-local/agents/${agent.id}`)).data.secrets, ['*']);
      assert.equal((await request(`/api/teams/team-local/agents/${agent.id}`, 'PATCH', { tools: 'push_branch' })).status, 400);
      const server = (await request('/api/teams/team-local/mcp-servers', 'POST', { label: 'Linear', slug: 'linear', transport: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer secret-mcp-1', 'X-Team': 'a' } })).data;
      assert.deepEqual(server.credentialKeys, ['Authorization', 'X-Team']);
      assert.equal(JSON.stringify(server).includes('secret-mcp-1'), false);
      const patched = (await request(`/api/teams/team-local/mcp-servers/${server.id}`, 'PATCH', { label: 'Linear', headers: { 'X-Extra': 'b' }, removeKeys: ['X-Team'] })).data;
      assert.deepEqual(patched.credentialKeys, ['Authorization', 'X-Extra']);
      assert.equal((await request('/api/teams/team-local/mcp-servers', 'POST', { label: 'Again', slug: 'linear', transport: 'http', url: 'https://x.example/mcp' })).data.error, 'duplicate_slug');
    });
    await t.test('malformed and cross-origin mutations are rejected; execution is explicit 501', async () => {
      assert.equal((await request('/api/projects', 'POST', '{bad-json', { raw: true })).status, 400);
      assert.equal((await request('/api/projects', 'POST', { teamId: 'team-local', name: '' })).status, 400);
      assert.equal((await request('/api/projects', 'POST', { teamId: 'missing', name: 'X' })).status, 404);
      assert.equal((await request('/api/projects', 'POST', { teamId: 'team-local', name: 'X' }, { headers: { origin: 'https://untrusted.example' } })).status, 403);
      assert.equal((await request(`/api/projects/${project.id}/builds`, 'POST', {})).data.error, 'invalid_todoIds');
      assert.equal((await request(`/api/projects/${project.id}/builds`, 'POST', { todoIds: [todo.id] })).data.error, 'setup_required');
      assert.equal((await request('/api/schedules', 'POST', { todoId: todo.id })).data.error, 'invalid_kind');
      assert.equal((await request('/api/teams/team-local/billing/checkout', 'POST')).status, 410);
      assert.equal((await request('/api/unknown')).status, 501);
    });
    await t.test('SSE exposes heartbeat and actual mutation with sequence', async () => {
      const abort = new AbortController();
      const response = await fetch(base + '/api/teams/team-local/stream', { signal: abort.signal });
      assert.match(response.headers.get('content-type'), /text\/event-stream/);
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      const first = decoder.decode((await reader.read()).value);
      assert.match(first, /"type":"ping"/);
      const created = await request(`/api/projects/${project.id}/todos`, 'POST', { title: 'SSE Todo' });
      let data = '';
      for (let i = 0; i < 5 && !data.includes(created.data.id); i++) data += decoder.decode((await reader.read()).value);
      assert.match(data, /"type":"todo"/); assert.ok(data.includes(created.data.id)); assert.match(data, /"seq":\d+/);
      await reader.cancel(); reader = undefined; abort.abort();
    });
    await t.test('data remains after closing and reopening SQLite', () => {
      closeStore(); const reopened = initializeStore(directory);
      assert.equal(reopened.get('todos', todo.id).title, 'Updated Todo');
    });
  } finally {
    await reader?.cancel().catch(() => {}); await closeStreams();
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
