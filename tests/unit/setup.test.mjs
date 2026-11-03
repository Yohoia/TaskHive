import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';
const { code } = await transform(readFileSync(new URL('../../packages/core/src/setup.ts', import.meta.url), 'utf8'), { loader: 'ts', format: 'esm' });
const { deriveOnboardingStatus: status, activeSetupStep: active, previousSetupStep: previous, externalRuntimeSeed, setupReadyFor } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

test('setup completion follows the original registration/catalog/team conditions', () => {
  assert.equal(status([], [], [], []).isComplete, false);
  const modelsOnly = status([], [], [], [{ modelId: 'model' }]);
  assert.equal(modelsOnly.step2Done, true); assert.equal(modelsOnly.step1Done, false);
  const execution = status([{ isOnline: false }], [], [], [{}]);
  assert.equal(execution.canOpenWorkspace, true);
  assert.equal(setupReadyFor(execution, 'build_start'), true);
  assert.equal(setupReadyFor(execution, 'chief_send'), false);
  assert.equal(status([{}], [{}], [{}], [{}]).isComplete, true);
  assert.equal(status([{}], [{}], [], [{}]).step3Done, false);
  assert.equal(status([{}], [], [{}], [{}]).step3Done, false);
  assert.equal(status([{}], [{}], [{}], []).isComplete, false);
  assert.equal(externalRuntimeSeed([{ runtimes: ['codex'], runtimeUsage: { codex: { models: [{}] } } }]), null, 'copied runtime metadata cannot make an unimplemented executor ready');
});

test('visible steps enforce prerequisites and desktop hides only the machine step', () => {
  assert.equal(active(status([], [], [], []), 'project', true), 'machine');
  assert.equal(active(status([], [], [], []), 'team', false), 'runtime');
  assert.equal(active(status([{}], [], [], []), 'project', true), 'runtime');
  assert.equal(active(status([{}], [], [], [{}]), 'team', true), 'team');
  assert.equal(active(status([{}], [], [], [{}]), 'machine', false), 'runtime');
  assert.equal(previous('runtime', false), null);
  assert.equal(previous('runtime', true), 'machine');
  assert.equal(previous('team', false), 'runtime');
  assert.equal(previous('project', false), 'team');
});
