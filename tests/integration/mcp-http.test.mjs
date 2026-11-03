import { enrollTestMachine } from './setup-fixture.mjs';
// Real pi + API + SQLite + Git + Streamable HTTP MCP. Only model output is scripted.
// Protocol reference: https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
process.env.TASKHIVE_EXECUTOR_ENTRY = resolve('out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const tool = name => ({ name, description: `HTTP fixture ${name}`, inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } });

test('HTTP MCP: JSON/SSE, sessions, paging, credentials, failures, cancellation and cleanup', { timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'taskhive-http-mcp-')); const store = initializeStore(join(dir, 'data'));
  const repo = join(dir, 'repo'); mkdirSync(repo); writeFileSync(join(repo, 'README.md'), '# HTTP fixture\n');
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-qb', 'main']); git(['add', '.']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'initial']);
  const requests = [], seen = [], sessions = new Map(), hanging = new Set();
  let expectedCredential = 'Bearer http-fixture-one';
  const mcp = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    requests.push({ path: req.url, verb: req.method, method: body.method, session: req.headers['mcp-session-id'], version: req.headers['mcp-protocol-version'], authorized: req.headers.authorization === expectedCredential, cursor: body.params?.cursor, name: body.params?.name });
    if (req.headers.authorization !== expectedCredential) { res.writeHead(401); res.end('Authentication required'); return; }
    const json = (status, value, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(value)); };
    if (req.method === 'DELETE') { sessions.delete(req.headers['mcp-session-id']); res.writeHead(204); res.end(); return; }
    if (req.method === 'GET') { res.writeHead(405); res.end(); return; }
    const { id, method, params } = body;
    if (method === 'initialize') {
      if (req.url === '/slow-connect') { hanging.add(res); res.on('close', () => hanging.delete(res)); return; }
      const session = crypto.randomUUID(); sessions.set(session, params.protocolVersion);
      json(200, { jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'http-fixture', version: '1.0.0' } } }, { 'mcp-session-id': session }); return;
    }
    if (!sessions.has(req.headers['mcp-session-id']) || sessions.get(req.headers['mcp-session-id']) !== req.headers['mcp-protocol-version']) { json(400, { error: 'Session and negotiated protocol required' }); return; }
    if (id === undefined) {
      if (req.url === '/slow-ack' && method === 'notifications/cancelled') { hanging.add(res); res.on('close', () => hanging.delete(res)); return; }
      res.writeHead(202); res.end(); return;
    }
    if (req.url === '/slow-list' && method === 'tools/list') { hanging.add(res); res.on('close', () => hanging.delete(res)); return; }
    if (req.url === '/bad-list' && method === 'tools/list') { json(200, { jsonrpc: '2.0', id, error: { code: -32603, message: 'Tool catalog temporarily unavailable' } }); return; }
    let result;
    if (method === 'tools/list') result = params?.cursor ? { tools: [tool('second')] } : { tools: [tool('echo')], nextCursor: 'page-two' };
    else if (method === 'tools/call') {
      if (['/slow', '/slow-ack'].includes(req.url)) { hanging.add(res); res.on('close', () => hanging.delete(res)); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': waiting\n\n'); return; }
      if (req.url === '/disconnect') { req.socket.destroy(); return; }
      result = { content: [{ type: 'text', text: req.url === '/tool-error' ? 'Fixture tool refused this input' : `HTTP_ECHO:${params.arguments.text}` }], ...(req.url === '/tool-error' ? { isError: true } : {}) };
    } else { json(200, { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown method' } }); return; }
    if (req.url === '/sse') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': fixture stream\n\n');
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'fixture' } })}\n\n`);
      res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result })}\n\n`);
    } else json(200, { jsonrpc: '2.0', id, result });
  });
  const model = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); seen.push(body);
    const lastUser = body.messages.findLastIndex(message => message.role === 'user');
    const replies = body.messages.slice(lastUser + 1).filter(message => message.role === 'tool');
    const available = body.tools.some(t => t.function.name === 'mcp__remote__echo');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const frame = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ id: 'http-mcp', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    if (available && !replies.length) {
      frame({ tool_calls: [{ index: 0, id: 'http-call', type: 'function', function: { name: 'mcp__remote__echo', arguments: JSON.stringify({ text: 'hello-http' }) } }] }); frame({}, 'tool_calls');
    } else { frame({ content: `<plan># HTTP check\n${available ? replies.map(r => typeof r.content === 'string' ? r.content : JSON.stringify(r.content)).join('\n') : 'Connection unavailable; no MCP tools offered.'}\n</plan>` }); frame({}, 'stop'); }
    res.end('data: [DONE]\n\n');
  });
  const api = createServer((req, res) => void handleApi(req, res));
  try {
    const base = `http://127.0.0.1:${await listen(api)}`, mcpBase = `http://127.0.0.1:${await listen(mcp)}`, modelPort = await listen(model);
    await enrollTestMachine(base);
    const call = async (path, method = 'GET', body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); const value = await res.json(); assert.ok(res.ok, `${path}: ${res.status} ${JSON.stringify(value)}`); return value; };
    const until = async (fn, label, timeoutMs = 12000) => { const deadline = Date.now() + timeoutMs; while (Date.now() < deadline) { const value = await fn(); if (value) return value; await wait(20); } assert.fail(label); };
    const team = '/api/teams/team-local';
    await call('/api/projects/project-local/repository', 'POST', { localPath: repo });
    await call(`${team}/providers`, 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', api: 'openai-completions', baseUrl: `http://127.0.0.1:${modelPort}/v1`, apiKey: 'model-fixture', models: [{ id: 'fixture' }] });
    const server = await call(`${team}/mcp-servers`, 'POST', { label: 'Remote', slug: 'remote', transport: 'http', url: `${mcpBase}/json`, headers: { Authorization: expectedCredential } });
    assert.ok(!JSON.stringify(server).includes(expectedCredential));
    assert.ok(!JSON.stringify(store.get('mcp-servers', server.id)).includes(expectedCredential));
    const agent = await call(`${team}/agents`, 'POST', { displayName: 'HTTP tester', provider: 'fixture', modelId: 'fixture' });
    await call(`${team}/agents/${agent.id}`, 'PATCH', { mcpServers: [server.id] });
    const start = async path => {
      await call(`${team}/mcp-servers/${server.id}`, 'PATCH', { url: `${mcpBase}${path}` });
      const todo = await call('/api/projects/project-local/todos', 'POST', { title: `HTTP ${path}` });
      await call(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
      const { buildIds: [id] } = await call('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan: true });
      return { id, todoId: todo.id };
    };
    const settle = async (build, timeoutMs) => until(async () => {
      const b = await call(`/api/builds/${build.id}`), todo = await call(`/api/todos/${build.todoId}`);
      return b.runs.length && !b.runs.some(run => run.status === 'running') && todo.phase === 'confirm' && b;
    }, 'HTTP planning settles', timeoutMs);
    for (const path of ['/json', '/sse']) {
      const build = await start(path), done = await settle(build);
      const doc = await call(`/api/documents/${done.planDocId}`); assert.match(doc.content, /HTTP_ECHO:hello-http/);
      assert.deepEqual(seen.at(-1).tools.filter(t => t.function.name.startsWith('mcp__')).map(t => t.function.name).sort(), ['mcp__remote__echo', 'mcp__remote__second']);
      await until(() => requests.some(r => r.path === path && r.verb === 'DELETE'), 'HTTP session deleted');
    }
    // Persisted credential edits apply on the next turn, with no old value sent.
    expectedCredential = 'Bearer http-fixture-two';
    await call(`${team}/mcp-servers/${server.id}`, 'PATCH', { headers: { Authorization: expectedCredential } });
    const rotatedAt = requests.length; await settle(await start('/json'));
    assert.ok(requests.slice(rotatedAt).every(r => r.authorized));
    await call(`${team}/mcp-servers/${server.id}`, 'PATCH', { headers: { Authorization: 'Bearer wrong' } });
    const unauthorized = await settle(await start('/unauthorized'));
    assert.match((await call(`/api/documents/${unauthorized.planDocId}`)).content, /Connection unavailable/);
    assert.ok(!seen.at(-1).tools.some(t => t.function.name.startsWith('mcp__')));
    await call(`${team}/mcp-servers/${server.id}`, 'PATCH', { headers: { Authorization: expectedCredential } });
    const missing = await settle(await start('/bad-list'));
    assert.match((await call(`/api/documents/${missing.planDocId}`)).content, /Connection unavailable/);
    for (const path of ['/tool-error', '/disconnect']) {
      const failedTool = await settle(await start(path));
      assert.match((await call(`/api/documents/${failedTool.planDocId}`)).content, path === '/tool-error' ? /Fixture tool refused/ : /connection problem/);
    }
    for (const path of ['/slow', '/slow-ack', '/slow-list']) {
      const priorModelCalls = seen.length;
      const slow = await start(path); await until(() => hanging.size > 0, `slow HTTP operation started: ${path}`);
      await call(`/api/builds/${slow.id}/steps`, 'DELETE');
      const stopped = await settle(slow, 3000); assert.equal(stopped.runs.at(-1).status, 'cancelled');
      await until(() => requests.some(r => r.path === path && r.method === 'notifications/cancelled'), `MCP cancellation notification: ${path}`, 3000);
      await until(() => requests.some(r => r.path === path && r.verb === 'DELETE') && hanging.size === 0, `bounded session/stream cleanup: ${path}`, 3000);
      if (path === '/slow-list') assert.equal(seen.length, priorModelCalls, 'stop during tool discovery never invokes the model');
    }
    const modelCallsBeforeConnect = seen.length;
    const connecting = await start('/slow-connect'); await until(() => hanging.size > 0, 'initialization is pending');
    await call(`/api/builds/${connecting.id}/steps`, 'DELETE');
    assert.equal((await settle(connecting, 3000)).runs.at(-1).status, 'cancelled');
    await until(() => hanging.size === 0, 'stopped initialization closes its HTTP connection', 3000);
    assert.equal(seen.length, modelCallsBeforeConnect);
    assert.ok(!requests.some(r => r.path === '/slow-connect' && r.method === 'notifications/cancelled'), 'initialize must not send a cancellation notification');
    assert.ok(requests.some(r => r.cursor === 'page-two'));
    assert.equal(git(['status', '--porcelain']), ''); assert.equal(readFileSync(join(repo, 'README.md'), 'utf8'), '# HTTP fixture\n');
    assert.ok(!JSON.stringify(seen).includes(expectedCredential), 'HTTP credentials never enter model context');
  } finally {
    await closeStreams(); api.closeAllConnections(); model.closeAllConnections(); mcp.closeAllConnections();
    await Promise.all([api, model, mcp].map(server => new Promise(ok => server.close(ok))));
    closeStore(); rmSync(dir, { recursive: true, force: true });
  }
});
