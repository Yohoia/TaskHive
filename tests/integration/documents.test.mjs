import { enrollTestMachine } from './setup-fixture.mjs';
// Confirm/input cards and checkpoint rewind. Real pi sessions, Git, store and API; only the model
// replies are scripted (task-model.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { modelServer } from './task-model.mjs';
process.env.TASKHIVE_EXECUTOR_ENTRY = resolve(fileURLToPath(new URL('../../out/executor/index.js', import.meta.url)));
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const { recoverWorkspaceDiffs } = await import('../../out/server/index.js');
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const filesUnder = dir => readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? filesUnder(path) : [path]; });
const text = content => typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join('');

test('documents: confirm and input cards (single use, secrets stay out of history) and checkpoint rewind of worktree, conversation and pi session', { timeout: 120000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'taskhive-documents-')); const dataDir = join(dir, 'data'); let store = initializeStore(dataDir);
  const repo = join(dir, 'repo'); mkdirSync(repo); const git = (args, cwd = repo) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-qb', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n'); git(['add', '.']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'initial']); const initial = git(['rev-parse', 'HEAD']);
  const seen = []; const model = modelServer(seen), api = createServer((req, res) => { void handleApi(req, res); });
  const streamAbort = new AbortController(); let teamStream = '';
  try {
    const modelPort = await listen(model); const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, data: await res.json() }; };
    const data = async (...args) => { const r = await request(...args); assert.ok(r.status < 300, `${args[0]} ${JSON.stringify(r)}`); return r.data; };
    const refused = async (path, body, code, error) => { const r = await request(path, 'POST', body); assert.equal(r.status, code, JSON.stringify(r)); if (error) assert.equal(r.data.error, error); return r.data; };
    const until = async (fn, label) => { for (let i = 0; i < 600; i++) { const value = await fn(); if (value) return value; await wait(20); } assert.fail(label); };
    void fetch(`${base}/api/teams/team-local/stream`, { signal: streamAbort.signal }).then(async res => { for await (const chunk of res.body) teamStream += Buffer.from(chunk).toString(); }).catch(() => {});
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'local-test', models: [{ id: 'task-model' }] });
    const agent = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Document coder', provider: 'fixture', modelId: 'task-model' });

    // ── Confirm cards (Chief) ────────────────────────────────────────────────────────────────
    await data('/api/teams/team-local/chief', 'PATCH', { agent: { agentId: agent.id } });
    const thread = (await data('/api/teams/team-local/chief/threads', 'POST')).thread;
    const stepPath = `/api/teams/team-local/chief/threads/${thread.id}/steps`;
    const chiefIdle = () => until(async () => !(await data(`/api/conversations/${thread.id}/messages`)).activeRun && !(await data('/api/teams/team-local/chief/threads')).threads.find(t => t.id === thread.id).activeRun, 'chief idle');
    const chiefSay = async content => { const { runId } = await data(stepPath, 'POST', { content }); await chiefIdle(); return runId; };
    const card = async (tool, args) => { const runId = await chiefSay(`card fixture: ${tool} ${JSON.stringify(args)}`); const doc = store.list('documents').find(d => d.runId === runId); return { runId, doc }; };
    const keep = await data('/api/projects/project-local/todos', 'POST', { title: 'keep me', spec: '' });
    const doomed = await data('/api/projects/project-local/todos', 'POST', { title: 'delete me', spec: '' });
    const del = await card('delete_todos', { todoIds: [doomed.id], reason: 'duplicate' });
    assert.equal(del.doc.kind, 'confirm'); assert.equal(del.doc.questionScope, 'chief');
    assert.deepEqual(JSON.parse(del.doc.content), { action: 'delete_todos', items: [{ id: doomed.id, label: 'delete me', subtitle: 'TaskHive', detail: `#${doomed.seqNum}` }], reason: 'duplicate' });
    const proposal = (await data(`/api/conversations/${thread.id}/messages`)).messages.find(m => m.id === del.runId);
    assert.ok(proposal.content.includes(`(doc:${del.doc.id})`)); assert.ok((await data(`/api/todos/${doomed.id}`)).id, 'proposing deletes nothing');
    const decision = `/api/documents/${del.doc.id}/decision`;
    await refused(decision, { decision: 'maybe' }, 400, 'invalid_decision');
    const racing = await Promise.all([request(decision, 'POST', { decision: 'confirm' }), request(decision, 'POST', { decision: 'confirm' })]);
    assert.deepEqual(racing.map(r => r.status).sort(), [200, 409]); assert.equal(racing.find(r => r.status === 409).data.error, 'card_decided');
    assert.equal((await request(`/api/todos/${doomed.id}`)).status, 404);
    assert.deepEqual((await data(`/api/documents/${del.doc.id}`)).answer, [{ chosen: ['confirmed'] }]);
    await refused(decision, { decision: 'cancel' }, 409, 'card_decided');
    // The client posts the localized outcome as the next step; the turn continues with it.
    const resumed = await chiefSay('Deleted todo "delete me".');
    assert.equal((await data(`/api/conversations/${thread.id}/messages`)).messages.find(m => m.id === resumed).content, 'Noted: Deleted todo "delete me".');
    const reject = await card('delete_todos', { todoIds: [keep.id] });
    await data(`/api/documents/${reject.doc.id}/decision`, 'POST', { decision: 'cancel' });
    assert.equal((await data(`/api/todos/${keep.id}`)).id, keep.id); assert.deepEqual((await data(`/api/documents/${reject.doc.id}`)).answer, [{ chosen: ['cancelled'] }]);
    await refused(`/api/documents/${reject.doc.id}/decision`, { decision: 'confirm' }, 409, 'card_decided');
    // A card the conversation moved past expires; one is never decided while a turn runs.
    const stale = await card('delete_todos', { todoIds: [keep.id] }); await chiefSay('never mind');
    await refused(`/api/documents/${stale.doc.id}/decision`, { decision: 'confirm' }, 409, 'card_expired'); assert.ok((await data(`/api/todos/${keep.id}`)).id);
    const busy = await card('delete_todos', { todoIds: [keep.id] });
    await data(stepPath, 'POST', { content: 'chief hold' }); await until(async () => (await data(`/api/conversations/${thread.id}/messages`)).activeRun, 'hold running');
    await refused(`/api/documents/${busy.doc.id}/decision`, { decision: 'confirm' }, 409, 'run_active');
    await data(stepPath, 'DELETE'); await chiefIdle();
    const bad = await chiefSay(`card fixture: delete_agents ${JSON.stringify({ agentIds: [agent.id] })}`);
    assert.match((await data(`/api/conversations/${thread.id}/messages`)).messages.find(m => m.id === bad).content, /runs this Chief/);

    // All original confirm actions: proposal/cancel has no effects, delete grants are cleaned,
    // stale/missing items report partial failures and other-team ids cannot be proposed.
    const skill = await data('/api/skills', 'POST', { teamId: 'team-local', name: 'Disposable skill', description: 'fixture', files: [{ name: 'SKILL.md', content: '# Fixture' }] });
    const connection = await data('/api/teams/team-local/mcp-servers', 'POST', { label: 'Disposable connection', slug: 'disposable', transport: 'stdio', command: 'false', args: [] });
    await data(`/api/teams/team-local/agents/${agent.id}`, 'PATCH', { skills: [skill.id], mcpServers: [connection.id] });
    for (const [tool, field, resource, collection] of [
      ['delete_skills', 'skillIds', skill, 'skills'], ['delete_mcp_servers', 'serverIds', connection, 'mcp-servers'],
    ]) {
      const proposal = await card(tool, { [field]: [resource.id] });
      assert.equal(JSON.parse(proposal.doc.content).action, tool); assert.ok(store.get(collection, resource.id));
      await data(`/api/documents/${proposal.doc.id}/decision`, 'POST', { decision: 'cancel' });
      assert.ok(store.get(collection, resource.id)); await chiefSay('Keep that resource.');
      const confirm = await card(tool, { [field]: [resource.id] });
      assert.deepEqual(await data(`/api/documents/${confirm.doc.id}/decision`, 'POST', { decision: 'confirm' }), { ok: true });
      assert.equal(store.get(collection, resource.id), undefined);
      assert.ok(!store.get('agents', agent.id)[collection === 'skills' ? 'skills' : 'mcpServers'].includes(resource.id));
      await chiefSay('Resource deleted.');
    }
    const provider = await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'disposable', label: 'Disposable provider', baseUrl: 'http://127.0.0.1:1/v1', api: 'openai-completions', models: [{ id: 'unused' }] });
    const providerCard = await card('delete_providers', { providerIds: [provider.id] });
    assert.ok(store.get('providers', provider.id));
    await data(`/api/documents/${providerCard.doc.id}/decision`, 'POST', { decision: 'confirm' });
    assert.equal(store.get('providers', provider.id), undefined); await chiefSay('Provider deleted.');
    const topic1 = (await data('/api/teams/team-local/chief/threads', 'POST')).thread;
    const topic2 = (await data('/api/teams/team-local/chief/threads', 'POST')).thread;
    store.put('messages', { id: 'topic-message', conversationId: topic1.id, content: 'owned', role: 'user', createdAt: Date.now() });
    store.put('documents', { id: 'topic-doc', buildId: topic1.id, teamId: 'team-local', kind: 'question' });
    const topicCard = await card('delete_topics', { topicIds: [topic1.id, topic2.id] });
    await data(`/api/teams/team-local/chief/threads/${topic2.id}`, 'DELETE');
    assert.deepEqual(await data(`/api/documents/${topicCard.doc.id}/decision`, 'POST', { decision: 'confirm' }), { ok: true, failed: [topic2.id] });
    assert.equal(store.get('threads', topic1.id), undefined); assert.equal(store.get('messages', 'topic-message'), undefined); assert.equal(store.get('documents', 'topic-doc'), undefined);
    assert.ok(store.get('threads', thread.id)); await chiefSay('Other topics deleted.');
    const self = await chiefSay(`card fixture: delete_topics ${JSON.stringify({ topicIds: [thread.id] })}`);
    assert.match(store.get('messages', self).content, /cannot delete itself/);
    store.put('skills', { id: 'foreign-skill', teamId: 'foreign-team', name: 'Private skill', files: [] });
    const foreign = await chiefSay('card fixture: delete_skills {"skillIds":["foreign-skill"]}');
    assert.match(store.get('messages', foreign).content, /No skills/); assert.ok(store.get('skills', 'foreign-skill'));
    assert.ok(teamStream.includes('chief_thread_delete'));

    // ── Input cards: secrets never enter messages, streams, logs or data files ──────────────
    const secret = `sk-fixture-${randomBytes(12).toString('hex')}`; const rotated = `rotated-${randomBytes(12).toString('hex')}`;
    const leak = await chiefSay(`card fixture: set_secret ${JSON.stringify({ name: 'STRIPE_KEY', value: 'pasted-into-chat' })}`);
    // pi's schema check or the server's own guard refuses it; either way no card and no stored value.
    assert.match((await data(`/api/conversations/${thread.id}/messages`)).messages.find(m => m.id === leak).content, /Tool answered: .*(Never pass a secret value|value)/s);
    assert.ok(!store.list('secrets').some(s => s.name === 'STRIPE_KEY'));
    assert.equal(store.list('documents').filter(d => d.kind === 'input').length, 0);
    await refused(`/api/documents/${del.doc.id}/input`, { decision: 'submit' }, 404, 'document_not_found');
    const setCard = await card('set_secret', { name: 'STRIPE_KEY', description: 'Billing key' });
    assert.deepEqual(JSON.parse(setCard.doc.content), { action: 'set_secret', mode: 'create', name: 'STRIPE_KEY', description: 'Billing key' });
    const input = `/api/documents/${setCard.doc.id}/input`;
    await refused(input, { decision: 'save' }, 400, 'invalid_decision');
    await refused(input, { decision: 'submit', description: 'Billing key' }, 400, 'invalid_value');
    await refused(input, { decision: 'submit', value: 'x'.repeat(64 * 1024 + 1) }, 400, 'invalid_value');
    assert.equal((await data(`/api/documents/${setCard.doc.id}`)).answeredAt, undefined, 'a refused submission leaves the card open');
    const saved = await data(input, 'POST', { decision: 'submit', value: secret, description: 'Billing key' });
    assert.equal(saved.name, 'STRIPE_KEY'); assert.equal(store.decrypt(store.get('secrets', saved.secretId).encryptedValue), secret);
    await refused(input, { decision: 'submit', value: secret }, 409, 'card_decided');
    await chiefSay('Added secret STRIPE_KEY.');
    const update = await card('set_secret', { name: 'STRIPE_KEY' }); assert.equal(JSON.parse(update.doc.content).mode, 'update');
    await data(`/api/documents/${update.doc.id}/input`, 'POST', { decision: 'submit', value: '', description: 'Rotated monthly' });
    assert.equal(store.decrypt(store.get('secrets', saved.secretId).encryptedValue), secret, 'a blank value keeps the stored one'); await chiefSay('Updated secret STRIPE_KEY.');
    const replace = await card('set_secret', { secretId: saved.secretId, name: 'IGNORED' });
    await data(`/api/documents/${replace.doc.id}/input`, 'POST', { decision: 'submit', value: rotated }); assert.equal(store.decrypt(store.get('secrets', saved.secretId).encryptedValue), rotated);
    await chiefSay('Updated secret STRIPE_KEY.');
    assert.match(text(seen.at(-1).messages.find(m => m.role === 'system').content), /set_secret puts a secure input card/);
    const delSecret = await card('delete_secrets', { secretIds: [saved.secretId] });
    assert.equal(JSON.parse(delSecret.doc.content).items[0].label, 'STRIPE_KEY');
    await data(`/api/documents/${delSecret.doc.id}/decision`, 'POST', { decision: 'confirm' }); assert.equal(store.get('secrets', saved.secretId), undefined);
    await chiefSay('Deleted secret "STRIPE_KEY".');
    const team = await card('update_team', { name: 'Renamed', charter: 'Ship small.' });
    await refused(`/api/documents/${team.doc.id}/input`, { decision: 'submit', name: ' ', charter: 'x' }, 400, 'invalid_name');
    await data(`/api/documents/${team.doc.id}/input`, 'POST', { decision: 'submit', name: 'Edited name', charter: 'Edited charter.' });
    assert.equal((await data('/api/teams/team-local')).name, 'Edited name'); assert.equal((await data('/api/teams/team-local/chief')).chief.charter, 'Edited charter.');
    await chiefSay('Saved on the card: Team name, Charter.');
    assert.match(text(seen.at(-1).messages.find(m => m.role === 'system').content), /## Team charter\nEdited charter\./, 'card changes reach the very next Chief turn');
    const cancelInput = await card('set_secret', { name: 'OTHER_KEY' });
    await data(`/api/documents/${cancelInput.doc.id}/input`, 'POST', { decision: 'cancel' }); assert.ok(!store.list('secrets').some(s => s.name === 'OTHER_KEY'));
    await chiefSay('Cancelled — secret OTHER_KEY was not changed.');
    // Restart keeps an unanswered card and its reference.
    const open = await card('set_secret', { name: 'LATER_KEY' });
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    assert.equal((await data(`/api/documents/${open.doc.id}`)).answeredAt, undefined);
    await data(`/api/documents/${open.doc.id}/input`, 'POST', { decision: 'submit', value: secret });
    assert.ok(teamStream.includes("STRIPE_KEY") && teamStream.includes(setCard.doc.id), "the team stream was captured");
    for (const value of [secret, rotated]) {
      for (const file of filesUnder(dataDir)) assert.ok(!readFileSync(file).includes(value), `secret value in ${file}`);
      assert.ok(!teamStream.includes(value), 'secret value on the team stream');
      assert.ok(!JSON.stringify(seen).includes(value), 'secret value in a model request');
      assert.ok(!JSON.stringify(store.list('messages')).includes(value) && !JSON.stringify(store.list('documents')).includes(value));
    }
    assert.ok(!JSON.stringify(await data('/api/teams/team-local/secrets')).includes('encryptedValue'));

    // Chief rewind: actual pi session truncation, not just hiding the transcript.
    const rewindTopic = (await data('/api/teams/team-local/chief/threads', 'POST')).thread;
    const rewindSteps = `/api/teams/team-local/chief/threads/${rewindTopic.id}/steps`;
    const rewindPath = `/api/conversations/${rewindTopic.id}/restore`;
    const chiefMessages = () => data(`/api/conversations/${rewindTopic.id}/messages`);
    const say = async (content, clientMessageId) => {
      const run = await data(rewindSteps, 'POST', { content, clientMessageId });
      await until(async () => !(await chiefMessages()).activeRun, 'rewind topic idle'); return run;
    };
    await say('Chief retained baseline', 'baseline');
    const discard = await say('Chief discarded branch', 'discard');
    await say('Chief discarded tail', 'tail');
    assert.ok((await chiefMessages()).restoreMessageIds.includes(`${rewindTopic.id}:discard`));
    await refused(rewindPath, { toMessageId: discard.runId }, 400, 'invalid_restore_point');
    await refused(rewindPath, { toMessageId: `${rewindTopic.id}:discard`, documentId: 'x' }, 400, 'invalid_restore_point');
    const effect = await data('/api/projects/project-local/todos', 'POST', { title: 'Chief effects remain', spec: '' });
    const rewind = await data(rewindPath, 'POST', { toMessageId: `${rewindTopic.id}:discard` });
    assert.deepEqual([rewind.historyEpoch, rewind.restored], [1, true]);
    assert.deepEqual((await chiefMessages()).messages.filter(m => m.role !== 'system').map(m => m.content), ['Chief retained baseline', 'Noted: Chief retained baseline']);
    assert.ok(store.get('todos', effect.id), 'rewind never undoes previously executed effects');
    await say('Chief history probe', 'probe');
    const chiefProbe = seen.filter(body => text(body.messages.findLast(m => m.role === 'user')?.content) === 'Chief history probe').at(-1);
    assert.match(JSON.stringify(chiefProbe.messages), /Chief retained baseline/);
    assert.doesNotMatch(JSON.stringify(chiefProbe.messages), /Chief discarded/);
    // Legacy histories (before session leaf metadata) rewind by pi timestamps.
    const baseline = store.list('messages').find(m => m.conversationId === rewindTopic.id && m.role === 'assistant');
    const { sessionLeafEntryId: _leaf, ...legacy } = baseline; store.put('messages', legacy);
    await data(rewindPath, 'POST', { toMessageId: `${rewindTopic.id}:probe` });
    await say('Chief legacy history probe', 'legacy');
    const legacyProbe = seen.filter(body => text(body.messages.findLast(m => m.role === 'user')?.content) === 'Chief legacy history probe').at(-1);
    assert.match(JSON.stringify(legacyProbe.messages), /Chief retained baseline/); assert.doesNotMatch(JSON.stringify(legacyProbe.messages), /Chief history probe/);
    // Startup lands an interrupted session rewind; another topic remains intact.
    const otherTopicMessages = (await data(`/api/conversations/${thread.id}/messages`)).messages.map(m => m.id);
    store.put('threads', { ...store.get('threads', rewindTopic.id), pendingRestore: { leaf: null, at: 1 } });
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    assert.equal(store.get('threads', rewindTopic.id).pendingRestore, null);
    assert.deepEqual((await data(`/api/conversations/${thread.id}/messages`)).messages.map(m => m.id), otherTopicMessages);
    // A missing session leaf blocks new model turns, instead of silently continuing discarded
    // context; startup/next-turn retries land the checkpoint once its file is repaired.
    store.put('threads', { ...store.get('threads', rewindTopic.id), pendingRestore: { leaf: 'missing-checkpoint', at: 2 } });
    await refused(rewindSteps, { content: 'Must not start with discarded context' }, 409, 'restore_pending');
    assert.ok(!(await chiefMessages()).messages.some(m => m.content === 'Must not start with discarded context'));
    assert.equal(store.get('threads', rewindTopic.id).restoreError, 'restore_session_missing');
    store.put('threads', { ...store.get('threads', rewindTopic.id), pendingRestore: { leaf: null, at: 3 } });
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    assert.equal(store.get('threads', rewindTopic.id).pendingRestore, null);
    // First turn can be rewound to empty; a fresh request sees no discarded context.
    await data(rewindPath, 'POST', { toMessageId: `${rewindTopic.id}:baseline` });
    assert.equal((await chiefMessages()).messages.length, 0);
    await say('Chief fresh start', 'fresh');
    const freshChief = seen.filter(body => text(body.messages.findLast(m => m.role === 'user')?.content) === 'Chief fresh start').at(-1);
    assert.equal(freshChief.messages.filter(m => m.role === 'user').length, 1);
    await data(rewindSteps, 'POST', { content: 'chief hold', clientMessageId: 'hold' });
    await until(async () => (await chiefMessages()).activeRun, 'hold before rewind');
    await refused(rewindPath, { toMessageId: `${rewindTopic.id}:fresh` }, 409, 'run_active');
    await data(rewindSteps, 'DELETE'); await until(async () => !(await chiefMessages()).activeRun, 'hold stopped');

    // ── Checkpoint rewind ────────────────────────────────────────────────────────────────────
    const make = async (title, spec, withPlan) => {
      const todo = await data('/api/projects/project-local/todos', 'POST', { title, spec });
      await data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
      const { buildIds: [id] } = await data('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan });
      return { todo, id, steps: `/api/builds/${id}/steps`, restore: `/api/conversations/${id}/restore` };
    };
    const settled = (b, phases = ['confirm', 'review', 'failed']) => until(async () => { const build = await data(`/api/builds/${b.id}`); const todo = await data(`/api/todos/${b.todo.id}`); return !build.runs.some(r => r.status === 'running') && phases.includes(todo.phase) && !(await data(`/api/conversations/${b.id}/messages`)).activeRun && build; }, 'build settled');
    const messages = async b => (await data(`/api/conversations/${b.id}/messages`)).messages;
    const turnRequests = needle => seen.filter(body => text(body.messages.findLast(m => m.role === 'user')?.content).includes(needle));
    // A second Build whose turn is running: rewinds refuse while it runs, and it is never touched.
    const other = await make('other build', 'slow build task', false);
    await until(async () => (await data(`/api/builds/${other.id}`)).runs.some(r => r.status === 'running') && seen.some(b => text(b.messages.at(-1)?.content).length && b.messages.some(m => m.role === 'tool')), 'slow turn running');
    await refused(other.restore, { toMessageId: `${other.id}:task` }, 409, 'run_active');
    await data(other.steps, 'DELETE'); const otherBuild = await settled(other, ['review']);
    const otherHead = git(['rev-parse', 'HEAD'], otherBuild.worktreePath); const otherFiles = readdirSync(otherBuild.worktreePath).sort();

    const a = await make('rewind fixture', 'Rewind this task.', true); await settled(a, ['confirm']);
    await data(a.steps, 'POST', { action: 'revision', side: 'plan', feedback: 'Refine the plan', clientMessageId: 'u1' }); const planned = await settled(a, ['confirm']);
    const [planV1, planV2] = store.list('documents').filter(d => d.buildId === a.id && d.kind === 'plan').sort((x, y) => x.version - y.version);
    await data(a.steps, 'POST', { action: 'confirm' }); await settled(a, ['review']);
    await data(a.steps, 'POST', { action: 'revision', side: 'implement', feedback: 'Change result please', clientMessageId: 'u2' }); const revised = await settled(a, ['review']);
    assert.equal(readFileSync(join(revised.worktreePath, 'result.txt'), 'utf8'), 'second\n');
    const changes = store.list('documents').filter(d => d.buildId === a.id && d.kind === 'changes').sort((x, y) => x.version - y.version);
    assert.equal(changes.length, 2);
    const changeVersions = (await data(`/api/documents/${changes[1].id}/versions`)).versions;
    assert.equal(changeVersions.find(v => v.id === changes[1].id).restoreMessageId, undefined, 'the newest version has no restore point yet');
    assert.equal(changeVersions.find(v => v.id === changes[0].id).restoreMessageId, `${a.id}:u2`);
    await refused(a.restore, { toMessageId: `${a.id}:task` }, 400, 'invalid_restore_point');
    await refused(a.restore, { toMessageId: 'nope' }, 400, 'invalid_restore_point');
    await refused(a.restore, { toMessageId: `${a.id}:u2`, documentId: planV1.id }, 409, 'run_view_outdated');
    assert.equal((await request(`/api/conversations/${thread.id}/restore`, 'POST', { toMessageId: 'x' })).status, 400);
    // Message rewind: drop the implement revision; code, history and the implement session go back.
    const r1 = await data(a.restore, 'POST', { toMessageId: `${a.id}:u2` });
    assert.deepEqual([r1.historyEpoch, r1.restored, r1.error], [1, true, undefined]);
    let build = await data(`/api/builds/${a.id}`);
    assert.equal((await data(`/api/todos/${a.todo.id}`)).phase, 'review'); assert.equal(build.changesDocId, changes[0].id); assert.equal(build.pendingRestore, null);
    assert.equal(build.headSha, changes[0].headSha); assert.equal(git(['rev-parse', 'HEAD'], build.worktreePath), changes[0].headSha); assert.equal(git(['status', '--porcelain'], build.worktreePath), '');
    assert.equal(readFileSync(join(build.worktreePath, 'result.txt'), 'utf8'), 'first\n');
    assert.ok(!(await messages(a)).some(m => m.content.includes('Change result please')));
    assert.equal(store.get('documents', changes[1].id), undefined); assert.equal(build.runs.length, 3); assert.equal(build.rewoundRuns.length, 1);
    await data(a.steps, 'POST', { action: 'revision', side: 'implement', feedback: 'Probe implement history', clientMessageId: 'u3' }); await settled(a, ['review']);
    const probe = turnRequests('Probe implement history').at(-1);
    assert.ok(!JSON.stringify(probe.messages).includes('Change result please'), 'the next turn does not see rewound messages');
    assert.ok(text(probe.messages.find(m => m.role === 'user').content).startsWith('Implement this user-confirmed plan'), 'the kept implement turn stays in the session');
    // Version rewind: back to plan v1; the implement session and code reset, the plan session keeps turn 1.
    const point = (await data(`/api/documents/${planV1.id}/versions`)).versions.find(v => v.id === planV1.id).restoreMessageId;
    assert.equal(point, `${a.id}:u1`);
    await data(a.restore, 'POST', { toMessageId: point, documentId: planV1.id });
    build = await data(`/api/builds/${a.id}`);
    assert.equal((await data(`/api/todos/${a.todo.id}`)).phase, 'confirm'); assert.equal(build.planDocId, planV1.id); assert.equal(build.changesDocId, null); assert.equal(build.diffHash, null); assert.equal(build.historyEpoch, 2);
    assert.equal(store.get('documents', planV2.id), undefined); assert.equal(readFileSync(join(build.worktreePath, 'README.md'), 'utf8'), '# Fixture\n'); assert.equal(existsSync(join(build.worktreePath, 'result.txt')), false);
    assert.deepEqual((await messages(a)).filter(m => m.role !== 'system').map(m => m.role), ['user', 'assistant']);
    await data(a.steps, 'POST', { action: 'revision', side: 'plan', feedback: 'Probe plan history', clientMessageId: 'u4' }); await settled(a, ['confirm']);
    const planProbe = turnRequests('Probe plan history').at(-1);
    assert.ok(!JSON.stringify(planProbe.messages).includes('Refine the plan')); assert.ok(JSON.stringify(planProbe.messages).includes('Rewind this task.'));
    await data(a.steps, 'POST', { action: 'confirm' }); await settled(a, ['review']);
    const fresh = seen.filter(body => text(body.messages.findLast(m => m.role === 'user')?.content).startsWith('Implement this user-confirmed plan')).at(-1);
    assert.equal(fresh.messages.filter(m => m.role === 'user').length, 1, 'the rewound implement session starts empty');
    // Neither the bound repository nor the other Build moved.
    assert.equal(git(['rev-parse', 'HEAD']), initial); assert.equal(git(['status', '--porcelain']), ''); assert.equal(git(['branch', '--show-current']), 'main'); assert.equal(existsSync(join(repo, 'result.txt')), false);
    assert.equal(git(['rev-parse', 'HEAD'], otherBuild.worktreePath), otherHead); assert.deepEqual(readdirSync(otherBuild.worktreePath).sort(), otherFiles);

    // Restart: the rewound history stays; a rewind cut off before its restore step lands on startup.
    build = await data(`/api/builds/${a.id}`); const epoch = build.historyEpoch; const tail = (await messages(a)).map(m => m.id);
    writeFileSync(join(build.worktreePath, 'stray.txt'), 'left by a crash\n');
    store.put('builds', { ...store.get('builds', a.id), pendingRestore: { commitSha: build.headSha, sessions: {}, at: 1 } });
    await closeStreams(); closeStore(); store = initializeStore(dataDir); await enrollTestMachine(base); await recoverWorkspaceDiffs();
    assert.equal(existsSync(join(build.worktreePath, 'stray.txt')), false); assert.equal(store.get('builds', a.id).pendingRestore, null);
    assert.equal((await data(`/api/builds/${a.id}`)).historyEpoch, epoch); assert.deepEqual((await messages(a)).map(m => m.id), tail);
    // A restore step that keeps failing blocks turns twice, then is given up with restore_failed.
    store.put('builds', { ...store.get('builds', a.id), pendingRestore: { commitSha: '0'.repeat(40), sessions: {}, at: 2 } });
    const retry = { action: 'revision', side: 'implement', feedback: 'After a failed rewind' };
    await refused(a.steps, { ...retry, clientMessageId: 'f1' }, 409, 'restore_pending'); await refused(a.steps, { ...retry, clientMessageId: 'f2' }, 409, 'restore_pending');
    await data(a.steps, 'POST', { ...retry, clientMessageId: 'f3' }); await settled(a, ['review']);
    assert.ok((await messages(a)).some(m => m.role === 'system' && JSON.parse(m.content).kind === 'restore_failed'));
    await data(`/api/todos/${a.todo.id}/complete`, 'POST');
    await refused(a.restore, { toMessageId: `${a.id}:u4` }, 409, 'restore_task_completed');
  } finally {
    streamAbort.abort(); await closeStreams(); api.closeAllConnections(); model.closeAllConnections(); await new Promise(ok => api.close(ok)); await new Promise(ok => model.close(ok)); closeStore(); rmSync(dir, { recursive: true, force: true });
  }
});
