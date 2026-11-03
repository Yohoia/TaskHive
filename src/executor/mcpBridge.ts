// The CLI starts this tiny stdio MCP process. The ephemeral authenticated endpoint belongs to
// its executor step, never to a general-purpose application API.
import { createInterface } from 'node:readline';
const url = process.env.TASKHIVE_TOOL_BRIDGE_URL; const token = process.env.TASKHIVE_TOOL_BRIDGE_TOKEN;
if (!url || !token || !/^http:\/\/127\.0\.0\.1:\d+\/rpc$/.test(url)) throw new Error('tool_bridge_not_configured');
const lines = createInterface({ input: process.stdin });
lines.on('line', line => {
  if (line.length > 1024 * 1024) return;
  let request: any; try { request = JSON.parse(line); } catch { return; }
  if (request.id == null) return;
  void fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: line, signal: AbortSignal.timeout(600000) }).then(async response => {
    if (!response.ok) throw new Error('tool_bridge_closed'); process.stdout.write(JSON.stringify(await response.json()) + '\n');
  }).catch(() => { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32603, message: 'tool_bridge_unavailable' } }) + '\n'); });
});
