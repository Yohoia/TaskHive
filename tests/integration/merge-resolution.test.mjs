import { enrollTestMachine } from './setup-fixture.mjs';
// Real Git conflicts, pi tools, SQLite and API; the model endpoint is deterministic and local.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { modelServer } from './task-model.mjs';
process.env.TASKHIVE_EXECUTOR_ENTRY = resolve(fileURLToPath(new URL('../../out/executor/index.js', import.meta.url)));
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const { recoverWorkspaceDiffs } = await import('../../out/server/index.js');
const pause = ms => new Promise(ok => setTimeout(ok, ms));
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });

test('merge conflicts: human gate, false claims, retry, stop/discard, moving target and restart recovery', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'taskhive-merge-')); const dataDir = join(dir, 'data'); let store = initializeStore(dataDir);
  let mode = 'resolve'; const seen = []; const model = modelServer(seen, { mergeMode: () => mode });
  const api = createServer((req, res) => { void handleApi(req, res); });
  try {
    const modelPort = await listen(model); const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, body: await res.json() }; };
    const data = async (path, method, body) => { const r = await request(path, method, body); assert.ok(r.status < 300, `${path}: ${JSON.stringify(r)}`); return r.body; };
    const until = async (fn, label) => { for (let i = 0; i < 400; i++) { const v = await fn(); if (v) return v; await pause(25); } assert.fail(label); };
    await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'merge-fixture', label: 'Merge fixture', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'local-test', models: [{ id: 'task-model' }] });
    const agent = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Merge coder', provider: 'merge-fixture', modelId: 'task-model' });
    let serial = 0;
    const fixture = async () => {
      const repo = join(dir, `repo-${++serial}`); mkdirSync(repo);
      const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      const commit = message => { git(['add', '-A']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', message]); };
      git(['init', '-qb', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n'); writeFileSync(join(repo, 'conflict.txt'), 'base\n'); commit('initial');
      const project = await data('/api/projects', 'POST', { teamId: 'team-local', name: `Merge ${serial}` });
      await data(`/api/projects/${project.id}/repository`, 'POST', { localPath: repo });
      const todo = await data(`/api/projects/${project.id}/todos`, 'POST', { title: 'conflict task', spec: 'Preserve both task and target intent.' });
      await data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
      const { buildIds: [id] } = await data(`/api/projects/${project.id}/builds`, 'POST', { todoIds: [todo.id], withPlan: false });
      const current = () => data(`/api/builds/${id}`); const state = () => data(`/api/todos/${todo.id}`);
      const settled = phase => until(async () => (await state()).phase === phase && !(await data(`/api/conversations/${id}/messages`)).activeRun && await current(), `settle ${phase}`);
      await settled('review'); const original = await current();
      writeFileSync(join(repo, 'conflict.txt'), 'user\n'); commit('user changes'); const target = git(['rev-parse', 'main']);
      const merge = () => data(`/api/builds/${id}/merge`, 'POST', { changesDocId: original.changesDocId });
      const partial = () => until(async () => (await data(`/api/conversations/${id}/messages`)).activeRun?.text?.includes('Resolving the real merge conflict'), 'streamed merge');
      const unchanged = async () => { assert.equal(git(['rev-parse', 'main']), target); assert.equal(readFileSync(join(repo, 'conflict.txt'), 'utf8'), 'user\n'); assert.equal(git(['show', `${original.headSha}:conflict.txt`]), 'agent'); };
      return { repo, git, commit, todo, id, target, original, current, state, settled, merge, partial, unchanged };
    };
    const verifyCandidate = async f => {
      const b = await f.settled('review'); await f.unchanged(); assert.equal(b.runs.at(-1).status, 'succeeded');
      assert.notEqual(b.changesDocId, f.original.changesDocId); assert.equal(b.merged, false); assert.equal(b.pendingMerge, null);
      const doc = await data(`/api/documents/${b.changesDocId}`); assert.equal(doc.baseSha, f.target); assert.equal(doc.headSha, b.headSha);
      assert.equal(readFileSync(join(b.worktreePath, 'conflict.txt'), 'utf8'), 'agent\nuser\n');
      for (const sha of [f.target, f.original.headSha]) f.git(['merge-base', '--is-ancestor', sha, doc.headSha]);
      const diff = await data(`/api/documents/${doc.id}/diff`); assert.match(diff.files.find(x => x.path === 'conflict.txt').patch, /\+agent/);
      const msg = (await data(`/api/conversations/${f.id}/messages`)).messages.find(x => x.id === b.runs.at(-1).id); assert.equal(msg.mergeStatus, 'resolved'); assert.doesNotMatch(msg.content, /<merge_status>/);
      return b;
    };

    const clean = await fixture(); const started = await clean.merge(); assert.equal(started.merged, false); assert.ok(started.runId);
    const candidate = await verifyCandidate(clean);
    const stale = await request(`/api/builds/${clean.id}/merge`, 'POST', { changesDocId: clean.original.changesDocId }); assert.equal(stale.status, 409); assert.equal(stale.body.error, 'run_view_outdated');
    assert.equal((await data(`/api/builds/${clean.id}/merge`, 'POST', { changesDocId: candidate.changesDocId })).merged, true);
    assert.equal((await clean.state()).phase, 'done'); assert.equal(readFileSync(join(clean.repo, 'conflict.txt'), 'utf8'), 'agent\nuser\n');

    // A model's `clean` tag cannot bypass unresolved files or the unmerged index.
    mode = 'unresolved'; const falseClaim = await fixture(); await falseClaim.merge(); const rejected = await falseClaim.settled('failed');
    assert.equal(rejected.errorMessage, 'merge_unresolved'); assert.equal(rejected.changesDocId, falseClaim.original.changesDocId); await falseClaim.unchanged();
    assert.ok(existsSync(rejected.runs.at(-1).mergeWorkspacePath));
    mode = 'resolve'; await data(`/api/builds/${falseClaim.id}/steps`, 'POST', { action: 'retry' });
    const retried = await verifyCandidate(falseClaim); assert.equal(retried.runs.at(-1).mergeWorkspacePath, rejected.runs.at(-1).mergeWorkspacePath);

    // Validate staged markers independently from unmerged index entries (also covers binary
    // resolutions, whose index must be explicitly marked resolved by the agent).
    for (const invalid of ['markers', 'committed-markers', 'unstaged']) {
      mode = invalid; const f = await fixture(); await f.merge(); const b = await f.settled('failed');
      assert.equal(b.errorMessage, 'merge_unresolved'); assert.equal(b.headSha, f.original.headSha); await f.unchanged();
    }

    mode = 'fail'; const failed = await fixture(); await failed.merge(); const failure = await failed.settled('failed'); assert.match(failure.errorMessage, /Deliberate merge failure/); await failed.unchanged();
    mode = 'resolve'; await data(`/api/builds/${failed.id}/steps`, 'POST', { action: 'retry' }); await verifyCandidate(failed);

    for (const discard of [false, true]) {
      mode = 'slow'; const stopped = await fixture(); const { runId } = await stopped.merge(); await stopped.partial();
      await data(`/api/builds/${stopped.id}/steps?runId=${runId}${discard ? '&discard=1' : ''}`, 'DELETE');
      const b = await stopped.settled('review'); assert.equal(b.runs.at(-1).status, 'cancelled'); assert.equal(b.changesDocId, stopped.original.changesDocId); await stopped.unchanged();
      const oldPath = b.runs.at(-1).mergeWorkspacePath;
      if (discard) await until(() => !existsSync(oldPath), 'discarded private checkout'); else assert.ok(existsSync(oldPath));
      mode = 'resolve'; await stopped.merge(); const next = await verifyCandidate(stopped);
      assert.equal(next.runs.at(-1).mergeWorkspacePath === oldPath, !discard);
    }

    mode = 'slow'; const moved = await fixture(); await moved.merge(); await moved.partial();
    writeFileSync(join(moved.repo, 'other.txt'), 'new target work\n'); moved.commit('target advanced'); const movedSha = moved.git(['rev-parse', 'main']);
    mode = 'resolve'; const movedCandidate = await moved.settled('review'); assert.equal(moved.git(['rev-parse', 'main']), movedSha); assert.equal(movedCandidate.baseSha, moved.target);
    await data(`/api/builds/${moved.id}/merge`, 'POST', { changesDocId: movedCandidate.changesDocId }); assert.equal((await moved.state()).phase, 'done');
    assert.equal(readFileSync(join(moved.repo, 'conflict.txt'), 'utf8'), 'agent\nuser\n'); assert.equal(readFileSync(join(moved.repo, 'other.txt'), 'utf8'), 'new target work\n');

    // An interrupted merge keeps its private files; recovery never checkpoints the producer.
    mode = 'slow'; const interrupted = await fixture(); await interrupted.merge(); await interrupted.partial();
    const inFlight = await interrupted.current(); const scratch = inFlight.runs.at(-1).mergeWorkspacePath;
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    const recovered = await interrupted.current(); assert.equal((await interrupted.state()).phase, 'failed'); assert.equal(recovered.headSha, interrupted.original.headSha); assert.equal(recovered.changesDocId, interrupted.original.changesDocId); assert.ok(existsSync(scratch)); assert.ok(recovered.runs.at(-1).recoveredAt); await interrupted.unchanged();
    mode = 'resolve'; await data(`/api/builds/${interrupted.id}/steps`, 'POST', { action: 'retry' }); const restored = await verifyCandidate(interrupted); assert.equal(restored.runs.at(-1).mergeWorkspacePath, scratch);

    // Simulate the crash window after Git adoption, before the artifact transaction.
    const savedDoc = await data(`/api/documents/${restored.changesDocId}`); const last = restored.runs.at(-1);
    store.transaction(() => {
      store.delete('documents', savedDoc.id); store.delete('messages', last.id);
      store.put('builds', { ...restored, headSha: interrupted.original.headSha, baseSha: interrupted.original.baseSha, changesDocId: interrupted.original.changesDocId,
        pendingMerge: { runId: last.id, startSha: interrupted.original.headSha, headSha: savedDoc.headSha, baseSha: savedDoc.baseSha, changesSummary: savedDoc.changesSummary, diffHash: savedDoc.diffHash },
        runs: restored.runs.map(x => x.id === last.id ? { ...x, status: 'running' } : x) });
      store.put('todos', { ...store.get('todos', interrupted.todo.id), phase: 'building' });
    });
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    const adopted = await interrupted.current(); assert.equal(adopted.headSha, savedDoc.headSha); assert.equal(adopted.pendingMerge, null); assert.equal((await interrupted.state()).phase, 'review'); assert.equal(adopted.runs.at(-1).status, 'failed'); await interrupted.unchanged();
    assert.equal((await data(`/api/documents/${adopted.changesDocId}`)).baseSha, interrupted.target);

    // Preflight crash does not complete or mutate the default branch on startup.
    store.put('builds', { ...adopted, pendingLanding: { docId: adopted.changesDocId, headSha: adopted.headSha } });
    store.put('todos', { ...store.get('todos', interrupted.todo.id), phase: 'building' });
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    assert.equal((await interrupted.state()).phase, 'review'); assert.equal((await interrupted.current()).pendingLanding, null); await interrupted.unchanged();
    await data(`/api/builds/${interrupted.id}/merge`, 'POST'); assert.equal((await interrupted.state()).phase, 'done');
  } finally {
    await closeStreams(); api.closeAllConnections(); model.closeAllConnections(); await new Promise(ok => api.close(ok)); await new Promise(ok => model.close(ok)); closeStore(); rmSync(dir, { recursive: true, force: true });
  }
});
