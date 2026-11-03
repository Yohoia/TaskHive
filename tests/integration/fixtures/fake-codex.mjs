// A stand-in for `codex app-server` (JSON-RPC over stdio), only as much of the protocol as
// src/runtime/probe.ts and src/executor/externalDrivers.ts use. Every request is appended to
// FAKE_CODEX_LOG. A turn starts the TaskHive MCP bridge from the thread's config exactly as a CLI
// would, lists its tools, calls the read-only `providers` tool, and replies with what it saw.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

if (process.argv.includes('--version')) { console.log('codex-cli 0.0.0-fake'); process.exit(0); }
const log = entry => { if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify(entry) + '\n'); };
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
let bridgeConfig = null; let turns = 0;

async function askBridge(config) {
  const child = spawn(config.command, config.args, { env: { ...process.env, ...config.env }, stdio: ['pipe', 'pipe', 'ignore'] });
  const replies = new Map(); const lines = createInterface({ input: child.stdout });
  lines.on('line', line => { const message = JSON.parse(line); replies.get(message.id)?.(message); });
  const call = (id, method, params) => new Promise(resolve => { replies.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  try {
    await call(1, 'initialize', { protocolVersion: '2024-11-05' });
    const listed = await call(2, 'tools/list', {});
    const names = (listed.result?.tools ?? []).map(tool => tool.name);
    const providers = names.includes('providers') ? await call(3, 'tools/call', { name: 'providers', arguments: {} }) : null;
    return { names, providersText: providers?.result?.content?.map(part => part.text).join('') ?? '' };
  } finally { child.kill(); }
}

const lines = createInterface({ input: process.stdin });
lines.on('line', async line => {
  const message = JSON.parse(line);
  if (message.id == null) return; // notifications (initialized)
  const { id, method, params = {} } = message;
  log({ method, params: method === 'turn/start' ? { threadId: params.threadId, text: params.input?.find(part => part.type === 'text')?.text } : { threadId: params.threadId, model: params.model, mcp: !!params.config?.mcp_servers?.taskhive } });
  if (method === 'initialize') return send({ id, result: { userAgent: 'fake' } });
  if (method === 'config/read') return send({ id, result: { config: {} } });
  if (method === 'account/read') return send({ id, result: { account: { type: 'chatgpt', email: 'fake@example.com' } } });
  if (method === 'account/rateLimits/read') return send({ id, result: { rateLimits: { primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 } } } });
  if (method === 'model/list') return send({ id, result: { data: [{ model: 'gpt-fake', displayName: 'GPT Fake', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }] }], nextCursor: null } });
  if (method === 'thread/start' || method === 'thread/resume') {
    bridgeConfig = params.config?.mcp_servers?.taskhive ?? null;
    return send({ id, result: { thread: { id: method === 'thread/resume' ? params.threadId : `thread-${process.pid}` } } });
  }
  if (method === 'turn/start') {
    const turnId = `turn-${++turns}-${process.pid}`;
    send({ id, result: { turn: { id: turnId } } });
    const text = params.input?.find(part => part.type === 'text')?.text ?? '';
    const bridge = bridgeConfig ? await askBridge(bridgeConfig) : { names: [], providersText: '' };
    const reply = `codex reply tools=${bridge.names.length} providers=${bridge.providersText.includes('- Fake') ? 'ok' : 'missing'} handoff=${text.includes('Previous conversation context') ? 'yes' : 'no'}`;
    send({ method: 'item/agentMessage/delta', params: { threadId: params.threadId, itemId: 'item-1', delta: reply } });
    send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: turnId, status: 'completed' } } });
    return;
  }
  send({ id, error: { code: -32601, message: `fake codex: ${method} not implemented` } });
});
