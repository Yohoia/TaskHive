import { enrollTestMachine } from './setup-fixture.mjs';
// Schedules (定时) end to end with an injected clock: the original's /api/schedules shapes and
// errors, next runs in the owner's timezone (DST included), the sweep firing a direct build through
// the original builds trigger (triggerSource 'schedule'), takeover of an unfinished build, the skip
// outcomes, restart catch-up (one firing, re-anchored) and the Chief's schedule tools. No real
// timers: each cycle is one sweepSchedules() call at a chosen instant. Models are local fixtures.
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
const { handleApi, closeStreams, startSchedules, sweepSchedules } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const delay = ms => new Promise(done => setTimeout(done, ms));
const text = content => (typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join(''));
const SH = 'Asia/Shanghai'; const NY = 'America/New_York';

// Test-only chief model: the last user message names a script; step n emits that step's tool
// calls, then the reply quotes the tool results (the chief-tools.test.mjs fixture, trimmed).
function chiefModel(seen, scripts) {
  return createServer((req, res) => {
    let raw = ''; req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw); seen.push(body);
      const lastUser = body.messages.findLastIndex(message => message.role === 'user');
      const prompt = text(body.messages[lastUser].content);
      const results = body.messages.slice(lastUser + 1).filter(message => message.role === 'tool').map(message => text(message.content));
      const calls = (Object.entries(scripts).find(([key]) => prompt.includes(key))?.[1] ?? [])[results.length]?.(results);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'chief', object: 'chat.completion.chunk', created: 1, model: 'chief-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      frame({ role: 'assistant' });
      if (calls) { calls.forEach(([name, args], index) => frame({ tool_calls: [{ index, id: `call-${results.length}-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] })); frame({}, 'tool_calls'); }
      else { frame({ content: results.join('\n\n') || 'No tools needed.' }); frame({}, 'stop'); }
      res.end('data: [DONE]\n\n');
    });
  });
}

test('schedules: CRUD and validation, tz/DST next runs, firing, takeover, skips, restart catch-up, chief tools', { timeout: 120000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-schedules-'));
  const repo = join(directory, 'repo'); mkdirSync(repo);
  const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git(['init', '-q', '-b', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n');
  git(['add', 'README.md']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-q', '-m', 'initial']);
  const dataDir = join(directory, 'data'); let store = initializeStore(dataDir);
  let now = Date.UTC(2026, 10, 2, 0, 0); // 2026-11-02 08:00 Shanghai, a Monday
  const clock = () => now;
  startSchedules({ now: clock, timers: false });
  const ids = {};
  const scripts = {
    'schedule it daily': [() => [['schedule_todo', { todoId: ids.chiefTodo, kind: 'daily', hour: 8, minute: 0, tz: SH }]]],
    'make it weekly': [() => [['schedules', { todoId: ids.chiefTodo }]], results => [['schedule_todo', { todoId: ids.chiefTodo, scheduleId: /rule (schedule-[\w-]+)/.exec(results[0])[1], kind: 'weekly', weekday: 5, hour: 18, minute: 30, agentId: 'Builder' }]]],
    'publish it tonight': [() => [['schedule_todo', { todoId: ids.chiefTodo, kind: 'once', at: '2026-11-02T20:00', tz: SH }], ['schedule_todo', { todoId: ids.chiefTodo, kind: 'once', at: '2026-11-05T20:00', tz: SH }]]],
    'not mine': [() => [['schedule_todo', { todoId: ids.foreign, kind: 'daily', hour: 9, minute: 0, tz: SH }]]],
    'stop scheduling it': [() => [['unschedule_todo', { todoId: ids.chiefTodo }]]],
  };
  const chiefSeen = []; const chief = chiefModel(chiefSeen, scripts);
  const seen = []; const model = modelServer(seen);
  const api = createServer((req, res) => { void handleApi(req, res); });
  const listening = new AbortController();
  try {
    const chiefPort = await listen(chief); const modelPort = await listen(model);
    const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: response.status, data: await response.json() }; };
    const data = async (path, method, body) => { const result = await request(path, method, body); assert.ok(result.status < 300, `${method ?? 'GET'} ${path} ${JSON.stringify(result)}`); return result.data; };
    const refused = async (path, method, body, status, error) => { const result = await request(path, method, body); assert.equal(result.status, status, `${path} ${JSON.stringify(result)}`); assert.equal(result.data.error, error); };
    const waitPhase = async (todoId, phase) => { let todo; for (let i = 0; i < 400; i++) { todo = await data(`/api/todos/${todoId}`); if (todo.phase === phase) return todo; await delay(50); } assert.fail(`Expected ${phase}: ${JSON.stringify(todo)}`); };
    const waitFor = async (check, what) => { for (let i = 0; i < 400; i++) { const value = await check(); if (value) return value; await delay(50); } assert.fail(what); };
    const list = () => data('/api/schedules?team=team-local');
    const rule = async id => (await list()).find(row => row.id === id);
    const sweepAt = async at => { now = at; await sweepSchedules(); };
    const events = [];
    void fetch(`${base}/api/teams/team-local/stream`, { signal: listening.signal }).then(async response => {
      const decoder = new TextDecoder(); let buffer = '';
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        for (let at; (at = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(at + 2)) if (buffer.startsWith('data: ')) events.push(JSON.parse(buffer.slice(6, at)));
      }
    }).catch(() => {});
    const sawEvent = async (match, what) => { for (let i = 0; i < 100 && !events.some(match); i++) await delay(20); assert.ok(events.some(match), what); };

    for (const [providerId, port, modelId] of [['chiefvendor', chiefPort, 'chief-model'], ['fixture', modelPort, 'task-model']]) {
      await data('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId, label: providerId, baseUrl: `http://127.0.0.1:${port}/v1`, api: 'openai-completions', apiKey: 'test-key', models: [{ id: modelId }] });
    }
    const builder = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Builder', provider: 'fixture', modelId: 'task-model' });
    const chiefAgent = await data('/api/teams/team-local/agents', 'POST', { displayName: 'Chief agent', provider: 'chiefvendor', modelId: 'chief-model' });
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    const createTodo = (title, spec = 'Create result.txt and verify it.') => data('/api/projects/project-local/todos', 'POST', { title, spec });
    const assign = todo => data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: builder.id } } });
    const otherTeam = await data('/api/teams', 'POST', { name: 'Other team' });
    const otherAgent = await data(`/api/teams/${otherTeam.id}/agents`, 'POST', { displayName: 'Stranger', provider: 'fixture', modelId: 'task-model' });

    // ── Validation: the original's error codes (apiErrors: schedule_limit, time_past, agent_not_in_team) ──
    const a = await createTodo('Scheduled fixture task'); await assign(a);
    const daily = { todoId: a.id, kind: 'daily', hour: 9, minute: 30, tz: SH, machineId: null, agent: null };
    await refused('/api/schedules', 'POST', { todoId: a.id }, 400, 'invalid_kind');
    await refused('/api/schedules', 'POST', { ...daily, tz: 'Mars/Olympus' }, 400, 'invalid_timezone');
    await refused('/api/schedules', 'POST', { ...daily, minute: 60 }, 400, 'invalid_minute');
    await refused('/api/schedules', 'POST', { ...daily, hour: undefined }, 400, 'invalid_hour');
    await refused('/api/schedules', 'POST', { ...daily, kind: 'weekly' }, 400, 'invalid_weekday');
    await refused('/api/schedules', 'POST', { todoId: a.id, kind: 'once', at: now - 1, tz: SH }, 400, 'time_past');
    await refused('/api/schedules', 'POST', { ...daily, agent: { agentId: otherAgent.id } }, 400, 'agent_not_in_team');
    await refused('/api/schedules', 'POST', { ...daily, machineId: 'machine-missing' }, 404, 'machine_not_found');
    await refused('/api/schedules', 'POST', { ...daily, todoId: 'todo-missing' }, 404, 'todo_not_found');
    // Only the todo's current owner manages its rules.
    const foreign = await createTodo('Someone else\'s task'); ids.foreign = foreign.id;
    store.put('todos', { ...store.get('todos', foreign.id), ownerId: 'user-other' });
    await refused('/api/schedules', 'POST', { ...daily, todoId: foreign.id }, 403, 'not_owner');
    assert.equal(store.list('schedules').length, 0, 'nothing saved by a refused request');

    // ── Create / list / edit: next run in the owner's wall clock ──
    const created = await data('/api/schedules', 'POST', daily);
    assert.equal(created.nextRunAt, Date.UTC(2026, 10, 2, 1, 30), 'today 09:30 Shanghai');
    for (const [key, value] of Object.entries({ teamId: 'team-local', projectId: 'project-local', todoId: a.id, kind: 'daily', hour: 9, minute: 30, tz: SH, machineId: null, agent: null, createdBy: 'local-user', createdAt: now })) assert.deepEqual(created[key], value, key);
    assert.ok(!('lastFiredAt' in created) && !('lastOutcome' in created) && !('at' in created) && !('weekday' in created));
    assert.deepEqual(created.todo, { id: a.id, seqNum: a.seqNum, title: a.title, phase: 'todo', ownerId: 'local-user', projectName: 'TaskHive' });
    assert.deepEqual((await list()).map(row => row.id), [created.id]);
    await sawEvent(event => event.type === 'schedule' && event.doc.id === created.id, 'schedule event');
    // A PATCH with kind replaces the preset; machine/agent/tz come from the body as the dialog sends them.
    let edited = await data(`/api/schedules/${created.id}`, 'PATCH', { kind: 'weekly', weekday: 5, hour: 18, minute: 0, tz: SH, machineId: null, agent: { agentId: builder.id, thinkingLevel: 'high' } });
    assert.equal(edited.nextRunAt, Date.UTC(2026, 10, 6, 10, 0), 'Friday 18:00 Shanghai');
    assert.deepEqual(edited.agent, { agentId: builder.id, thinkingLevel: 'high' });
    edited = await data(`/api/schedules/${created.id}`, 'PATCH', { kind: 'hourly', minute: 5, tz: SH });
    assert.equal(edited.nextRunAt, Date.UTC(2026, 10, 2, 0, 5));
    assert.ok(!('hour' in edited) && !('weekday' in edited), 'fields of the old kind are dropped');
    assert.deepEqual(edited.agent, { agentId: builder.id, thinkingLevel: 'high' }, 'an omitted agent is kept');
    assert.equal(edited.createdAt, created.createdAt); assert.ok(edited.v > created.v);
    await refused(`/api/schedules/${created.id}`, 'PATCH', { kind: 'once', at: now - 1, tz: SH }, 400, 'time_past');
    await refused('/api/schedules/schedule-missing', 'PATCH', { kind: 'hourly', minute: 1, tz: SH }, 404, 'schedule_not_found');
    // The team cap (llms-full.txt: at most 10 rules).
    const extra = [];
    for (let i = 0; i < 9; i++) extra.push((await data('/api/schedules', 'POST', { ...daily, minute: i })).id);
    await refused('/api/schedules', 'POST', daily, 409, 'schedule_limit');
    for (const id of extra) await data(`/api/schedules/${id}`, 'DELETE');
    await sawEvent(event => event.type === 'schedule_delete' && event.scheduleId === extra[0] && event.todoId === a.id, 'schedule_delete event');
    assert.deepEqual((await list()).map(row => row.id), [created.id]);
    // Another member's rule: only its owner edits or removes it.
    const foreignRule = store.put('schedules', { ...store.get('schedules', created.id), id: 'schedule-foreign', todoId: foreign.id });
    await refused(`/api/schedules/${foreignRule.id}`, 'PATCH', { kind: 'hourly', minute: 1, tz: SH }, 403, 'not_owner');
    await refused(`/api/schedules/${foreignRule.id}`, 'DELETE', undefined, 403, 'not_owner');
    store.delete('schedules', foreignRule.id);

    // ── DST: 09:00 stays 09:00 New York time; a skipped wall time shifts forward; a repeated hour runs twice ──
    // The todo has no agent, so every cycle here is a skipped_no_agent claim and starts nothing.
    const c = await createTodo('Unassigned task');
    now = Date.UTC(2026, 2, 7, 14, 30); // Sat 2026-03-07 09:30 EST; clocks spring forward Sun 02:00
    const nyDaily = await data('/api/schedules', 'POST', { todoId: c.id, kind: 'daily', hour: 9, minute: 0, tz: NY });
    assert.equal(nyDaily.nextRunAt, Date.UTC(2026, 2, 8, 13, 0), 'Sun 09:00 EDT');
    const gap = await data('/api/schedules', 'POST', { todoId: c.id, kind: 'weekly', weekday: 0, hour: 2, minute: 30, tz: NY });
    assert.equal(gap.nextRunAt, Date.UTC(2026, 2, 8, 7, 30), '02:30 does not exist that night: 03:30 EDT');
    // Missed for hours, the gap rule fires once and re-anchors past now; no burst of catch-up runs.
    await sweepAt(Date.UTC(2026, 2, 8, 13, 0));
    const [afterDaily, afterGap] = [await rule(nyDaily.id), await rule(gap.id)];
    assert.equal(afterDaily.lastOutcome, 'skipped_no_agent'); assert.equal(afterDaily.lastFiredAt, now);
    assert.equal(afterDaily.nextRunAt, Date.UTC(2026, 2, 9, 13, 0));
    assert.equal(afterGap.lastOutcome, 'skipped_no_agent'); assert.equal(afterGap.v, gap.v + 2, 'one claim, one outcome');
    assert.equal(afterGap.nextRunAt, Date.UTC(2026, 2, 15, 6, 30), 'next Sunday 02:30 EDT');
    assert.equal((await data(`/api/todos/${c.id}`)).phase, 'todo');
    await data(`/api/schedules/${nyDaily.id}`, 'DELETE'); await data(`/api/schedules/${gap.id}`, 'DELETE');
    now = Date.UTC(2026, 10, 1, 5, 0); // 2026-11-01 01:00 EDT; at 02:00 the clock falls back to 01:00 EST
    const repeated = await data('/api/schedules', 'POST', { todoId: c.id, kind: 'hourly', minute: 30, tz: NY });
    assert.equal(repeated.nextRunAt, Date.UTC(2026, 10, 1, 5, 30), '01:30 EDT');
    await sweepAt(Date.UTC(2026, 10, 1, 5, 30));
    assert.equal((await rule(repeated.id)).nextRunAt, Date.UTC(2026, 10, 1, 6, 30), 'the repeated 01:30 EST');
    await data(`/api/schedules/${repeated.id}`, 'DELETE');

    // ── Firing: a fresh direct build through the builds trigger, triggerSource 'schedule', stops at review ──
    await sweepAt(Date.UTC(2026, 10, 2, 0, 5));
    const fired = await rule(created.id);
    assert.equal(fired.lastOutcome, 'started'); assert.equal(fired.lastFiredAt, now);
    assert.equal(fired.nextRunAt, Date.UTC(2026, 10, 2, 1, 5), 're-anchored to the next hour');
    const firedTodo = await waitPhase(a.id, 'review');
    const build = await data(`/api/builds/${firedTodo.latestBuildId}`);
    assert.equal(build.triggerSource, 'schedule'); assert.equal(build.withPlan, false); assert.equal(build.prevPhase, 'todo'); assert.equal(build.pinnedMachineId, null);
    assert.ok(build.changesDocId, 'changes wait for the owner at review'); assert.equal(build.merged, false);
    assert.deepEqual(firedTodo.assignment.build, { agentId: builder.id, thinkingLevel: 'high' }, 'the rule\'s agent runs the build');
    const taskMessage = (await data(`/api/conversations/${build.id}/messages`)).messages.find(row => row.id === `${build.id}:task`);
    assert.equal(taskMessage.triggerBy, 'schedule');
    await sawEvent(event => event.type === 'build' && event.doc.id === build.id && event.doc.triggerSource === 'schedule', 'schedule build on the team stream');
    await sawEvent(event => event.type === 'schedule' && event.doc.id === created.id && event.doc.lastOutcome === 'started', 'outcome event');
    await data(`/api/schedules/${created.id}`, 'DELETE');

    // ── Takeover: a due cycle cancels the unfinished build and starts fresh (index.ts:1432) ──
    const b = await createTodo('slow build task', 'Keep working.'); await assign(b);
    const slow = await data('/api/schedules', 'POST', { todoId: b.id, kind: 'hourly', minute: 5, tz: SH });
    await sweepAt(Date.UTC(2026, 10, 2, 1, 5));
    const first = (await waitPhase(b.id, 'building')).latestBuildId;
    await waitFor(async () => (await data(`/api/conversations/${first}/messages`)).activeRun?.text, 'first slow turn streaming');
    await sweepAt(Date.UTC(2026, 10, 2, 2, 5));
    assert.equal((await rule(slow.id)).lastOutcome, 'started');
    const second = (await data(`/api/todos/${b.id}`)).latestBuildId;
    assert.notEqual(second, first, 'a new build replaced the unfinished one');
    const stopped = await waitFor(async () => { const row = (await data(`/api/builds/${first}`)).runs.at(-1); return row.status === 'cancelled' && row; }, 'superseded turn cancelled');
    assert.ok(!stopped.cancelledBy, 'a schedule cancel has no actor (index.ts:3968)');
    assert.equal((await waitPhase(b.id, 'building')).latestBuildId, second, 'the old turn no longer moves the todo');
    assert.equal((await data(`/api/todos/${b.id}`)).buildHistory.length, 2);
    // ── Busy skip: a closed todo is never revived ──
    await waitFor(async () => (await data(`/api/conversations/${second}/messages`)).activeRun?.text, 'second slow turn streaming');
    await data(`/api/builds/${second}/steps`, 'DELETE');
    await waitPhase(b.id, 'review');
    await data(`/api/todos/${b.id}/close`, 'POST');
    await sweepAt(Date.UTC(2026, 10, 2, 3, 5));
    const busy = await rule(slow.id);
    assert.equal(busy.lastOutcome, 'skipped_busy'); assert.equal(busy.lastFiredAt, now); assert.equal(busy.nextRunAt, Date.UTC(2026, 10, 2, 4, 5));
    assert.equal((await data(`/api/todos/${b.id}`)).latestBuildId, second); assert.equal((await data(`/api/todos/${b.id}`)).phase, 'closed');
    await data(`/api/schedules/${slow.id}`, 'DELETE');

    // ── Once: retries each sweep until its run starts, then deletes itself ──
    const once = await data('/api/schedules', 'POST', { todoId: c.id, kind: 'once', at: Date.UTC(2026, 10, 2, 3, 30), tz: SH });
    assert.equal(once.nextRunAt, once.at);
    await sweepAt(Date.UTC(2026, 10, 2, 3, 31));
    const waiting = await rule(once.id);
    assert.equal(waiting.lastOutcome, 'skipped_no_agent'); assert.equal(waiting.nextRunAt, once.at, 'still due');
    await assign(c);
    await sweepAt(Date.UTC(2026, 10, 2, 3, 32));
    assert.equal(await rule(once.id), undefined, 'deleted once its run started');
    await sawEvent(event => event.type === 'schedule_delete' && event.scheduleId === once.id, 'once rule removal event');
    const onceBuild = await data(`/api/builds/${(await waitPhase(c.id, 'review')).latestBuildId}`);
    assert.equal(onceBuild.triggerSource, 'schedule');

    // ── No machine online: automatic skips (skipped_offline); a pinned rule fires and fails on the spot ──
    const d = await createTodo('Machine-bound task'); await assign(d);
    await data('/api/machine/forget', 'POST');
    const identity = await data('/api/machine/identity');
    const machine = await data('/api/machine/enroll', 'POST', { ...identity, teamId: 'team-local' }); // enrolled, never activated: offline
    const auto = await data('/api/schedules', 'POST', { todoId: d.id, kind: 'hourly', minute: 40, tz: SH });
    const pinned = await data('/api/schedules', 'POST', { todoId: d.id, kind: 'hourly', minute: 40, tz: SH, machineId: machine.machineId });
    assert.equal(pinned.machineId, machine.machineId);
    await sweepAt(Date.UTC(2026, 10, 2, 3, 40));
    assert.equal((await rule(auto.id)).lastOutcome, 'skipped_offline');
    assert.equal((await rule(pinned.id)).lastOutcome, 'failed');
    assert.equal(store.get('schedules', pinned.id).lastError, 'machine_offline');
    const unstarted = await data(`/api/todos/${d.id}`);
    assert.equal(unstarted.phase, 'todo'); assert.equal(unstarted.latestBuildId ?? null, null);
    await data('/api/machine/forget', 'POST');
    await data(`/api/schedules/${auto.id}`, 'DELETE'); await data(`/api/schedules/${pinned.id}`, 'DELETE');

    // ── Restart: a rule missed while the app was closed fires once at the next sweep, then re-anchors ──
    await data(`/api/todos/${d.id}/close`, 'POST'); // a closed todo: the claim is recorded, nothing starts
    const morning = await data('/api/schedules', 'POST', { todoId: d.id, kind: 'daily', hour: 9, minute: 0, tz: SH });
    assert.equal(morning.nextRunAt, Date.UTC(2026, 10, 3, 1, 0));
    await closeStreams(); closeStore();
    now = Date.UTC(2026, 10, 5, 2, 0); // three mornings later, 10:00 Shanghai
    store = initializeStore(dataDir); await enrollTestMachine(base); startSchedules({ now: clock, timers: false });
    assert.equal(store.get('schedules', morning.id).nextRunAt, morning.nextRunAt, 'persisted across the restart');
    await sweepSchedules();
    const caught = store.get('schedules', morning.id);
    assert.equal(caught.lastFiredAt, now); assert.equal(caught.lastOutcome, 'skipped_busy'); assert.equal(caught.v, morning.v + 2, 'fired once, not three times');
    assert.equal(caught.nextRunAt, Date.UTC(2026, 10, 6, 1, 0), 'tomorrow 09:00');
    await sweepSchedules();
    assert.equal(store.get('schedules', morning.id).v, caught.v, 'nothing due on the next sweep');
    await data(`/api/schedules/${morning.id}`, 'DELETE');

    // ── Chief: schedules / schedule_todo / unschedule_todo through the same server functions ──
    await data('/api/teams/team-local/chief', 'PATCH', { agent: { agentId: chiefAgent.id, thinkingLevel: null } });
    ids.chiefTodo = (await createTodo('Daily report')).id;
    const thread = (await data('/api/teams/team-local/chief/threads', 'POST')).thread;
    const turn = async content => {
      const from = chiefSeen.length;
      const { runId } = await data(`/api/teams/team-local/chief/threads/${thread.id}/steps`, 'POST', { content });
      for (let i = 0; i < 400; i++) {
        const messages = await data(`/api/conversations/${thread.id}/messages`);
        const reply = messages.messages.find(message => message.id === runId);
        if (reply && !messages.activeRun) {
          assert.ok(!reply.isError, JSON.stringify(reply));
          return [...new Set(chiefSeen.slice(from).flatMap(body => body.messages.slice(body.messages.findLastIndex(m => m.role === 'user') + 1).filter(m => m.role === 'tool').map(m => text(m.content))))];
        }
        await delay(50);
      }
      assert.fail(`chief turn did not finish: ${content}`);
    };
    const scheduled = await turn('Please schedule it daily at eight');
    for (const name of ['schedules', 'schedule_todo', 'unschedule_todo']) assert.ok(chiefSeen[0].tools.some(tool => tool.function.name === name), name);
    assert.match(chiefSeen[0].messages[0].content, /The user's timezone is /);
    assert.match(scheduled[0], /^Scheduled - rule schedule-[\w-]+ on \[#\d+\]\(todo:[\w-]+\) Daily report: daily at 08:00 \(Asia\/Shanghai\); next run 2026-11-06 08:00; last fired never; machine: automatic; agent: the todo's own/);
    let chiefRules = (await list()).filter(row => row.todoId === ids.chiefTodo);
    assert.equal(chiefRules.length, 1); assert.equal(chiefRules[0].createdBy, 'local-user'); assert.equal(chiefRules[0].nextRunAt, Date.UTC(2026, 10, 6, 0, 0));
    const weekly = await turn('Now make it weekly on Friday evening');
    assert.match(weekly[0], /^- rule schedule-[\w-]+ .*: daily at 08:00/);
    assert.match(weekly[1], /^Updated - rule .*weekly on Friday at 18:30 \(Asia\/Shanghai\); next run 2026-11-06 18:30; .*agent: Builder/);
    chiefRules = (await list()).filter(row => row.todoId === ids.chiefTodo);
    assert.equal(chiefRules.length, 1, 'edited in place'); assert.equal(chiefRules[0].nextRunAt, Date.UTC(2026, 10, 6, 10, 30)); assert.equal(chiefRules[0].agent.agentId, builder.id);
    const tonight = await turn('And publish it tonight at 20:00');
    assert.match(tonight[0], /that time has already passed/);
    assert.match(tonight[1], /^Scheduled - rule .*: once at 2026-11-05 20:00 \(Asia\/Shanghai\)/);
    assert.equal((await list()).find(row => row.todoId === ids.chiefTodo && row.kind === 'once').at, Date.UTC(2026, 10, 5, 12, 0));
    assert.match((await turn('Schedule the one that is not mine'))[0], /only the todo's owner can manage its schedules/);
    assert.match((await turn('Please stop scheduling it'))[0], /^Removed 2 schedule rules from \[#\d+\]\(todo:/);
    assert.equal((await list()).filter(row => row.todoId === ids.chiefTodo).length, 0);
    assert.equal(store.list('schedules').length, 0);
  } finally {
    listening.abort(); await closeStreams();
    for (const server of [api, chief, model]) { server.closeAllConnections(); await new Promise(ok => server.close(ok)); }
    closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
