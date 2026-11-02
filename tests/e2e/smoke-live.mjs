// Opt-in live acceptance, excluded from npm test. Uses one saved provider in an isolated
// temporary project and the public, read-only DeepWiki MCP. May incur model API charges.
// No application records or repositories are changed. Credentials are never printed.
// https://docs.devin.ai/work-with-devin/deepwiki-mcp
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore, decryptWith } = await import('../../out/server/store.js');
const source = process.env.TASKHIVE_LIVE_SOURCE_DIR ?? join(homedir(), 'Library/Application Support/TaskHive/data');
const packaged = process.env.TASKHIVE_LIVE_PACKAGED === '1';
const dir = mkdtempSync(join(tmpdir(), 'taskhive-live-')); let api, child, childStopped, credential = '';
const files = directory => readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(directory, entry.name)) : [join(directory, entry.name)]);
try {
  // Read a snapshot rather than opening the user's database or invoking its startup recovery.
  const snapshot = join(dir, 'snapshot.sqlite');
  for (const suffix of ['', '-wal']) if (existsSync(join(source, `taskhive.sqlite${suffix}`))) copyFileSync(join(source, `taskhive.sqlite${suffix}`), snapshot + suffix);
  assert.ok(existsSync(snapshot), 'No saved TaskHive settings found; configure a provider first or set TASKHIVE_LIVE_SOURCE_DIR.');
  const db = new DatabaseSync(snapshot, { readOnly: true });
  let provider, modelId;
  try {
    const rows = collection => db.prepare('SELECT body FROM documents WHERE collection=?').all(collection).map(row => JSON.parse(row.body));
    const providers = rows('providers');
    const agent = rows('agents').find(row => row.provider && row.modelId && providers.some(p => p.providerId === row.provider && p.encryptedApiKey) && (!process.env.TASKHIVE_LIVE_PROVIDER_ID || row.provider === process.env.TASKHIVE_LIVE_PROVIDER_ID));
    provider = process.env.TASKHIVE_LIVE_PROVIDER_ID ? providers.find(p => p.providerId === process.env.TASKHIVE_LIVE_PROVIDER_ID) : providers.find(p => p.providerId === agent?.provider);
    modelId = process.env.TASKHIVE_LIVE_MODEL_ID ?? agent?.modelId;
    assert.ok(provider?.encryptedApiKey && modelId, 'No configured provider/model with credentials; configure an Agent or supply TASKHIVE_LIVE_PROVIDER_ID and TASKHIVE_LIVE_MODEL_ID.');
    credential = decryptWith(readFileSync(join(source, 'secrets.key')), provider.encryptedApiKey);
  } finally { db.close(); rmSync(snapshot, { force: true }); rmSync(snapshot + '-wal', { force: true }); rmSync(snapshot + '-shm', { force: true }); }
  const dataDir = join(dir, 'data');
  const repo = join(dir, 'repo'); mkdirSync(repo); writeFileSync(join(repo, 'README.md'), '# TaskHive live acceptance\n\nThis disposable project is used only for a read-only plan.\n');
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-qb', 'main']); git(['add', '.']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'initial']);
  const originalHead = git(['rev-parse', 'HEAD']);
  let port;
  if (packaged) {
    const probe = createServer(); await new Promise(ok => probe.listen(0, '127.0.0.1', ok));
    port = probe.address().port; await new Promise(ok => probe.close(ok));
    const binary = join(root, 'release/mac-arm64/TaskHive.app/Contents/MacOS/TaskHive'); assert.ok(existsSync(binary), 'Build the macOS package first with npm run package.');
    const env = { ...process.env, TASKHIVE_USER_DATA: join(dir, 'desktop'), TASKHIVE_DATA_DIR: dataDir, TASKHIVE_PORT: String(port) };
    delete env.TASKHIVE_EXECUTOR_ENTRY;
    child = spawn(binary, [], { env, stdio: 'ignore' }); childStopped = new Promise(ok => { child.once('exit', ok); child.once('error', ok); });
    let ready = false;
    for (let i = 0; i < 300; i++) {
      assert.ok(child.exitCode == null && child.signalCode == null, 'Packaged application exited before startup.');
      try { if ((await fetch(`http://127.0.0.1:${port}/api/auth/session`, { signal: AbortSignal.timeout(500) })).ok) { ready = true; break; } } catch { /* waiting for startup */ }
      await new Promise(ok => setTimeout(ok, 100));
    }
    assert.ok(ready, 'Packaged application startup timed out.');
  } else {
    initializeStore(dataDir); api = createServer((req, res) => void handleApi(req, res));
    await new Promise((ok, fail) => { api.once('error', fail); api.listen(0, '127.0.0.1', ok); }); port = api.address().port;
  }
  const base = `http://127.0.0.1:${port}`;
  const call = async (path, method = 'GET', body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    const value = await res.json(); assert.ok(res.ok, `${path}: ${res.status} ${JSON.stringify(value)}`); return value;
  };
  const team = '/api/teams/team-local';
  const configuredModel = (provider.models ?? []).find(m => (m.id ?? m.modelId) === modelId) ?? { id: modelId };
  await call(`${team}/providers`, 'POST', { kind: 'custom', providerId: provider.providerId, label: 'Live acceptance', baseUrl: provider.baseUrl, api: provider.api, authHeader: provider.authHeader, apiKey: credential, models: [{ ...configuredModel, id: modelId, maxTokens: Math.min(configuredModel.maxTokens || 2048, 2048) }] });
  const mcp = await call(`${team}/mcp-servers`, 'POST', { label: 'Public DeepWiki', slug: 'deepwiki', transport: 'http', url: 'https://mcp.deepwiki.com/mcp', headers: {} });
  const agent = await call(`${team}/agents`, 'POST', { displayName: 'Live acceptance', provider: provider.providerId, modelId, thinkingLevel: 'off' });
  await call(`${team}/agents/${agent.id}`, 'PATCH', { mcpServers: [mcp.id] });
  await call('/api/projects/project-local/repository', 'POST', { localPath: repo });
  const todo = await call('/api/projects/project-local/todos', 'POST', { title: 'Live model and HTTP MCP acceptance', spec: '只做只读规划。先用 read 读取 README.md，再调用 mcp__deepwiki__read_wiki_structure 查询 repoName="microsoft/TypeScript"。这两个工具各调用一次即可，不需要读取 Wiki 全文，也不要调用 ask_question 或其它工具。最后用 <plan>…</plan> 给出三步验证计划，并引用取得的一个真实 Wiki 标题；回复不超过 200 字。不要修改文件或开始实施。' });
  await call(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
  const { buildIds: [buildId] } = await call('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan: true, retryPolicy: { maxRetries: 0 } });
  console.log(JSON.stringify({ stage: 'started', packaged, provider: provider.providerId, model: modelId, endpoint: new URL(provider.baseUrl).hostname, externalMcp: 'mcp.deepwiki.com', isolatedData: true }));
  let done;
  for (let i = 0; i < 180; i++) {
    const build = await call(`/api/builds/${buildId}`), state = await call(`/api/todos/${todo.id}`);
    if (build.runs.length && !build.runs.some(run => run.status === 'running') && !['queued', 'planning'].includes(state.phase)) { done = { build, state }; break; }
    if (i && i % 20 === 0) console.log(JSON.stringify({ stage: 'waiting', phase: state.phase, seconds: i }));
    await new Promise(ok => setTimeout(ok, 1000));
  }
  assert.ok(done, 'Live model timed out after 180 seconds.');
  assert.equal(done.state.phase, 'confirm', done.build.errorMessage ?? 'Planning did not reach the confirmation gate.');
  assert.equal(done.build.runs.at(-1).status, 'succeeded', done.build.runs.at(-1).errorMessage);
  const doc = await call(`/api/documents/${done.build.planDocId}`); assert.ok(doc.content.trim());
  const entries = files(join(dataDir, 'pi', 'sessions')).filter(path => path.endsWith('.jsonl')).flatMap(path => readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)));
  const tools = entries.filter(entry => entry.type === 'message' && entry.message?.role === 'toolResult').map(entry => entry.message);
  assert.ok(tools.some(tool => tool.toolName === 'read' && !tool.isError), 'The real model did not successfully read README.md.');
  const wiki = tools.find(tool => tool.toolName === 'mcp__deepwiki__read_wiki_structure');
  assert.ok(wiki && !wiki.isError, 'The real model did not successfully call the external MCP.');
  const wikiText = JSON.stringify(wiki.content);
  assert.doesNotMatch(wikiText, /returned no result|connection problem|failed:/i);
  assert.match(wikiText, /Overview|Architecture|TypeScript|Introduction/i);
  assert.deepEqual(done.build.runs.map(run => run.phase), ['plan']);
  assert.equal(git(['rev-parse', 'HEAD']), originalHead); assert.equal(git(['status', '--porcelain']), '');
  assert.equal(git(['-C', done.build.worktreePath, 'status', '--porcelain']), '');
  console.log(JSON.stringify({ stage: 'passed', packaged, provider: provider.providerId, model: modelId, tools: tools.map(tool => tool.toolName), planGate: done.state.phase, merged: done.build.merged, usage: done.build.runs.at(-1).usage ?? null }));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error('Live acceptance failed:', credential ? message.replaceAll(credential, '<REDACTED>') : message);
  process.exitCode = 1;
} finally {
  await closeStreams(); if (api) { api.closeAllConnections(); await new Promise(ok => api.close(ok)); }
  if (child) { child.kill('SIGTERM'); const timeout = setTimeout(() => child.kill('SIGKILL'), 10000); try { await childStopped; } finally { clearTimeout(timeout); } }
  closeStore(); rmSync(dir, { recursive: true, force: true });
}
