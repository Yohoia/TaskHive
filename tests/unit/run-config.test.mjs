import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const result = await build({ entryPoints: [new URL('../../packages/core/src/runConfig.ts', import.meta.url).pathname], bundle: true, write: false, platform: 'node', format: 'esm' });
const { agentWithPreset, composeAssignment, withSlotConfig } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
test('task selections retain identity and grants, clear incompatible selections, and fall back after deleting a preset', () => {
  const agent = { id: 'a', runtime: 'codex', provider: 'codex', modelId: 'c', skills: ['skill'], secrets: ['secret'], runPresets: [{ id: 'pi', provider: 'provider', modelId: 'model' }] };
  const selected = agentWithPreset(agent, 'pi');
  assert.equal(selected.runtime, 'pi'); assert.equal(selected.provider, 'provider'); assert.equal(selected.id, 'a'); assert.equal(selected.skills, agent.skills); assert.equal(selected.secrets, agent.secrets);
  assert.equal(agentWithPreset(agent, 'deleted'), agent);
  const assignment = { build: { agentId: 'a', presetId: 'pi', thinkingLevel: 'high' }, plan: { agentId: 'b', presetId: 'other' } };
  assert.deepEqual(composeAssignment(assignment, 'new', 'b'), { build: { agentId: 'new' }, plan: assignment.plan });
  assert.deepEqual(composeAssignment(assignment, 'a', null), { build: assignment.build });
  assert.deepEqual(withSlotConfig(assignment, 'build', { presetId: 'other', thinkingLevel: null }).build, { agentId: 'a', presetId: 'other', thinkingLevel: null });
  assert.deepEqual(withSlotConfig({ build: { agentId: 'a' } }, 'plan', { presetId: 'pi', thinkingLevel: null }).plan, { agentId: 'a', presetId: 'pi', thinkingLevel: null });
  assert.deepEqual(withSlotConfig({ build: { agentId: 'a', presetId: 'codex' } }, 'plan', { presetId: null, thinkingLevel: null }).plan, { agentId: 'a', presetId: null, thinkingLevel: null });
  assert.deepEqual(composeAssignment({ build: { agentId: 'a', presetId: 'codex' }, plan: { agentId: 'a' } }, 'a', 'a'), { build: { agentId: 'a', presetId: 'codex' }, plan: { agentId: 'a' } });
});
