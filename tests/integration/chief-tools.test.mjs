import { enrollTestMachine } from './setup-fixture.mjs';
// The chief's team tools end to end: a real chief turn (forked executor, pi) on a deterministic
// local OpenAI-compatible endpoint that answers with scripted tool calls. Each call travels over
// the executor IPC to the server's dispatcher and acts through the same route functions as the UI;
// build turns run on the task fixture model (task-model.mjs) in a temporary Git repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { modelServer } from './task-model.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
process.env.TASKHIVE_EXECUTOR_ENTRY = join(root, 'out/executor/index.js');
const { handleApi, closeStreams, startChiefFollowups } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const delay = ms => new Promise(done => setTimeout(done, ms));
const text = content => (typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join(''));

// Test-only chief model. The last user message names a script; step n of the turn (n = tool
// results so far) emits that step's tool calls, and once the script is spent the reply quotes the
// tool results, so their chip markers land in the persisted message.
function chiefModel(seen, scripts) {
  return createServer((req, res) => {
    let raw = ''; req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw); seen.push(body);
      const lastUser = body.messages.findLastIndex(message => message.role === 'user');
      const prompt = text(body.messages[lastUser].content);
      const results = body.messages.slice(lastUser + 1).filter(message => message.role === 'tool').map(message => text(message.content));
      const script = Object.entries(scripts).find(([key]) => prompt.includes(key))?.[1] ?? [];
      const calls = script[results.length]?.(results);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'chief', object: 'chat.completion.chunk', created: 1, model: 'chief-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      frame({ role: 'assistant' });
      if (calls) {
        calls.forEach(([name, args], index) => frame({ tool_calls: [{ index, id: `call-${results.length}-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }));
        frame({}, 'tool_calls');
      } else {
        frame({ content: results.length ? results.join('\n\n') : 'No tools needed.' }); frame({}, 'stop');
      }
      res.end('data: [DONE]\n\n');
    });
  });
}

test('chief team tools: read, create, run, confirm, cancel, complete, refuse, team scope', { timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-chief-tools-'));
  const repo = join(directory, 'repo'); mkdirSync(repo);
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git(['init', '-q', '-b', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n');
  git(['add', 'README.md']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-q', '-m', 'initial']);
  initializeStore(join(directory, 'data'));
  const ids = {};
  const scripts = {
    'list projects': [() => [['projects', {}]]],
    'capture the fixture': [() => [['create_todo', { projectId: 'project-local', title: 'Chief fixture task', spec: '> Create result.txt and verify it.\n\nOpen questions: none.' }]], () => [['create_todo', { projectId: 'project-local', title: 'Chief fixture task', spec: '> Create result.txt and verify it.\n\nOpen questions: none.' }]]],
    'run it with a plan': [() => [['run_builds', { items: [{ todoId: ids.todo, agentId: '@builder', withPlan: true, reason: 'the user asked' }] }]]],
    'approve the plan': [() => [['confirm_builds', { todoIds: [ids.todo] }]]],
    'review task now': [() => [['run_review', { todoId: ids.todo, agentId: '@builder', note: 'Check the implementation' }]]],
    'finish it': [() => [['conversation', { todoId: ids.todo }]], () => [['complete_todos', { todoIds: [ids.todo] }]]],
    'run with a checklist': [() => [['run_builds', { items: [{ todoId: ids.slow, agentId: 'Builder', withChecklist: true }] }]]],
    'start the slow one': [() => [['run_builds', { items: [{ todoId: ids.slow, agentId: 'Builder', withPlan: true }] }]]],
    'stop the slow one': [() => [['cancel_builds', { todoIds: [ids.slow] }]]],
    // The first id is passed as a chip marker; its text then lands in the reply as a marker too.
    'touch the other team': [() => [['todos', { id: `[#1](todo:${ids.other})` }], ['close_todos', { todoIds: [ids.other] }], ['update_todo', { id: ids.other, title: 'hijacked' }], ['todos', {}]]],
  };
  const chiefSeen = []; const chief = chiefModel(chiefSeen, scripts);
  const taskSeen = []; const task = modelServer(taskSeen);
  const api = createServer((req, res) => { void handleApi(req, res); });
  const listening = new AbortController();
  try {
    const chiefPort = await listen(chief); const taskPort = await listen(task);
    const base = `http://127.0.0.1:${await listen(api)}`;
    // This suite drives Chief turns itself; timed auto-wakes are covered in followups.test.
    startChiefFollowups({ timers: false });
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: response.status, data: await response.json() }; };
    const data = async (path, method, body) => { const result = await request(path, method, body); assert.ok(result.status < 300, `${method ?? 'GET'} ${path} ${JSON.stringify(result)}`); return result.data; };
    const waitPhase = async (todoId, phase) => { let todo; for (let i = 0; i < 400; i++) { todo = await data(`/api/todos/${todoId}`); if (todo.phase === phase) return todo; await delay(50); } assert.fail(`Expected ${phase}: ${JSON.stringify(todo)}`); };
    const events = [];
    // Stream delivery is asynchronous to the HTTP replies; wait for an event rather than racing it.
    const sawEvent = async (match, what) => { for (let i = 0; i < 100 && !events.some(match); i++) await delay(20); assert.ok(events.some(match), what); };
    void fetch(`${base}/api/teams/team-local/stream`, { signal: listening.signal }).then(async response => {
      const decoder = new TextDecoder(); let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        for (let at; (at = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(at + 2)) if (buffer.startsWith('data: ')) events.push(JSON.parse(buffer.slice(6, at)));
      }
    }).catch(() => {});

    for (const [providerId, port, model] of [['chiefvendor', chiefPort, 'chief-model'], ['task', taskPort, 'task-model']]) {
      await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId, label: providerId, baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'sk-local-test', models: [{ id: model, name: model }] });
    }
    const chiefAgent = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Chief agent', provider: 'chiefvendor', modelId: 'chief-model' });
    const builder = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Builder', provider: 'task', modelId: 'task-model' });
    await data('/api/teams/team-local/chief', 'PATCH', { agent: { agentId: chiefAgent.id, thinkingLevel: null } });
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    // Another team with its own project and todo: the chief of team-local must not reach it.
    const otherTeam = await data('/api/teams', 'POST', { name: 'Other team' });
    const otherProject = await data('/api/projects', 'POST', { teamId: otherTeam.id, name: 'Other project' });
    ids.other = (await data(`/api/projects/${otherProject.id}/todos`, 'POST', { title: 'Other team todo' })).id;

    const thread = (await data('/api/teams/team-local/chief/threads', 'POST')).thread;
    // One chief turn; resolves to the persisted assistant message and the tool results it read.
    const turn = async content => {
      const from = chiefSeen.length;
      const { runId } = await data(`/api/teams/team-local/chief/threads/${thread.id}/steps`, 'POST', { content });
      for (let i = 0; i < 400; i++) {
        const list = await data(`/api/conversations/${thread.id}/messages`);
        const reply = list.messages.find(message => message.id === runId);
        if (reply && !list.activeRun) {
          assert.ok(!reply.isError, JSON.stringify(reply));
          const results = chiefSeen.slice(from).flatMap(body => body.messages.slice(body.messages.findLastIndex(m => m.role === 'user') + 1).filter(m => m.role === 'tool').map(m => text(m.content)));
          return { reply, list, results: [...new Set(results)] };
        }
        await delay(50);
      }
      assert.fail(`chief turn did not finish: ${content}`);
    };

    // ── Read: the tools reach pi with the original names, and the result names the project as a chip ──
    const listed = await turn('Please list projects');
    const toolNames = chiefSeen[0].tools.map(tool => tool.function.name);
    for (const name of ['projects', 'todos', 'conversation', 'create_todo', 'update_todo', 'run_builds', 'confirm_builds', 'run_review', 'cancel_builds', 'complete_todos', 'close_todos', 'reopen_todos']) assert.ok(toolNames.includes(name), name);
    assert.ok(!toolNames.includes('bash') && !toolNames.includes('read'), 'the chief has no coding tools');
    assert.match(listed.results[0], /\[TaskHive\]\(project:project-local\) — projectId: project-local; repository: local Git /);
    assert.ok(!listed.results[0].includes('Other project'));
    assert.ok(listed.list.chips.projects['project-local'], 'project chip resolved');

    // ── Create: persisted, on the team stream, chief provenance; an identical retry dedupes ──
    const created = await turn('Please capture the fixture as a todo');
    assert.match(created.results[0], /^Created \[#\d+\]\(todo:todo-[\w-]+\) "Chief fixture task"/);
    assert.match(created.results[1], /^Already created /);
    ids.todo = /\(todo:(todo-[\w-]+)\)/.exec(created.results[0])[1];
    const todo = await data(`/api/todos/${ids.todo}`);
    assert.equal(todo.phase, 'todo'); assert.equal(todo.createdBy, chiefAgent.id); assert.equal(todo.ownerId, 'local-user'); assert.equal(todo.sourceBuildId, 'team-local');
    assert.equal((await data('/api/projects/project-local/todos')).filter(row => row.title === 'Chief fixture task').length, 1);
    assert.ok((await data(`/api/teams/team-local/chief/threads/${thread.id}/watches`)).todos.some(watch => watch.todoId === ids.todo), 'Chief-created tasks are watched in their originating topic');
    await sawEvent(event => event.type === 'todo' && event.doc.id === ids.todo && event.doc.phase === 'todo', 'todo event on the team stream');
    assert.equal(created.list.chips.todos[ids.todo]?.projectName, 'TaskHive', 'todo chip resolved with projectName');
    assert.ok(created.reply.content.includes(`(todo:${ids.todo})`));

    // ── Run: the original builds trigger, started by the chief, agent named by @name ──
    const ran = await turn('Now run it with a plan');
    assert.match(ran.results[0], /^Started 1 of 1\.\n- \[#\d+\]\(todo:[\w-]+\): started build build-[\w-]+, planning first/);
    const running = await data(`/api/todos/${ids.todo}`);
    const build = await data(`/api/builds/${running.latestBuildId}`);
    assert.equal(build.triggerSource, 'chief'); assert.equal(build.withPlan, true);
    assert.equal(running.assignment.build.agentId, builder.id);
    await waitPhase(ids.todo, 'confirm');
    const taskMessage = (await data(`/api/conversations/${build.id}/messages`)).messages.find(row => row.id === `${build.id}:task`);
    assert.equal(taskMessage.triggerBy, 'chief');
    await sawEvent(event => event.type === 'build' && event.doc.id === build.id && event.doc.triggerSource === 'chief', 'chief build on the team stream');

    // ── Confirm: implementation starts on the chief's word, noted as on behalf of the user ──
    const confirmed = await turn('Looks good, approve the plan');
    assert.match(confirmed.results[0], /plan confirmed; implementation started/);
    await waitPhase(ids.todo, 'review');
    const notice = (await data(`/api/conversations/${build.id}/messages`)).messages.find(row => row.role === 'system' && JSON.parse(row.content).kind === 'plan_confirmed');
    assert.deepEqual(JSON.parse(notice.content), { kind: 'plan_confirmed', name: 'Local User', actorId: 'local-user', agent: 'Chief agent', agentId: chiefAgent.id });
    assert.equal(notice.triggerBy, 'chief');
    const reviewed = await turn('review task now');
    assert.match(reviewed.results[0], /independent review started/);
    for (let i = 0; i < 200; i++) { const b = await data(`/api/builds/${build.id}`); if ((await data(`/api/todos/${ids.todo}`)).phase === 'review' && b.runs.some(run => run.phase === 'implement_review' && run.status === 'succeeded') && b.runs.at(-1).phase === 'implement_revision') break; await delay(25); }
    await waitPhase(ids.todo, 'review');
    const reviewedBuild = await data(`/api/builds/${build.id}`);
    assert.ok(reviewedBuild.runs.some(run => run.phase === 'implement_review' && run.status === 'succeeded'));
    assert.equal(reviewedBuild.runs.at(-1).phase, 'implement_revision');
    assert.equal(reviewedBuild.runs.at(-1).status, 'succeeded');
    const reviewMessages = (await data(`/api/conversations/${build.id}/messages`)).messages;
    const invitation = reviewMessages.find(row => row.role === 'system' && JSON.parse(row.content).kind === 'review_requested');
    assert.equal(JSON.parse(invitation.content).byAgent, true);
    // The conversation tool reads the build back before the chief completes it.
    const completed = await turn('Great, finish it');
    assert.match(completed.results[0], /^Latest build build-[\w-]+ of \[#\d+\]\(todo:[\w-]+\) "Chief fixture task" — phase review; plan first; started by chief/);
    assert.match(completed.results[0], /\nPlan: \[plan\]\(doc:doc-[\w-]+\) v1\n/);
    assert.match(completed.results[0], /\n1\. plan succeeded .*\n2\. implement succeeded/);
    assert.match(completed.results[0], /\[notice\] plan_confirmed by Local User via Chief agent/);
    assert.match(completed.results[1], /: done$/);
    assert.equal((await data(`/api/todos/${ids.todo}`)).phase, 'done');

    // ── Refuse honestly: an unavailable option starts nothing ──
    ids.slow = (await data('/api/projects/project-local/todos', 'POST', { title: 'slow task', spec: 'Take a while.' })).id;
    const buildsBefore = (await data('/api/teams/team-local/progress')).builds.length;
    const refused = await turn('Please run with a checklist');
    assert.match(refused.results[0], /^NOTHING STARTED\.\n.*not started — verification checklists \(withChecklist\) are not available in this local build/);
    assert.equal((await data('/api/teams/team-local/progress')).builds.length, buildsBefore);
    assert.equal((await data(`/api/todos/${ids.slow}`)).phase, 'todo');

    // ── Cancel: the chief stops a running plan turn; the canceller is the chief's agent ──
    await turn('Please start the slow one');
    await waitPhase(ids.slow, 'planning');
    const slowBuild = (await data(`/api/todos/${ids.slow}`)).latestBuildId;
    for (let i = 0; i < 200 && !(await data(`/api/conversations/${slowBuild}/messages`)).activeRun?.text; i++) await delay(50);
    const stopped = await turn('Please stop the slow one');
    assert.match(stopped.results[0], /stopping its plan turn; it rests at confirm/);
    await waitPhase(ids.slow, 'confirm');
    const cancelledTurn = (await data(`/api/builds/${slowBuild}`)).runs.at(-1);
    assert.equal(cancelledTurn.status, 'cancelled');
    assert.deepEqual(cancelledTurn.cancelledBy, { id: chiefAgent.id, name: 'Chief agent', agent: true });

    // ── Team scope: another team's todo reads as missing and nothing about it changes ──
    const scoped = await turn('Please touch the other team');
    assert.equal(scoped.results.length, 4);
    assert.equal(scoped.results[0], `No todo [#1](todo:${ids.other}) in this team.`);
    assert.match(scoped.results[1], /not done — No todo .* in this team\./);
    assert.match(scoped.results[2], /^No todo .* in this team\./);
    assert.ok(!scoped.results[3].includes('Other team todo'));
    const other = await data(`/api/todos/${ids.other}`);
    assert.equal(other.phase, 'todo'); assert.equal(other.title, 'Other team todo');
    // Chips resolve only within the conversation's team, even for a marker typed into the reply.
    assert.ok(!(ids.other in scoped.list.chips.todos));
    assert.ok(ids.todo in scoped.list.chips.todos);
  } finally {
    listening.abort();
    await closeStreams();
    for (const server of [api, chief, task]) { server.closeAllConnections(); await new Promise(done => server.close(done)); }
    closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
