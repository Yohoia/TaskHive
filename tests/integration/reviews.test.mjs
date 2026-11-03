import { enrollTestMachine } from './setup-fixture.mjs';
// Independent review on real pi, a frozen detached worktree, and the existing producer sessions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { modelServer } from './task-model.mjs';
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const listen = server => new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => done(server.address().port)); });
const delay = ms => new Promise(done => setTimeout(done, ms));
const text = content => typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join('');

test('AI review: read-only pinned artifact → critique → producer revision; stop, error/retry and restart stay at human gates', { timeout: 60000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-reviews-'));
  const repo = join(directory, 'repo'); mkdirSync(repo);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git(repo, 'init', '-b', 'main'); writeFileSync(join(repo, 'README.md'), '# Fixture\n'); git(repo, 'add', '.');
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-m', 'fixture');
  const originalHead = git(repo, 'rev-parse', 'HEAD');
  writeFileSync(join(repo, 'README.md'), '# User uncommitted edit\n');
  const dataDir = join(directory, 'data'); let store = initializeStore(dataDir);
  const seen = [], model = modelServer(seen), api = createServer((req, res) => { void handleApi(req, res); });
  try {
    const modelPort = await listen(model), base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => {
      const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, data: await response.json() };
    };
    const data = async (...args) => { const res = await request(...args); assert.ok(res.status < 300, JSON.stringify(res)); return res.data; };
    const until = async (fn, label) => { for (let i = 0; i < 400; i++) { const value = await fn(); if (value) return value; await delay(25); } assert.fail(`Timed out: ${label}`); };
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'test-key', models: [{ id: 'task-model' }] });
    const producer = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Producer', provider: 'fixture', modelId: 'task-model' });
    const reviewer = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Independent reviewer', provider: 'fixture', modelId: 'task-model' });
    const todo = await data('/api/projects/project-local/todos', 'POST', { title: 'Review fixture', spec: 'Create result.txt and verify it.' });
    await data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: producer.id } } });
    const buildId = (await data('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan: true })).buildIds[0];
    const getBuild = () => data(`/api/builds/${buildId}`);
    const getTodo = () => data(`/api/todos/${todo.id}`);
    const step = body => data(`/api/builds/${buildId}/steps`, 'POST', body);
    const settled = async runId => until(async () => {
      const build = await getBuild(), current = await getTodo();
      const turn = build.runs.find(run => run.id === runId);
      return turn && !['running', 'queued'].includes(turn.status) && !build.runs.some(row => ['running', 'queued'].includes(row.status)) && ['confirm', 'review'].includes(current.phase) ? build : null;
    }, `settle ${runId}`);
    await until(async () => (await getTodo()).phase === 'confirm', 'initial plan');
    const planned = await getBuild();
    const originalPlan = await data(`/api/documents/${planned.planDocId}`);
    assert.equal((await request(`/api/builds/${buildId}/steps`, 'POST', { action: 'review', agentId: reviewer.id, note: 'x'.repeat(801) })).status, 400);
    assert.equal((await request(`/api/builds/${buildId}/steps`, 'POST', { action: 'review', agentId: reviewer.id, planDocId: 'stale' })).status, 409);
    store.put('agents', { ...reviewer, id: 'foreign-reviewer', teamId: 'other-team' });
    assert.equal((await request(`/api/builds/${buildId}/steps`, 'POST', { action: 'review', agentId: 'foreign-reviewer' })).status, 404);
    assert.equal((await request(`/api/builds/${buildId}/steps`, 'POST', { action: 'review', agentId: reviewer.id, machineId: 'missing-machine' })).status, 404);

    const firstReview = await step({ action: 'review', agentId: reviewer.id, note: 'Check omissions', planDocId: planned.planDocId });
    assert.ok(firstReview.ok && firstReview.runId);
    const reviewed = await settled(firstReview.runId);
    const reviewRun = reviewed.runs.find(run => run.id === firstReview.runId);
    assert.equal(reviewRun.phase, 'plan_review'); assert.equal(reviewRun.agentId, reviewer.id); assert.equal(reviewRun.status, 'succeeded');
    assert.equal(reviewRun.reviewDocId, planned.planDocId); assert.equal(reviewRun.reviewHeadSha, originalHead);
    assert.equal(reviewed.runs.at(-1).phase, 'plan_revision'); assert.equal(reviewed.runs.at(-1).agentId, producer.id);
    assert.notEqual(reviewed.planDocId, planned.planDocId);
    assert.match((await data(`/api/documents/${reviewed.planDocId}`)).content, /Refine/);
    assert.equal((await data(`/api/documents/${planned.planDocId}`)).content, originalPlan.content);
    assert.equal(git(planned.worktreePath, 'rev-parse', 'HEAD'), originalHead);
    assert.equal(git(planned.worktreePath, 'status', '--porcelain'), '');
    await until(() => !existsSync(reviewRun.reviewWorkspacePath) && !existsSync(reviewRun.reviewContextPath), 'review resources cleaned');
    const conversation = (await data(`/api/conversations/${buildId}/messages`)).messages;
    const notice = conversation.find(row => row.id === `${firstReview.runId}:system`);
    assert.equal(JSON.parse(notice.content).reviewerId, reviewer.id);
    assert.equal(JSON.parse(notice.content).note, 'Check omissions');
    assert.equal(conversation.find(row => row.id === firstReview.runId).agent.agentId, reviewer.id);
    assert.equal(conversation.find(row => row.id === `${firstReview.runId}:revision`).origin, 'synthetic');
    const reviewerCall = seen.find(body => text(body.messages.findLast(row => row.role === 'user')?.content).startsWith('TaskHive independent review'));
    // Reviewers also get the read-only `attachment`, `todos` and `conversation` tools (llms-full.txt:4501).
    assert.ok(reviewerCall.tools.every(tool => ['read', 'grep', 'find', 'ls', 'attachment', 'todos', 'conversation'].includes(tool.function.name)));
    assert.ok(['todos', 'conversation'].every(name => reviewerCall.tools.some(tool => tool.function.name === name)), 'review turns carry the read-only board tools');
    assert.equal(reviewerCall.messages.filter(row => row.role === 'assistant').length, 0, 'reviewer starts in a fresh ephemeral session');
    assert.ok(seen.some(body => body.messages.some(row => row.role === 'tool' && text(row.content).includes(originalPlan.content))), 'reviewer read the pinned artifact context');

    // Stop a review while the model is streaming: no synthetic revision and no file discard.
    const beforeStop = await getBuild();
    const slow = await step({ action: 'review', agentId: reviewer.id, note: 'slow review' });
    await until(async () => (await data(`/api/conversations/${buildId}/messages`)).activeRun?.text, 'partial reviewer output');
    const slowTurn = (await getBuild()).runs.find(run => run.id === slow.runId);
    assert.equal(git(slowTurn.reviewWorkspacePath, 'rev-parse', 'HEAD'), originalHead);
    assert.equal(git(slowTurn.reviewWorkspacePath, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
    assert.equal((await request('/api/projects/project-local/repository', 'POST', { localPath: repo })).status, 409);
    assert.equal((await request(`/api/todos/${todo.id}`, 'DELETE')).status, 409);
    assert.equal((await request(`/api/todos/${todo.id}`, 'PATCH', { spec: 'Changed during review' })).status, 409);
    await data(`/api/builds/${buildId}/steps?runId=${slow.runId}&discard=1`, 'DELETE');
    const stopped = await settled(slow.runId);
    assert.equal(stopped.runs.length, beforeStop.runs.length + 1);
    assert.equal(stopped.runs.at(-1).status, 'cancelled'); assert.equal(stopped.planDocId, beforeStop.planDocId);
    assert.equal(git(planned.worktreePath, 'rev-parse', 'HEAD'), originalHead);
    assert.ok(!stopped.runs.at(-1).cancelledBy.discarded);

    await step({ action: 'confirm', planDocId: stopped.planDocId });
    await until(async () => (await getTodo()).phase === 'review', 'implementation');
    const beforeCodeReview = await getBuild();
    assert.equal(readFileSync(join(planned.worktreePath, 'result.txt'), 'utf8'), 'first\n');
    const codeReview = await step({ action: 'review', agentId: reviewer.id, changesDocId: beforeCodeReview.changesDocId });
    const fixed = await settled(codeReview.runId);
    assert.equal(fixed.runs.find(run => run.id === codeReview.runId).phase, 'implement_review');
    assert.equal(fixed.runs.find(run => run.id === codeReview.runId).reviewHeadSha, beforeCodeReview.headSha);
    assert.equal(fixed.runs.at(-1).phase, 'implement_revision'); assert.equal(fixed.runs.at(-1).agentId, producer.id);
    assert.equal(readFileSync(join(planned.worktreePath, 'result.txt'), 'utf8'), 'reviewed\n');
    assert.notEqual(fixed.changesDocId, beforeCodeReview.changesDocId);
    assert.equal(git(repo, 'rev-parse', 'HEAD'), originalHead);
    assert.equal(readFileSync(join(repo, 'README.md'), 'utf8'), '# User uncommitted edit\n');
    assert.ok(!existsSync(join(repo, 'result.txt')));

    // An error stays at the review gate; retry re-requests the same reviewer instead of coding.
    const failure = await step({ action: 'review', agentId: reviewer.id, note: 'review fail once' });
    const failed = await settled(failure.runId);
    assert.equal(failed.runs.at(-1).status, 'failed'); assert.equal(failed.changesDocId, fixed.changesDocId);
    assert.equal((await getTodo()).phase, 'review'); assert.match(failed.errorMessage, /Deliberate/);
    const retry = await step({ action: 'retry' });
    const retried = await settled(retry.runId);
    assert.equal(retried.runs.find(run => run.id === retry.runId).agentId, reviewer.id);
    assert.equal(retried.runs.find(run => run.id === retry.runId).status, 'succeeded');

    // A shutdown during review restores the human gate without committing the producer tree.
    const interrupted = await step({ action: 'review', agentId: reviewer.id, note: 'slow review' });
    await until(async () => (await data(`/api/conversations/${buildId}/messages`)).activeRun?.text, 'restart reviewer output');
    const producerHead = git(planned.worktreePath, 'rev-parse', 'HEAD');
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base);
    const { recoverWorkspaceDiffs } = await import('../../out/server/index.js'); await recoverWorkspaceDiffs();
    assert.equal((await getTodo()).phase, 'review');
    const recovered = await getBuild();
    const interruptedRun = recovered.runs.find(run => run.id === interrupted.runId);
    assert.equal(interruptedRun.status, 'failed'); assert.equal(interruptedRun.errorMessage, 'executor_interrupted');
    assert.equal(git(planned.worktreePath, 'rev-parse', 'HEAD'), producerHead);
    assert.ok(!existsSync(interruptedRun.reviewWorkspacePath));
    assert.ok((await data(`/api/conversations/${buildId}/messages`)).messages.some(row => row.id === interrupted.runId && row.isError));
    const reRequested = await step({ action: 'retry' });
    await until(async () => (await data(`/api/conversations/${buildId}/messages`)).activeRun?.id === reRequested.runId, 'review re-requested after restart');
    assert.equal((await getBuild()).runs.at(-1).agentId, reviewer.id);
    await data(`/api/builds/${buildId}/steps?runId=${reRequested.runId}`, 'DELETE'); await settled(reRequested.runId);
    const resetReview = await step({ action: 'review', agentId: reviewer.id, note: 'slow review' });
    await until(async () => (await data(`/api/conversations/${buildId}/messages`)).activeRun?.text, 'reset reviewer output');
    const resetTurn = (await getBuild()).runs.find(run => run.id === resetReview.runId);
    await data(`/api/todos/${todo.id}/reset`, 'POST');
    await until(() => !existsSync(resetTurn.reviewWorkspacePath), 'reset cleans reviewer checkout');
    assert.equal((await getTodo()).phase, 'todo');
    assert.equal((await getTodo()).latestBuildId, null);
    assert.equal((await request(`/api/builds/${buildId}`)).status, 404, 'finishing reviewer cannot resurrect a reset Build');

  } finally {
    await closeStreams(); api.closeAllConnections(); model.closeAllConnections();
    await new Promise(done => api.close(done)); await new Promise(done => model.close(done));
    closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
