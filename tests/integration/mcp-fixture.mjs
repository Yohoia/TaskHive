// Test-only MCP server over stdio (newline-delimited JSON-RPC 2.0, MCP 2025-11-25). Never used by
// the application. argv[2] is a file it records its pid in, so the test can check it was stopped.
// Its one tool reports what the process environment holds — never the credential value itself.
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
if (process.argv[2]) writeFileSync(process.argv[2], String(process.pid));
const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);
const tools = [{
  name: 'echo',
  description: 'Echo the given text and report the server environment.',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
}];
createInterface({ input: process.stdin }).on('line', line => {
  if (!line.trim()) return;
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return; // notifications (initialized, cancelled)
  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1.0.0' } } });
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools } });
  if (method === 'tools/call' && params.name === 'echo') {
    const report = {
      echoed: params.arguments?.text ?? '',
      credentialSet: process.env.FIXTURE_CREDENTIAL === 'fixture-env-value',
      inheritedExecutorEnv: 'PI_CODING_AGENT_DIR' in process.env,
      sawSecret: 'TEAM_TOKEN' in process.env,
    };
    return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(report) }] } });
  }
  send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method ${method}` } });
});
