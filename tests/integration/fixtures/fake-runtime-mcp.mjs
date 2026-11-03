// The protocol fixtures launch the real TaskHive stdio MCP bridge, never a model.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
export async function askBridge(config) {
  const env = Array.isArray(config.env) ? Object.fromEntries(config.env.map(row => [row.name, row.value])) : config.env;
  const child = spawn(config.command, config.args ?? [], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map(); let id = 0;
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => { const response = JSON.parse(line); pending.get(response.id)?.resolve(response); });
  child.on('error', error => { for (const row of pending.values()) row.reject(error); });
  child.on('exit', () => { for (const row of pending.values()) row.reject(new Error('bridge exited')); });
  const call = (method, params) => new Promise((resolve, reject) => { const sequence = ++id; pending.set(sequence, { resolve: result => { pending.delete(sequence); resolve(result); }, reject }); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: sequence, method, params }) + '\n'); });
  const timeout = setTimeout(() => child.kill(), 8000);
  try {
    await call('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'fixture', version: '1' }, capabilities: {} });
    const tools = (await call('tools/list', {})).result.tools;
    const providers = await call('tools/call', { name: 'providers', arguments: {} });
    return { count: tools.length, providers: providers.result?.content?.map(row => row.text).join('') ?? '' };
  } finally { clearTimeout(timeout); lines.close(); child.stdin.end(); child.kill(); }
}
