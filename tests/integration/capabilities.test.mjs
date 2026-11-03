import { enrollTestMachine } from './setup-fixture.mjs';
// Agent capability injection end to end: real pi, executor IPC, Git, SQLite and a real stdio MCP
// server process (mcp-fixture.mjs); only the model replies are scripted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
process.env.TASKHIVE_EXECUTOR_ENTRY = resolve(fileURLToPath(new URL('../../out/executor/index.js', import.meta.url)));
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const fixture = fileURLToPath(new URL('./mcp-fixture.mjs', import.meta.url));
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 16);
// The probe prints a short hash per variable, so no secret value reaches a transcript.
const PROBE = `node -e 'const c=require("crypto");for(const k of ["TEAM_TOKEN","SHARED_URL","OTHER_PROJECT_TOKEN","OTHER_TEAM_TOKEN"]){const v=process.env[k];console.log(k+"="+(v===undefined?"unset":c.createHash("sha256").update(v).digest("hex").slice(0,16)))}'`;
const systemText = body => body.messages.filter(m => m.role === 'system' || m.role === 'developer').map(m => (typeof m.content === 'string' ? m.content : m.content.map(p => p.text ?? '').join(''))).join('\n');
const toolTexts = body => body.messages.filter(m => m.role === 'tool').map(m => (typeof m.content === 'string' ? m.content : m.content.map(p => p.text ?? '').join('')));
const toolNames = body => (body.tools ?? []).map(t => t.function.name);

