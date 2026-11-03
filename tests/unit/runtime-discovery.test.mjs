import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, chmodSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
const modules = mkdtempSync(join(process.cwd(), 'node_modules/.runtime-tests-'));
process.once('exit', () => rmSync(modules, { recursive: true, force: true }));
async function load(entry) {
  const outfile = join(modules, entry.split('/').at(-1).replace('.ts', '.mjs'));
  await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', packages: 'external', outfile, logLevel: 'silent' });
  return import(outfile);
}
const proc = await load('src/runtime/process.ts');
const probe = await load('src/runtime/probe.ts');

test('discovery finds legacy Claude, fnm, and a custom Volta home with a Dock PATH', () => {
  const root = mkdtempSync(join(tmpdir(), 'taskhive-install-paths-'));
  const executable = path => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, '#!/bin/sh\n'); chmodSync(path, 0o755); return path; };
  try {
    const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', VOLTA_HOME: join(root, 'custom-volta') };
    const claude = executable(join(root, '.claude/local/claude'));
    assert.equal(proc.runtimeExecutable('claude-code', env, root), claude);
    const fnm = executable(join(root, '.local/share/fnm/aliases/default/bin/codex'));
    assert.equal(proc.runtimeExecutable('codex', env, root), fnm);
    rmSync(fnm);
    const volta = executable(join(env.VOLTA_HOME, 'bin/codex'));
    assert.equal(proc.runtimeExecutable('codex', env, root), volta);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Codex probe distinguishes custom routing from providers requiring OpenAI authentication', async () => {
  const root = mkdtempSync(join(tmpdir(), 'taskhive-probe-auth-'));
  const cli = join(root, 'codex');
  writeFileSync(cli, `#!${process.execPath}\nimport { createInterface } from 'node:readline';
if(process.argv.includes('--version')){console.log('codex-fixture');process.exit(0);}
createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id==null)return;
const result=m.method==='config/read'?{config:JSON.parse(process.env.TEST_CODEX_CONFIG)}:m.method==='account/read'?{account:process.env.TEST_CODEX_SIGNED_IN==='1'?{type:'chatgpt'}:null}:m.method==='model/list'?{data:[{model:'hidden-model',hidden:true},{model:'test-model',supportedReasoningEfforts:[{reasoningEffort:'high'}]}]}:m.method==='account/rateLimits/read'?{rateLimits:{primary:{usedPercent:25,windowDurationMins:300,resetsAt:2000000000}}}:{};
process.stdout.write(JSON.stringify({id:m.id,result})+'\\n');});\n`);
  chmodSync(cli, 0o755);
  const old = Object.fromEntries(['TASKHIVE_CODEX_BIN','TEST_CODEX_CONFIG','TEST_CODEX_SIGNED_IN'].map(k=>[k,process.env[k]]));
  process.env.TASKHIVE_CODEX_BIN = cli;
  const config = requires => ({model_provider:'custom',model:'test-model',model_providers:{custom:{requires_openai_auth:requires}}});
  const run = () => probe.probeRuntime('codex', root, new AbortController().signal);
  try {
    process.env.TEST_CODEX_CONFIG=JSON.stringify(config(true));
    assert.equal((await run()).status,'signed_out');
    process.env.TEST_CODEX_CONFIG=JSON.stringify(config(false));
    assert.equal((await run()).status,'no_limits');
    process.env.TEST_CODEX_CONFIG='{}'; process.env.TEST_CODEX_SIGNED_IN='1';
    const signedIn = await run();
    assert.equal(signedIn.status,'ok');
    assert.deepEqual(signedIn.models.map(m=>m.id),['test-model']);
    assert.equal(signedIn.windows[0].utilization,25);
    assert.equal(signedIn.windows[0].resetsAt,2000000000000);
  } finally {
    for(const [key,value] of Object.entries(old)) if(value===undefined) delete process.env[key]; else process.env[key]=value;
    rmSync(root,{recursive:true,force:true});
  }
});

