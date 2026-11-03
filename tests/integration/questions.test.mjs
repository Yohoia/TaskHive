import { enrollTestMachine } from './setup-fixture.mjs';
// Real pi remote tool calls, Git, store, API and turn gates; only the model replies are scripted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { modelServer } from './task-model.mjs';
process.env.TASKHIVE_EXECUTOR_ENTRY = resolve(fileURLToPath(new URL('../../out/executor/index.js', import.meta.url)));
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const { recoverWorkspaceDiffs } = await import('../../out/server/index.js');
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
test('question cards: park, no fabricated plan, validated atomic answers, resumption, Chief withdrawal, stale cards and recovery', { timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'taskhive-questions-')); const dataDir = join(dir, 'data'); let store = initializeStore(dataDir);
  const repo = join(dir, 'repo'); mkdirSync(repo); const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-qb', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n'); git(['add', '.']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'initial']); const initial = git(['rev-parse', 'HEAD']);
  const seen = []; const model = modelServer(seen), api = createServer((req, res) => { void handleApi(req, res); });
  try {
    const modelPort = await listen(model); const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, data: await res.json() }; };
    const data = async (...args) => { const r = await request(...args); assert.ok(r.status < 300, `${args[0]} ${JSON.stringify(r)}`); return r.data; };
    const refused = async (path, body, code, error) => { const r = await request(path, 'POST', body); assert.equal(r.status, code, JSON.stringify(r)); if (error) assert.equal(r.data.error, error); };
    const until = async (fn, label) => { for (let i = 0; i < 500; i++) { const value = await fn(); if (value) return value; await wait(20); } assert.fail(label); };
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'local-test', models: [{ id: 'task-model' }] });
    const agent = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Question coder', provider: 'fixture', modelId: 'task-model' });
    const make = async (withPlan = true) => {
      const todo = await data('/api/projects/project-local/todos', 'POST', { title: 'question fixture', spec: 'Ask before choosing a data shape.' });
      await data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
      const { buildIds: [id] } = await data('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan });
      const settled = () => until(async () => { const b = await data(`/api/builds/${id}`); const t = await data(`/api/todos/${todo.id}`); return !b.runs.some(r => r.status === 'running') && ['confirm', 'review'].includes(t.phase) && b; }, 'question turn settled');
      const build = await settled(); const messages = (await data(`/api/conversations/${id}/messages`)).messages;
      const docId = build.runs.at(-1).questionDocIds?.[0]; assert.ok(docId, JSON.stringify(build));
      const doc = await data(`/api/documents/${docId}`); assert.equal(doc.kind, 'question'); assert.equal(doc.questionScope, 'build'); assert.ok(messages.at(-1).content.includes(`[Question](doc:${docId})`));
      assert.equal(build.runs.at(-1).status, 'succeeded'); assert.equal(existsSync(join(build.worktreePath, 'after-question.txt')), false, 'later tools in the same batch must not execute after asking');
      return { todo, id, build, doc, settled, path: `/api/builds/${id}/steps` };
    };
    const answers = [{ chosen: ['SQLite'] }, { chosen: ['搜索', '导出'] }, { chosen: ['__other__'], other: '90 天' }];
    const answerBody = f => ({ action: 'revision', side: f.doc.answerSide, feedback: 'forged client text must be ignored', questionAnswer: { docId: f.doc.id, answer: answers } });
    const f = await make(); assert.equal(f.build.planDocId, null); assert.equal((await data(`/api/todos/${f.todo.id}`)).phase, 'confirm');
    await refused(f.path, { action: 'confirm' }, 409, 'plan_not_ready');
    const originalContent = f.doc.content;
    await refused(f.path, { ...answerBody(f), questionAnswer: { docId: f.doc.id, answer: [] } }, 400, 'invalid_question_answer');
    await refused(f.path, { ...answerBody(f), questionAnswer: { docId: f.doc.id, answer: [{ chosen: ['SQLite', 'PostgreSQL'] }, answers[1], answers[2]] } }, 400);
    await refused(f.path, { ...answerBody(f), questionAnswer: { docId: f.doc.id, answer: [answers[0], answers[1], { chosen: ['__other__'], other: ' ' }] } }, 400);
    await refused(f.path, { ...answerBody(f), questionAnswer: { docId: f.doc.id, answer: [{ chosen: ['unknown'] }, answers[1], answers[2]] } }, 400);
    const stored = store.get('builds', f.id); store.put('builds', { ...stored, pinnedMachineId: 'missing' });
    await refused(f.path, answerBody(f), 404, 'machine_not_found'); assert.equal((await data(`/api/documents/${f.doc.id}`)).answeredAt, undefined);
    store.put('builds', stored);
    const racing = await Promise.all([request(f.path, 'POST', answerBody(f)), request(f.path, 'POST', answerBody(f))]);
    assert.deepEqual(racing.map(r => r.status).sort(), [200, 409]);
    const answeredPlan = await f.settled(); assert.ok(answeredPlan.planDocId);
    const recorded = await data(`/api/documents/${f.doc.id}`); assert.deepEqual(recorded.answer, answers); assert.ok(recorded.answeredAt); assert.equal(recorded.content, originalContent);
    const replyMessages = (await data(`/api/conversations/${f.id}/messages`)).messages;
    const userAnswer = replyMessages.find(m => m.origin === 'answer'); assert.match(userAnswer.content, /Q: 选择存储方式？\nA: SQLite/); assert.match(userAnswer.content, /搜索; 导出/); assert.match(userAnswer.content, /90 天/); assert.doesNotMatch(userAnswer.content, /forged/);
    assert.match((await data(`/api/documents/${answeredPlan.planDocId}`)).content, /90 天/); await refused(f.path, answerBody(f), 409, 'question_closed');
    const other = await make(); await refused(other.path, { ...answerBody(f), side: 'plan' }, 404, 'question_not_found');
    const code = await make(false); await data(code.path, 'POST', answerBody(code)); const implemented = await code.settled();
    assert.equal(implemented.runs.at(-1).phase, 'implement_revision'); assert.match(readFileSync(join(implemented.worktreePath, 'answer.txt'), 'utf8'), /90 天/); assert.ok(implemented.changesDocId);
    assert.equal(git(['rev-parse', 'HEAD']), initial); assert.equal(existsSync(join(repo, 'answer.txt')), false);

    // Restart rehydrates an unanswered card without fabricating a plan or auto-resuming work.
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    assert.equal((await data(`/api/documents/${other.doc.id}`)).answeredAt, undefined);
    await data(other.path, 'POST', answerBody(other)); assert.ok((await other.settled()).planDocId);
    const interrupted = await make();
    const unfinished = store.get('builds', interrupted.id);
    store.put('builds', { ...unfinished, runs: unfinished.runs.map(r => r.id === interrupted.doc.runId ? { ...r, status: 'running' } : r) });
    store.put('todos', { ...store.get('todos', interrupted.todo.id), phase: 'planning' }); store.delete('messages', interrupted.doc.runId);
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    assert.equal((await data(`/api/todos/${interrupted.todo.id}`)).phase, 'failed');
    assert.ok((await data(`/api/conversations/${interrupted.id}/messages`)).messages.some(m => m.content.includes(interrupted.doc.id)));
    await data(interrupted.path, 'POST', answerBody(interrupted)); const resumedPlan = await interrupted.settled();
    assert.equal(resumedPlan.runs.at(-1).phase, 'plan_revision'); assert.ok(resumedPlan.planDocId); assert.equal(resumedPlan.changesDocId, null);
    const stale = await make(); await data(`/api/todos/${stale.todo.id}/complete`, 'POST');
    await data('/api/projects/project-local/builds', 'POST', { todoIds: [stale.todo.id], withPlan: true });
    assert.equal((await request(stale.path, 'POST', answerBody(stale))).status, 409); assert.equal((await data(`/api/documents/${stale.doc.id}`)).answeredAt, undefined);

    await data('/api/teams/team-local/chief', 'PATCH', { agent: { agentId: agent.id } });
    const chief = async () => {
      const thread = (await data('/api/teams/team-local/chief/threads', 'POST')).thread;
      const path = `/api/teams/team-local/chief/threads/${thread.id}/steps`;
      const settled = () => until(async () => !(await data(`/api/conversations/${thread.id}/messages`)).activeRun && !(await data('/api/teams/team-local/chief/threads')).threads.find(t => t.id === thread.id).activeRun, 'Chief settled');
      await data(path, 'POST', { content: 'question fixture' }); await settled();
      const card = store.list('documents').find(d => d.buildId === thread.id && d.kind === 'question'); assert.ok(card); assert.equal((await data(`/api/documents/${card.id}`)).questionScope, 'chief');
      return { thread, path, card, settled };
    };
    const c = await chief(); await data(c.path, 'POST', { questionAnswer: { docId: c.card.id, answer: answers } }); await c.settled(); assert.deepEqual((await data(`/api/documents/${c.card.id}`)).answer, answers);
    await refused(c.path, { questionAnswer: { docId: c.card.id, answer: answers } }, 409, 'question_closed');
    const closed = await chief(); await data(closed.path, 'POST', { content: `withdraw:${closed.card.id}` }); await closed.settled();
    assert.ok((await data(`/api/documents/${closed.card.id}`)).closedAt); assert.equal((await data(`/api/documents/${closed.card.id}`)).closedNote, 'Resolved elsewhere');
    await refused(closed.path, { questionAnswer: { docId: closed.card.id, answer: answers } }, 409, 'question_closed');
    const foreign = await chief(); await refused(foreign.path, { questionAnswer: { docId: c.card.id, answer: answers } }, 404, 'question_not_found');
    await data(foreign.path, 'POST', { content: `withdraw:${c.card.id}` }); await foreign.settled(); assert.equal((await data(`/api/documents/${foreign.card.id}`)).closedAt, undefined);
    const team = await data('/api/teams', 'POST', { name: 'Other team' }); const foreignThread = (await data(`/api/teams/${team.id}/chief/threads`, 'POST')).thread;
    await refused(`/api/teams/${team.id}/chief/threads/${foreignThread.id}/steps`, { questionAnswer: { docId: c.card.id, answer: answers } }, 404, 'question_not_found');
    // Repair a crash after persistence but before the assistant references its question.
    store.delete('messages', foreign.card.runId); await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    const restored = (await data(`/api/conversations/${foreign.thread.id}/messages`)).messages.find(m => m.id === foreign.card.runId); assert.ok(restored.isError); assert.ok(restored.content.includes(foreign.card.id));
    await data(foreign.path, 'POST', { questionAnswer: { docId: foreign.card.id, answer: answers } }); await foreign.settled();
    await data(`/api/teams/team-local/chief/threads/${foreign.thread.id}`, 'DELETE'); assert.equal((await request(`/api/documents/${foreign.card.id}`)).status, 404);
  } finally {
    await closeStreams(); api.closeAllConnections(); model.closeAllConnections(); await new Promise(ok => api.close(ok)); await new Promise(ok => model.close(ok)); closeStore(); rmSync(dir, { recursive: true, force: true });
  }
});
