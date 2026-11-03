// Real-pointer regression for the runtime and model menus in the create-agent modal.
// Uses isolated data and a fake Codex catalog; never invokes a model or the owner's CLIs.
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, rmSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const root = resolve(__dirname, '../..');
const scratch = mkdtempSync(join(tmpdir(), 'taskhive-create-agent-'));
const bin = join(scratch, 'codex');
// Only the fixture child runs Electron as Node; the app's renderer remains normal.
const script = join(scratch, 'fake-codex.mjs');
writeFileSync(script, readFileSync(join(root, 'tests/integration/fixtures/fake-codex.mjs'), 'utf8'));
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
writeFileSync(bin, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quote(process.execPath)} ${quote(script)} "$@"\n`); chmodSync(bin, 0o755);
process.env.TASKHIVE_RUNTIME_DISCOVERY = 'override'; process.env.TASKHIVE_CODEX_BIN = bin;
for (const runtime of ['CLAUDE_CODE', 'DSH', 'ZCODE']) process.env[`TASKHIVE_${runtime}_BIN`] = '';
process.env.TASKHIVE_USER_DATA = join(scratch, 'desktop'); process.env.TASKHIVE_DATA_DIR = join(scratch, 'data'); process.env.TASKHIVE_PORT = '0';
let done = false;
dialog.showErrorBox = (title, message) => { console.error(title, message); app.exit(2); };
const timer = setTimeout(() => { console.error('Create-agent UI timed out'); app.exit(3); }, 60000);
app.on('quit', () => { clearTimeout(timer); rmSync(scratch, { recursive: true, force: true }); });
app.on('browser-window-created', (_, win) => win.webContents.once('did-finish-load', () => { void run(win).catch(error => { console.error(error); app.exit(2); }); }));
async function run(win) {
  if (done) return; done = true;
  const wc = win.webContents; const js = code => wc.executeJavaScript(code);
  const base = new URL(wc.getURL()).origin;
  const call = async (path, method = 'GET', body) => { const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); const value = await response.json(); assert.ok(response.ok, `${path}: ${response.status}`); return value; };
  const until = async (fn, label) => { for (let n = 0; n < 150; n++) { if (await fn()) return; await new Promise(ok => setTimeout(ok, 100)); } throw new Error(`Timed out: ${label}`); };
  const target = (role, label) => `([...document.querySelectorAll('[role=dialog] ${role === 'menuitem' ? '[role=menuitem]' : 'button'}')].find(n => n.getAttribute('aria-label')===${JSON.stringify(label)} || n.textContent.trim()===${JSON.stringify(label)}${role === 'menuitem' ? ` || n.firstElementChild?.textContent.trim()===${JSON.stringify(label)}` : ''}))`;
  const pointer = async (role, label) => {
    await until(() => js(`!!${target(role, label)}`), `control ${label}`);
    // Wait for modal animation/scrolling to settle, then test native hit targeting.
    if (role !== 'menuitem') await js(`${target(role, label)}.scrollIntoView({block:'nearest',inline:'nearest'})`);
    await new Promise(ok => setTimeout(ok, 100));
    const point = await js(`(() => { const node=${target(role, label)}; const r=node.getBoundingClientRect(); const x=r.x+r.width/2,y=r.y+r.height/2; const hit=document.elementFromPoint(x,y); return {x:Math.round(x),y:Math.round(y),reachable:hit===node||node.contains(hit)}; })()`);
    assert.ok(point.reachable, `${label} must be clickable inside the modal without clipping or a following field covering it`);
    wc.sendInputEvent({type:'mouseDown',x:point.x,y:point.y,button:'left',clickCount:1});
    wc.sendInputEvent({type:'mouseUp',x:point.x,y:point.y,button:'left',clickCount:1});
    await new Promise(ok => setTimeout(ok, 100));
  };
  await until(async () => (await call('/api/teams/team-local/machines')).some(m => m.isOnline), 'desktop enrollment');
  await call('/api/teams/team-local/runtimes/refresh', 'POST', {});
  const models = ['pi-fixture', ...Array.from({length: 16}, (_, i) => `pi-fixture-${String(i + 1).padStart(2, '0')}`)];
  await call('/api/teams/team-local/providers', 'POST', {kind:'custom',providerId:'fixture',label:'Fixture',api:'openai-completions',baseUrl:'http://127.0.0.1:9/v1',models:models.map(id => ({id}))});
  const chief = await call('/api/teams/team-local/agents', 'POST', {displayName:'Fixture Chief',provider:'fixture',modelId:'pi-fixture'});
  await call('/api/teams/team-local/chief', 'PATCH', {agent:{agentId:chief.id}});
  await js("localStorage.setItem('tds.locale','en')"); await win.loadURL(base + '/app/team');
  await until(() => js("[...document.querySelectorAll('button')].some(n=>n.textContent.trim()==='Create agent')"), 'create tile');
  await js("[...document.querySelectorAll('button')].find(n=>n.textContent.trim()==='Create agent').click()");
  await until(() => js("!!document.querySelector('[role=dialog] input')"), 'agent modal');
  const layout = () => js(`(() => {
    const dialog = document.querySelector('[role=dialog]');
    const panel = dialog.querySelector('[aria-label=close]').parentElement.parentElement;
    const rect = el => { const {x,y,width,height}=el.getBoundingClientRect(); return {x,y,width,height}; };
    return {panel:rect(panel), model:rect(${target('button','pi-fixture')})};
  })()`);
  const hit = label => js(`(() => {
    const n=[...document.querySelectorAll('[role=dialog] [role=menuitem]')].find(n=>n.textContent.startsWith(${JSON.stringify(label)}));
    if (!n) return false;
    const r=n.getBoundingClientRect(); const el=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return el===n||n.contains(el);
  })()`);
  const failures = [];
  win.setMinimumSize(0, 0);
  for (const [width,height] of [[1200,900],[900,500]]) {
    win.setContentSize(width,height);
    await until(() => js(`innerWidth===${width} && innerHeight<=${height}`), 'window resize');
    await js(`${target('button','Runtime')}.scrollIntoView({block:'nearest'})`);
    const beforeRuntime = await layout();
    await pointer('button','Runtime');
    if (JSON.stringify(await layout()) !== JSON.stringify(beforeRuntime)) failures.push(`Runtime menu moved the form or resized the dialog at ${width}x${height}`);
    for (const label of ['Pi','Claude Code','Codex','DeepSeek Harness','ZCode']) {
      if (!await hit(label === 'Pi' ? 'Built-in (pi)' : label)) failures.push(`${label} menu entry is clipped at ${width}x${height}`);
    }
    await pointer('menuitem','Codex');
    await until(() => js("document.querySelector('[role=dialog]').textContent.includes('GPT Fake')"), 'external catalog');
    await pointer('button','Runtime'); await pointer('menuitem','Built-in (pi)');
    await until(() => js("document.querySelector('[role=dialog]').textContent.includes('pi-fixture')"), 'pi catalog restored');
    await js(`${target('button','pi-fixture')}.scrollIntoView({block:'nearest'})`);
    const beforeModel = await layout();
    await pointer('button','pi-fixture');
    if (JSON.stringify(await layout()) !== JSON.stringify(beforeModel)) failures.push(`Model menu moved the form or resized the dialog at ${width}x${height}`);
    const last = models.at(-1);
    // Scroll only the list with a real wheel event, without moving the form.
    const menu = await js(`(() => {
      const n=document.querySelector('[role=dialog] [role=menu]');
      const r=n.getBoundingClientRect();
      return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),top:r.top,bottom:r.bottom,viewport:innerHeight};
    })()`);
    assert.ok(menu.top >= 0 && menu.bottom <= menu.viewport, 'model menu must fit the viewport');
    if (height === 500) assert.ok(menu.bottom < beforeModel.model.y, 'model menu should open upwards when there is more room above');
    wc.sendInputEvent({type:'mouseMove',x:menu.x,y:menu.y});
    for (let n = 0; n < 8 && !await hit(last); n++) {
      wc.sendInputEvent({type:'mouseWheel',x:menu.x,y:menu.y,deltaX:0,deltaY:-1200,canScroll:true});
      await new Promise(ok => setTimeout(ok, 120));
    }
    await until(() => hit(last), 'last model reachable after scrolling');
    assert.deepEqual(await layout(), beforeModel, 'scrolling the menu must not move the form');
    await pointer('menuitem',last);
    await until(() => js(`!!${target('button',last)}`), 'model selection');
    await pointer('button','Runtime'); await pointer('menuitem','Codex');
    await pointer('button','Runtime'); await pointer('menuitem','Built-in (pi)');
  }
  assert.deepEqual(failures, []);
  await pointer('button','Runtime');
  wc.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  wc.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await until(() => js("!!document.querySelector('[role=dialog]') && !document.querySelector('[role=menu]')"), 'Escape closes only the menu');
  await pointer('button','pi-fixture');
  wc.sendInputEvent({type:'mouseDown',x:12,y:12,button:'left',clickCount:1});
  wc.sendInputEvent({type:'mouseUp',x:12,y:12,button:'left',clickCount:1});
  await until(() => js("!!document.querySelector('[role=dialog]') && !document.querySelector('[role=menu]')"), 'outside click closes the menu');
  await pointer('button','Runtime'); await pointer('menuitem','Codex');
  await js("(() => {const n=document.querySelector('[role=dialog] input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,'Created through runtime picker');n.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await pointer('button','Create');
  await until(() => js("!document.querySelector('[role=dialog]')"), 'agent creation');
  const created = (await call('/api/teams/team-local/agents')).find(a => a.displayName === 'Created through runtime picker');
  assert.equal(created.runtime,'codex'); assert.equal(created.provider,'codex'); assert.equal(created.modelId,'gpt-fake'); assert.equal(created.thinkingLevel,null);
  console.log('PASS: create-agent menus preserve dialog layout, allow real pointer selection at both sizes, and persist the selected runtime and model');
  clearTimeout(timer); app.quit();
}
require('../../out/main/index.cjs');
