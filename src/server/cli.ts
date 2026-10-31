import { startLocalServer } from './index';
const server = await startLocalServer({ port: Number(process.env.TASKHIVE_PORT ?? 4317), dataDir: process.env.TASKHIVE_DATA_DIR });
console.log(`TaskHive 本地服务：${server.url}`);
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
  if (stopping) return;
  stopping = true;
  void server.close().then(() => process.exit(0), () => process.exit(1));
});
