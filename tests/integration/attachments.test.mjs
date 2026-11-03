import { enrollTestMachine } from './setup-fixture.mjs';
// Attachments end to end: upload limits and content checks, team scoping, read grants, marker
// persistence, images reaching the model as image parts (or pi's placeholder for a text-only
// model), documents readable by the agent, and cleanup on delete. Real pi, executor IPC, Git and
// SQLite; only the model replies are scripted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
process.env.TASKHIVE_EXECUTOR_ENTRY = resolve(fileURLToPath(new URL('../../out/executor/index.js', import.meta.url)));
const { handleApi, closeStreams, sweepAttachments } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const DOC = '# Release notes\n\nATTACHED_DOC_MARKER: ship on Friday.\n';
const userText = content => (typeof content === 'string' ? content : content.map(p => p.text ?? '').join(''));
const toolTexts = body => body.messages.filter(m => m.role === 'tool').map(m => userText(m.content));

// Test-only model: "open doc <key>" calls the attachment tool, "read copy" reads the listed local
// copy with pi's read tool; every other turn just answers.
function attachmentModel(seen) {
  return createServer((req, res) => {
    let raw = ''; req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const body = JSON.parse(raw); seen.push(body);
      const lastUser = body.messages.findLastIndex(m => m.role === 'user');
      const text = userText(body.messages[lastUser].content);
      const toolReply = body.messages.slice(lastUser + 1).some(m => m.role === 'tool');
      const names = (body.tools ?? []).map(t => t.function.name);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'att', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      frame({ role: 'assistant' });
      const call = !toolReply && (/open doc (\S+)/.exec(text) && names.includes('attachment') ? ['attachment', { key: /open doc (\S+)/.exec(text)[1] }]
        : text.includes('read copy') && names.includes('read') ? ['read', { path: /local copy at (\S+)/.exec(text)[1] }] : null);
      if (call) { frame({ tool_calls: [{ index: 0, id: 'att-0', type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }); frame({}, 'tool_calls'); }
      else { frame({ content: names.includes('bash') ? 'Read it.\n<commit_message>chore: read attachment</commit_message>' : 'Seen.' }); frame({}, 'stop'); }
      res.end('data: [DONE]\n\n');
    });
  });
}

