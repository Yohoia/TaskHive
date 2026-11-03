// Minimal DeepSeek Harness ACP protocol. Session files live only under DSH_HOME.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { askBridge } from './fake-runtime-mcp.mjs';
if (process.argv.includes('--version')) { console.log('dsh 0.0.0-fixture'); process.exit(0); }
const home = process.env.DSH_HOME;
const log = value => appendFileSync(process.env.FAKE_DSH_LOG, JSON.stringify(value) + '\n');
const send = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\n');
const file = id => join(home, 'sessions', `${id}.json`);
const load = id => JSON.parse(readFileSync(file(id), 'utf8'));
const save = session => { mkdirSync(join(home, 'sessions'), { recursive: true }); writeFileSync(file(session.id), JSON.stringify(session)); };
const options = session => [{ id: 'model', currentValue: session.model, options: [{ value: '["deepseek-official","fixture-model"]', name: 'DeepSeek fixture' }] }, { id: 'thought_level', category: 'thought_level', currentValue: session.effort, options: [{ value: 'low' }, { value: 'high' }] }];
const servers = new Map();
createInterface({ input: process.stdin }).on('line', async line => {
  const { id, method, params = {} } = JSON.parse(line);
  if (id == null) { if (method === 'session/cancel') { log({ method, sessionId: params.sessionId }); process.exit(0); } return; }
  log({ method, home, sessionId: params.sessionId, mcp: !!params.mcpServers?.some(row => row.name === 'taskhive'), configId: params.configId, value: params.value });
  try {
    if (method === 'initialize') return send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: 'fake-dsh', version: '1' } } });
    if (method === 'session/new' || method === 'session/resume') {
      const sessionId = method === 'session/new' ? `dsh-${process.pid}` : params.sessionId;
      if (method === 'session/resume' && !existsSync(file(sessionId))) throw new Error('resume session not found in private home');
      const session = method === 'session/new' ? { id: sessionId, turns: 0, model: '["deepseek-official","fixture-model"]', effort: 'low' } : load(sessionId);
      save(session); servers.set(sessionId, params.mcpServers ?? []);
      return send({ id, result: { sessionId, configOptions: options(session) } });
    }
    if (method === 'session/set_config_option') {
      const session = load(params.sessionId); session[params.configId === 'model' ? 'model' : 'effort'] = params.value; save(session);
      return send({ id, result: { configOptions: options(session) } });
    }
    if (method === 'session/prompt') {
      const session = load(params.sessionId); session.turns++; save(session);
      const prompt = params.prompt.map(row => row.text ?? '').join('');
      const bridge = await askBridge(servers.get(session.id).find(row => row.name === 'taskhive'));
      const text = `dsh reply turns=${session.turns} tools=${bridge.count} providers=${bridge.providers.includes('Fake') ? 'ok' : 'missing'}`;
      send({ method: 'session/update', params: { sessionId: session.id, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
      if (prompt.endsWith('hold fixture')) { setInterval(() => {}, 1000); return; }
      return send({ id, result: { stopReason: 'end_turn' } });
    }
    send({ id, error: { code: -32601, message: `unknown fixture method ${method}` } });
  } catch (error) { send({ id, error: { code: -32603, message: error.message } }); }
});
