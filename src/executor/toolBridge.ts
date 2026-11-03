import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
export interface BridgeTool { name: string; description: string; parameters: unknown; invoke: (args: unknown) => Promise<{ content: unknown[]; isError?: boolean; endTurn?: boolean }> }
// Only this step's tool list and callback are reachable. No team IDs or credentials are accepted
// from a CLI; the server-side IPC handler retains the existing role/confirmation checks.
export async function startToolBridge(tools: BridgeTool[], parked: () => void) {
  const token = randomBytes(32).toString('hex'); let ended = false;
  const server = createServer(async (req, res) => {
    const supplied = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer /, '')); const expected = Buffer.from(token);
    if (req.method !== 'POST' || req.url !== '/rpc' || req.headers.origin || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) { res.writeHead(403); res.end(); return; }
    let text = ''; try { for await (const chunk of req) { text += chunk; if (text.length > 1024 * 1024) throw new Error('request_too_large'); } } catch { res.writeHead(413); res.end(); return; }
    let input: any; try { input = JSON.parse(text); } catch { res.writeHead(400); res.end(); return; }
    const respond = (result: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: input.id ?? null, result })); };
    if (input.method === 'initialize') return respond({ protocolVersion: input.params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'taskhive', version: '0.1.0' } });
    if (input.method === 'ping' || input.method?.startsWith('notifications/')) return respond({});
    if (input.method === 'tools/list') return respond({ tools: tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.parameters })) });
    if (input.method === 'tools/call') {
      const tool = tools.find(t => t.name === input.params?.name);
      if (!tool || ended) return respond({ content: [{ type: 'text', text: 'tool_not_available' }], isError: true });
      try { const result = await tool.invoke(input.params.arguments ?? {}); if (result.endTurn) ended = true; respond({ content: result.content, ...(result.isError ? { isError: true } : {}) }); if (result.endTurn) setImmediate(parked); }
      catch { respond({ content: [{ type: 'text', text: 'tool_call_failed' }], isError: true }); }
      return;
    }
    res.writeHead(400); res.end();
  });
  await new Promise<void>((resolveReady, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveReady); });
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('tool_bridge_failed');
  const entry = process.env.TASKHIVE_TOOL_BRIDGE_ENTRY ?? resolve(dirname(fileURLToPath(import.meta.url)), 'mcpBridge.js');
  const config = { command: process.execPath, args: [entry], env: { ELECTRON_RUN_AS_NODE: '1', TASKHIVE_TOOL_BRIDGE_URL: `http://127.0.0.1:${address.port}/rpc`, TASKHIVE_TOOL_BRIDGE_TOKEN: token } };
  return { config, close: () => { ended = true; server.closeAllConnections(); return new Promise<void>(resolveClosed => server.close(() => resolveClosed())); } };
}