test('desktop shell environment survives startup noise and multiline values and times out safely', async () => {
  const shell = await load('src/runtime/shellEnv.ts');
  const root = mkdtempSync(join(tmpdir(), 'taskhive-shell-env-'));
  try {
    const executable = join(root, 'shell');
    writeFileSync(executable, "#!/bin/sh\nprintf 'startup noise\\n__TASKHIVE_ENV__PATH=/custom/bin\\000MULTILINE=line1\\nline2\\000ELECTRON_RUN_AS_NODE=1\\000'\n"); chmodSync(executable, 0o755);
    const result = await shell.loginShellEnv({ SHELL: executable, PATH: '/usr/bin:/bin' }, 1000);
    assert.equal(result.MULTILINE, 'line1\nline2');
    const merged = shell.mergeRuntimeEnv({ PATH: '/usr/bin', TASKHIVE_PORT: '1234' }, result);
    assert.ok(merged.PATH.startsWith('/custom/bin:'));
    assert.equal(merged.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(merged.TASKHIVE_PORT, '1234');
    assert.equal(shell.parseShellEnv('a shell that printed no marker'), null);
    writeFileSync(executable, '#!/bin/sh\n/bin/sleep 30\n');
    assert.equal(await shell.loginShellEnv({ SHELL: executable }, 50), null);
    const fallback = shell.mergeRuntimeEnv({ PATH: '/usr/bin' }, null);
    assert.ok(fallback.PATH.includes('/opt/homebrew/bin'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Codex forwards only the selected provider rather than replaying effective builtin providers', async () => {
  const config = {model_provider:'openai',model:'gpt-test',openai_base_url:'https://example.invalid/v1',model_providers:{unused:{auth:''}}};
  const rpc = {call:async()=>({config})};
  const selected = await probe.codexConfig(rpc);
  assert.equal(selected.model_providers,undefined);
  assert.equal(selected.openai_base_url,config.openai_base_url);
  config.model_provider='custom';config.model_providers.custom={base_url:'https://example.invalid/v2',requires_openai_auth:false};
  assert.deepEqual((await probe.codexConfig(rpc)).model_providers,{custom:config.model_providers.custom});
});

test('desktop-only dsh and ZCode installs are discovered without PATH shims', () => {
  const root = mkdtempSync(join(tmpdir(), 'taskhive-desktop-cli-'));
  const apps = join(root, 'Applications');
  const entries = {
    dsh: join(apps, 'DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh'),
    zcode: join(apps, 'ZCode.app/Contents/Resources/glm/zcode.cjs'),
  };
  try {
    for (const [runtime, file] of Object.entries(entries)) {
      mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, '#!/bin/sh\n'); chmodSync(file, 0o755);
      assert.equal(proc.runtimeExecutable(runtime, { PATH: join(root, 'empty') }, root, [apps]), file);
      assert.equal(proc.runtimeExecutable(runtime, { PATH: join(root, 'empty'), TASKHIVE_RUNTIME_DISCOVERY: 'override' }, root, [apps]), null);
    }
    const onPath = join(root, 'bin/zcode'); mkdirSync(join(root, 'bin')); writeFileSync(onPath, '#!/bin/sh\n'); chmodSync(onPath, 0o755);
    assert.equal(proc.runtimeExecutable('zcode', { PATH: join(root, 'bin') }, root, [apps]), onPath, 'an explicit CLI on PATH takes priority over the desktop copy');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('dsh accepts a configured gateway using its owner .env without requiring an official account', async () => {
  const root = mkdtempSync(join(tmpdir(), 'taskhive-dsh-gateway-')); const cli = join(root, 'dsh'); const owner = join(root, 'owner');
  mkdirSync(join(owner, 'profiles/desktop'), { recursive: true });
  writeFileSync(join(owner, '.credentials.yaml'), 'version: 1\nrefs:\n  GATEWAY_CREDENTIAL: GATEWAY_CREDENTIAL\n');
  const dotenv = 'GATEWAY_CREDENTIAL=fixture-only-gateway\nUNRELATED_CREDENTIAL=do-not-forward\n'; writeFileSync(join(owner, '.env'), dotenv);
  writeFileSync(join(owner, 'profiles/desktop/cordis.patch.yml'), JSON.stringify([{ id: 'llm-pi-ai', config: { providers: { gateway: { apiKeyEnv: 'GATEWAY_CREDENTIAL', models: [{ id: 'test-model' }] } } } }]));
  writeFileSync(cli, `#!${process.execPath}\nimport {createInterface} from 'node:readline';
if(process.argv.includes('--version')){console.log('dsh-fixture');process.exit(0);}
createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id==null)return;
const valid=process.env.GATEWAY_CREDENTIAL==='fixture-only-gateway'&&!process.env.UNRELATED_CREDENTIAL;
const result=m.method==='session/new'?{sessionId:'probe',configOptions:[{id:'model',currentValue:'["gateway","test-model"]',options:valid?[{value:'["deepseek-official","unavailable"]'},{value:'["gateway","test-model"]'}]:[]}]}:{};
process.stdout.write(JSON.stringify({id:m.id,result})+'\\n');});\n`); chmodSync(cli, 0o755);
  const old = Object.fromEntries(['DSH_HOME','TASKHIVE_DSH_BIN','DEEPSEEK_API_KEY','GATEWAY_CREDENTIAL','UNRELATED_CREDENTIAL'].map(k=>[k,process.env[k]]));
  try {
    process.env.DSH_HOME=owner;process.env.TASKHIVE_DSH_BIN=cli;delete process.env.DEEPSEEK_API_KEY;delete process.env.GATEWAY_CREDENTIAL;delete process.env.UNRELATED_CREDENTIAL;
    const reading=await probe.probeRuntime('dsh',join(root,'probe'),new AbortController().signal);
    assert.equal(reading.status,'no_limits');assert.deepEqual(reading.models.map(m=>m.id),['gateway/test-model']);
    assert.equal(process.env.GATEWAY_CREDENTIAL,undefined,'owner credentials stay out of the server environment');
    assert.equal((await import('node:fs')).readFileSync(join(owner,'.env'),'utf8'),dotenv);
  } finally {for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;rmSync(root,{recursive:true,force:true});}
});
