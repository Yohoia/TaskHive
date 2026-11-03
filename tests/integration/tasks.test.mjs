import { enrollTestMachine } from './setup-fixture.mjs';
// Real pi tools and Git worktrees against a deterministic local model endpoint, driven through
// the original build contracts (POST /api/projects/:p/builds, /api/builds/:b/steps|merge,
// /api/documents/:id[/versions|/diff|/diff/file], /api/todos/:id/{complete,…}). No vendor
// credentials or network repository; the user's folders change only through an explicit merge.
import test from 'node:test';
import { modelServer } from './task-model.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const delay = ms => new Promise(done => setTimeout(done, ms));
const fixtureRepo = path => {
  mkdirSync(path); const git = args => execFileSync('git', args, { cwd: path, encoding: 'utf8' }).trim();
  git(['init', '-q', '-b', 'main']); writeFileSync(join(path, 'README.md'), '# Fixture\n');
  git(['add', 'README.md']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-q', '-m', 'initial']);
  return git;
};

test('builds: plan → confirm → implement → changes diff → revisions → retry → stop/discard → merge/complete, with guards and recovery', { timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-tasks-'));
  const repo = join(directory, 'repo'); const git = fixtureRepo(repo);
  writeFileSync(join(repo, 'README.md'), '# User uncommitted edit\n');
  const originalHead = git(['rev-parse', 'HEAD']);
  const dataDir = join(directory, 'data'); let store = initializeStore(dataDir);
  const seen = []; const model = modelServer(seen);
  const api = createServer((req, res) => { void handleApi(req, res); });
  try {
    const modelPort = await listen(model); const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: response.status, data: await response.json() }; };
    const data = async (path, method, body) => { const result = await request(path, method, body); assert.ok(result.status < 300, `${method ?? 'GET'} ${path} ${JSON.stringify(result)}`); return result.data; };
    const refused = async (path, method, body, status, error) => { const result = await request(path, method, body); assert.equal(result.status, status, `${path} ${JSON.stringify(result)}`); if (error) assert.equal(result.data.error, error); };
    const step = (buildId, body) => data(`/api/builds/${buildId}/steps`, 'POST', body);
    const waitPhase = async (todoId, phase) => { let todo; for (let i = 0; i < 400; i++) { todo = await data(`/api/todos/${todoId}`); if (todo.phase === phase) return todo; if (todo.phase === 'failed' && phase !== 'failed') assert.fail(JSON.stringify(await data(`/api/builds/${todo.latestBuildId}`))); await delay(50); } assert.fail(`Expected ${phase}: ${JSON.stringify(todo)}`); };
    const waitText = async buildId => { for (let i = 0; i < 200; i++) { const active = (await data(`/api/conversations/${buildId}/messages`)).activeRun; if (active?.text) return active; await delay(50); } assert.fail('no streamed text'); };
    const messages = async buildId => (await data(`/api/conversations/${buildId}/messages`)).messages;
    const notices = async buildId => (await messages(buildId)).filter(row => row.role === 'system').map(row => JSON.parse(row.content));
    const start = async (projectId, todoId, body = {}) => { const result = await data(`/api/projects/${projectId}/builds`, 'POST', { todoIds: [todoId], withChecklist: false, withPlan: true, ...body }); assert.ok(!('status' in result)); assert.equal(result.buildIds.length, 1); return result.buildIds[0]; };
    const createTodo = async (title, projectId = 'project-local') => data(`/api/projects/${projectId}/todos`, 'POST', { title, spec: 'Create result.txt and verify it.' });
    const diff = async (docId, query = '') => data(`/api/documents/${docId}/diff${query}`);
    const file = (response, path) => response.files.find(row => row.path === path);
    // Team stream (module 976): `todo`/`build` {doc, v, seq}; the client keeps only a larger v.
    const events = []; const listening = new AbortController();
    void fetch(`${base}/api/teams/team-local/stream`, { signal: listening.signal }).then(async response => {
      const decoder = new TextDecoder(); let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        for (let at; (at = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(at + 2)) if (buffer.startsWith('data: ')) events.push(JSON.parse(buffer.slice(6, at)));
      }
    }).catch(() => {});

    // ── Start guards ──
    await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'test-key', models: [{ id: 'task-model' }] });
    const todo = await createTodo('Small fixture task');
    await refused('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id] }, 409, 'repository_not_bound');
    await refused('/api/projects/project-local/builds', 'POST', {}, 400, 'invalid_todoIds');
    assert.equal((await request('/api/projects/project-local/repository', 'POST', { localPath: directory })).status, 409);
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    await refused('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id] }, 409, 'todo_agent_missing');
    const agent = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Test coder', provider: 'fixture', modelId: 'task-model' });
    const assign = row => data(`/api/todos/${row.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
    await assign(todo);
    await refused('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withChecklist: true }, 501, 'checklist_not_connected');

    // ── Plan turn: read-only tools, plan Document, `[plan](doc:)` marker ──
    const buildId = await start('project-local', todo.id);
    await refused('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id] }, 409, 'todo_phase_conflict');
    assert.equal((await request(`/api/todos/${todo.id}`, 'DELETE')).status, 409);
    await waitPhase(todo.id, 'confirm');
    const planned = await data(`/api/builds/${buildId}`);
    for (const [key, value] of Object.entries({ todoId: todo.id, withPlan: true, withChecklist: false, changesDocId: null, errorMessage: null, triggerSource: 'user', diffHash: null, merged: false, prUrl: null, pendingRestore: null, historyEpoch: 0 })) assert.deepEqual(planned[key], value, key);
    assert.ok(!('status' in planned) && planned.v > 1);
    assert.ok(!existsSync(join(planned.worktreePath, 'result.txt')), 'No write before user confirmation');
    assert.equal(readFileSync(join(planned.worktreePath, 'README.md'), 'utf8'), '# Fixture\n');
    const planDoc = await data(`/api/documents/${planned.planDocId}`);
    assert.equal(planDoc.kind, 'plan'); assert.equal(planDoc.version, 1); assert.equal(planDoc.buildId, buildId); assert.match(planDoc.content, /^# Plan/); assert.doesNotMatch(planDoc.content, /<plan>/);
    const planList = await data(`/api/conversations/${buildId}/messages`);
    assert.equal(planList.messages.at(-1).content, `Plan ready.\n\n[plan](doc:${planned.planDocId})`);
    assert.equal(planList.messages.at(-1).phase, 'plan'); assert.equal(planList.chips.docs[planned.planDocId].id, planned.planDocId);
    assert.ok(seen[0].tools.every(tool => !['bash', 'edit', 'write'].includes(tool.function.name)));
    const current = await data(`/api/todos/${todo.id}`);
    assert.equal(current.latestBuildId, buildId); assert.equal(current.hasPlan, true); assert.deepEqual(current.buildHistory.map(row => [row.id, row.withPlan, row.planDocId, row.outcome]), [[buildId, true, planned.planDocId, 'succeeded']]);
    await refused(`/api/builds/${buildId}/merge`, 'POST', undefined, 409, 'todo_phase_conflict');
    await refused(`/api/builds/${buildId}/steps`, 'POST', { action: 'confirm', planDocId: 'older-plan' }, 409, 'run_view_outdated');
    await refused(`/api/builds/${buildId}/steps`, 'POST', { action: 'review', agentId: 'missing-reviewer' }, 404, 'agent_not_found');
    await refused(`/api/builds/${buildId}/steps`, 'POST', { action: 'retry' }, 409, 'todo_phase_conflict');
    await refused(`/api/builds/${buildId}/steps`, 'POST', { action: 'revision', side: 'implement', feedback: 'x' }, 409, 'todo_phase_conflict');

    // ── Confirm → implement → checkpoint commit → changes Document + DiffResponse ──
    const confirmed = await step(buildId, { action: 'confirm' });
    assert.ok(confirmed.ok && confirmed.runId && !('status' in confirmed));
    assert.equal((await request(`/api/builds/${buildId}/steps`, 'POST', { action: 'confirm' })).status, 409);
    await waitPhase(todo.id, 'review');
    const worktree = planned.worktreePath;
    assert.equal(readFileSync(join(worktree, 'result.txt'), 'utf8'), 'first\n');
    assert.ok(!existsSync(join(repo, 'result.txt')));
    const built = await data(`/api/builds/${buildId}`);
    assert.match(built.diffHash, /^[0-9a-f]{64}$/); assert.ok(built.changesDocId);
    const changes = await data(`/api/documents/${built.changesDocId}`);
    for (const [key, value] of Object.entries({ kind: 'changes', content: '', version: 1, buildId, baseSha: originalHead, diffHash: built.diffHash })) assert.equal(changes[key], value, key);
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim(), changes.headSha);
    assert.equal(execFileSync('git', ['log', '-1', '--format=%s'], { cwd: worktree, encoding: 'utf8' }).trim(), 'feat: fixture change');
    assert.deepEqual(changes.changesSummary, { files: [{ path: 'README.md', additions: 1, deletions: 1 }, { path: 'result.txt', additions: 1, deletions: 0 }], additions: 2, deletions: 1 });
    const first = await diff(changes.id);
    assert.equal(first.isGit, true); assert.equal(first.mergeBaseSha, originalHead); assert.equal(first.headSha, changes.headSha);
    assert.deepEqual(first.files.map(row => [row.path, row.additions, row.deletions, row.canExpand]), [['README.md', 1, 1, true], ['result.txt', 1, 0, true]]);
    assert.match(file(first, 'README.md').patch, /^diff --git a\/README.md b\/README.md\n[\s\S]*@@ -1 \+1 @@\n-# Fixture\n\+# Implemented fixture$/);
    assert.match(file(first, 'result.txt').patch, /new file mode[\s\S]*\+first$/, 'a file untracked in the worktree is part of the change');
    const full = await data(`/api/documents/${changes.id}/diff/file?path=README.md`);
    assert.equal(full.path, 'README.md'); assert.equal(full.canExpand, undefined); assert.match(full.patch, /\+# Implemented fixture/);
    const turn = await messages(buildId);
    assert.deepEqual(turn.map(row => [row.role, row.phase]), [['user', 'plan'], ['assistant', 'plan'], ['system', 'implement'], ['assistant', 'implement']]);
    assert.equal(turn[0].id, `${buildId}:task`); assert.equal(turn[2].id, `${confirmed.runId}:system`); assert.equal(turn[3].id, confirmed.runId);
    assert.deepEqual(JSON.parse(turn[2].content), { kind: 'plan_confirmed', name: 'Local User', actorId: 'local-user' });
    assert.equal(turn[3].content, 'Implemented and verified the requested file changes.');
    // The real tools ran: every implement-call result reached the model, bash verification included.
    const toolResults = seen.flatMap(body => body.messages.filter(row => row.role === 'tool').map(row => JSON.stringify(row.content)));
    assert.ok(toolResults.some(row => row.includes('Successfully replaced')) && toolResults.some(row => /Successfully wrote|bytes to result.txt/.test(row)), toolResults.join('\n'));
    assert.ok((await data('/api/teams/team-local/progress')).builds.some(row => row.id === buildId));
    const buildEvents = events.filter(event => event.type === 'build' && event.doc.id === buildId);
    assert.ok(buildEvents.length >= 4, JSON.stringify(events.map(event => event.type)));
    for (let i = 1; i < buildEvents.length; i++) assert.ok(buildEvents[i].v > buildEvents[i - 1].v && buildEvents[i].seq > buildEvents[i - 1].seq);
    assert.equal(buildEvents.at(-1).doc.changesDocId, built.changesDocId); assert.equal(buildEvents.at(-1).v, built.v);
    const seqs = events.filter(event => event.type !== 'ping').map(event => event.seq);
    assert.ok(seqs.length && seqs.every((seq, i) => i === 0 || seq === seqs[i - 1] + 1), 'gapless seq');
    assert.equal(events.filter(event => event.type === 'todo' && event.doc.id === todo.id).at(-1).doc.phase, 'review');
    listening.abort();
    assert.equal(git(['rev-parse', 'HEAD']), originalHead);
    assert.equal(readFileSync(join(repo, 'README.md'), 'utf8'), '# User uncommitted edit\n');
    // ── Implement revision: a second changes version, comparable against the first ──
    await refused(`/api/builds/${buildId}/steps`, 'POST', { action: 'revision', side: 'plan', feedback: 'x' }, 409, 'todo_phase_conflict');
    await refused(`/api/builds/${buildId}/steps`, 'POST', { action: 'revision', side: 'implement', feedback: 'x', changesDocId: 'older-changes' }, 409, 'run_view_outdated');
    const revision = await step(buildId, { action: 'revision', side: 'implement', feedback: 'Change result to second', clientMessageId: 'c1' });
    await waitPhase(todo.id, 'review');
    await refused(`/api/builds/${buildId}/steps`, 'POST', { action: 'revision', side: 'implement', feedback: 'again', clientMessageId: 'c1' }, 409, 'duplicate_message');
    assert.equal(readFileSync(join(worktree, 'result.txt'), 'utf8'), 'second\n');
    const revised = await data(`/api/builds/${buildId}`);
    assert.notEqual(revised.changesDocId, changes.id);
    assert.deepEqual((await messages(buildId)).slice(-2).map(row => [row.id, row.role, row.phase]), [[`${buildId}:c1`, 'user', 'implement_revision'], [revision.runId, 'assistant', 'implement_revision']]);
    const { versions } = await data(`/api/documents/${revised.changesDocId}/versions`);
    assert.deepEqual(versions.map(row => row.version), [2, 1]);
    assert.match(file(await diff(revised.changesDocId), 'result.txt').patch, /\+second$/);
    const incremental = await diff(revised.changesDocId, `?against=${changes.id}`);
    assert.equal(incremental.mergeBaseSha, changes.headSha);
    assert.deepEqual(incremental.files.map(row => [row.path, row.additions, row.deletions]), [['result.txt', 1, 1]]);
    await refused(`/api/documents/${revised.changesDocId}/diff?against=${planned.planDocId}`, 'GET', undefined, 404);

    // ── Merge refused while the user's checked-out default branch has uncommitted work ──
    await refused(`/api/builds/${buildId}/merge`, 'POST', { changesDocId: changes.id }, 409, 'run_view_outdated');
    await refused(`/api/builds/${buildId}/merge`, 'POST', undefined, 409, 'merge_worktree_dirty');
    assert.equal(git(['rev-parse', 'HEAD']), originalHead);
    assert.equal(readFileSync(join(repo, 'README.md'), 'utf8'), '# User uncommitted edit\n');
    assert.equal((await data(`/api/builds/${buildId}`)).merged, false); assert.equal((await data(`/api/todos/${todo.id}`)).phase, 'review');

    // ── Done without merging, uncomplete back to the gate, done again ──
    assert.equal((await data(`/api/todos/${todo.id}/complete`, 'POST')).phase, 'done');
    assert.deepEqual((await notices(buildId)).at(-1), { kind: 'todo_completed', name: 'Local User', actorId: 'local-user', unmerged: true, branch: revised.branch });
    await refused(`/api/todos/${todo.id}/close`, 'POST', undefined, 409, 'todo_phase_conflict');
    assert.equal((await data(`/api/todos/${todo.id}/uncomplete`, 'POST')).phase, 'review');
    assert.equal((await data(`/api/todos/${todo.id}/complete`, 'POST')).phase, 'done');

    // ── Rerun: a new Build; the old one is read-only history. Plan revision → v2 plan, plan diff ──
    const rerunId = await start('project-local', todo.id);
    await waitPhase(todo.id, 'confirm');
    const rerun = await data(`/api/builds/${rerunId}`);
    assert.notEqual(rerun.worktreePath, worktree); assert.equal(rerun.prevPhase, 'done');
    await refused(`/api/builds/${buildId}/steps`, 'POST', { action: 'confirm' }, 409, 'A newer build has started for this task');
    assert.deepEqual((await data(`/api/todos/${todo.id}`)).buildHistory.map(row => row.id), [rerunId, buildId]);
    await step(rerunId, { action: 'revision', side: 'plan', feedback: 'Refine the verification steps.', clientMessageId: 'p1' });
    await waitPhase(todo.id, 'confirm');
    const replanned = await data(`/api/builds/${rerunId}`);
    assert.notEqual(replanned.planDocId, rerun.planDocId);
    assert.equal((await data(`/api/documents/${replanned.planDocId}`)).version, 2);
    assert.equal((await messages(rerunId)).at(-1).content, `Plan ready.\n\n[plan](doc:${replanned.planDocId})`);
    const planDiff = await diff(replanned.planDocId, `?against=${rerun.planDocId}`);
    assert.equal(planDiff.isGit, false); assert.equal(planDiff.files[0].path, 'plan.md'); assert.equal(planDiff.files[0].additions, 1); assert.match(planDiff.files[0].patch, /\+4\. Refine the verification steps\./);
    await refused(`/api/builds/${rerunId}/steps`, 'POST', { action: 'confirm', planDocId: rerun.planDocId }, 409, 'run_view_outdated');

    // ── Retry after a failed turn: same turn, same build ──
    await step(rerunId, { action: 'revision', side: 'plan', feedback: 'Refine again, fail once please.' });
    await waitPhase(todo.id, 'failed');
    const failed = await data(`/api/builds/${rerunId}`);
    assert.match(failed.errorMessage, /Deliberate test error/); assert.equal(failed.runs.at(-1).status, 'failed');
    assert.equal((await messages(rerunId)).at(-1).isError, true);
    assert.equal((await data(`/api/todos/${todo.id}`)).buildHistory[0].outcome, 'failed');
    await refused(`/api/builds/${rerunId}/steps`, 'POST', { action: 'revision', side: 'plan', feedback: 'x' }, 409, 'todo_phase_conflict');
    const retried = await step(rerunId, { action: 'retry' });
    await waitPhase(todo.id, 'confirm');
    assert.deepEqual((await notices(rerunId)).at(-1), { kind: 'turn_retried' });
    const afterRetry = await data(`/api/builds/${rerunId}`);
    assert.equal(afterRetry.errorMessage, null); assert.equal(afterRetry.runs.at(-1).id, retried.runId); assert.equal(afterRetry.runs.at(-1).phase, 'plan_revision');
    await refused(`/api/builds/${rerunId}/steps`, 'POST', { action: 'retry' }, 409, 'todo_phase_conflict');
    assert.equal(readFileSync(join(worktree, 'result.txt'), 'utf8'), 'second\n', 'history keeps its worktree');
    // ── Stop without discard during planning: the partial reply stays, the todo parks at confirm ──
    const slow = await createTodo('slow task'); await assign(slow);
    const slowId = await start('project-local', slow.id);
    const slowRun = await waitText(slowId);
    await refused(`/api/builds/${slowId}/steps?runId=run-other`, 'DELETE', undefined, 409, 'run_view_outdated');
    assert.deepEqual(await data(`/api/builds/${slowId}/steps?runId=${slowRun.id}`, 'DELETE'), { ok: true });
    await waitPhase(slow.id, 'confirm');
    const stopped = (await messages(slowId)).at(-1);
    assert.equal(stopped.stopReason, 'cancelled'); assert.match(stopped.content, /Partial plan/); assert.deepEqual(stopped.cancelledBy, { id: 'local-user', name: 'Local User' });
    assert.equal((await data(`/api/builds/${slowId}`)).runs.at(-1).status, 'cancelled');
    await refused(`/api/builds/${slowId}/steps`, 'POST', { action: 'confirm' }, 409, 'plan_not_ready');
    await refused(`/api/builds/${slowId}/steps`, 'DELETE', undefined, 409, 'no_active_run');

    // ── Stop during implement: without discard the turn's files become a version; with discard they go ──
    const slowBuildTask = await createTodo('slow build task'); await assign(slowBuildTask);
    const partialId = await start('project-local', slowBuildTask.id);
    await waitPhase(slowBuildTask.id, 'confirm'); await step(partialId, { action: 'confirm' });
    await waitText(partialId);
    await data(`/api/builds/${partialId}/steps`, 'DELETE');
    await waitPhase(slowBuildTask.id, 'review');
    const partial = await data(`/api/builds/${partialId}`);
    assert.equal(readFileSync(join(partial.worktreePath, 'result.txt'), 'utf8'), 'first\n');
    assert.equal(partial.runs.at(-1).status, 'cancelled'); assert.ok(partial.changesDocId);
    assert.match(file(await diff(partial.changesDocId), 'result.txt').patch, /\+first$/);
    await step(partialId, { action: 'revision', side: 'implement', feedback: 'slow build task: Change result to second' });
    const discarding = await waitText(partialId);
    assert.equal(readFileSync(join(partial.worktreePath, 'result.txt'), 'utf8'), 'second\n');
    await data(`/api/builds/${partialId}/steps?runId=${discarding.id}&discard=1`, 'DELETE');
    await waitPhase(slowBuildTask.id, 'review');
    const discarded = await data(`/api/builds/${partialId}`);
    assert.equal(readFileSync(join(partial.worktreePath, 'result.txt'), 'utf8'), 'first\n', 'discard restores the previous checkpoint');
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: partial.worktreePath, encoding: 'utf8' }), '');
    assert.equal(discarded.changesDocId, partial.changesDocId); assert.equal(discarded.diffHash, partial.diffHash); assert.equal(discarded.headSha, partial.headSha);
    assert.deepEqual((await messages(partialId)).at(-1).cancelledBy, { id: 'local-user', name: 'Local User', discarded: true });
    assert.ok(!existsSync(join(repo, 'result.txt')));

    // ── Shut down a real active child after its write, reopen SQLite, and recover the checkpoint ──
    const interruptedId = await start('project-local', slowBuildTask.id);
    await waitPhase(slowBuildTask.id, 'confirm'); await step(interruptedId, { action: 'confirm' });
    await waitText(interruptedId);
    const interruptedPath = (await data(`/api/builds/${interruptedId}`)).worktreePath;
    assert.equal(readFileSync(join(interruptedPath, 'result.txt'), 'utf8'), 'first\n');
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base);
    const { recoverWorkspaceDiffs } = await import('../../out/server/index.js');
    await recoverWorkspaceDiffs();
    assert.equal(store.get('projects', 'project-local').localPath, realpathSync(repo));
    assert.equal(store.get('todos', slowBuildTask.id).phase, 'failed');
    const interrupted = store.get('builds', interruptedId);
    assert.equal(interrupted.errorMessage, 'executor_interrupted'); assert.equal(interrupted.runs.at(-1).status, 'failed');
    assert.ok(interrupted.changesDocId && interrupted.runs.at(-1).commitSha);
    assert.match(file(await diff(interrupted.changesDocId), 'result.txt').patch, /\+first$/);
    assert.equal(store.get('todos', slowBuildTask.id).hasChanges, true);
    const afterRestartId = await start('project-local', slowBuildTask.id);
    await waitPhase(slowBuildTask.id, 'confirm');
    assert.notEqual(store.get('builds', afterRestartId).worktreePath, interruptedPath);
    assert.equal(store.get('todos', todo.id).buildHistory.length, 2);
    // Server shutdown must await the child and stop a real in-flight bash tool before recovery.
    const closing = await createTodo('shutdown shell task'); await assign(closing);
    const closingId = await start('project-local', closing.id);
    await waitPhase(closing.id, 'confirm'); await step(closingId, { action: 'confirm' });
    const closingPath = store.get('builds', closingId).worktreePath;
    for (let i = 0; i < 100 && !existsSync(join(closingPath, 'shell-started.txt')); i++) await delay(25);
    assert.ok(existsSync(join(closingPath, 'shell-started.txt')));
    await closeStreams();
    closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    assert.equal(store.get('builds', closingId).errorMessage, 'executor_interrupted');
    assert.deepEqual(store.get('documents', store.get('builds', closingId).changesDocId).changesSummary.files.map(row => row.path), ['shell-started.txt']);
    await delay(2300);
    assert.equal(existsSync(join(closingPath, 'shell-late.txt')), false, 'server close must stop the shell before taking the recovery checkpoint');
    // ── Merge into a clean bound repository: direct build → review → land on main ──
    const repoB = join(directory, 'repo-b'); const gitB = fixtureRepo(repoB);
    const project = await data('/api/projects', 'POST', { teamId: 'team-local', name: 'Merge fixture' });
    await data(`/api/projects/${project.id}/repository`, 'POST', { localPath: repoB });
    const landing = await createTodo('Landing task', project.id);
    const landingId = await start(project.id, landing.id, { withPlan: false, assignment: { build: { agentId: agent.id } } });
    await waitPhase(landing.id, 'review');
    const landingBuild = await data(`/api/builds/${landingId}`);
    assert.equal(landingBuild.withPlan, false); assert.equal(landingBuild.planDocId, null);
    assert.deepEqual((await messages(landingId)).map(row => row.phase), ['implement', 'implement']);
    const landingHead = (await data(`/api/documents/${landingBuild.changesDocId}`)).headSha;
    assert.deepEqual(await data(`/api/builds/${landingId}/merge`, 'POST'), { ok: true, merged: true });
    assert.equal(gitB(['rev-parse', 'main']), landingHead, 'fast-forward onto the reviewed head');
    assert.equal(readFileSync(join(repoB, 'result.txt'), 'utf8'), 'first\n'); assert.equal(readFileSync(join(repoB, 'README.md'), 'utf8'), '# Implemented fixture\n');
    assert.equal(gitB(['status', '--porcelain']), '');
    const landedTodo = await data(`/api/todos/${landing.id}`);
    assert.equal(landedTodo.phase, 'done'); assert.equal(landedTodo.prevPhase, 'review');
    assert.equal((await data(`/api/builds/${landingId}`)).merged, true);
    assert.deepEqual((await notices(landingId)).at(-1), { kind: 'todo_completed', branch: landingBuild.branch, projectId: project.id, name: 'Local User', actorId: 'local-user' });
    await refused(`/api/builds/${landingId}/merge`, 'POST', undefined, 409, 'todo_phase_conflict');

    // ── A conflict runs resolution and returns to review; main still has not changed ──
    const conflicting = await createTodo('conflict task', project.id); await assign(conflicting);
    const conflictId = await start(project.id, conflicting.id, { withPlan: false });
    await waitPhase(conflicting.id, 'review');
    writeFileSync(join(repoB, 'conflict.txt'), 'user\n'); gitB(['add', 'conflict.txt']); gitB(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-q', '-m', 'user change']);
    const userHead = gitB(['rev-parse', 'HEAD']);
    const conflictDoc = (await data(`/api/builds/${conflictId}`)).changesDocId;
    const resolving = await data(`/api/builds/${conflictId}/merge`, 'POST');
    assert.equal(resolving.merged, false); assert.ok(resolving.runId);
    await waitPhase(conflicting.id, 'review');
    assert.notEqual((await data(`/api/builds/${conflictId}`)).changesDocId, conflictDoc);
    assert.equal(gitB(['rev-parse', 'main']), userHead); assert.equal(gitB(['status', '--porcelain']), '');
    assert.equal(readFileSync(join(repoB, 'conflict.txt'), 'utf8'), 'user\n');
    assert.equal((await data(`/api/todos/${conflicting.id}`)).phase, 'review'); assert.equal((await data(`/api/builds/${conflictId}`)).merged, false);
    // A non-conflicting move of main is merged (merge commit), with main not checked out: update-ref path.
    gitB(['checkout', '-q', '-b', 'side']);
    const sideBase = gitB(['rev-parse', 'main']);
    const second = await createTodo('conflict task, second landing', project.id); await assign(second);
    const secondId = await start(project.id, second.id, { withPlan: false });
    await waitPhase(second.id, 'review');
    gitB(['checkout', '-q', 'main']); writeFileSync(join(repoB, 'other.txt'), 'other\n'); gitB(['add', 'other.txt']); gitB(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-q', '-m', 'other']); gitB(['checkout', '-q', 'side']);
    const movedMain = gitB(['rev-parse', 'main']); assert.notEqual(movedMain, sideBase);
    await data(`/api/builds/${secondId}/merge`, 'POST');
    assert.deepEqual(gitB(['rev-list', '--parents', '-n', '1', 'main']).split(' ').slice(1), [movedMain, (await data(`/api/documents/${(await data(`/api/builds/${secondId}`)).changesDocId}`)).headSha]);
    assert.equal(gitB(['rev-parse', 'HEAD']), sideBase, 'the user\'s checked-out branch is untouched');

    // ── Complete without a diff, reuse the plan in a fresh build, reset drops every build ──
    const research = await createTodo('Research only', project.id); await assign(research);
    const researchId = await start(project.id, research.id);
    await waitPhase(research.id, 'confirm');
    assert.equal((await data(`/api/builds/${researchId}`)).diffHash, null);
    assert.equal((await data(`/api/todos/${research.id}/complete`, 'POST')).phase, 'done');
    assert.deepEqual((await notices(researchId)).at(-1), { kind: 'todo_completed', name: 'Local User', actorId: 'local-user' });
    const reusedId = await start(project.id, research.id, { withPlan: undefined, reusePlan: true });
    const reused = await data(`/api/builds/${reusedId}`);
    assert.equal((await data(`/api/todos/${research.id}`)).phase, 'confirm');
    assert.equal((await data(`/api/documents/${reused.planDocId}`)).content, (await data(`/api/documents/${(await data(`/api/builds/${researchId}`)).planDocId}`)).content);
    const reset = await data(`/api/todos/${research.id}/reset`, 'POST');
    for (const [key, value] of Object.entries({ phase: 'todo', latestBuildId: null, hasPlan: false, hasChanges: false, hasChecklist: false })) assert.equal(reset[key], value, key);
    assert.deepEqual(reset.buildHistory, []);
    await refused(`/api/builds/${reusedId}`, 'GET', undefined, 404);
    await refused(`/api/todos/${research.id}/reset`, 'POST', undefined, 409, 'todo_phase_conflict');
    assert.ok(existsSync(reused.worktreePath), 'reset keeps worktrees on disk');
    assert.equal((await data(`/api/todos/${research.id}/close`, 'POST')).phase, 'closed');
    assert.equal((await data(`/api/todos/${research.id}/reopen`, 'POST')).phase, 'todo');
    // The first repository was never written: HEAD and the uncommitted edit are intact.
    assert.equal(git(['rev-parse', 'HEAD']), originalHead);
    assert.equal(readFileSync(join(repo, 'README.md'), 'utf8'), '# User uncommitted edit\n');
  } finally {
    await closeStreams(); api.closeAllConnections(); model.closeAllConnections();
    await new Promise(done => api.close(done)); await new Promise(done => model.close(done));
    closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
