// Settings → MCP (original McpSettings, entry module 1595): heading + lede with the "keys with MCP
// on" status pill, the three connect steps (create a key, copy the endpoint, paste the client
// config — Claude Code / Cursor / VS Code / Codex), the tool families and the bearer-only note.
// The endpoint and snippets point at this machine's origin and use the local key prefix; the
// local server does not serve /api/mcp yet, which the note at the top states. The original's
// animated flow diagram is left out.
import { type ReactNode, useEffect, useState } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Button, Tabs } from '../ui';
import { CopyIconButton, LocalNote } from './rows';
import { fetchApiKeys, mcpEnabled } from '../../lib/settings';
import { useT, type TKey } from '../../lib/i18n';

type Client = 'claude' | 'cursor' | 'vscode' | 'codex';
const CLIENTS: { key: Client; label: string; file: string }[] = [
  { key: 'claude', label: 'Claude Code', file: 'Terminal' },
  { key: 'cursor', label: 'Cursor', file: '~/.cursor/mcp.json' },
  { key: 'vscode', label: 'VS Code', file: '.vscode/mcp.json' },
  { key: 'codex', label: 'Codex', file: '~/.codex/config.toml' },
];
const KEY_PLACEHOLDER = 'th_your_key';
const SERVER_NAME = 'taskhive';

function snippet(client: Client, url: string): string {
  switch (client) {
    case 'claude':
      return `claude mcp add --transport http ${SERVER_NAME} ${url} \\\n  --header "Authorization: Bearer ${KEY_PLACEHOLDER}"`;
    case 'cursor':
      return `{\n  "mcpServers": {\n    "${SERVER_NAME}": {\n      "url": "${url}",\n      "headers": { "Authorization": "Bearer ${KEY_PLACEHOLDER}" }\n    }\n  }\n}`;
    case 'vscode':
      return `{\n  "servers": {\n    "${SERVER_NAME}": {\n      "type": "http",\n      "url": "${url}",\n      "headers": { "Authorization": "Bearer ${KEY_PLACEHOLDER}" }\n    }\n  }\n}`;
    case 'codex':
      return `[mcp_servers.${SERVER_NAME}]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${KEY_PLACEHOLDER}" }`;
  }
}

const TOOL_FAMILIES = ['chief', 'board', 'capture', 'dispatch', 'transcript', 'repo', 'lifecycle', 'credentials'] as const;

