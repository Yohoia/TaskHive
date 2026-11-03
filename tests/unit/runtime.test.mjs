import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';

// Bundle the TS modules under test into one ESM module (node built-ins stay external).
async function load(entry) {
  const result = await build({ entryPoints: [new URL(entry, import.meta.url).pathname], bundle: true, write: false, format: 'esm', platform: 'node', packages: 'external', logLevel: 'silent' });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}
const core = await load('../../packages/core/src/runtime.ts');
const client = await load('../../src/renderer/lib/runtimes.ts');
const processModule = await load('../../src/runtime/process.ts');

const reading = (status, ids, checkedAt) => ({ status, checkedAt, models: ids.map(id => ({ id, label: id, supportedThinkingLevels: [] })) });

test('external catalogs merge newest probe first, dedupe by id and skip switched-off or signed-out machines', () => {
  const machines = [
    { runtimes: ['codex'], runtimeUsage: { codex: reading('ok', ['a', 'b'], 1) } },
    { runtimes: ['codex'], runtimeUsage: { codex: reading('no_limits', ['b', 'c'], 2) } },
    { runtimes: ['codex'], disabledRuntimes: ['codex'], runtimeUsage: { codex: reading('ok', ['off'], 3) } },
    { runtimes: ['codex'], runtimeUsage: { codex: reading('signed_out', ['out'], 4) } },
  ];
  assert.deepEqual(core.runtimeModels(machines, 'codex').map(m => m.id), ['b', 'c', 'a']);
  assert.equal(core.runtimeOf({ runtime: null }), 'pi');
  assert.equal(core.runtimeOf({ runtime: 'zcode' }), 'zcode');
  assert.throws(() => core.runtimeOf({ runtime: 'cursor' }), /runtime_not_supported/);
});

test('runtime availability and the switch target follow the original picker and useRuntimeSwitch', () => {
  const signedOut = { runtimes: ['codex'], runtimeUsage: { codex: reading('signed_out', [], 1) } };
  const ready = { runtimes: ['codex'], runtimeUsage: { codex: reading('ok', ['gpt-x'], 1) } };
  const unknown = { runtimes: ['codex'] }; // installed, not probed yet: no evidence of a missing sign-in
  assert.equal(client.runtimeAvailability([], 'pi'), 'available');
  assert.equal(client.runtimeAvailability([], 'codex'), 'no_machine');
  assert.equal(client.runtimeAvailability([signedOut], 'codex'), 'signed_out');
  assert.equal(client.runtimeAvailability([unknown], 'codex'), 'available');
  assert.equal(client.runtimeAvailability([{ ...ready, disabledRuntimes: ['codex'] }], 'codex'), 'no_machine');
  const pi = [{ provider: 'p', modelId: 'm1', runtime: 'pi' }, { provider: 'p', modelId: 'm2', runtime: 'pi' }];
  assert.deepEqual(client.runtimeSwitchTarget('codex', pi, [ready]), { runtime: 'codex', provider: 'codex', modelId: 'gpt-x', thinkingLevel: null });
  assert.deepEqual(client.runtimeSwitchTarget('pi', pi, [ready]), { runtime: 'pi', provider: 'p', modelId: 'm1', thinkingLevel: null });
  assert.equal(client.runtimeSwitchTarget('pi', [], [ready]), null);
  assert.equal(client.runtimeSwitchTarget('claude-code', pi, [ready]), null);
  assert.deepEqual(client.allRuntimeModels(pi, [ready]).map(m => `${m.provider}/${m.modelId}`), ['p/m1', 'p/m2', 'codex/gpt-x']);
});

test('executable discovery honours override-only mode and never falls back to PATH there', () => {
  const dir = mkdtempSync(join(tmpdir(), 'taskhive-runtime-bin-'));
  try {
    mkdirSync(join(dir, 'bin'));
    const onPath = join(dir, 'bin', 'codex'); writeFileSync(onPath, '#!/bin/sh\n'); chmodSync(onPath, 0o755);
    const explicit = join(dir, 'my-codex'); writeFileSync(explicit, '#!/bin/sh\n'); chmodSync(explicit, 0o755);
    const env = { PATH: join(dir, 'bin') };
    assert.equal(processModule.runtimeExecutable('codex', env, dir), onPath);
    assert.equal(processModule.runtimeExecutable('codex', { ...env, TASKHIVE_CODEX_BIN: explicit }, dir), explicit);
    assert.equal(processModule.runtimeExecutable('codex', { ...env, TASKHIVE_RUNTIME_DISCOVERY: 'override' }, dir), null);
    assert.equal(processModule.runtimeExecutable('codex', { ...env, TASKHIVE_RUNTIME_DISCOVERY: 'override', TASKHIVE_CODEX_BIN: explicit }, dir), explicit);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
