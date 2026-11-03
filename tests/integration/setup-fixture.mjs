import assert from 'node:assert/strict';

// Execution suites now enter through the same registered-machine prerequisite as the app.
// Call explicitly again when a test simulates restarting or restoring the local service.
export async function enrollTestMachine(base) {
  const request = async (path, body) => {
    const response = await fetch(base + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    const value = await response.json();
    assert.ok(response.ok, `${path}: ${JSON.stringify(value)}`);
    return value;
  };
  const identity = await request('/api/machine/identity');
  const enrollment = await request('/api/machine/enroll', { ...identity, teamId: 'team-local' });
  await request('/api/machine/activate', enrollment);
  return enrollment;
}
