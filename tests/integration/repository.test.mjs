// Local Git import validation and read-only repository browsing (src/server/repository.ts) against
// real temporary repositories: branches/tree/commits/file/raw shapes, path traversal and symlink
// escapes, binary and size limits, preview-token expiry and project/team scoping.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
const listen = server => new Promise(done => server.listen(0, '127.0.0.1', () => done(server.address().port)));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);

test('local import validation and repository browsing', { timeout: 60000, skip: process.platform === 'win32' }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-repository-'));
  const repo = join(directory, 'repo'); mkdirSync(repo);
  const git = (args, cwd = repo) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@local', ...args], { cwd, encoding: 'utf8' }).trim();
  git(['init', '-q', '-b', 'main']);
  mkdirSync(join(repo, 'src')); mkdirSync(join(repo, 'sub'));
  writeFileSync(join(repo, 'README.md'), '# Committed\n');
  writeFileSync(join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
  writeFileSync(join(repo, 'image.png'), PNG);
  writeFileSync(join(repo, 'big.txt'), 'x'.repeat(1_000_001));
  writeFileSync(join(repo, 'page.html'), '<script>fetch("/api/user/me")</script>');
  symlinkSync('../README.md', join(repo, 'sub', 'link'));
  symlinkSync('/etc/passwd', join(repo, 'escape'));
  symlinkSync('..', join(repo, 'up'));
  symlinkSync('src', join(repo, 'srclink'));
  git(['add', '-A']); git(['commit', '-q', '-m', 'initial']);
  for (let i = 1; i <= 31; i++) git(['commit', '-q', '--allow-empty', '-m', `commit ${i}`]);
  const head = git(['rev-parse', 'HEAD']);
  git(['branch', 'feature']); git(['checkout', '-q', 'feature']);
  writeFileSync(join(repo, 'feature.txt'), 'feature only\n'); git(['add', 'feature.txt']); git(['commit', '-q', '-m', 'feature']);
  git(['checkout', '-q', 'main']);
  git(['branch', 'taskhive/build-new']);
  // The user's uncommitted edit: browsing reads commits, never the working tree.
  writeFileSync(join(repo, 'README.md'), '# Uncommitted\n');
  const plain = join(directory, 'plain'); mkdirSync(plain); writeFileSync(join(plain, 'a.txt'), 'a');
  const unborn = join(directory, 'unborn'); mkdirSync(unborn); git(['init', '-q', '-b', 'main'], unborn);
  const other = join(directory, 'other'); mkdirSync(other); git(['init', '-q', '-b', 'main'], other);
  writeFileSync(join(other, 'README.md'), '# Other\n'); git(['add', '-A'], other); git(['commit', '-q', '-m', 'other'], other);

  const store = initializeStore(join(directory, 'data'));
  const server = createServer((req, res) => { void handleApi(req, res); });
  const realNow = Date.now;
  try {
    const base = `http://127.0.0.1:${await listen(server)}`;
    const request = async (path, method = 'GET', body) => {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      const raw = Buffer.from(await res.arrayBuffer());
      let data; try { data = JSON.parse(raw.toString('utf8')); } catch { data = raw.toString('utf8'); }
      return { status: res.status, data, raw, headers: res.headers };
    };
    const ok = async (path, method, body) => { const result = await request(path, method, body); assert.ok(result.status < 300, `${path} ${result.status} ${JSON.stringify(result.data)}`); return result.data; };
    const refused = async (path, status, error, method, body) => {
      const result = await request(path, method, body);
      assert.equal(result.status, status, `${path} ${JSON.stringify(result.data)}`);
      if (error) assert.equal(result.data.error, error, path);
    };

    // ── Import: the original's POST /api/projects body, then the local repository binding ──
    const project = await ok('/api/projects', 'POST', { provider: 'platform', teamId: 'team-local', name: 'Imported' });
    const p = `/api/projects/${project.id}`;
    await refused(`${p}/tree`, 409, 'repo_not_linked');
    await refused(`${p}/file?path=README.md`, 409, 'repo_not_linked');
    await refused(`${p}/repository`, 409, 'not_a_git_repository', 'POST', { localPath: plain });
    await refused(`${p}/repository`, 409, 'repository_no_commits', 'POST', { localPath: unborn });
    await refused(`${p}/repository`, 400, 'repository_root_required', 'POST', { localPath: join(repo, 'src') });
    await refused(`${p}/repository`, 400, 'invalid_repository_path', 'POST', { localPath: 'relative/path' });
    await refused(`${p}/repository`, 400, 'repository_not_found', 'POST', { localPath: join(directory, 'missing') });
    const bound = await ok(`${p}/repository`, 'POST', { localPath: repo });
    assert.equal(bound.localPath, realpathSync(repo)); assert.equal(bound.defaultBranch, 'main'); assert.equal(bound.provider, 'local');
    // Binding never writes: no remote, no commit, the uncommitted edit intact.
    assert.equal(git(['remote']), ''); assert.equal(git(['rev-parse', 'HEAD']), head);
    assert.match(git(['status', '--porcelain']), /README\.md/);

    // ── Branches (GithubBranchesResponse) with local build branches resolved to their todo ──
    const todo = await ok(`${p}/todos`, 'POST', { title: 'Branch label' });
    store.put('builds', { id: 'build-old', todoId: todo.id, projectId: project.id, repositoryPath: realpathSync(repo), branch: 'taskhive/build-old', createdAt: 1 });
    store.put('builds', { id: 'build-new', todoId: todo.id, projectId: project.id, repositoryPath: realpathSync(repo), branch: 'taskhive/build-new', createdAt: 2 });
    store.put('todos', { ...store.get('todos', todo.id), latestBuildId: 'build-new' });
    const branches = await ok(`${p}/branches?resolve=${encodeURIComponent('taskhive/build-old')}`);
    assert.deepEqual([...branches.branches].sort(), ['feature', 'main', 'taskhive/build-new']);
    assert.equal(branches.defaultBranch, 'main');
    assert.ok(branches.branchTimes.main > 0);
    assert.equal(branches.branchTodos['taskhive/build-new'].title, 'Branch label');
    assert.deepEqual(branches.staleRef, { requested: 'taskhive/build-old', currentBranch: 'taskhive/build-new', todo: branches.branchTodos['taskhive/build-new'] });

    // ── Tree (ProjectTreeResponse): leaves only, sizes, symlinks as blobs ──
    const tree = await ok(`${p}/tree?ref=`);
    assert.equal(tree.sha, head); assert.equal(tree.truncated, false);
    const entry = path => tree.entries.find(row => row.path === path);
    assert.deepEqual(entry('src/a.ts'), { path: 'src/a.ts', type: 'blob', mode: '100644', size: 20 });
    assert.equal(entry('escape').mode, '120000');
    assert.ok(!entry('feature.txt'));
    assert.ok((await ok(`${p}/tree?ref=feature`)).entries.some(row => row.path === 'feature.txt'));
    assert.equal((await ok(`${p}/tree?ref=${head}`)).sha, head);
    for (const ref of ['nope', '--output=/tmp/x', 'main:README.md', 'HEAD~1', '../main']) await refused(`${p}/tree?ref=${encodeURIComponent(ref)}`, 404, 'not_found');

    // ── Commits (ProjectCommitsResponse): pages of 30, nextCursor is the next page's ref ──
    const first = await ok(`${p}/commits?ref=main`);
    assert.equal(first.resolvedSha, head); assert.equal(first.commits.length, 30);
    assert.deepEqual(Object.keys(first.commits[0]).sort(), ['authorEmail', 'authorName', 'authoredAt', 'sha', 'shortSha', 'subject']);
    assert.equal(first.commits[0].subject, 'commit 31'); assert.equal(first.commits[0].authorName, 'Test');
    const second = await ok(`${p}/commits?ref=${first.nextCursor}`);
    assert.deepEqual(second.commits.map(row => row.subject), ['commit 1', 'initial']); assert.equal(second.nextCursor, null);

    // ── File: committed text; traversal, symlink escapes, binary and size limits ──
    const file = await request(`${p}/file?path=README.md`);
    assert.equal(file.status, 200); assert.equal(file.data, '# Committed\n'); assert.match(file.headers.get('content-type'), /^text\/plain/);
    assert.equal((await request(`${p}/file?path=sub/link`)).data, '# Committed\n', 'an in-repo symlink resolves inside the commit');
    assert.equal((await request(`${p}/file?path=srclink/a.ts`)).data, 'export const a = 1;\n');
    assert.equal((await request(`${p}/file?path=feature.txt&ref=feature`)).data, 'feature only\n');
    for (const path of ['../etc/passwd', 'src/../../x', '..', '', 'a\nb']) await refused(`${p}/file?path=${encodeURIComponent(path)}`, 400, 'invalid_path');
    await refused(`${p}/file?path=escape`, 403, 'symlink_outside_repository');
    await refused(`${p}/file?path=up/repo/README.md`, 403, 'symlink_outside_repository');
    await refused(`${p}/file?path=src`, 404, 'not_found');
    await refused(`${p}/file?path=missing.txt`, 404, 'not_found');
    await refused(`${p}/file?path=image.png`, 422, 'binary');
    await refused(`${p}/file?path=big.txt`, 413, 'too_large');
    await refused(`${p}/file?path=README.md&ref=nope`, 404, 'not_found');

    // ── Preview token + raw: bytes and type, sandboxed HTML, confinement, scoping, expiry ──
    const grant = await ok(`${p}/preview-token`);
    assert.match(grant.token, /^[A-Za-z0-9_-]{32}$/); assert.ok(grant.expiresAt > Date.now());
    const image = await request(`${p}/raw/${grant.token}/image.png`);
    assert.equal(image.status, 200); assert.equal(image.headers.get('content-type'), 'image/png'); assert.deepEqual(image.raw, PNG);
    const html = await request(`${p}/raw/${grant.token}/page.html`);
    assert.match(html.headers.get('content-type'), /^text\/html/); assert.match(html.headers.get('content-security-policy'), /^sandbox allow-scripts;.*connect-src 'none'/);
    assert.equal((await request(`${p}/raw/${grant.token}/big.txt`)).raw.length, 1_000_001, 'raw serves past the text preview cap');
    assert.equal((await request(`${p}/raw/${grant.token}/README.md`)).data, '# Committed\n');
    await refused(`${p}/raw/${grant.token}/escape`, 403, 'symlink_outside_repository');
    // Encoded slashes keep `..` away from the client's own URL normalization; the server decodes them.
    await refused(`${p}/raw/${grant.token}/..%2F..%2Fetc%2Fpasswd`, 400, 'invalid_path');
    await refused(`${p}/raw/${'A'.repeat(32)}/README.md`, 404, 'preview_token_invalid');
    await refused(`${p}/raw/`, 404, 'preview_token_invalid');
    const featureGrant = await ok(`${p}/preview-token?ref=feature`);
    assert.equal((await request(`${p}/raw/${featureGrant.token}/feature.txt`)).data, 'feature only\n');
    await refused(`${p}/raw/${grant.token}/feature.txt`, 404, 'not_found');
    // Another team's project never accepts this project's token, and a missing project is 404.
    const team = await ok('/api/teams', 'POST', { name: 'Other team' });
    const foreign = await ok('/api/projects', 'POST', { provider: 'platform', teamId: team.id, name: 'Foreign' });
    await ok(`/api/projects/${foreign.id}/repository`, 'POST', { localPath: other });
    await refused(`/api/projects/${foreign.id}/raw/${grant.token}/README.md`, 404, 'preview_token_invalid');
    const foreignGrant = await ok(`/api/projects/${foreign.id}/preview-token`);
    await refused(`${p}/raw/${foreignGrant.token}/README.md`, 404, 'preview_token_invalid');
    await refused(`/api/projects/missing/tree`, 404);
    // Rebinding a project invalidates the tokens minted for its previous repository.
    await ok(`/api/projects/${foreign.id}/repository`, 'POST', { localPath: repo });
    await refused(`/api/projects/${foreign.id}/raw/${foreignGrant.token}/README.md`, 404, 'preview_token_invalid');
    Date.now = () => grant.expiresAt + 1;
    await refused(`${p}/raw/${grant.token}/README.md`, 404, 'preview_token_invalid');
    Date.now = realNow;

    // ── Download (downloadRepoFile) and the base-branch setting ──
    const download = await request(`${p}/download?ref=main&path=src/a.ts`);
    assert.equal(download.status, 200); assert.match(download.headers.get('content-disposition'), /^attachment; filename="a\.ts"/);
    await refused(`${p}/download?ref=main&path=page.html&bundle=1`, 501, 'html_bundle_not_available');
    await refused(p, 400, 'invalid_branch', 'PATCH', { defaultBranch: 'nope' });
    assert.equal((await ok(p, 'PATCH', { defaultBranch: 'feature' })).defaultBranch, 'feature');
    assert.ok((await ok(`${p}/tree`)).entries.some(row => row.path === 'feature.txt'), 'an empty ref follows the base branch');
    await refused(`${p}/tree`, 501, undefined, 'POST', {});
  } finally {
    Date.now = realNow;
    await closeStreams(); server.closeAllConnections();
    await new Promise(done => server.close(done));
    closeStore(); rmSync(directory, { recursive: true, force: true });
  }
});