// Test-only model: a "capability probe" turn reads the deploy-checklist skill it was shown, calls
// the fixture connection's tool and runs the env probe — each only when the step offers it.
function capabilityModel(seen) {
  return createServer((req, res) => {
    let raw = ''; req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw); seen.push(body);
      const lastUser = body.messages.findLastIndex(m => m.role === 'user');
      const toolReply = body.messages.slice(lastUser + 1).some(m => m.role === 'tool');
      const names = toolNames(body);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'cap', object: 'chat.completion.chunk', created: 1, model: 'task-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      frame({ role: 'assistant' });
      const calls = [];
      if (!toolReply) {
        const skill = /<name>deploy-checklist<\/name>[\s\S]*?<location>([^<]+)<\/location>/.exec(systemText(body));
        if (skill && names.includes('read')) calls.push(['read', { path: skill[1] }]);
        if (names.includes('mcp__fixture__echo')) calls.push(['mcp__fixture__echo', { text: 'hello' }]);
        if (names.includes('bash')) calls.push(['bash', { command: PROBE }]);
      }
      if (calls.length) {
        calls.forEach(([name, args], index) => frame({ tool_calls: [{ index, id: `cap-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }));
        frame({}, 'tool_calls');
      } else {
        frame({ content: names.includes('bash') ? 'Probe done.\n<commit_message>chore: probe</commit_message>' : 'Probe done.' }); frame({}, 'stop');
      }
      res.end('data: [DONE]\n\n');
    });
  });
}

function filesUnder(dir) {
  return readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? filesUnder(path) : [path]; });
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('capabilities: granted skills, connections and secrets reach the step; nothing else does', { timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'taskhive-capabilities-')); const dataDir = join(dir, 'data'); const store = initializeStore(dataDir);
  const repo = join(dir, 'repo'); mkdirSync(repo); const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-qb', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n');
  // Repository skills: one shadowed by the team skill of the same name, one only the repo has.
  mkdirSync(join(repo, '.pi/skills/deploy-checklist'), { recursive: true }); mkdirSync(join(repo, '.agents/skills/repo-only'), { recursive: true });
  writeFileSync(join(repo, '.pi/skills/deploy-checklist/SKILL.md'), '---\nname: deploy-checklist\ndescription: Repo shadow checklist\n---\nREPO_SHADOW_MARKER\n');
  writeFileSync(join(repo, '.agents/skills/repo-only/SKILL.md'), '---\nname: repo-only\ndescription: Only in the repository\n---\nREPO_ONLY_MARKER\n');
  git(['add', '.']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'initial']);
  const pidFile = join(dir, 'mcp.pid');
  const values = { team: 'team-secret-value-7f3a', teamUrl: 'https://team.example/db', projectUrl: 'https://project.example/db', otherProject: 'other-project-secret-91', otherTeam: 'other-team-secret-42', mcp: 'fixture-env-value' };
  const seen = []; const model = capabilityModel(seen), api = createServer((req, res) => { void handleApi(req, res); });
  try {
    const modelPort = await listen(model); const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, data: await res.json() }; };
    const data = async (...args) => { const r = await request(...args); assert.ok(r.status < 300, `${args[0]} ${JSON.stringify(r)}`); return r.data; };
    const until = async (fn, label) => { for (let i = 0; i < 500; i++) { const value = await fn(); if (value) return value; await wait(20); } assert.fail(label); };
    const team = '/api/teams/team-local';
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    await data(`${team}/providers`, 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'local-test', models: [{ id: 'task-model' }] });
    const otherProject = await data('/api/projects', 'POST', { teamId: 'team-local', name: 'Other project' });
    const otherTeam = await data('/api/teams', 'POST', { name: 'Other team' });

    const skill = (teamId, name, description, marker) => data('/api/skills', 'POST', { teamId, name, description, files: [{ name: 'SKILL.md', content: `---\nname: ${name}\ndescription: ${description}\n---\n${marker}\n` }, { name: 'scripts/check.sh', content: 'echo ok\n' }] });
    const teamSkill = await skill('team-local', 'deploy-checklist', 'Team deploy checklist', 'TEAM_SKILL_MARKER');
    await skill('team-local', 'unused-skill', 'Never granted', 'UNUSED_MARKER');
    const foreignSkill = await skill(otherTeam.id, 'foreign-skill', 'Other team', 'FOREIGN_MARKER');
    const server = (teamId, slug, command, args) => data(`/api/teams/${teamId}/mcp-servers`, 'POST', { label: slug, slug, transport: 'stdio', command, args, env: { FIXTURE_CREDENTIAL: values.mcp } });
    const fixtureServer = await server('team-local', 'fixture', process.execPath, [fixture, pidFile]);
    const broken = await server('team-local', 'broken', join(dir, 'missing-binary'), []);
    await server('team-local', 'spare', process.execPath, [fixture]);
    const foreignServer = await server(otherTeam.id, 'foreign', process.execPath, [fixture]);
    const secret = (teamId, name, value, projectId) => data(`/api/teams/${teamId}/secrets`, 'POST', { name, value, description: `${name} for tests`, ...(projectId ? { projectId } : {}) });
    await secret('team-local', 'TEAM_TOKEN', values.team);
    const teamUrl = await secret('team-local', 'SHARED_URL', values.teamUrl);
    await secret('team-local', 'SHARED_URL', values.projectUrl, 'project-local');
    await secret('team-local', 'OTHER_PROJECT_TOKEN', values.otherProject, otherProject.id);
    await secret(otherTeam.id, 'OTHER_TEAM_TOKEN', values.otherTeam);

    // A holds every grant (plus forced grants of another team's rows); B holds one secret id only.
    const capable = await data(`${team}/agents`, 'POST', { displayName: 'Capable', provider: 'fixture', modelId: 'task-model' });
    await data(`${team}/agents/${capable.id}`, 'PATCH', { skills: [teamSkill.id], mcpServers: [fixtureServer.id, broken.id], secrets: ['*'] });
    const stored = store.get('agents', capable.id);
    store.put('agents', { ...stored, skills: [...stored.skills, foreignSkill.id], mcpServers: [...stored.mcpServers, foreignServer.id] });
    const plain = await data(`${team}/agents`, 'POST', { displayName: 'Plain', provider: 'fixture', modelId: 'task-model' });
    await data(`${team}/agents/${plain.id}`, 'PATCH', { secrets: [teamUrl.id] });

    const runBuild = async (agentId, title) => {
      const todo = await data('/api/projects/project-local/todos', 'POST', { title });
      await data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId } } });
      const { buildIds: [id] } = await data('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan: false });
      const build = await until(async () => { const b = await data(`/api/builds/${id}`); const t = await data(`/api/todos/${todo.id}`); return b.runs.length && !b.runs.some(r => r.status === 'running') && t.phase !== 'building' && b; }, `${title} settled`);
      assert.equal(build.runs.at(-1).status, 'succeeded', JSON.stringify(build.runs.at(-1)));
      const turn = seen.filter(body => JSON.stringify(body.messages).includes(title));
      return { build, first: turn[0], reply: turn.find(body => toolTexts(body).length) };
    };

    // ── A: everything granted ──
    const a = await runBuild(capable.id, 'capability probe A');
    const sysA = systemText(a.first);
    assert.match(sysA, /<name>deploy-checklist<\/name>\s*<description>Team deploy checklist<\/description>/, 'a team skill wins its name over the repo skill');
    assert.doesNotMatch(sysA, /Repo shadow checklist/);
    assert.match(sysA, /<name>repo-only<\/name>/, 'repository skills load beside team skills');
    assert.doesNotMatch(sysA, /unused-skill|foreign-skill/);
    const location = /<name>deploy-checklist<\/name>[\s\S]*?<location>([^<]+)<\/location>/.exec(sysA)[1];
    assert.ok(location.startsWith(join(dataDir, 'pi', 'step-skills')), location);
    assert.deepEqual(toolNames(a.first).filter(name => name.startsWith('mcp__')), ['mcp__fixture__echo'], 'only the granted, reachable connection');
    assert.match(sysA, /- TEAM_TOKEN: TEAM_TOKEN for tests/); assert.match(sysA, /- SHARED_URL: /);
    assert.doesNotMatch(sysA, /OTHER_PROJECT_TOKEN|OTHER_TEAM_TOKEN/);
    const resultsA = toolTexts(a.reply).join('\n');
    assert.match(resultsA, /TEAM_SKILL_MARKER/, 'SKILL.md content is readable at its listed location');
    const report = JSON.parse(toolTexts(a.reply).find(text => text.includes('echoed')));
    assert.deepEqual(report, { echoed: 'hello', credentialSet: true, inheritedExecutorEnv: false, sawSecret: false });
    assert.match(resultsA, new RegExp(`TEAM_TOKEN=${hash(values.team)}`));
    assert.match(resultsA, new RegExp(`SHARED_URL=${hash(values.projectUrl)}`), 'the project secret overrides the team secret');
    assert.match(resultsA, /OTHER_PROJECT_TOKEN=unset/); assert.match(resultsA, /OTHER_TEAM_TOKEN=unset/);
    await until(() => !existsSync(join(dataDir, 'pi', 'step-skills', a.build.runs.at(-1).id)), 'step skills removed');
    const pidA = Number(readFileSync(pidFile, 'utf8')); await until(() => !alive(pidA), 'MCP server stopped after the turn');

    // ── B: no skill or connection grants, one secret by id ──
    const b = await runBuild(plain.id, 'capability probe B');
    const sysB = systemText(b.first);
    assert.match(sysB, /<name>deploy-checklist<\/name>\s*<description>Repo shadow checklist<\/description>/);
    assert.doesNotMatch(sysB, /Team deploy checklist|TEAM_TOKEN/);
    assert.equal(toolNames(b.first).some(name => name.startsWith('mcp__')), false);
    const resultsB = toolTexts(b.reply).join('\n');
    assert.match(resultsB, /REPO_SHADOW_MARKER/);
    assert.match(resultsB, /TEAM_TOKEN=unset/);
    assert.match(resultsB, new RegExp(`SHARED_URL=${hash(values.teamUrl)}`), 'an id grant is that row, not its project override');

    // ── Chief on A: connections ride along; no shell, so no secrets ──
    await data(`${team}/chief`, 'PATCH', { agent: { agentId: capable.id, thinkingLevel: null } });
    const { thread } = await data(`${team}/chief/threads`, 'POST');
    const { runId } = await data(`${team}/chief/threads/${thread.id}/steps`, 'POST', { content: 'chief capability probe' });
    await until(async () => (await data(`/api/conversations/${thread.id}/messages`)).messages.some(m => m.id === runId && m.role === 'assistant'), 'chief turn settled');
    const chief = seen.filter(body => JSON.stringify(body.messages).includes('chief capability probe'));
    assert.ok(toolNames(chief[0]).includes('mcp__fixture__echo'));
    assert.doesNotMatch(systemText(chief[0]), /TEAM_TOKEN/);
    assert.match(toolTexts(chief.find(body => toolTexts(body).length)).join('\n'), /"echoed":"hello"/);
    const pidChief = Number(readFileSync(pidFile, 'utf8')); assert.notEqual(pidChief, pidA); await until(() => !alive(pidChief), 'chief MCP server stopped');

    // No secret or connection credential value is in any request, persisted message or data file.
    const leaked = Object.values(values);
    const requests = JSON.stringify(seen);
    for (const value of leaked) assert.equal(requests.includes(value), false, `model requests carry ${value}`);
    for (const conversation of [a.build.id, b.build.id, thread.id]) {
      const persisted = JSON.stringify((await data(`/api/conversations/${conversation}/messages`)).messages);
      for (const value of leaked) assert.equal(persisted.includes(value), false, `messages carry ${value}`);
    }
    for (const file of filesUnder(dataDir)) {
      const content = readFileSync(file);
      for (const value of leaked) assert.equal(content.includes(value), false, `${file} carries ${value}`);
    }
    assert.equal(existsSync(join(dataDir, 'pi', 'step-skills')) && readdirSync(join(dataDir, 'pi', 'step-skills')).length, 0, 'no step skill directory survives');
  } finally {
    await closeStreams(); api.closeAllConnections(); model.closeAllConnections(); await new Promise(ok => api.close(ok)); await new Promise(ok => model.close(ok)); closeStore();
    rmSync(dir, { recursive: true, force: true });
  }
});
