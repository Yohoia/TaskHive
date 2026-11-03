// UI acceptance of the todo run against the production renderer, the local API, the forked
// executor and real Git, through the original's run UI: bind repository → Start (plan first) →
// plan document card / artifact panel → revise plan → version compare → plan document route →
// Confirm → changes diff (panel and route) → request changes → AI review + automatic revision → run
// history → Done with merge → rerun and read the past run.
const { app, dialog } = require('electron');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const directory = mkdtempSync(join(tmpdir(), 'taskhive-task-e2e-'));
mkdirSync(join(__dirname, '../../docs/screenshots'), { recursive: true });
process.env.TASKHIVE_USER_DATA = join(directory, 'desktop');
process.env.TASKHIVE_DATA_DIR = join(directory, 'data');
process.env.TASKHIVE_PORT = '0';
process.env.TASKHIVE_RUNTIME_DISCOVERY = 'override';
const repo = join(directory, 'repo'); mkdirSync(repo);
const git = args => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
git(['init', '-b', 'main']); writeFileSync(join(repo, 'README.md'), '# Fixture\n'); git(['add', '.']);
git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-m', 'initial']);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = require('node:assert/strict');
let model, timer, mergeMode = 'resolve';
dialog.showErrorBox = (title, text) => { console.error(title, text); app.exit(2); };
app.on('quit', () => { clearTimeout(timer); model?.close(); rmSync(directory, { recursive: true, force: true }); });
app.on('browser-window-created', (_event, win) => {
  const errors = [];
  win.webContents.on('console-message', e => { if (e.level === 'error' || e.level === 3) errors.push(e.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      win.setSize(1400, 900);
      const base = new URL(win.webContents.getURL()).origin;
      const request = async (path, method = 'GET', body) => {
        const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
        const row = res.status === 204 ? null : await res.json(); assert.ok(res.ok, `${res.status}: ${JSON.stringify(row)}`); return row;
      };
      const js = source => win.webContents.executeJavaScript(source);
      const until = async (fn, label) => { for (let i = 0; i < 300; i++) { if (await fn()) return; await wait(100); } throw Error(`Timed out: ${label}`); };
      const text = () => js('document.body.innerText');
      const shows = async (needle, label) => until(async () => (await text()).includes(needle), label ?? needle);
      const CONTROLS = `[...document.querySelectorAll('button,[role="button"],[role="link"],[role="menuitem"],[role="tab"]')]`;
      // `which`: 'first' | 'last' match; `by`: visible text, its prefix, one of its lines (a row with an
      // avatar initial before the name), or the accessible label.
      const find = (label, { by = 'text', which = 'first' } = {}) => `(()=>{const m=${CONTROLS}.filter(b=>${by === 'label'
        ? `b.getAttribute('aria-label')===${JSON.stringify(label)}`
        : by === 'prefix' ? `b.innerText.trim().startsWith(${JSON.stringify(label)})`
        : by === 'line' ? `b.innerText.split('\\n').some(l=>l.trim()===${JSON.stringify(label)})` : `b.innerText.trim()===${JSON.stringify(label)}`});return m[${which === 'last' ? 'm.length-1' : '0'}];})()`;
      const present = (label, options) => js(`!!${find(label, options)}`);
      const enabled = (label, options) => js(`(()=>{const b=${find(label, options)};return !!b && !b.disabled && b.getAttribute('aria-disabled')!=='true';})()`);
      const click = async (label, options) => {
        await until(() => enabled(label, options), `enabled control ${label}`);
        await js(`${find(label, options)}.click()`);
        await wait(150);
      };
      const type = async (ariaLabel, value) => {
        await until(() => js(`!!document.querySelector('textarea[aria-label=${JSON.stringify(ariaLabel)}],input[aria-label=${JSON.stringify(ariaLabel)}]')`), `field ${ariaLabel}`);
        await js(`(()=>{const i=document.querySelector('textarea[aria-label=${JSON.stringify(ariaLabel)}],input[aria-label=${JSON.stringify(ariaLabel)}]');const proto=i.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(i,${JSON.stringify(value)});i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await wait(200);
      };
      // A diff row's code text is its own element; the composer's bubble never equals it.
      const diffRow = async code => until(() => js(`[...document.querySelectorAll('div')].some(d=>d.innerText===${JSON.stringify(code)})`), `diff row ${code}`);
      const todoState = async id => request(`/api/todos/${id}`);
      const buildOf = async id => request(`/api/builds/${(await todoState(id)).latestBuildId}`);

      await js("localStorage.setItem('tds.locale','zh'); localStorage.setItem('tds-theme','light')");
      await request('/api/user/me', 'PATCH', { notificationPrefs: { push: false } });
      // Enroll through the real preload bridge and observe the fork's readiness/count events.
      await js("window.machineEvents=[]; window.__TDS_DESKTOP__.machine.onState(s=>window.machineEvents.push(s)); true;");
      await win.loadURL(`${base}/app/resources/machines`);
      // First-run setup now registers the eligible desktop automatically. Its own UI is
      // covered by smoke-setup; close it here before testing the machine management page.
      await until(async () => (await request('/api/teams/team-local/machines')).some(m => m.isOnline), 'setup auto-enrolled machine');
      await js(`document.querySelector('[role="dialog"] button[aria-label="close"]')?.click()`);
      await shows('管理这台电脑');
      const machine = (await request('/api/teams/team-local/machines'))[0];
      assert.ok(machine.isOnline);
      assert.equal((await js('window.__TDS_DESKTOP__.machine.getState()')).machineId, machine.id);
      await click('管理这台电脑'); await shows('接受新任务');
      await type('机器名称', 'E2E local worker'); await click('保存');
      await until(async () => (await request(`/api/teams/team-local/machines/${machine.id}`)).name === 'E2E local worker', 'machine renamed');

      // Local adaptation: bind the project to the fixture repository.
      await win.loadURL(`${base}/app/project/project-local/settings`);
      await shows('绑定本机仓库', 'repository binding UI');
      await type('Git 仓库的绝对路径', repo);
      await click('绑定本机仓库');
      await until(async () => !!(await request('/api/projects/project-local')).localPath, 'repository saved');
      await request('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'e2e', label: 'E2E fixture', baseUrl: `http://127.0.0.1:${model.address().port}/v1`, api: 'openai-completions', apiKey: 'fixture-test-key', models: [{ id: 'task-model' }] });
      const agent = await request('/api/teams/team-local/agents', 'POST', { displayName: 'E2E coder', provider: 'e2e', modelId: 'task-model', runPresets: [{ id: 'ui-alternate', runtime: 'pi', provider: 'e2e', modelId: 'task-model', thinkingLevel: 'off' }] });
      await request('/api/teams/team-local/agents', 'POST', { displayName: 'E2E reviewer', provider: 'e2e', modelId: 'task-model' });
      const todo = await request('/api/projects/project-local/todos', 'POST', { title: 'Milestone 2 acceptance', spec: 'Create result.txt and verify it.' });
      await request(`/api/todos/${todo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });

      // Start with a plan from the start sheet.
      await win.loadURL(`${base}/app/todo/${todo.id}`);
      await click('开始');
      await shows('开始任务', 'start sheet');
      // Use a real pointer: DOM .click() would hide the old bug where a following
      // machine row covered the run-config dropdown inside the modal.
      await shows('pi · task-model · off');
      const point = await js(`(() => { const b=${find('pi · task-model · off')}; const r=b.getBoundingClientRect(); const x=r.x+r.width/2,y=r.y+r.height/2; const hit=document.elementFromPoint(x,y); return {x:Math.round(x),y:Math.round(y),reachable:b===hit||b.contains(hit)}; })()`);
      assert.ok(point.reachable, 'the saved run configuration is reachable above following controls');
      win.webContents.sendInputEvent({ type: 'mouseDown', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      await until(async () => (await todoState(todo.id)).assignment.build.presetId === 'ui-alternate', 'pointer selects the run preset');
      await click('E2E local worker');
      await click('先做规划');
      await until(async () => (await todoState(todo.id)).phase === 'confirm', 'planning done');
      assert.equal((await buildOf(todo.id)).pinnedMachineId, machine.id);
      const plan1 = (await buildOf(todo.id)).planDocId;
      assert.ok(plan1, 'the Build names its plan document');
      // The plan turn's [plan](doc:…) marker renders as a document card; it opens the artifact panel.
      await click('方案 · v1', { by: 'prefix' });
      await shows('Write result.txt', 'plan in the artifact panel');
      await until(() => enabled('确认'), 'confirm control');

      // Revise the plan: a second version, then compare v1 → v2.
      await type('请求修改…', 'Refine the plan');
      await click('发送', { by: 'label' });
      await until(async () => { const b = await buildOf(todo.id); return (await todoState(todo.id)).phase === 'confirm' && b.planDocId !== plan1; }, 'plan revision done');
      await shows('Refine the verification steps', 'revised plan shown');
      await click('版本', { by: 'label' });
      await click('与其他版本对比…', { by: 'prefix' });
      await click('v1 ·', { by: 'prefix', which: 'last' });
      await shows('v1 → v2', 'plan comparison');
      const plan2 = (await buildOf(todo.id)).planDocId;
      await win.loadURL(`${base}/app/document/${plan2}?kind=plan`);
      await shows('Run a Node verification', 'plan document route');
      assert.ok((await text()).includes('v2'), 'document route shows the version');

      // Confirm → the implementation turn → review with a changes document.
      await win.loadURL(`${base}/app/todo/${todo.id}?tab=chat`);
      await click('确认');
      await until(async () => (await todoState(todo.id)).phase === 'review', 'build done');
      const changes1 = (await buildOf(todo.id)).changesDocId;
      assert.ok(changes1, 'the Build names its changes document');
      await shows('result.txt', 'changes in the artifact panel');
      await click('result.txt', { by: 'prefix' });
      await diffRow('first');
      assert.equal(git(['status', '--porcelain']), '', 'the bound repository stays untouched before merge');
      await win.loadURL(`${base}/app/document/${changes1}?kind=changes`);
      await shows('result.txt', 'changes document route');

      // Request changes on the implement side.
      await win.loadURL(`${base}/app/todo/${todo.id}?tab=chat`);
      await type('请求修改…', 'Change result to second');
      await click('发送', { by: 'label' });
      await until(async () => (await todoState(todo.id)).phase === 'review' && (await buildOf(todo.id)).changesDocId !== changes1, 'revision done');
      await click('result.txt', { by: 'prefix' });
      await diffRow('second');

      // Observe a live independent reviewer and stop it without offering to discard producer edits.
      await click('AI 审核', { by: 'label' });
      await click('选择审核 Agent', { by: 'prefix' });
      await click('E2E reviewer', { by: 'line', which: 'last' });
      await type('希望 Agent 审核时重点关注什么？（可选）', 'slow review');
      await click('开始审核', { by: 'label' });
      await shows('Partial independent review', 'streaming reviewer output');
      await shows('AI 审核进行中… · E2E reviewer', 'live reviewer identity');
      writeFileSync(join(__dirname, '../../docs/screenshots/phase4-ai-review-live.png'), (await win.capturePage()).toPNG());
      const workerState = await js('window.__TDS_DESKTOP__.machine.getState()');
      assert.equal(workerState.running, 1); assert.equal(workerState.status, 'running');
      await win.loadURL(`${base}/app/resources/machines/${machine.id}`);
      await shows('正在运行 1 个轮次'); await shows('Milestone 2 acceptance');
      writeFileSync(join(__dirname, '../../docs/screenshots/phase4-local-machine.png'), (await win.capturePage()).toPNG());
      await win.loadURL(`${base}/app/todo/${todo.id}`); await shows('Partial independent review');

      await click('停止', { by: 'label' });
      assert.equal((await text()).includes('丢弃本轮修改——方案和代码回到上一个版本'), false, 'read-only review stop has no discard control');
      await click('停止', { which: 'last' });
      await until(async () => (await todoState(todo.id)).phase === 'review' && (await buildOf(todo.id)).runs.at(-1).status === 'cancelled', 'review cancelled at human gate');
      assert.equal(git(['show', `${(await buildOf(todo.id)).headSha}:result.txt`]), 'second');

      // Start another review; its critique triggers a producer revision, then human review again.
      await click('AI 审核', { by: 'label' });
      await click('选择审核 Agent', { by: 'prefix' });
      await click('E2E reviewer', { by: 'line', which: 'last' });
      await click('开始审核', { by: 'label' });
      await until(async () => (await todoState(todo.id)).phase === 'review' && git(['show', `${(await buildOf(todo.id)).headSha}:result.txt`]) === 'reviewed', 'AI review and automatic revision done');
      await shows('Independent review findings', 'reviewer critique in conversation');
      await click('查看附言');
      await shows('slow review', 'persisted review focus note');

      // Run history lists the current run.
      await click('运行历史', { by: 'label' });
      await shows('第 1 次运行', 'run history');
      assert.ok((await text()).includes('当前'), 'current run badge');
      await click('第 1 次运行', { by: 'prefix' });

      // Done merges the Build's changes into the default branch.
      await click('完成');
      await shows('将改动合并到默认分支', 'merge confirmation');
      await click('完成', { which: 'last' });
      await until(async () => (await todoState(todo.id)).phase === 'done', 'task done');
      assert.equal(git(['show', 'main:result.txt']), 'reviewed', 'merged into the default branch after review');
      writeFileSync(join(__dirname, '../../docs/screenshots/phase4-milestone2-task.png'), (await win.capturePage()).toPNG());

      // A rerun keeps the first run readable from history, without run controls.
      await click('运行历史', { by: 'label' });
      await click('重跑', { which: 'last' });
      await click('先做规划');
      await until(async () => (await todoState(todo.id)).phase === 'confirm' && (await todoState(todo.id)).buildHistory.length === 2, 'second plan done');
      await click('运行历史', { by: 'label' });
      await click('第 1 次运行', { by: 'prefix' });
      await shows('这是第 1 次运行的历史记录，仅供查看', 'past run is read-only');
      assert.equal(await present('确认'), false, 'a past run has no confirm control');
      await click('回到最新');
      await until(() => enabled('确认'), 'latest run controls back');

      // Real conflict: isolated agent resolution returns to a new human Diff gate.
      writeFileSync(join(repo, 'conflict.txt'), 'base\n'); git(['add', 'conflict.txt']);
      git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'conflict base']);
      const conflict = await request('/api/projects/project-local/todos', 'POST', { title: 'conflict task', spec: 'Preserve task and target changes.' });
      await request(`/api/todos/${conflict.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
      await request('/api/projects/project-local/builds', 'POST', { todoIds: [conflict.id], withPlan: false });
      await until(async () => (await todoState(conflict.id)).phase === 'review', 'conflict task ready');
      const oldDoc = (await buildOf(conflict.id)).changesDocId;
      writeFileSync(join(repo, 'conflict.txt'), 'user\n'); git(['add', 'conflict.txt']);
      git(['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-qm', 'user target change']);
      const target = git(['rev-parse', 'main']); mergeMode = 'slow';
      await win.loadURL(`${base}/app/todo/${conflict.id}`);
      await click('完成'); await shows('将改动合并到默认分支'); await click('完成', { which: 'last' });
      await shows('Resolving the real merge conflict', 'live merge output');
      await shows('正在解决合并冲突…', 'live merge phase');
      assert.equal(git(['rev-parse', 'main']), target);
      mergeMode = 'resolve';
      await until(async () => (await todoState(conflict.id)).phase === 'review' && (await buildOf(conflict.id)).changesDocId !== oldDoc, 'resolved diff ready');
      await shows('冲突已处理，请检查新的 Diff 后再次确认合并。', 'human merge gate');
      assert.equal(git(['rev-parse', 'main']), target);
      assert.equal(readFileSync(join(repo, 'conflict.txt'), 'utf8'), 'user\n');
      await click('conflict.txt', { by: 'prefix' }); await diffRow('agent');
      await until(async () => !(await text()).includes('正在解决合并冲突…'), 'start notification dismissed');
      writeFileSync(join(__dirname, '../../docs/screenshots/phase4-merge-resolution.png'), (await win.capturePage()).toPNG());
      await click('完成'); await shows('将改动合并到默认分支'); await click('完成', { which: 'last' });
      await until(async () => (await todoState(conflict.id)).phase === 'done', 'resolved merge done after second confirmation');
      assert.equal(readFileSync(join(repo, 'conflict.txt'), 'utf8'), 'agent\nuser\n');
      // A question-only plan parks without a plan/Confirm; answer with radio, checkboxes and text.
      const questionTodo = await request('/api/projects/project-local/todos', 'POST', { title: 'question fixture', spec: 'Ask before planning the data shape.' });
      await request(`/api/todos/${questionTodo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
      await request('/api/projects/project-local/builds', 'POST', { todoIds: [questionTodo.id], withPlan: true });
      await until(async () => (await todoState(questionTodo.id)).phase === 'confirm', 'question parked');
      const questionBuild = await buildOf(questionTodo.id); const questionDocId = questionBuild.runs.at(-1).questionDocIds[0];
      assert.equal(questionBuild.planDocId, null);
      await win.loadURL(`${base}/app/todo/${questionTodo.id}`); await shows('Agent 需要你的输入');
      assert.equal(await present('确认'), false, 'asking alone must not offer plan confirmation');
      const choose = async (label, last = false) => {
        const selector = `[...document.querySelectorAll('[role=radio],[role=checkbox]')].filter(e=>e.getAttribute('aria-label')===${JSON.stringify(label)})`;
        await until(() => js(`${selector}.length>0`), `question choice ${label}`);
        await js(`(()=>{const rows=${selector};rows[${last ? 'rows.length-1' : '0'}].click()})()`);
      };
      assert.equal(await enabled('发送回答'), false);
      await choose('SQLite'); await choose('搜索'); await choose('导出'); await choose('其他', true);
      await type('数据保留多久？ · 其他', '90 天');
      // Unsubmitted drafts survive normal in-app navigation without being submitted or stored.
      await click('机器'); await shows('管理这台电脑');
      await js('history.back()'); await shows('Agent 需要你的输入');
      await until(() => enabled('发送回答'), 'question draft restored on return');
      assert.equal(await js("document.querySelector('textarea[aria-label=\"数据保留多久？ · 其他\"]').value"), '90 天');
      win.setSize(1400, 1100);
      writeFileSync(join(__dirname, '../../docs/screenshots/phase4-question-card.png'), (await win.capturePage()).toPNG());
      await click('发送回答'); await shows('已回答');
      await until(async () => !!(await buildOf(questionTodo.id)).planDocId, 'answer creates real plan');
      const answered = await request(`/api/documents/${questionDocId}`); assert.ok(answered.answeredAt); assert.equal(answered.answer[2].other, '90 天');
      assert.equal(await js("!!document.querySelector('[role=radio][aria-label=SQLite]')"), false, 'answered card folds');
      await click('已回答', { by: 'label' }); await shows('数据保留多久？');
      assert.equal(await present('发送回答'), false, 'recorded answers are read-only');
      await win.loadURL(`${base}/app/todo/${questionTodo.id}`); await shows('已回答'); assert.equal(await present('发送回答'), false);
      win.setSize(1400, 900);

      // The same card works in the Chief topic, using its own answer endpoint and scope.
      await request('/api/teams/team-local/chief', 'PATCH', { agent: { agentId: agent.id } });
      const questionThread = (await request('/api/teams/team-local/chief/threads', 'POST')).thread;
      await request(`/api/teams/team-local/chief/threads/${questionThread.id}/steps`, 'POST', { content: 'question fixture' });
      await until(async () => !(await request(`/api/conversations/${questionThread.id}/messages`)).activeRun, 'Chief question parked');
      await win.loadURL(`${base}/app/`); await shows('Agent 需要你的输入');
      await choose('SQLite'); await choose('搜索'); await choose('导出'); await choose('其他', true); await type('数据保留多久？ · 其他', '90 天');
      await click('发送回答'); await shows('已回答'); await shows('Your answers are recorded. Waiting for your next request.');

      // Stage 5: a Chief confirm card deletes only on the click; a secret input card keeps the value
      // out of the conversation; the outcome continues the topic as the next step.
      const cardStep = async (tool, args) => {
        await request(`/api/teams/team-local/chief/threads/${questionThread.id}/steps`, 'POST', { content: `card fixture: ${tool} ${JSON.stringify(args)}` });
        await until(async () => !(await request(`/api/conversations/${questionThread.id}/messages`)).activeRun, `Chief ${tool} parked`);
      };
      const doomed = await request('/api/projects/project-local/todos', 'POST', { title: 'e2e delete me', spec: '' });
      await cardStep('delete_todos', { todoIds: [doomed.id] }); await shows(`删除 #${doomed.seqNum}？`);
      await click('删除', { which: 'last' });
      await until(async () => (await fetch(`${base}/api/todos/${doomed.id}`)).status === 404, 'confirmed delete');
      await shows('已删除。'); await shows('Noted: 已删除任务"e2e delete me"。');
      const secretValue = `e2e-${Date.now()}-value`;
      await cardStep('set_secret', { name: 'E2E_TOKEN' }); await shows('添加 E2E_TOKEN');
      await type('值', secretValue); await click('保存', { which: 'last' });
      await until(async () => (await request('/api/teams/team-local/secrets')).some(s => s.name === 'E2E_TOKEN'), 'secret saved');
      await shows('Noted: 已添加密钥 E2E_TOKEN。'); await shows('已添加。');
      assert.ok(!(await text()).includes(secretValue), 'the value is not shown after saving');
      assert.ok(!JSON.stringify(await request(`/api/conversations/${questionThread.id}/messages`)).includes(secretValue), 'the value never enters the conversation');

      // The four remaining original confirm actions are usable from their cards.
      const extraSkill = await request('/api/skills', 'POST', { teamId: 'team-local', name: 'UI disposable skill', files: [{ name: 'SKILL.md', content: '# UI fixture' }] });
      const extraConnection = await request('/api/teams/team-local/mcp-servers', 'POST', { label: 'UI disposable connection', slug: 'ui-disposable', transport: 'stdio', command: 'false', args: [] });
      const extraProvider = await request('/api/teams/team-local/providers', 'POST', { kind: 'custom', providerId: 'ui-disposable', label: 'UI disposable provider', baseUrl: 'http://127.0.0.1:1/v1', api: 'openai-completions', models: [{ id: 'unused' }] });
      const extraTopic = (await request('/api/teams/team-local/chief/threads', 'POST')).thread;
      await request(`/api/teams/team-local/chief/threads/${extraTopic.id}`, 'PATCH', { title: 'UI disposable topic' });
      for (const [tool, field, resource, collection] of [
        ['delete_skills', 'skillIds', extraSkill, 'skills'], ['delete_mcp_servers', 'serverIds', extraConnection, 'mcp-servers'],
        ['delete_providers', 'providerIds', extraProvider, 'providers'], ['delete_topics', 'topicIds', extraTopic, 'threads'],
      ]) {
        await cardStep(tool, { [field]: [resource.id] });
        await until(() => js("[...document.querySelectorAll('[data-testid=content-markdown]')].length > 0"), 'card conversation renders');
        await click('删除', { which: 'last' });
        await until(async () => { const { getStore } = await import('../../out/server/store.js'); return !getStore().get(collection, resource.id); }, `${tool} deleted by card`);
        await until(async () => !(await request(`/api/conversations/${questionThread.id}/messages`)).activeRun, `${tool} outcome done`);
      }
      // Chief rewind from a user message: history and pi session move together, text returns to input.
      const beforeRewind = await request(`/api/conversations/${questionThread.id}/messages`);
      const lastUser = beforeRewind.messages.filter(m => m.role === 'user').at(-1);
      await click('恢复到此处', { by: 'label', which: 'last' });
      await shows('已经执行的任务、资源修改、记忆和定时操作会保留。');
      await click('恢复', { which: 'last' });
      await until(async () => (await request(`/api/conversations/${questionThread.id}/messages`)).historyEpoch === 1, 'Chief history rewound');
      assert.ok(!(await request(`/api/conversations/${questionThread.id}/messages`)).messages.some(m => m.id === lastUser.id));
      await until(() => js(`[...document.querySelectorAll('textarea')].some(t=>t.value===${JSON.stringify(lastUser.content)})`), 'Chief rewind prefills composer');
      writeFileSync(join(__dirname, '../../docs/screenshots/stage5-chief-restore.png'), (await win.capturePage()).toPNG());

      // The original Markdown libraries render GFM tables, nested formatting and task markers.
      const markdownTodo = await request('/api/projects/project-local/todos', 'POST', { title: 'Markdown library acceptance', spec: '# Markdown fixture\n\n| Feature | Result |\n| --- | --- |\n| GFM table | Rendered cell |\n\n- [ ] Parent **bold and _italic_**\n  - [x] Nested task\n\n> Quoted **text**\n\n```js\nconst checkbox = "- [ ] code only";\n```\n\n[Project](project:project-local)' });
      await win.loadURL(`${base}/app/todo/${markdownTodo.id}`); await shows('Rendered cell'); await shows('Nested task');
      assert.equal(await js("document.querySelectorAll('[role=checkbox]').length"), 2, 'code fence markers are never checkboxes');
      assert.ok(!(await text()).includes('| Feature |'), 'table syntax is parsed');
      await js("document.querySelector('[role=checkbox]').click()");
      await until(async () => (await request(`/api/todos/${markdownTodo.id}`)).spec.includes('- [x] Parent'), 'marked checkbox maps to the source');
      await until(() => js("document.querySelector('[role=checkbox]').getAttribute('aria-checked') === 'true'"), 'checked task updates in the renderer');
      writeFileSync(join(__dirname, '../../docs/screenshots/stage5-markdown-library.png'), (await win.capturePage()).toPNG());
      // Ten DiceBear previews are distinct SVG faces; changing team style changes the actual face.
      await win.loadURL(`${base}/app/team/settings`); await shows('notionists');
      assert.ok(!(await text()).includes('未打包 DiceBear'), 'obsolete avatar limitation removed');
      const avatars = await js("[...document.querySelectorAll('[role=radio]')].filter(e=>['notionists','lorelei','openPeeps','avataaars','bottts','thumbs','pixelArt','shapes','glass','identicon'].includes(e.getAttribute('aria-label'))).map(e=>e.querySelector('svg')?.innerHTML)");
      assert.equal(avatars.length, 10); assert.ok(avatars.every(Boolean)); assert.equal(new Set(avatars).size, 10);
      await js("document.querySelector('[role=radio][aria-label=lorelei]').click()");
      await until(async () => (await request('/api/teams/team-local')).avatarStyle === 'lorelei', 'team avatar style saved');
      await win.loadURL(`${base}/app/team/settings`); await shows('lorelei');
      assert.equal(await js("document.querySelector('[role=radio][aria-label=lorelei]').getAttribute('aria-checked') ?? document.querySelector('[role=radio][aria-label=lorelei]').getAttribute('aria-selected')"), 'true');
      writeFileSync(join(__dirname, '../../docs/screenshots/stage5-dicebear-library.png'), (await win.capturePage()).toPNG());

      // Rewind from the answer bubble: the plan turn goes, the question card reopens and the answer
      // returns to the composer.
      await win.loadURL(`${base}/app/todo/${questionTodo.id}`); await shows('已回答');
      await click('恢复到此处', { by: 'label' }); await shows('该消息之后的对话与 Agent 所做的改动都将被丢弃。');
      await click('恢复', { which: 'last' });
      await until(async () => { const b = await buildOf(questionTodo.id); return b.historyEpoch === 1 && b.planDocId === null && !b.pendingRestore; }, 'rewound to the question');
      await shows('Agent 需要你的输入', 'question card reopened');
      await until(() => js("[...document.querySelectorAll('textarea')].some(t=>t.value.includes('Q: 选择存储方式？'))"), 'answer back in the composer');
      assert.equal((await request(`/api/documents/${questionDocId}`)).answeredAt, undefined);

      // Persistent queue UI: settings save, pause, enqueue via the real start sheet, cancel,
      // then resume another queued task and verify it still stops at the plan approval gate.
      await win.loadURL(`${base}/app/settings`); await shows('任务队列与重试');
      await type('本机并发上限（1–100）', '1'); await type('新任务自动重试次数（0–3）', '2'); await click('保存', { which: 'last' });
      await until(async () => (await request('/api/local/task-queue/settings')).maxConcurrentTasks === 1, 'queue capacity saved');
      await click('暂停队列'); await until(async () => (await request('/api/local/task-queue/settings')).paused, 'queue paused');
      const queueTodo = await request('/api/projects/project-local/todos', 'POST', { title: 'Queue UI acceptance', spec: 'Read and plan without executing.' });
      await request(`/api/todos/${queueTodo.id}`, 'PATCH', { assignment: { build: { agentId: agent.id } } });
      await win.loadURL(`${base}/app/todo/${queueTodo.id}`); await click('开始'); await shows('开始任务'); await click('先做规划');
      await until(async () => (await todoState(queueTodo.id)).phase === 'queued', 'task queued while paused');
      await shows('任务已加入队列'); await shows('队列已暂停');
      const queuedBuild = await buildOf(queueTodo.id); assert.equal(queuedBuild.runs.length, 0);
      writeFileSync(join(__dirname, '../../docs/screenshots/stage5-task-queue.png'), (await win.capturePage()).toPNG());
      await click('取消排队'); await until(async () => (await todoState(queueTodo.id)).phase === 'todo', 'queue cancelled from UI');
      await click('开始'); await shows('开始任务'); await click('先做规划'); await shows('任务已加入队列');
      await click('队列设置'); await shows('任务队列与重试'); await click('继续队列');
      await until(async () => (await todoState(queueTodo.id)).phase === 'confirm', 'resumed task stops at Confirm');
      await win.loadURL(`${base}/app/todo/${queueTodo.id}`); await shows('方案 · v1');
      assert.deepEqual((await buildOf(queueTodo.id)).runs.map(r => r.phase), ['plan']);
      await win.loadURL(`${base}/app/settings`); await shows('任务队列与重试');
      assert.equal(await js("document.querySelector('input[aria-label=\"本机并发上限（1–100）\"]').value"), '1');
      assert.equal(await js("document.querySelector('input[aria-label=\"新任务自动重试次数（0–3）\"]').value"), '2');
      writeFileSync(join(__dirname, '../../docs/screenshots/stage5-queue-settings.png'), (await win.capturePage()).toPNG());

      // A watched revision wakes Chief in read-only mode, renders a quiet task notice, marks
      // its topic read when viewed and exposes the persisted inbox and unwatch controls.
      const followed = (await request('/api/teams/team-local/chief/threads', 'POST')).thread;
      await request(`/api/teams/team-local/chief/threads/${followed.id}`, 'PATCH', { title: 'Follow-up acceptance' });
      await request(`/api/teams/team-local/chief/threads/${followed.id}/watches`, 'POST', { todoId: queueTodo.id, wakeOn: ['gate'], reason: 'Report when the new plan is ready.' });
      await win.loadURL(`${base}/app/chief/settings?tab=watches`); await shows('Queue UI acceptance'); await shows('取消关注');
      writeFileSync(join(__dirname, '../../docs/screenshots/stage5-chief-watches.png'), (await win.capturePage()).toPNG());
      await request(`/api/builds/${(await buildOf(queueTodo.id)).id}/steps`, 'POST', { action: 'revision', side: 'plan', feedback: 'Follow-up acceptance: refine verification.' });
      await until(async () => { const m = await request(`/api/conversations/${followed.id}/messages`); return m.messages.some(row => row.automatic) && !m.activeRun; }, 'Chief reports watched plan');
      win.focus(); await win.loadURL(`${base}/app/chat?team=team-local&id=${followed.id}`); await shows('关注任务更新');
      assert.equal((await text()).includes('Automatic watched-task update.'), false, 'internal wake prompt is hidden');
      await until(async () => !(await request('/api/teams/team-local/notifications')).unreadThreadIds.includes(followed.id), 'viewing the topic marks it read');
      writeFileSync(join(__dirname, '../../docs/screenshots/stage5-chief-followup.png'), (await win.capturePage()).toPNG());
      await win.loadURL(`${base}/app/settings?tab=notifications`); await shows('本地通知'); await shows('Follow-up acceptance');
      if (await enabled('全部标为已读')) await click('全部标为已读');
      await until(async () => (await request('/api/teams/team-local/notifications')).items.every(n => n.readAt), 'inbox mark all read');
      writeFileSync(join(__dirname, '../../docs/screenshots/stage5-local-notifications.png'), (await win.capturePage()).toPNG());
      await win.loadURL(`${base}/app/chief/settings?tab=watches`); await shows('取消关注'); await click('取消关注');
      await until(async () => !(await request(`/api/teams/team-local/chief/threads/${followed.id}/watches`)).todos.length, 'unwatch from settings');

      await win.loadURL(`${base}/app/resources/machines/${machine.id}`); await shows('接受新任务');
      await js("document.querySelector('[role=checkbox]').click()");
      await until(async () => !(await request(`/api/teams/team-local/machines/${machine.id}`)).buildEnabled, 'machine stops accepting new tasks');
      assert.equal((await js('window.__TDS_DESKTOP__.machine.getState()')).status, 'running', 'consent is distinct from online state');
      await until(() => js(`document.querySelector('[role=checkbox]')?.getAttribute('aria-checked') === 'false' && document.querySelector('[role=checkbox]')?.getAttribute('aria-disabled') !== 'true'`), 'consent UI finished saving');
      await js("document.querySelector('[role=checkbox]').click()");
      await until(async () => (await request(`/api/teams/team-local/machines/${machine.id}`)).buildEnabled, 'machine accepts again');
      await click('移除机器'); await click('移除机器', { which: 'last' });
      // Removing the last machine makes setup incomplete again. The original first-run gate
      // opens and eligible desktops re-enroll automatically; do not race that with a manual add.
      await until(async () => (await request('/api/teams/team-local/machines')).some(m => m.id !== machine.id && m.isOnline), 'setup re-enrolled the removed desktop');
      await js(`document.querySelector('[role="dialog"] button[aria-label="close"]')?.click()`);
      await shows('管理这台电脑');
      const reEnrolled = (await request('/api/teams/team-local/machines'))[0];
      assert.notEqual(reEnrolled.id, machine.id); assert.equal(reEnrolled.deviceId, machine.deviceId);
      assert.equal(readFileSync(join(repo, 'conflict.txt'), 'utf8'), 'agent\nuser\n');
      assert.deepEqual(errors, []);
      console.log('[task-e2e] PASS: local enrollment + live worker/activity + task selection + full task/review/conflict + questions + all seven Chief confirm cards + Chief rewind + GFM + ten DiceBear styles + persistent queue/pause/cancel + Chief watch/report/unread/inbox + consent + removal/re-enrollment');
      clearTimeout(timer); app.quit();
    } catch (error) { console.error('[task-e2e] FAIL', error); clearTimeout(timer); app.exit(2); }
  });
});
(async () => {
  const { modelServer } = await import('../integration/task-model.mjs'); model = modelServer([], { mergeMode: () => mergeMode });
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
  timer = setTimeout(() => { console.error('[task-e2e] timeout'); app.exit(3); }, 150000);
  require('../../out/main/index.cjs');
})().catch(error => { console.error(error); app.exit(2); });
