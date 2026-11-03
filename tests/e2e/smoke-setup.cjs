// Actual desktop bridge + setup UI, using a fresh profile and no external model calls.
// Run after build: electron tests/e2e/smoke-setup.cjs
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
process.env.TASKHIVE_USER_DATA = mkdtempSync(join(tmpdir(), 'taskhive-setup-ui-'));
process.env.TASKHIVE_PORT = '0';
const shots = process.env.TASKHIVE_SHOTS ?? join(tmpdir(), 'taskhive-setup-shots');
mkdirSync(shots, { recursive: true });
dialog.showErrorBox = (title, text) => { console.error(title, text); app.exit(2); };
setTimeout(() => { console.error('setup smoke timeout'); app.exit(3); }, 90000).unref();
const pause = () => new Promise(resolve => setTimeout(resolve, 75));
app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', () => { void run(win).catch(error => { console.error(error); app.exit(2); }); });
});
async function run(win) {
  const wc = win.webContents;
  const js = code => wc.executeJavaScript(code);
  const until = async code => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) { if (await js(code)) return; await pause(); }
    throw new Error(`Timed out: ${code}\n${await js('document.body.innerText')}`);
  };
  const click = async text => {
    const lookup = `[...document.querySelectorAll('[role=dialog] button')].find(n => n.textContent.trim() === ${JSON.stringify(text)})`;
    await until(`(() => { const button = ${lookup}; return !!button && !button.disabled && button.getAttribute('aria-disabled') !== 'true'; })()`);
    await js(`${lookup}.click()`);
  };
  const fill = (selector, value) => js(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (!node) throw new Error('Missing input'); Object.getOwnPropertyDescriptor(node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(node, ${JSON.stringify(value)}); node.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await js(`localStorage.setItem('tds.locale', 'en')`);
  await win.loadURL(wc.getURL());
  await until(`document.querySelector('[role=dialog]')?.innerText.includes('Team setup')`);
  const base = new URL(wc.getURL()).origin;
  const call = async (path, method = 'GET', body) => {
    const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json(); assert.ok(response.ok, JSON.stringify(result)); return result;
  };
  await until(`(async () => (await (await fetch('/api/teams/team-local/machines')).json()).some(m => m.isOnline))()`);
  assert.equal(await js(`!!document.querySelector('[role=dialog] button[aria-label="Add machine"]')`), false);
  assert.ok(await js(`document.querySelector('[role=dialog]').innerText.includes('Built-in runtime')`));
  writeFileSync(join(shots, 'runtime.png'), (await wc.capturePage(undefined, { stayAwake: true })).toPNG());
  await js(`document.querySelector('[role=dialog] button[aria-label="close"]').click()`);
  await fill('textarea', 'Preserve this onboarding draft');
  await js(`document.querySelector('button[aria-label="Send"]').click()`);
  await until(`!!document.querySelector('[role=dialog]')`);
  assert.equal(await js('document.querySelector("textarea").value'), 'Preserve this onboarding draft');
  assert.equal((await call('/api/teams/team-local/chief/threads')).threads.length, 0);
  await call('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'setup-fixture', label: 'Setup fixture', baseUrl: 'http://127.0.0.1:1/v1', api: 'openai-completions', models: [{ id: 'fixture-model' }] });
  // This fixture bypasses ProviderAddModal's onSaved reload, so use the visible refresh action.
  await js(`document.querySelector('[role=dialog] button[aria-label="Refresh machine info"]').click()`);
  await until(`![...document.querySelectorAll('[role=dialog] button')].find(n => n.textContent.trim() === 'Next')?.disabled`);
  await click('Next');
  await click('Create chief');
  assert.equal(await js(`document.querySelector('[role=dialog] input').value`), 'Chief');
  assert.ok(await js(`document.querySelector('[role=dialog]').innerText.includes('fixture-model')`));
  // A failed bind must keep the new agent and retry binding, rather than create duplicates.
  await js(`(() => { const original = window.fetch; let fail = true; window.fetch = function(input, options) { if (fail && String(input).endsWith('/api/teams/team-local/chief') && options?.method === 'PATCH') { fail = false; return Promise.resolve(new Response(JSON.stringify({ error: 'Fixture bind failure' }), { status: 503, headers: { 'content-type': 'application/json' } })); } return original.apply(this, arguments); }; })()`);
  await click('Create');
  await until(`document.querySelector('[role=dialog]')?.innerText.includes('Create failed:')`);
  assert.equal((await call('/api/teams/team-local/members')).filter(m => m.memberType === 'agent').length, 1);
  await click('Create');
  await until(`document.querySelector('[role=dialog]')?.innerText.includes('Create agent')`);
  assert.ok((await call('/api/teams/team-local/chief')).agentActor);
  assert.equal((await call('/api/teams/team-local/members')).filter(m => m.memberType === 'agent').length, 1);
  writeFileSync(join(shots, 'team.png'), (await wc.capturePage(undefined, { stayAwake: true })).toPNG());
  await click('Next');
  await click('Add another project');
  await fill('[role=dialog] input', 'Setup UI project');
  await click('Next');
  await js(`[...document.querySelectorAll('[role=radio]')].find(n => n.innerText.includes('No repository yet')).click()`);
  await click('Create and enter the workspace');
  await until(`!document.querySelector('[role=dialog]')`);
  assert.ok((await call('/api/projects?teamId=team-local')).some(p => p.name === 'Setup UI project'));
  await win.loadURL(base + '/app/onboarding');
  await until(`location.pathname === '/app/' && !location.search`);
  assert.equal(await js(`!!document.querySelector('[role=dialog]')`), false);
  // Fail activation after the registry write. Retry must enroll/start again, not just refetch
  // the now-existing offline registry row. The real bridge and executor process still run.
  await js(`(() => { const original = window.fetch; let fail = true; window.fetch = async function(input, options) { const response = await original.apply(this, arguments); if (fail && String(input).endsWith('/api/machine/enroll') && options?.method === 'POST' && response.ok) { fail = false; const registration = await response.json(); return new Response(JSON.stringify({ ...registration, token: 'invalid-fixture-token' }), { status: 200, headers: { 'content-type': 'application/json' } }); } return response; }; })()`);
  const machine = (await call('/api/teams/team-local/machines'))[0];
  await call(`/api/teams/team-local/machines/${machine.id}`, 'DELETE');
  await until(`[...document.querySelectorAll('button')].some(n => n.innerText.trim() === 'Set up')`);
  await js(`[...document.querySelectorAll('button')].find(n => n.innerText.trim() === 'Set up').click()`);
  await until(`!!document.querySelector('[role=dialog] [role=alert]')`);
  assert.ok((await call('/api/teams/team-local/machines')).length, 'enrollment persisted before activation failed');
  await click('Retry');
  await until(`(async () => (await (await fetch('/api/teams/team-local/machines')).json()).some(m => m.isOnline))()`);
  await until(`!document.querySelector('[role=dialog] [role=alert]')`);
  await js(`document.querySelector('[role=dialog] button[aria-label="close"]').click()`);
  await until(`![...document.querySelectorAll('button')].some(n => n.innerText.trim() === 'Set up')`);
  const provider = (await call('/api/teams/team-local/providers')).providers[0];
  await call(`/api/teams/team-local/providers/${provider.id}`, 'DELETE');
  await until(`[...document.querySelectorAll('button')].some(n => n.innerText.trim() === 'Set up')`);
  console.log(`[passed] desktop auto-enrollment, hidden machine step, draft guard, Chief defaults/binding retry, inline project, completed redirect, activation failure retry, live provider deletion; screenshots: ${shots}`);
  app.quit();
}
require('../../out/main/index.cjs');
