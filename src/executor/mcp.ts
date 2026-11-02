// Granted connections, after the original machine's src/lib/mcpTools.ts and mcpSpawn.ts
// (todos/machine-beautified/machine-dist.js: mcpToolName ~4840, connectMcpServers ~4843,
// mcpToolDefinitions ~4894, makeMcpTool ~4926, closeMcpConnections ~4989): every granted server
// is connected when the step opens; each of its tools becomes a direct pi custom tool named
// mcp__<slug>__<tool> (cut at 64). A server without a credential, or one whose connect or
// tools/list fails, is skipped with a warning and the turn runs without its tools.
// The original uses @modelcontextprotocol/sdk's Client; the local executor uses the MCP client
// that pi 1.0.0 ships (@earendil-works/pi-mcp 1.0.0, a dependency of pi-coding-agent), so no
// MCP client is added or re-implemented here.
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { McpClient as Client, McpTransport, Tool } from '@earendil-works/pi-mcp';
import type { StepMcpServerCredential, StepMcpServerRef } from '../shared/executor';

type PiMcp = typeof import('@earendil-works/pi-mcp');
// pi-mcp is not hoisted: it lives under pi-coding-agent's own node_modules, so resolve it there.
let piMcp: Promise<PiMcp> | null = null;
function loadPiMcp(): Promise<PiMcp> {
  return (piMcp ??= (async () => {
    const piEntry = fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'));
    const nested = join(dirname(dirname(piEntry)), 'node_modules/@earendil-works/pi-mcp/dist/index.js');
    const specifier = existsSync(nested) ? pathToFileURL(nested).href : '@earendil-works/pi-mcp';
    return import(specifier) as Promise<PiMcp>;
  })());
}

const TIMEOUTS_MS = { mcpConnect: 15e3, mcpToolCall: 6e4, mcpCancelDrain: 1e3 };
const TOOL_NAME_MAX = 64;
const CLIENT_INFO = { name: 'taskhive-executor', version: '0.1.0' };
// @modelcontextprotocol/sdk getDefaultEnvironment (the original's stdio base env): a stdio server
// sees only these plus its own configured env — never the executor's env or the step's secrets.
const DEFAULT_INHERITED_ENV_VARS = process.platform === 'win32'
  ? ['APPDATA', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'PATH', 'PROCESSOR_ARCHITECTURE', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'USERNAME', 'USERPROFILE', 'PROGRAMFILES']
  : ['HOME', 'LOGNAME', 'PATH', 'SHELL', 'TERM', 'USER'];
function defaultEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of DEFAULT_INHERITED_ENV_VARS) {
    const value = process.env[key];
    if (value === undefined || value.startsWith('()')) continue;
    env[key] = value;
  }
  return env;
}

export interface McpConnection { ref: StepMcpServerRef; client: Client }

