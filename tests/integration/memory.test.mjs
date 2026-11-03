import { enrollTestMachine } from './setup-fixture.mjs';
// Agent memory end to end (memory.ts): real build and chief turns (forked executor, pi) on a
// deterministic local endpoint whose scripted replies call save_memory / delete_memory / memories.
// Checks persistence and team/agent scope, injection into the same agent's later turns (and not
// another's), the memory_changed notice, the agent-page routes (list, versions, edit, delete),
// the counts endpoint, and the caps/validation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore, getStore } = await import('../../out/server/store.js');
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const delay = ms => new Promise(done => setTimeout(done, ms));
const text = content => (typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join(''));
const systemOf = body => body.messages.filter(m => m.role === 'system' || m.role === 'developer').map(m => text(m.content)).join('\n');

// Test-only model: the last user message names a script; step n of the turn (n = assistant steps so
// far) emits that step's calls; once spent, the reply quotes the results (plus a plan block for a
// planning turn, which has no bash tool).
function memoryModel(seen, scripts) {
  return createServer((req, res) => {
    let raw = ''; req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw); seen.push(body);
      const lastUser = body.messages.findLastIndex(m => m.role === 'user');
      const prompt = text(body.messages[lastUser].content);
      const results = body.messages.slice(lastUser + 1).filter(m => m.role === 'tool').map(m => text(m.content));
      const script = Object.entries(scripts).find(([key]) => prompt.includes(key))?.[1] ?? [];
      const steps = body.messages.slice(lastUser + 1).filter(m => m.role === 'assistant').length;
      const calls = script[steps]?.(results);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'm', object: 'chat.completion.chunk', created: 1, model: 'memory-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      frame({ role: 'assistant' });
      if (calls) {
        calls.forEach(([name, args], index) => frame({ tool_calls: [{ index, id: `call-${steps}-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }));
        frame({}, 'tool_calls');
      } else {
        const planning = body.tools?.some(t => t.function.name === 'read') && !body.tools.some(t => t.function.name === 'bash');
        frame({ content: `${results.join('\n\n') || 'Done.'}${planning ? '\n<plan>\n# Plan\n\n1. Do it.\n</plan>' : ''}` }); frame({}, 'stop');
      }
      res.end('data: [DONE]\n\n');
    });
  });
}

test('agent memory: tools, scope, injection, notice, routes, counts, caps', { timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-memory-'));
  const repo = join(directory, 'repo'); mkdirSync(repo);
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git(['init', '-q', '-b', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n');
  git(['add', 'README.md']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-q', '-m', 'initial']);
  initializeStore(join(directory, 'data'));
  const ids = {};
  const scripts = {
    // Build turn of Alpha: two entries (one project-scoped), one created-and-deleted (nets out), refusals.
    'remember the conventions': [
      () => [['save_memory', { title: 'Deploy from release', content: 'We deploy from the release branch, never main.' }], ['save_memory', { title: 'Fixture tests', content: 'Run node --test in this repo before reporting.', projectId: 'project-local' }]],
      () => [['save_memory', { title: 'Scratch', content: 'temporary' }]],
      results => [['delete_memory', { memoryIds: [/memoryId: (mem-[\w-]+)/.exec(results.find(r => r.includes('"Scratch"')) ?? String(results))[1]] }]],
      () => [['save_memory', { title: 'Token', content: 'use sk-abcdefghijklmnopqrstuvwxyz123456 for the API' }], ['save_memory', { title: 'x'.repeat(81), content: 'too long title' }], ['save_memory', { title: 'Bad project', content: 'scoped to nowhere', projectId: ids.otherProject }]],
    ],
    // Plan revision of the same build: memory is already in the system prompt; read it with memories.
    'Refine the plan': [() => [['memories', {}]]],
    // Chief (agent Beta): Alpha's entries are out of reach, its own save works.
    'chief remember': [
      () => [['memories', { memoryIds: [ids.deploy] }], ['delete_memory', { memoryIds: [ids.deploy] }], ['save_memory', { memoryId: ids.deploy, title: 'Hijack', content: 'x' }]],
      () => [['save_memory', { title: 'Routing preference', content: 'Send PRD work to Alpha.' }]],
    ],
    'memory is full': [() => [['save_memory', { title: 'One more', content: 'over the cap' }]]],
  };
  const seen = []; const model = memoryModel(seen, scripts);
  const api = createServer((req, res) => { void handleApi(req, res); });
  try {
    const port = await listen(model);
    const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: response.status, data: await response.json() }; };
    const data = async (path, method, body) => { const result = await request(path, method, body); assert.ok(result.status < 300, `${method ?? 'GET'} ${path} ${JSON.stringify(result)}`); return result.data; };
    const refused = async (path, method, body, status, error) => { const result = await request(path, method, body); assert.equal(result.status, status, JSON.stringify(result)); assert.equal(result.data.error, error); };
    const waitPhase = async (todoId, phase) => { let todo; for (let i = 0; i < 400; i++) { todo = await data(`/api/todos/${todoId}`); if (todo.phase === phase) return todo; if (todo.phase === 'failed') assert.fail(JSON.stringify(await data(`/api/builds/${todo.latestBuildId}`))); await delay(50); } assert.fail(`Expected ${phase}: ${JSON.stringify(todo)}`); };
    const toolResults = from => [...new Set(seen.slice(from).flatMap(body => body.messages.slice(body.messages.findLastIndex(m => m.role === 'user') + 1).filter(m => m.role === 'tool').map(m => text(m.content))))];

    await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'mem', label: 'mem', baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'sk-local-test', models: [{ id: 'memory-model', name: 'memory-model' }] });
    const alpha = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Alpha', provider: 'mem', modelId: 'memory-model' });
    const beta = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Beta', provider: 'mem', modelId: 'memory-model' });
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    const otherTeam = await data('/api/teams', 'POST', { name: 'Other team' });
    ids.otherProject = (await data('/api/projects', 'POST', { teamId: otherTeam.id, name: 'Other project' })).id;
    const memories = agentId => data(`/api/teams/team-local/agents/${agentId}/memories`);
    assert.deepEqual(await memories(alpha.id), []);
    assert.deepEqual(await data('/api/teams/team-local/agents/memory-counts'), {});

    // ── A plan turn of Alpha saves, nets out a scratch entry, and is refused credentials/limits/foreign scope ──
    const todo = await data('/api/projects/project-local/todos', 'POST', { title: 'Memory task', spec: 'Please remember the conventions.' });
    await data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: alpha.id } } });
    let from = seen.length;
    const buildId = (await data('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withChecklist: false, withPlan: true })).buildIds[0];
    await waitPhase(todo.id, 'confirm');
    const first = seen[from];
    for (const name of ['save_memory', 'delete_memory', 'memories', 'ask_user']) assert.ok(first.tools.some(t => t.function.name === name), name);
    assert.match(systemOf(first), /<memory>\n\(no entries yet\)\n<\/memory>/);
    const results = toolResults(from);
    assert.match(results[0], /^Saved memory "Deploy from release" \(memoryId: mem-[\w-]+; team-wide\)/);
    assert.match(results[0], /Memory: 1\/100 entries/);
    assert.match(results[1], /; project TaskHive\)/);
    assert.match(results.find(r => r.startsWith('- mem-')), /deleted "Scratch"/);
    assert.match(results.find(r => r.startsWith('Refused')), /team secrets/);
    // pi validates the schema's maxLength before the call leaves the executor; the server re-checks.
    assert.ok(results.some(r => /title.*80 characters/s.test(r) && !r.startsWith('Saved')), JSON.stringify(results));
    assert.ok(results.some(r => r === `No project ${ids.otherProject} in this team.`));
    let list = await memories(alpha.id);
    assert.deepEqual(list.map(e => e.title).sort(), ['Deploy from release', 'Fixture tests']);
    const deploy = list.find(e => e.title === 'Deploy from release'); ids.deploy = deploy.id;
    assert.equal(deploy.teamId, 'team-local'); assert.equal(deploy.agentId, alpha.id); assert.equal(deploy.projectId, undefined);
    assert.equal(deploy.sourceTodoId, todo.id); assert.equal(deploy.sourceBuildId, buildId);
    assert.equal(list.find(e => e.title === 'Fixture tests').projectId, 'project-local');
    assert.deepEqual(await data('/api/teams/team-local/agents/memory-counts'), { [alpha.id]: 2 });
    // One notice for the turn, counts only (the scratch entry nets out); memoryOps keep call order.
    const conversation = (await data(`/api/conversations/${buildId}/messages`)).messages;
    const notices = conversation.filter(m => m.role === 'system' && JSON.parse(m.content).kind === 'memory_changed');
    assert.equal(notices.length, 1);
    assert.deepEqual(JSON.parse(notices[0].content), { kind: 'memory_changed', agentId: alpha.id, created: 2, updated: 0, deleted: 0 });
    assert.ok(conversation.indexOf(notices[0]) > conversation.findIndex(m => m.role === 'assistant'), 'the notice sits under the turn');
    const run = (await data(`/api/builds/${buildId}`)).runs[0];
    assert.equal(run.memoryOps.length, 4); assert.deepEqual(run.memoryOps.map(op => op[0]), ['c', 'c', 'c', 'd']);

    // ── The same agent's next turn carries both entries in its system prompt ──
    from = seen.length;
    await data(`/api/builds/${buildId}/steps`, 'POST', { action: 'revision', side: 'plan', feedback: 'Refine the plan' });
    await waitPhase(todo.id, 'confirm');
    const revision = systemOf(seen[from]);
    assert.match(revision, new RegExp(`### Deploy from release\\n\\(memoryId: ${ids.deploy}; team-wide; updated \\d{4}-\\d{2}-\\d{2}\\)\\nWe deploy from the release branch, never main\\.`));
    assert.match(revision, /### Fixture tests\n\(memoryId: mem-[\w-]+; project TaskHive;/);
    // Newest-updated first: the second save of the turn leads.
    assert.match(toolResults(from)[0], /^- Fixture tests \(memoryId: .*\n- Deploy from release \(memoryId: .*; team-wide; created/s);
    // No ops this turn, no second notice.
    assert.equal((await data(`/api/conversations/${buildId}/messages`)).messages.filter(m => m.role === 'system' && m.content.includes('memory_changed')).length, 1);

    // ── The chief runs as Beta: it sees none of Alpha's memory and cannot touch it ──
    await data('/api/teams/team-local/chief', 'PATCH', { agent: { agentId: beta.id, thinkingLevel: null } });
    const thread = (await data('/api/teams/team-local/chief/threads', 'POST')).thread;
    from = seen.length;
    const { runId } = await data(`/api/teams/team-local/chief/threads/${thread.id}/steps`, 'POST', { content: 'chief remember this' });
    let chiefList;
    for (let i = 0; i < 400; i++) { chiefList = await data(`/api/conversations/${thread.id}/messages`); if (chiefList.messages.some(m => m.id === runId) && !chiefList.activeRun) break; await delay(50); }
    const chiefSystem = systemOf(seen[from]);
    assert.ok(seen[from].tools.some(t => t.function.name === 'save_memory'));
    assert.match(chiefSystem, /<memory>\n\(no entries yet\)\n<\/memory>/);
    assert.ok(!chiefSystem.includes('Deploy from release'));
    const chiefResults = toolResults(from);
    assert.equal(chiefResults[0], `### ${ids.deploy}\nNot found in your memory.`);
    assert.match(chiefResults[1], new RegExp(`- ${ids.deploy}: not found in your memory`));
    assert.equal(chiefResults[2], `No memory ${ids.deploy} in your memory. Call memories for the ids.`);
    assert.match(chiefResults[3], /^Saved memory "Routing preference"/);
    assert.equal((await memories(alpha.id)).length, 2);
    assert.deepEqual((await memories(beta.id)).map(e => [e.title, e.sourceTodoId, e.sourceBuildId]), [['Routing preference', undefined, undefined]]);
    const chiefNotice = chiefList.messages.find(m => m.id === `${runId}:memory`);
    assert.deepEqual(JSON.parse(chiefNotice.content), { kind: 'memory_changed', agentId: beta.id, created: 1, updated: 0, deleted: 0 });
    assert.deepEqual(await data('/api/teams/team-local/agents/memory-counts'), { [alpha.id]: 2, [beta.id]: 1 });

    // ── Team scope on the routes: another team cannot read or count them ──
    assert.deepEqual(await data(`/api/teams/${otherTeam.id}/agents/memory-counts`), {});
    await refused(`/api/teams/${otherTeam.id}/agents/${alpha.id}/memories`, 'GET', undefined, 404, 'not_found');
    await refused(`/api/teams/team-local/agents/${beta.id}/memories/${ids.deploy}`, 'GET', undefined, 404, 'memory_not_found');
    await refused(`/api/teams/team-local/agents/${alpha.id}/memories`, 'POST', {}, 405, 'method_not_allowed');

    // ── The user edits an entry (a new version, the old one still readable) and deletes one ──
    const url = `/api/teams/team-local/agents/${alpha.id}/memories/${ids.deploy}`;
    await refused(url, 'PATCH', { title: 'x'.repeat(81) }, 400, 'invalid_memory_title');
    await refused(url, 'PATCH', { content: '-----BEGIN RSA PRIVATE KEY-----\nabc' }, 400, 'memory_credential');
    const edited = await data(url, 'PATCH', { content: 'We deploy from the release branch; hotfixes too.', reason: 'hotfix rule' });
    assert.equal(edited.content, 'We deploy from the release branch; hotfixes too.'); assert.ok(edited.updatedAt >= deploy.updatedAt);
    const history = await data(`${url}/history`);
    assert.equal(history.commits.length, 2); assert.equal(history.nextCursor, null);
    assert.match(history.commits[0].subject, /^Edit memory "Deploy from release": hotfix rule$/);
    assert.equal(history.commits[0].authorName, 'Local User'); assert.equal(history.commits[1].authorName, 'Alpha');
    assert.equal(typeof history.commits[1].authoredAt, 'number'); assert.equal(history.commits[1].shortSha, history.commits[1].sha.slice(0, 7));
    assert.equal((await data(`${url}?ref=${history.commits[1].sha}`)).content, 'We deploy from the release branch, never main.');
    await refused(`${url}?ref=deadbeef`, 'GET', undefined, 404, 'memory_version_not_found');
    const fixture = (await memories(alpha.id)).find(e => e.title === 'Fixture tests');
    assert.deepEqual(await data(`/api/teams/team-local/agents/${alpha.id}/memories/${fixture.id}`, 'DELETE'), { ok: true });
    assert.deepEqual((await memories(alpha.id)).map(e => e.id), [ids.deploy]);
    assert.deepEqual(await data('/api/teams/team-local/agents/memory-counts'), { [alpha.id]: 1, [beta.id]: 1 });

    // ── Caps: at 100 entries save refuses, the block degrades to title-only lines, the nudge fires
    // once; an expired entry is neither listed nor injected and is purged on the next save ──
    const store = getStore(); const now = Date.now();
    for (let i = 0; i < 98; i++) store.put('memories', { id: `mem-seed-${i}`, agentId: beta.id, teamId: 'team-local', title: `Seed ${i}`, content: 'x'.repeat(300), createdAt: now - 1000 - i, updatedAt: now - 1000 - i });
    store.put('memories', { id: 'mem-expired', agentId: beta.id, teamId: 'team-local', title: 'Expired pin', content: 'gone', expiresAt: now - 1, createdAt: now - 5, updatedAt: now - 5 });
    // 1 + 98 live + 1 expired = 100 rows; the expired one is purged first, so one more save fits…
    assert.equal((await memories(beta.id)).length, 99);
    const full = await data('/api/teams/team-local/chief/threads', 'POST');
    const turn = async (threadId, content) => {
      const at = seen.length; const { runId: id } = await data(`/api/teams/team-local/chief/threads/${threadId}/steps`, 'POST', { content });
      for (let i = 0; i < 400; i++) { const l = await data(`/api/conversations/${threadId}/messages`); if (l.messages.some(m => m.id === id) && !l.activeRun) return { system: systemOf(seen[at]), results: toolResults(at) }; await delay(50); }
      assert.fail('chief turn did not finish');
    };
    const atCap = await turn(full.thread.id, 'memory is full, save one more');
    assert.match(atCap.system, /Title-only \(past the inject budget; read in full with memories\):\n- Seed \d+ \(memoryId: mem-seed-\d+; team-wide\)/);
    assert.ok(!atCap.system.includes('Expired pin'));
    assert.match(atCap.system, /<system_note kind="memory_maintenance">Your memory is at \d+% of its cap \(99\/100 entries/);
    assert.match(atCap.results[0], /^Saved memory "One more"/);
    assert.match(atCap.results[0], /Memory: 100\/100 entries, \d+% of the inject budget\. Past 80%: consolidate/);
    assert.equal(store.get('memories', 'mem-expired'), undefined, 'purged on save');
    const refusedAtCap = await turn(full.thread.id, 'memory is full, save one more');
    assert.match(refusedAtCap.results[0], /^Memory is full \(100 entries\)\. Consolidate first/);
    assert.ok(!refusedAtCap.system.includes('memory_maintenance'), 'the nudge is rate-limited');
    assert.equal((await memories(beta.id)).length, 100);
  } finally {
    await closeStreams();
    for (const server of [api, model]) { server.closeAllConnections(); await new Promise(done => server.close(done)); }
    closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