export function McpSettings({ onOpenApiKeys }: { onOpenApiKeys: () => void }) {
  const { t } = useT();
  const { width } = useWindowDimensions();
  const columns = width >= 768 ? 2 : 1;
  const [client, setClient] = useState<Client>('claude');
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    fetchApiKeys()
      .then(keys => { if (alive) setCount(keys.filter(mcpEnabled).length); })
      .catch(() => { if (alive) setCount(0); });
    return () => { alive = false; };
  }, []);

  const endpoint = `${typeof window === 'undefined' ? '' : window.location.origin}/api/mcp`;
  const current = CLIENTS.find(row => row.key === client)!;
  const ready = (count ?? 0) > 0;
  const rows: (typeof TOOL_FAMILIES[number])[][] = [];
  for (let i = 0; i < TOOL_FAMILIES.length; i += columns) rows.push(TOOL_FAMILIES.slice(i, i + columns));

  return (
    <View className="gap-4">
      <LocalNote>{t('settings_mcp_local')}</LocalNote>
      <View className="gap-2 overflow-hidden rounded-2xl border border-line bg-surface-secondary px-5 py-5">
        <View className="gap-1">
          <Text className="text-base font-semibold text-content">{t('mcp.heading')}</Text>
          <Text className="text-[13px] leading-5 text-content-tertiary">{t('mcp.lede')}</Text>
        </View>
        <StatusPill count={count} />
      </View>

      <Text className="mt-2 text-sm font-semibold text-content">{t('mcp.steps_title')}</Text>
      <View className="rounded-xl border border-line">
        <Step n={1} title={t('mcp.step_key')} hint={t('mcp.auth_hint')}>
          <View className="self-start">
            <Button small variant={ready ? 'secondary' : 'primary'} onPress={onOpenApiKeys}>{t(ready ? 'mcp.auth_manage' : 'mcp.auth_cta')}</Button>
          </View>
        </Step>
        <Step n={2} title={t('mcp.step_endpoint')} hint={t('mcp.endpoint_hint')}>
          <View className="h-9 flex-row items-center gap-1.5 rounded-lg border border-line bg-surface-secondary pl-3 pr-1.5">
            <Text selectable className="flex-1 font-mono text-xs text-content" numberOfLines={1}>{endpoint}</Text>
            <CopyIconButton text={endpoint} />
          </View>
        </Step>
        <Step n={3} title={t('mcp.step_config')} hint={t('mcp.connect_hint')} last>
          <View className="max-w-full self-start">
            <Tabs value={client} tabs={CLIENTS.map(({ key, label }) => ({ key, label }))} onChange={setClient} />
          </View>
          <CodeBlock title={current.file} code={snippet(client, endpoint)} />
        </Step>
      </View>

      <View className="mt-2 gap-1">
        <Text className="text-sm font-semibold text-content">{t('mcp.tools_label')}</Text>
        <Text className="text-xs leading-[18px] text-content-tertiary">{t('mcp.tools_lede')}</Text>
      </View>
      <View className="overflow-hidden rounded-xl border border-line">
        {rows.map((row, index) => (
          <View key={index} className={`flex-row ${index < rows.length - 1 ? 'border-b border-line' : ''}`}>
            {Array.from({ length: columns }, (_, col) => {
              const family = row[col];
              return (
                <View key={col} className={`flex-1 gap-1 px-4 py-3.5 ${col > 0 ? 'border-l border-line' : ''}`}>
                  {family ? (
                    <>
                      <Text className="text-[13px] font-medium text-content">{t(`mcp_landing.tool_${family}_title` as TKey)}</Text>
                      <Text className="text-xs leading-[18px] text-content-tertiary">{t(`mcp_landing.tool_${family}_body` as TKey)}</Text>
                    </>
                  ) : null}
                </View>
              );
            })}
          </View>
        ))}
      </View>
      <LocalNote>{t('mcp.web_note')}</LocalNote>
    </View>
  );
}

function StatusPill({ count }: { count: number | null }) {
  const { t } = useT();
  if (count === null) return <View className="h-5 w-36 rounded-full bg-surface-tertiary" />;
  const ready = count > 0;
  return (
    <View className={`h-5 flex-row items-center gap-1.5 self-start rounded-full px-2 ${ready ? 'bg-green-500/10' : 'bg-amber-500/10'}`}>
      <View className={`h-1.5 w-1.5 rounded-full ${ready ? 'bg-green-500' : 'bg-amber-500'}`} />
      <Text className={`text-[11px] font-medium ${ready ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'}`}>
        {ready ? t('mcp.status_ready', { n: count }) : t('mcp.status_none')}
      </Text>
    </View>
  );
}

function Step({ n, title, hint, last, children }: { n: number; title: string; hint: string; last?: boolean; children: ReactNode }) {
  return (
    <View className={`flex-row gap-3.5 px-4 py-4 ${last ? '' : 'border-b border-line'}`}>
      <View className="h-6 w-6 items-center justify-center rounded-full bg-indigo-500/10 dark:bg-indigo-400/15">
        <Text className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">{n}</Text>
      </View>
      <View className="min-w-0 flex-1 gap-2.5">
        <View className="gap-1 pt-0.5">
          <Text className="text-sm font-medium text-content">{title}</Text>
          <Text className="text-xs leading-[18px] text-content-tertiary">{hint}</Text>
        </View>
        {children}
      </View>
    </View>
  );
}

function CodeBlock({ title, code }: { title: string; code: string }) {
  return (
    <View className="overflow-hidden rounded-lg border border-line">
      <View className="h-8 flex-row items-center gap-2 border-b border-line bg-surface-tertiary pl-3 pr-1.5">
        <Text className="flex-1 font-mono text-[11px] text-content-tertiary" numberOfLines={1}>{title}</Text>
        <CopyIconButton text={code} />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} className="bg-surface-secondary">
        <Text selectable className="px-3.5 py-3 font-mono text-xs leading-5 text-content-secondary">{code}</Text>
      </ScrollView>
    </View>
  );
}
