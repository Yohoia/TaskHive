// Minimal ZCode stream-json CLI. db.sqlite contains fixture JSON, treated as opaque
// session bytes by TaskHive's checkpoint copier (this is not a SQLite engine test).
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { askBridge } from './fake-runtime-mcp.mjs';
if (process.argv.includes('--version')) { console.log('zcode 0.0.0-fixture'); process.exit(0); }
const option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const home = process.env.HOME;
const file = process.env.ZCODE_SESSION_DB_PATH;
const resume = option('resume');
const previous = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
if (resume && previous?.id !== resume) throw new Error('resume must use the private session DB');
const session = resume ? previous : { id: `zcode-${process.pid}`, turns: 0 }; session.turns++;
writeFileSync(file, JSON.stringify(session));
const config = JSON.parse(readFileSync(join(home, '.zcode/cli/config.json'), 'utf8'));
const provider = JSON.parse(readFileSync(process.env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE, 'utf8'));
appendFileSync(process.env.FAKE_ZCODE_LOG, JSON.stringify({ home, file, resume, sessionId: session.id, turns: session.turns, mcp: !!config.mcp.servers.taskhive, providerFile: process.env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE, model: provider.config.defaultModelSelection }) + '\n');
const bridge = await askBridge(config.mcp.servers.taskhive);
const emit = event => process.stdout.write(JSON.stringify({ sessionId: session.id, ...event }) + '\n');
emit({ type: 'model.streaming', payload: { kind: 'text_delta', delta: `zcode reply turns=${session.turns} tools=${bridge.count} providers=${bridge.providers.includes('Fake') ? 'ok' : 'missing'}` } });
if (option('prompt').endsWith('hold fixture')) { setInterval(() => {}, 1000); }
else {
  emit({ type: 'turn.completed', payload: { resultType: 'success', usage: { inputTokens: 11, outputTokens: 7, cacheReadTokens: 2, cacheWriteTokens: 0, costUsd: 0 } } });
  process.stdout.write(JSON.stringify({ type: 'result', sessionId: session.id, success: true }) + '\n', () => process.exit(0));
}