export function mcpToolName(slug: string, tool: string): string {
  return `mcp__${slug}__${tool}`.slice(0, TOOL_NAME_MAX);
}
const formatError = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function withTimeout<T>(p: Promise<T>, ms: number, label: string, signal?: AbortSignal): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
        if (signal) {
          onAbort = () => reject(new Error(`${label} aborted`));
          if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

// pi-mcp rejects an aborted call before its fire-and-forget cancellation send settles.
// Closing the HTTP transport immediately aborts that send. Drain only cancellation messages
// before closing, with a bound so an unresponsive server never holds shutdown indefinitely.
function drainCancellationOnClose(transport: McpTransport): McpTransport {
  const pending = new Set<Promise<void>>();
  return {
    start: () => transport.start(),
    send(message) {
      const sending = transport.send(message);
      if ('method' in message && message.method === 'notifications/cancelled') {
        pending.add(sending);
        void sending.then(() => pending.delete(sending), () => pending.delete(sending));
      }
      return sending;
    },
    async close() {
      try {
        if (pending.size) await withTimeout(Promise.allSettled([...pending]), TIMEOUTS_MS.mcpCancelDrain, 'MCP cancellation');
      } catch { /* teardown still closes an unreachable server */ }
      await transport.close();
    },
    onMessage: listener => transport.onMessage(listener),
    onError: listener => transport.onError(listener),
    onClose: listener => transport.onClose(listener),
    setProtocolVersion: version => transport.setProtocolVersion?.(version),
  };
}

// `signal` is the local addition: a stop or shutdown during connect skips the remaining servers
// instead of waiting out the 15 s connect timeout.
export async function connectMcpServers(refs: StepMcpServerRef[], creds: StepMcpServerCredential[], signal?: AbortSignal): Promise<McpConnection[]> {
  if (!refs.length) return [];
  const credById = new Map(creds.map(c => [c.id, c.credential]));
  const conns = await Promise.all(refs.map(ref => connectOne(ref, credById.get(ref.id), signal)));
  return conns.filter((c): c is McpConnection => c !== null);
}

async function connectOne(ref: StepMcpServerRef, cred: StepMcpServerCredential['credential'] | undefined, signal?: AbortSignal): Promise<McpConnection | null> {
  if (!cred) {
    console.warn(`[mcp] ${ref.slug}: no credential resolved at claim — skipping`);
    return null;
  }
  let client: Client | undefined;
  try {
    const { McpClient, StdioTransport, StreamableHttpTransport } = await loadPiMcp();
    const transport = ref.transport === 'http'
      ? new StreamableHttpTransport({ url: new URL(ref.url ?? ''), headers: cred.type === 'http' ? cred.headers : {} })
      : new StdioTransport({
          command: ref.command ?? '',
          args: ref.args ?? [],
          env: { ...defaultEnvironment(), ...(cred.type === 'stdio' ? cred.env : {}) },
          inheritEnv: false,
          stderr: 'inherit',
        });
    client = new McpClient(CLIENT_INFO);
    await withTimeout(client.connect(drainCancellationOnClose(transport)), TIMEOUTS_MS.mcpConnect, `${ref.slug} connect`, signal);
    return { ref, client };
  } catch (err) {
    void client?.close().catch(() => {});
    console.warn(`[mcp] ${ref.slug}: connect failed — its tools are unavailable this turn: ${formatError(err)}`);
    return null;
  }
}

export async function mcpToolDefinitions(conns: McpConnection[], takenNames: string[], signal?: AbortSignal) {
  const taken = new Set(takenNames);
  const lists = await Promise.all(conns.map(async conn => {
    try {
      const tools = await withTimeout(conn.client.listTools({ signal }), TIMEOUTS_MS.mcpConnect, `${conn.ref.slug} listTools`, signal);
      return tools.map(tool => makeMcpTool(conn, tool));
    } catch (err) {
      if (!signal?.aborted) console.warn(`[mcp] ${conn.ref.slug}: listTools failed — its tools are unavailable this turn: ${formatError(err)}`);
      return [];
    }
  }));
  const out: ReturnType<typeof makeMcpTool>[] = [];
  for (const def of lists.flat()) {
    if (taken.has(def.name)) {
      console.warn(`[mcp] dropping ${def.name}: name already taken in this session`);
      continue;
    }
    taken.add(def.name);
    out.push(def);
  }
  return out;
}

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
const textResult = (s: string) => ({ content: [{ type: 'text' as const, text: s }] as Content[], details: {} });

function makeMcpTool(conn: McpConnection, tool: Tool) {
  const { ref, client } = conn;
  const name = mcpToolName(ref.slug, tool.name);
  return {
    name,
    label: `${ref.label}: ${tool.name}`,
    description: tool.description || `Tool "${tool.name}" from the MCP server "${ref.label}".`,
    // Raw JSON Schema, as the original passes it (and as remote tools already do here).
    parameters: (tool.inputSchema ?? { type: 'object', properties: {} }) as never,
    async execute(_id: string, params: unknown, signal?: AbortSignal) {
      try {
        const result = await client.callTool(tool.name, (params ?? {}) as Record<string, unknown>, { signal, timeoutMs: TIMEOUTS_MS.mcpToolCall });
        const content = (Array.isArray(result.content) ? result.content : []).flatMap((c): Content[] => {
          const block = c as { type: string; text?: unknown; data?: unknown; mimeType?: unknown };
          if (block.type === 'text') return [{ type: 'text', text: String(block.text ?? '') }];
          if (block.type === 'image') return [{ type: 'image', data: String(block.data ?? ''), mimeType: String(block.mimeType ?? 'image/png') }];
          return [{ type: 'text', text: `[${name}: unsupported ${String(block.type)} content omitted]` }];
        });
        if (result.isError) {
          const text = content.map(c => (c.type === 'text' ? c.text : '')).join('\n').trim();
          return textResult(`${name} failed: ${text || 'the server reported an error without details.'}`);
        }
        return { content: content.length ? content : [{ type: 'text' as const, text: '(no content)' }], details: {} };
      } catch (err) {
        if (signal?.aborted) throw err;
        return textResult(`${name} returned no result: the call to the "${ref.label}" MCP server failed (${formatError(err)}). This is a connection problem, not a rejection — the server may be down or slow.`);
      }
    },
  };
}

export async function closeMcpConnections(conns: McpConnection[]): Promise<void> {
  await Promise.all(conns.map(c => c.client.close().catch(() => {})));
}