test('attachments: limits, scoping, model input, agent access and cleanup', { timeout: 90000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'taskhive-attachments-')); const dataDir = join(dir, 'data'); const store = initializeStore(dataDir);
  const repo = join(dir, 'repo'); mkdirSync(repo); const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-qb', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n'); git(['add', '.']); git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'initial']);
  const seen = []; const model = attachmentModel(seen), api = createServer((req, res) => { void handleApi(req, res); });
  try {
    const modelPort = await listen(model); const base = `http://127.0.0.1:${await listen(api)}`;
    await enrollTestMachine(base);
    const request = async (path, method = 'GET', body) => { const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, data: await res.json() }; };
    const data = async (...args) => { const r = await request(...args); assert.ok(r.status < 300, `${args[0]} ${JSON.stringify(r)}`); return r.data; };
    const until = async (fn, label) => { for (let i = 0; i < 500; i++) { const value = await fn(); if (value) return value; await wait(20); } assert.fail(label); };
    const upload = async (teamId, name, bytes, type = '') => {
      const form = new FormData(); form.append('file', new Blob([bytes], { type }), name);
      const res = await fetch(`${base}/api/teams/${teamId}/attachments`, { method: 'POST', body: form });
      return { status: res.status, data: await res.json() };
    };
    const team = '/api/teams/team-local';

    // ── Upload validation and limits (index.ts:3170–3352) ──
    const png = await upload('team-local', 'shot.png', PNG, 'image/png');
    assert.equal(png.status, 201); assert.match(png.data.key, /^attachments\/team-local\/[A-Za-z0-9_-]+\.png$/);
    const md = await upload('team-local', 'notes.md', DOC, 'application/octet-stream');
    assert.equal(md.status, 201, 'the filename decides over a generic declared type'); assert.match(md.data.key, /\.md$/);
    assert.deepEqual((await upload('team-local', 'tool.exe', 'MZ')).data, { error: 'attachment_unsupported' });
    assert.equal((await upload('team-local', 'fake.png', 'not a png', 'image/png')).status, 415, 'content must match the declared type');
    assert.equal((await upload('team-local', 'bad.md', Buffer.from([0xff, 0xfe, 0x00]))).status, 415, 'text documents must be UTF-8');
    const bigImage = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    assert.deepEqual(await upload('team-local', 'big.png', bigImage, 'image/png'), { status: 413, data: { error: 'attachment_too_large', maxBytes: 5 * 1024 * 1024 } });
    assert.equal((await upload('team-local', 'big.md', Buffer.alloc(6 * 1024 * 1024, 'a'))).status, 201, 'documents take up to 20MB');
    assert.equal((await upload('team-local', 'huge.md', Buffer.alloc(21 * 1024 * 1024, 'a'))).status, 413);
    assert.deepEqual(await data('/api/uploads/grant', 'POST', { kind: 'attachment', teamId: 'team-local', fileName: 'a.png', mimeType: 'image/png', size: 10 }), { uploadUrl: '/api/teams/team-local/attachments', grant: null, key: '' });
    assert.equal((await request('/api/uploads/grant', 'POST', { kind: 'attachment', teamId: 'team-local', fileName: 'a.png', size: 6 * 1024 * 1024 })).status, 413);

    // ── Team scoping, traversal and read grants ──
    store.put('teams', { id: 'team-foreign', name: 'Foreign', createdAt: 1 });
    assert.equal((await upload('team-foreign', 'shot.png', PNG, 'image/png')).status, 404, 'not a member of that team');
    const foreignKey = 'attachments/team-foreign/planted.png';
    mkdirSync(join(dataDir, 'attachments', 'team-foreign'), { recursive: true }); writeFileSync(join(dataDir, 'attachments', 'team-foreign', 'planted.png'), PNG);
    store.put('attachments', { id: foreignKey, teamId: 'team-foreign', fileName: 'planted.png', mimeType: 'image/png', sizeBytes: PNG.length, createdAt: Date.now() });
    assert.equal((await request(`/api/attachments/preview?key=${encodeURIComponent(foreignKey)}`)).status, 404);
    assert.equal((await request(`/api/attachments/preview?key=${encodeURIComponent('attachments/team-local/../../secrets.key')}`)).status, 400);
    const meta = await data(`/api/attachments/preview?key=${encodeURIComponent(png.data.key)}&name=shot.png`);
    assert.equal(meta.mode, 'image'); assert.equal(meta.sizeBytes, PNG.length);
    const raw = await fetch(base + meta.downloadUrl);
    assert.equal(raw.status, 200); assert.equal(raw.headers.get('content-type'), 'image/png'); assert.deepEqual(Buffer.from(await raw.arrayBuffer()), PNG);
    assert.match(raw.headers.get('content-disposition'), /^attachment; filename="shot.png"/);
    const mdMeta = await data(`/api/attachments/preview?key=${encodeURIComponent(md.data.key)}`);
    const mdRaw = await fetch(`${base}/api/attachments/raw/${mdMeta.token}/${md.data.key}`);
    assert.equal(mdRaw.headers.get('content-type'), 'text/plain; charset=utf-8'); assert.match(mdRaw.headers.get('content-security-policy'), /sandbox/); assert.equal(await mdRaw.text(), DOC);
    assert.equal((await fetch(`${base}/api/attachments/raw/${meta.token}/${md.data.key}`)).status, 403, 'a grant is bound to its key');
    assert.equal((await fetch(`${base}/api/attachments/raw/zz.forged/${png.data.key}`)).status, 403);

    // ── Model input: images as image parts, the placeholder for a text-only model ──
    await data(`${team}/providers`, 'POST', { kind: 'custom', providerId: 'fixture', label: 'Fixture', baseUrl: `http://127.0.0.1:${modelPort}/v1`, api: 'openai-completions', apiKey: 'local-test', models: [{ id: 'vision-model', input: ['text', 'image'] }, { id: 'text-model' }] });
    const vision = await data(`${team}/agents`, 'POST', { displayName: 'Vision', provider: 'fixture', modelId: 'vision-model' });
    const plain = await data(`${team}/agents`, 'POST', { displayName: 'Plain', provider: 'fixture', modelId: 'text-model' });
    const chiefTurn = async (agentId, content) => {
      await data(`${team}/chief`, 'PATCH', { agent: { agentId, thinkingLevel: null } });
      const { thread } = await data(`${team}/chief/threads`, 'POST');
      const { runId } = await data(`${team}/chief/threads/${thread.id}/steps`, 'POST', { content });
      await until(async () => (await data(`/api/conversations/${thread.id}/messages`)).messages.some(m => m.id === runId), 'chief turn settled');
      return { thread, bodies: seen.filter(body => JSON.stringify(body.messages).includes(content.slice(0, 20))) };
    };
    const shot = `![shot.png](attachment:${png.data.key})`, notes = `![notes.md](attachment:${md.data.key})`;
    const a = await chiefTurn(vision.id, `look at this ${shot} then open doc ${md.data.key} ${notes} and ![planted.png](attachment:${foreignKey})`);
    const first = a.bodies[0]; const user = first.messages.findLast(m => m.role === 'user');
    const imageParts = user.content.filter(p => p.type === 'image_url');
    assert.equal(imageParts.length, 1, 'only the own-team image reaches the model');
    assert.equal(imageParts[0].image_url.url, `data:image/png;base64,${PNG.toString('base64')}`);
    assert.match(userText(user.content), /Attachments:\n- shot\.png \(attachments\/team-local\/.+\): image, attached to this message\./);
    assert.match(userText(user.content), /planted\.png .*unavailable/);
    assert.ok((first.tools ?? []).some(t => t.function.name === 'attachment'), 'the chief gets the attachment tool');
    assert.match(toolTexts(a.bodies.at(-1)).join('\n'), /ATTACHED_DOC_MARKER/, 'the attachment tool returns the document text');
    const stored = (await data(`/api/conversations/${a.thread.id}/messages`)).messages.find(m => m.role === 'user');
    assert.ok(stored.content.includes(shot) && stored.content.includes(notes), 'markers persist verbatim; the Attachments list is not stored');
    assert.doesNotMatch(stored.content, /Attachments:/);

    const b = await chiefTurn(plain.id, `text only model sees ${shot}`);
    const bUser = b.bodies[0].messages.findLast(m => m.role === 'user');
    assert.equal(JSON.stringify(bUser.content).includes(PNG.toString('base64')), false);
    assert.match(JSON.stringify(bUser.content), /image omitted: model does not support images/, "pi's text-only placeholder");

    // ── A build agent reads a spec document from its local copy ──
    await data('/api/projects/project-local/repository', 'POST', { localPath: repo });
    const todo = await data('/api/projects/project-local/todos', 'POST', { title: 'attachment build', spec: `Please read copy of the notes ${notes}` });
    assert.ok(todo.spec.includes(notes), 'the spec keeps its marker');
    await data(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: vision.id } } });
    const { buildIds: [buildId] } = await data('/api/projects/project-local/builds', 'POST', { todoIds: [todo.id], withPlan: false });
    const build = await until(async () => { const row = await data(`/api/builds/${buildId}`); return row.runs.length && !row.runs.some(r => r.status === 'running') && row; }, 'build settled');
    assert.equal(build.runs.at(-1).status, 'succeeded', JSON.stringify(build.runs.at(-1)));
    const buildBodies = seen.filter(body => JSON.stringify(body.messages).includes('attachment build'));
    const copy = /local copy at (\S+)/.exec(userText(buildBodies[0].messages.findLast(m => m.role === 'user').content))[1];
    assert.ok(copy.startsWith(join(dataDir, 'pi', 'attachments', buildId)), 'copies live outside the worktree');
    assert.match(toolTexts(buildBodies.at(-1)).join('\n'), /ATTACHED_DOC_MARKER/, 'pi read returns the copied document');
    assert.equal(git(['ls-tree', '-r', '--name-only', build.headSha ?? 'HEAD']).includes('notes'), false, 'no attachment is committed');

    // ── Cleanup: a thread's keys go with it unless something live still names them ──
    const keyPath = key => join(dataDir, key);
    const solo = await upload('team-local', 'solo.png', PNG, 'image/png');
    const c = await chiefTurn(vision.id, `only here ${`![solo.png](attachment:${solo.data.key})`} and ${shot}`);
    assert.equal((await request(`${team}/chief/threads/${c.thread.id}`, 'DELETE')).status, 200);
    assert.equal(existsSync(keyPath(solo.data.key)), false, 'a key only the deleted thread named is removed');
    assert.equal((await request(`/api/attachments/preview?key=${encodeURIComponent(solo.data.key)}`)).status, 404);
    assert.ok(existsSync(keyPath(png.data.key)), 'a key another thread still names survives');
    await data(`/api/todos/${todo.id}/reset`, 'POST').catch(() => {});
    await until(async () => (await request(`/api/todos/${todo.id}`, 'DELETE')).status === 200, 'todo deleted');
    assert.ok(existsSync(keyPath(md.data.key)), 'the notes key is still named by thread A');
    assert.equal(existsSync(join(dataDir, 'pi', 'attachments', buildId)), false, "the build's copies are dropped");
    assert.equal((await request(`${team}/chief/threads/${a.thread.id}`, 'DELETE')).status, 200);
    assert.equal(existsSync(keyPath(md.data.key)), false);
    assert.ok(existsSync(keyPath(png.data.key)), 'thread B still names the screenshot');

    // ── Sweep: unreferenced uploads older than a day ──
    const orphan = await upload('team-local', 'orphan.png', PNG, 'image/png');
    assert.equal(sweepAttachments(Date.now()), 0, 'a fresh upload may still be in a composer');
    assert.ok(sweepAttachments(Date.now() + 25 * 3600_000) >= 1);
    assert.equal(existsSync(keyPath(orphan.data.key)), false);
    assert.ok(existsSync(keyPath(png.data.key)), 'a referenced key is never swept');
  } finally {
    await closeStreams(); api.closeAllConnections(); model.closeAllConnections(); await new Promise(ok => api.close(ok)); await new Promise(ok => model.close(ok)); closeStore();
    rmSync(dir, { recursive: true, force: true });
  }
});
