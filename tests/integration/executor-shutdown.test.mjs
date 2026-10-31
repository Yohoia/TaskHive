// A real detached bash command must not outlive its executor on SIGTERM or IPC disconnect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fork } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const delay = ms => new Promise(done => setTimeout(done, ms));
for (const mode of ['SIGTERM', 'disconnect']) {
  test(`executor ${mode} cleans up a running detached shell before exiting`, { timeout: 15000 }, async () => {
    const directory = mkdtempSync(join(tmpdir(), 'taskhive-shutdown-'));
    const endpoint = createServer((req, res) => {
      req.resume(); req.on('end', () => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const frame = (delta, finish = null) => res.write(`data: ${JSON.stringify({ id: 'shutdown', object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
        frame({ role: 'assistant', tool_calls: [{ index: 0, id: 'call', type: 'function', function: { name: 'bash', arguments: JSON.stringify({ command: 'echo $$ > shell.pid; printf started > started.txt; sleep 2; printf late > late.txt' }) } }] });
        frame({}, 'tool_calls'); res.end('data: [DONE]\n\n');
      });
    });
    await new Promise(done => endpoint.listen(0, '127.0.0.1', done));
    const child = fork(join(root, 'out/executor/index.js'), [], { cwd: root, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { ...process.env, PI_CODING_AGENT_DIR: join(directory, 'pi'), PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1' } });
    let exited = false;
    const exit = new Promise(done => child.once('exit', () => { exited = true; done(); }));
    try {
      await new Promise((done, fail) => { child.on('message', message => { if (message.type === 'ready') done(); }); child.once('error', fail); });
      child.send({ type: 'run', step: { stepId: 'shutdown', conversationId: 'shutdown', cwd: directory, agentDir: join(directory, 'pi'), sessionDir: join(directory, 'sessions'), persistent: true, prompt: 'Run the shell.', tools: ['bash'], agent: { provider: 'fixture', modelId: 'fixture' }, providers: [{ providerId: 'fixture', name: 'Fixture', baseUrl: `http://127.0.0.1:${endpoint.address().port}/v1`, api: 'openai-completions', apiKey: 'fixture-key', authHeader: false, models: [{ id: 'fixture' }] }] } });
      for (let i = 0; i < 120 && !existsSync(join(directory, 'started.txt')); i++) await delay(25);
      assert.ok(existsSync(join(directory, 'started.txt')), 'shell actually started');
      if (mode === 'disconnect') child.disconnect(); else child.kill('SIGTERM');
      await exit;
      await delay(2300);
      assert.equal(existsSync(join(directory, 'late.txt')), false, 'shell must not write after executor exit');
    } finally {
      if (!exited) child.kill('SIGKILL');
      // Cleanup also when this regression is deliberately run before the fix.
      try { process.kill(-Number(readFileSync(join(directory, 'shell.pid'), 'utf8').trim()), 'SIGKILL'); } catch {}
      endpoint.closeAllConnections(); await new Promise(done => endpoint.close(done));
      rmSync(directory, { recursive: true, force: true });
    }
  });
}
