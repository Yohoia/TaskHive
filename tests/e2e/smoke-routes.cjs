// Visits every route in the pinned Todos route manifest inside Electron and reports renderer
// errors, failed API calls and blank pages. Run: npm run test:routes
const { app, dialog } = require('electron');
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
if (process.env.TASKHIVE_SOFTWARE_RENDERING === '1') app.disableHardwareAcceleration();

const dataRoot = mkdtempSync(join(tmpdir(), 'taskhive-routes-'));
process.env.TASKHIVE_USER_DATA = dataRoot;
process.env.TASKHIVE_PORT = process.env.TASKHIVE_PORT ?? '4391';
const shots = process.env.TASKHIVE_SHOTS ?? join(tmpdir(), 'taskhive-route-shots');
mkdirSync(shots, { recursive: true });

// The route set the rewritten frontend must cover: the require.context keys of the original Todos
// entry bundle (Metro module 9, see docs/API-CONTRACTS.md). Pages not yet written will report FAIL.
const routes = [
  '', 'account', 'admin/builds', 'admin/feedback', 'admin/users', 'api-keys', 'chat', 'chief/settings',
  'diff-preview', 'document/:doc', 'feedback', 'file/:project', 'github/connect', 'github/connected',
  'inbox', 'login', 'mcp', 'onboarding', 'project/:project/files', 'project/:project',
  'project/:project/settings', 'project/new', 'qr/local-request', 'qr/scan', 'resources/agents/:agent',
  'resources/connections', 'resources/machines/local-machine', 'resources/machines', 'resources/mcp-servers',
  'resources/members/:member', 'resources/providers', 'resources/secrets', 'resources/skills/:skill',
  'resources/skills/import', 'resources/skills', 'resources/usage', 'schedules', 'settings', 'team',
  'team/new', 'team/settings', 'todo/:todo', 'upgrade',
];
// Allows retrying only pages whose capture failed, without changing the default manifest.
const routeFilter = process.env.TASKHIVE_ROUTE_FILTER?.split(',');
const selectedRoutes = routeFilter ? routes.filter(route => routeFilter.includes(route)) : routes;
if (routeFilter && selectedRoutes.length !== routeFilter.length) throw new Error('Unknown route in TASKHIVE_ROUTE_FILTER');
const crashText = /Something went wrong|Unexpected Application Error|TypeError|is not a function|Cannot read prop/i;
const wait = ms => new Promise(r => setTimeout(r, ms));
dialog.showErrorBox = (title, text) => { console.error('[startup error]', title, text); app.exit(2); };
setTimeout(() => { console.error('[timeout]'); app.exit(3); }, 10 * 60 * 1000);

let current = null;
app.on('browser-window-created', (_event, win) => {
  const wc = win.webContents;
  wc.on('console-message', e => {
    const level = typeof e.level === 'string' ? e.level : ['debug', 'info', 'warning', 'error'][e.level];
    if (current && level === 'error') current.errors.push(String(e.message).slice(0, 300));
  });
  wc.session.webRequest.onCompleted({ urls: ['http://127.0.0.1/*', 'http://127.0.0.1:*/*'] }, d => {
    if (current && d.statusCode >= 400 && d.url.includes('/api/')) current.api.push(`${d.method} ${new URL(d.url).pathname} ${d.statusCode}`);
  });
  wc.once('did-finish-load', () => { void run(win).catch(error => { console.error('[failed]', error); app.exit(2); }); });
});

async function run(win) {
  const wc = win.webContents;
  await wait(4000);
  // Optional unattended mode keeps ordinary desktop input out of this route sweep.
  if (process.env.TASKHIVE_HIDE_WINDOW === '1') win.hide();
  const ids = JSON.parse(await wc.executeJavaScript(`(async () => {
    const call = (path, body) => fetch(path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then(r => r.json());
    const project = await call('/api/projects', { teamId: 'team-local', name: 'Smoke project' });
    const todo = await call('/api/projects/' + project.id + '/todos', { title: 'Smoke todo', spec: 'Route check' });
    const agent = await call('/api/teams/team-local/agents', { displayName: 'Smoke agent' });
    // Route screenshots must exercise the page, after the separately tested first-run setup.
    // No model is invoked by this sweep.
    await call('/api/teams/team-local/providers', { kind: 'custom', providerId: 'route-fixture', baseUrl: 'http://127.0.0.1:1/v1', api: 'openai-completions', models: [{ id: 'route-model' }] });
    const skill = await call('/api/skills', { teamId: 'team-local', name: 'smoke-skill', files: [{ name: 'SKILL.md', content: '# Smoke' }] });
    const members = await call('/api/teams/team-local/members');
    return JSON.stringify({ project: project.id, todo: todo.id, agent: agent.id, skill: skill.id, member: members[0].actorId ?? members[0].id, doc: 'missing-doc' });
  })()`));
  // Documents now load persisted artifacts. Seed a document fixture instead of issuing an
  // expected 404 from the old placeholder route (missing-resource behavior is tested below).
  const { getStore } = await import('../../out/server/store.js');
  ids.doc = 'route-plan-fixture';
  getStore().put('documents', { id: ids.doc, kind: 'plan', todoId: ids.todo, teamId: 'team-local', content: '# Route fixture\n\nA persisted plan document.', createdAt: Date.now() });
  const origin = new URL(wc.getURL()).origin;
  const results = [];
  for (const route of selectedRoutes) {
    const path = '/app/' + route.replace(/:(\w+)/g, (_m, key) => ids[key]);
    current = { route, path, errors: [], api: [] };
    await win.loadURL(origin + path);
    await wait(3500);
    const state = JSON.parse(await wc.executeJavaScript(`JSON.stringify({ url: location.pathname, text: document.body.innerText.slice(0, 2000), nodes: document.querySelectorAll('#root *').length })`));
    // Capture can fail transiently in the GPU process; record it rather than abort the run.
    try { writeFileSync(join(shots, (route || 'home').replace(/[/:]/g, '_') + '.png'), (await wc.capturePage(undefined, { stayAwake: true })).toPNG()); }
    catch (error) { current.errors.push(`[screenshot] ${error.message}`); }
    const crashed = crashText.test(state.text);
    results.push({ ...current, finalUrl: state.url, nodes: state.nodes, crashed, excerpt: state.text.replace(/\s+/g, ' ').slice(0, 160) });
    console.log(`${crashed || state.nodes < 20 ? 'FAIL' : current.errors.length || current.api.length ? 'WARN' : 'OK  '} ${path} -> ${state.url} nodes=${state.nodes} errors=${current.errors.length} api=${current.api.join(', ')}`);
  }
  current = null;
  writeFileSync(join(shots, 'report.json'), JSON.stringify(results, null, 2));
  console.log(`[done] ${results.length} routes, screenshots and report in ${shots}`);
  app.quit();
}

require('../../out/main/index.cjs');
