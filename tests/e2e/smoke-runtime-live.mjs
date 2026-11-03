// Explicit, opt-in real CLI acceptance. Isolated data/worktrees; uses existing CLI sign-ins.
// May incur model charges. Never part of npm test; never modifies the user's repositories.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enrollTestMachine } from '../integration/setup-fixture.mjs';
const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const packaged = process.env.TASKHIVE_LIVE_PACKAGED === '1';
const scratch = mkdtempSync(join(tmpdir(), 'taskhive-real-runtimes-'));
const { handleApi, closeStreams } = await import('../../out/server/api.js');
const { initializeStore, closeStore } = await import('../../out/server/store.js');
let api, child, childExited; const result = [];
const secrets = Object.entries(process.env).filter(([k,v])=>/key|token|secret|password/i.test(k)&&v?.length>6).map(([,v])=>v);
const collect = value => { if(!value||typeof value!=='object')return;for(const [key,item] of Object.entries(value)){if(typeof item==='string'&&/key|token|secret|password/i.test(key)&&item.length>6)secrets.push(item);else if(typeof item==='object')collect(item);}};
for(const file of [join(process.env.CODEX_HOME??join(homedir(),'.codex'),'auth.json'),join(process.env.CLAUDE_CONFIG_DIR??join(homedir(),'.claude'),'settings.json')])try{collect(JSON.parse(readFileSync(file,'utf8')));}catch{}
const redact=text=>secrets.reduce((s,v)=>s.replaceAll(v,'<REDACTED>'),String(text));
const listen = server => new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server.address().port)); });
const until = async (read, predicate, label, timeout = 180000) => {
  const end = Date.now() + timeout;
  while(Date.now() < end) { const value=await read(); if(predicate(value))return value; await new Promise(ok=>setTimeout(ok,200)); }
  throw new Error(`Timed out: ${label}`);
};
try {
  let port;
  if(packaged) {
    const probe=createServer(); port=await listen(probe); await new Promise(ok=>probe.close(ok));
    const env={...process.env,TASKHIVE_DATA_DIR:join(scratch,'data'),TASKHIVE_USER_DATA:join(scratch,'desktop'),TASKHIVE_PORT:String(port)};
    if(process.env.TASKHIVE_LIVE_DOCK_ENV==='1')env.PATH='/usr/bin:/bin:/usr/sbin:/sbin';
    delete env.TASKHIVE_RUNTIME_DISCOVERY;delete env.TASKHIVE_EXECUTOR_ENTRY;
    child=spawn(join(root,'release/mac-arm64/TaskHive.app/Contents/MacOS/TaskHive'),[],{env,stdio:'ignore'});
    childExited=new Promise(ok=>child.once('exit',ok));
  } else {
    delete process.env.TASKHIVE_RUNTIME_DISCOVERY;
    process.env.TASKHIVE_EXECUTOR_ENTRY=join(root,'out/executor/index.js');
    initializeStore(join(scratch,'data'));
    api=createServer((req,res)=>{void handleApi(req,res);});port=await listen(api);
  }
  const base=`http://127.0.0.1:${port}`;
  const call=async(path,method='GET',body)=>{
    const response=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    const value=await response.json();assert.ok(response.ok,`${path}: HTTP ${response.status} ${value.error??''}`);return value;
  };
  await until(()=>call('/api/auth/session').catch(()=>null),Boolean,'server startup',30000);
  if(!packaged)await enrollTestMachine(base);
  else await until(()=>call('/api/teams/team-local/machines'),rows=>rows.some(machine=>machine.isOnline),'desktop machine enrollment',30000);
  await call('/api/user/me','PATCH',{notificationPrefs:{push:false}});
  const team='/api/teams/team-local';
  const {runtimes}=await call(`${team}/runtimes/refresh`,'POST',{});
  console.log(JSON.stringify({stage:'discovery',packaged,runtimes:runtimes.map(r=>({runtime:r.runtime,status:r.status,version:r.version,models:r.models.length,error:r.error}))}));
  const requested=process.env.TASKHIVE_LIVE_PROBE_ONLY==='1'?[]:(process.env.TASKHIVE_LIVE_RUNTIME??'claude-code,codex').split(',');
  for(const runtime of requested) {
    const reading=runtimes.find(r=>r.runtime===runtime);assert.ok(reading&&['ok','no_limits'].includes(reading.status),`${runtime} is not ready (${reading?.status}: ${reading?.error ?? 'no error'})`);
    const override=process.env[`TASKHIVE_LIVE_${runtime==='claude-code'?'CLAUDE':runtime.toUpperCase()}_MODEL`];
    const modelId=override??(runtime==='claude-code'?reading.models.find(m=>m.id==='sonnet')?.id:null)??reading.models[0]?.id;
    assert.ok(reading.models.some(m=>m.id===modelId),'Requested model not in catalog');
    const agent=await call(`${team}/agents`,'POST',{displayName:`Live ${runtime}`,runtime,provider:runtime,modelId,tools:['bash','write','edit']});
    await call(`${team}/chief`,'PATCH',{agent:{agentId:agent.id}});
    const {thread}=await call(`${team}/chief/threads`,'POST');
    const say=async content=>{
      const view=await call(`/api/conversations/${thread.id}/messages`);const before=view.messages.filter(m=>m.role==='assistant').length;
      await call(`${team}/chief/threads/${thread.id}/steps`,'POST',{content});
      const done=await until(()=>call(`/api/conversations/${thread.id}/messages`),v=>!v.activeRun&&v.messages.filter(m=>m.role==='assistant').length>before,`${runtime} chief`);
      const reply=done.messages.filter(m=>m.role==='assistant').at(-1);assert.ok(!reply.isError,redact(`${runtime} chief returned an error: ${reply.stopError ?? reply.content}`));return {reply,messages:done.messages};
    };
    const marker=`RUNTIME_${runtime.replaceAll('-','_')}_${Date.now()}`;
    console.log(JSON.stringify({stage:'chief-start',packaged,runtime,modelId}));
    assert.ok((await say(`Remember the exact marker ${marker}. Reply with only that marker. Do not access files or call tools.`)).reply.content.includes(marker),'First reply missing marker');
    const second=await say('Call the TaskHive providers tool to inspect available providers, then reply with the exact marker from my previous message. Do not create resources or access files.');
    assert.ok(second.reply.content.includes(marker),'Native session did not remember marker');
    const secondUser=second.messages.filter(m=>m.role==='user').at(-1);
    await call(`/api/conversations/${thread.id}/restore`,'POST',{toMessageId:secondUser.id});
    assert.ok((await say('Reply with only the marker from my first message. Do not call tools.')).reply.content.includes(marker),'Native rewind did not preserve prior context');
    if(process.env.TASKHIVE_LIVE_SMOKE_TASKS!=='0') {
      const repo=join(scratch,`repo-${runtime}`);mkdirSync(repo);writeFileSync(join(repo,'README.md'),'# Runtime acceptance\nOnly create result.txt with the line: runtime works\n');
      const git=args=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
      git(['init','-qb','main']);git(['add','.']);git(['-c','user.name=Test','-c','user.email=test@local','commit','-qm','initial']);
      const head=git(['rev-parse','HEAD']);
      const project=await call('/api/projects','POST',{teamId:'team-local',provider:'platform',name:`Live ${runtime}`});
      await call(`/api/projects/${project.id}/repository`,'POST',{localPath:repo});
      const todo=await call(`/api/projects/${project.id}/todos`,'POST',{title:'Create result.txt',spec:'Read README.md. Plan exactly one file result.txt containing runtime works followed by a newline. After plan confirmation, create that file. Do not change other files. Do not commit or merge.',assignment:{build:{agentId:agent.id}}});
      await call(`/api/todos/${todo.id}`,'PATCH',{assignment:{build:{agentId:agent.id}}});
      const {buildIds}=await call(`/api/projects/${project.id}/builds`,'POST',{todoIds:[todo.id],withPlan:true});
      const buildId=buildIds[0];assert.ok(buildId,'Live build was not dispatched');
      const snapshot=async()=>({todo:await call(`/api/todos/${todo.id}`),build:await call(`/api/builds/${buildId}`)});
      console.log(JSON.stringify({stage:'plan-start',runtime,packaged}));
      const planned=await until(snapshot,v=>['confirm','failed'].includes(v.todo.phase),`${runtime} plan`);assert.equal(planned.todo.phase,'confirm',`${runtime} plan failed`);
      assert.ok((await call(`/api/documents/${planned.build.planDocId}`)).content.trim());
      assert.equal(git(['-C',planned.build.worktreePath,'status','--porcelain']),'','Plan wrote files');
      await call(`/api/builds/${buildId}/steps`,'POST',{action:'confirm'});
      const built=await until(snapshot,v=>['review','failed'].includes(v.todo.phase),`${runtime} implement`);assert.equal(built.todo.phase,'review',`${runtime} implementation failed`);
      assert.equal(readFileSync(join(built.build.worktreePath,'result.txt'),'utf8'),'runtime works\n');
      assert.equal(git(['rev-parse','HEAD']),head);assert.equal(git(['status','--porcelain']),'');
      assert.ok(built.build.changesDocId);assert.equal(built.build.runs.at(-1).status,'succeeded');
    }
    const usage=await call(`${team}/runtime-usage/tokens`);assert.ok(usage.runtimes.includes(runtime),'Usage was assigned to the wrong runtime');
    result.push({runtime,modelId,version:reading.version,chiefResume:true,rewind:true,task:process.env.TASKHIVE_LIVE_SMOKE_TASKS!=='0'});
    console.log(JSON.stringify({stage:'runtime-passed',packaged,...result.at(-1)}));
  }
  console.log(JSON.stringify({stage:'passed',packaged,runtimes:result}));
} catch(error) { console.error(redact(error instanceof Error?error.message:'Live runtime acceptance failed'));process.exitCode=1; }
finally {
  await closeStreams();if(api){api.closeAllConnections();await new Promise(ok=>api.close(ok));}
  if(child){child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),10000);try{await childExited;}finally{clearTimeout(timer);}}
  closeStore();rmSync(scratch,{recursive:true,force:true});
}
