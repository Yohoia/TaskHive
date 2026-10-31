// Outbound MCP connections, after the original's Connections page (web-beautified entry module
// 1550) and its custom-server form (1554 + 1407 McpServerFields, 1408 KeyValueRows). The original's
// one-click app catalog needs its cloud OAuth service, so locally only custom servers (HTTP or a
// stdio command) exist; the catalog is stated as unavailable. Header/env values are write-only:
// the server returns only their key names.
import { useCallback, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Button, ConfirmDialog, ErrorText, LoadingRow, Modal, Select, TextField } from './ui';
import { Icon } from './icons';
import { api } from '../lib/api';
import { localizeApiError } from '../lib/apiErrors';
import { toast } from '../lib/toast';
import { useStore } from '../lib/store';
import { loadMcpServers, loadMembers, mcpStore, membersStore, teamsStore, type AgentActor, type McpServerRow } from '../lib/stores';
import { absoluteTime } from '../lib/relTime';
import { useT } from '../lib/i18n';
import { MCP_SERVER_SLUG_RE } from '../lib/resources';

type Transport = 'http' | 'stdio';
type Server = McpServerRow & { slug?: string; credentialKeys?: string[]; hasCredential?: boolean; updatedAt?: number };
interface Pair { key: string; value: string }
interface Draft { transport: Transport; label: string; slug: string; url: string; command: string; args: string; pairs: Pair[] }

const draftFrom = (server?: Server): Draft => ({
  transport: server?.transport === 'stdio' ? 'stdio' : 'http',
  label: server?.label ?? '',
  slug: server?.slug ?? '',
  url: server?.url ?? '',
  command: server?.command ?? '',
  args: server?.args?.join(' ') ?? '',
  pairs: [],
});
// The slug is fixed after creation (servers from before slugs existed have none).
const draftValid = (draft: Draft, fixed: boolean) =>
  !!draft.label.trim() && (draft.transport === 'http' ? /^https?:\/\//.test(draft.url.trim()) : !!draft.command.trim()) && (fixed || MCP_SERVER_SLUG_RE.test(draft.slug.trim()));
const draftConnection = (draft: Draft) => draft.transport === 'http'
  ? { url: draft.url.trim() }
  : { command: draft.command.trim(), args: draft.args.trim() ? draft.args.trim().split(/\s+/) : [] };
const draftCredential = (draft: Draft) => Object.fromEntries(draft.pairs.filter(pair => pair.key.trim() && pair.value !== '').map(pair => [pair.key.trim(), pair.value]));

export function McpConnectionsPage() {
  const { t } = useT();
  const router = useRouter();
  const { teamId } = useStore(teamsStore);
  const servers = useStore(mcpStore) as Server[];
  const members = useStore(membersStore);
  const [loaded, setLoaded] = useState(false);
  const [detail, setDetail] = useState<Server | null>(null);
  const [form, setForm] = useState<{ server?: Server } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Server | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!teamId) return;
    await Promise.all([loadMcpServers(teamId), loadMembers(teamId)]);
    setLoaded(true);
  }, [teamId]);
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  const agentsOf = (serverId: string) => members.flatMap(member => {
    const actor = member.memberType === 'agent' ? (member.actor as AgentActor | null) : null;
    return actor?.mcpServers?.includes(serverId) ? [actor] : [];
  });

  const remove = async () => {
    if (!teamId || !confirmDelete) return;
    setBusy(true);
    try {
      await api(`/api/teams/${encodeURIComponent(teamId)}/mcp-servers/${encodeURIComponent(confirmDelete.id)}`, { method: 'DELETE' });
      setDetail(null);
      await reload();
    } catch (cause) {
      toast.error(localizeApiError(t, cause));
    } finally {
      setBusy(false);
      setConfirmDelete(null);
    }
  };

  return (
    <View className="mt-4 gap-4">
      <View className="flex flex-row items-start gap-3">
        <Text className="flex-1 text-[13px] leading-5 text-content-tertiary">
          {t('connections.page_hint')}{t('connections.suggest_hint')}
          <Text className="text-accent" onPress={() => router.push('/feedback')}>{t('connections.suggest_link')}</Text>
        </Text>
        <Button small variant="primary" onPress={() => setForm({})}>{t('connections.add_custom')}</Button>
      </View>
      <Text className="rounded-lg border border-line bg-surface-secondary px-3 py-2 text-xs leading-5 text-content-tertiary">{t('connections_catalog_local')}</Text>
      <Text className="px-1 text-xs leading-5 text-content-dim">{t('connections.custom_hint')}</Text>

      {!loaded ? (
        <LoadingRow label={t('loading')} />
      ) : servers.length === 0 ? (
        <Text className="rounded-xl border border-dashed border-line px-6 py-8 text-center text-sm text-content-tertiary">{t('mcp_servers.empty')}</Text>
      ) : (
        <View className="flex flex-row flex-wrap gap-2">
          {servers.map(server => {
            const agents = agentsOf(server.id);
            return (
              <Pressable
                key={server.id}
                accessibilityRole="button"
                onPress={() => setDetail(server)}
                className="min-w-[240px] flex-1 flex-row items-start gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 hover:border-line-strong"
              >
                <View className="h-10 w-10 items-center justify-center rounded-[10px] bg-surface-secondary">
                  <Icon name="grid" size={18} />
                </View>
                <View className="min-w-0 flex-1 gap-1">
                  <View className="flex flex-row items-center gap-2">
                    <Text className="text-sm font-medium text-content" numberOfLines={1}>{server.label}</Text>
                    <View className="h-3.5 w-3.5 items-center justify-center rounded-full bg-green-500">
                      <Icon name="check" size={9} strokeWidth={3.5} color="#ffffff" />
                    </View>
                  </View>
                  <Text className="text-xs text-content-tertiary" numberOfLines={2}>{t('connections.custom_about')}</Text>
                  <Text className="text-[10px] text-content-dim" numberOfLines={1}>
                    {agents.length > 0 ? agents.map(agent => agent.displayName).join(', ') : t('connections.agents_none')}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      {detail && !form ? (
        <Modal title={detail.label} onClose={() => setDetail(null)}>
          <ConnectionDetail server={detail} agents={agentsOf(detail.id)} />
          <View className="mt-4 flex flex-row items-center border-t border-line pt-3">
            <Button variant="danger" small onPress={() => setConfirmDelete(detail)}>{t('common.delete')}</Button>
            <View className="flex-1" />
            <Button variant="primary" small onPress={() => setForm({ server: detail })}>{t('common.edit')}</Button>
          </View>
        </Modal>
      ) : null}

      {form && teamId ? (
        <McpServerForm
          key={form.server?.id ?? 'new'}
          teamId={teamId}
          server={form.server}
          onClose={() => setForm(null)}
          onSaved={async () => { setForm(null); setDetail(null); await reload(); }}
        />
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title={t('connections.delete_title')}
          message={t('connections.delete_message', { name: confirmDelete.label })}
          confirmText={t('common.delete')}
          cancelText={t('common.cancel')}
          danger
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setConfirmDelete(null)}
        />
      ) : null}
    </View>
  );
}

function ConnectionDetail({ server, agents }: { server: Server; agents: AgentActor[] }) {
  const { t } = useT();
  const rows: [string, string][] = [
    [server.transport === 'stdio' ? t('connections.command') : t('connections.endpoint'), server.transport === 'stdio' ? [server.command, ...(server.args ?? [])].filter(Boolean).join(' ') : server.url ?? ''],
    ...(server.slug ? [[t('connections.tool_prefix'), `mcp__${server.slug}__`] as [string, string]] : []),
    [t('connections.credential'), server.hasCredential ? `${t('connections.credential_set')} · ${(server.credentialKeys ?? []).join(', ')}` : t('connections.credential_none')],
    [t('connections.connected_at'), absoluteTime(server.createdAt)],
  ];
  return (
    <View className="gap-4">
      <Text className="text-sm leading-5 text-content-secondary">{t('connections.custom_about')}</Text>
      <View>
        <Text className="mb-1.5 text-xs font-medium text-content-tertiary">{t('connections.details_heading')}</Text>
        <View className="overflow-hidden rounded-lg border border-line">
          {rows.map(([label, value], index) => (
            <View key={label} className={`flex flex-row gap-3 px-3 py-2 ${index < rows.length - 1 ? 'border-b border-line' : ''}`}>
              <Text className="w-24 text-xs text-content-tertiary">{label}</Text>
              <Text className="flex-1 font-mono text-xs text-content-secondary" selectable>{value || '—'}</Text>
            </View>
          ))}
        </View>
      </View>
      <View>
        <Text className="mb-1.5 text-xs font-medium text-content-tertiary">{t('connections.agents_heading')}</Text>
        <Text className="text-xs leading-5 text-content-secondary">
          {agents.length > 0 ? agents.map(agent => agent.displayName).join(', ') : t('connections.agents_none')}
        </Text>
      </View>
    </View>
  );
}

function McpServerForm({ teamId, server, onClose, onSaved }: { teamId: string; server?: Server; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useT();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(server));
  const [existingEdits, setExistingEdits] = useState<Record<string, string>>({});
  const [removed, setRemoved] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = (next: Partial<Draft>) => setDraft(current => ({ ...current, ...next }));
  const http = draft.transport === 'http';
  const fixed = !!server;
  const slugInvalid = !fixed && !!draft.slug.trim() && !MCP_SERVER_SLUG_RE.test(draft.slug.trim());
  const existingKeys = (server?.credentialKeys ?? []).filter(key => !removed.includes(key));

  // Edit sends only what changed: overwritten/added keys and the removed ones.
  const credentialBody = () => {
    const edits = Object.entries(existingEdits).filter(([key, value]) => value !== '' && !removed.includes(key));
    const added = Object.entries(draftCredential(draft));
    if (fixed && edits.length === 0 && added.length === 0 && removed.length === 0) return {};
    const credential = Object.fromEntries([...edits, ...added]);
    return { ...(http ? { headers: credential } : { env: credential }), ...(removed.length ? { removeKeys: removed } : {}) };
  };

  const submit = async () => {
    setSaving(true);
    setError(null);
    const body = { label: draft.label.trim(), ...draftConnection(draft), ...credentialBody() };
    try {
      if (server) await api(`/api/teams/${encodeURIComponent(teamId)}/mcp-servers/${encodeURIComponent(server.id)}`, { method: 'PATCH', body });
      else await api(`/api/teams/${encodeURIComponent(teamId)}/mcp-servers`, { method: 'POST', body: { transport: draft.transport, slug: draft.slug.trim(), ...body } });
      await onSaved();
    } catch (cause) {
      setError(localizeApiError(t, cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={t(server ? 'mcp_servers.edit_title' : 'mcp_servers.add_title')} onClose={onClose} wide>
      {fixed ? null : (
        <>
          <Text className="mb-1 text-xs font-medium text-content-secondary">{t('mcp_servers.transport_label')}</Text>
          <Select
            value={draft.transport}
            options={[
              { value: 'http', label: t('mcp_servers.transport_http'), hint: t('mcp_servers.transport_http_hint') },
              { value: 'stdio', label: t('mcp_servers.transport_stdio'), hint: t('mcp_servers.transport_stdio_hint') },
            ]}
            onChange={value => value && patch({ transport: value, pairs: [] })}
          />
        </>
      )}
      <TextField label={t('mcp_servers.label_label')} value={draft.label} onChangeText={label => patch({ label })} placeholder={t('mcp_servers.label_placeholder')} />
      <TextField
        label={t('mcp_servers.slug_label')}
        value={draft.slug}
        onChangeText={value => patch({ slug: value.toLowerCase().replace(/[^a-z0-9_-]/g, '-') })}
        mono
        placeholder="linear"
        disabled={fixed}
        hint={slugInvalid ? t('mcp_servers.slug_invalid') : t('mcp_servers.slug_hint')}
      />
      {http ? (
        <TextField label={t('mcp_servers.url_label')} value={draft.url} onChangeText={url => patch({ url })} mono placeholder="https://mcp.example.com/mcp" />
      ) : (
        <>
          <TextField label={t('mcp_servers.command_label')} value={draft.command} onChangeText={command => patch({ command })} mono placeholder="npx" />
          <TextField label={t('mcp_servers.args_label')} value={draft.args} onChangeText={args => patch({ args })} mono placeholder="-y @playwright/mcp@latest" hint={t('mcp_servers.args_hint')} />
        </>
      )}
      <KeyValueRows
        label={t(http ? 'mcp_servers.headers_label' : 'mcp_servers.env_label')}
        hint={server?.hasCredential ? t('mcp_servers.write_only_hint') : t(http ? 'mcp_servers.headers_hint' : 'mcp_servers.env_hint')}
        rows={draft.pairs}
        onChange={pairs => patch({ pairs })}
        existingKeys={fixed ? existingKeys : []}
        existingEdits={existingEdits}
        onChangeExisting={(key, value) => setExistingEdits(current => ({ ...current, [key]: value }))}
        onRemoveExisting={key => setRemoved(current => [...current, key])}
        keyPlaceholder={http ? 'Authorization' : 'API_KEY'}
        valuePlaceholder={t('mcp_servers.kv_value_placeholder')}
        addLabel={t(http ? 'mcp_servers.kv_add_header' : 'mcp_servers.kv_add_env')}
      />
      <ErrorText error={error} />
      <View className="mt-4 flex flex-row justify-end gap-2">
        <Button onPress={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={saving || !draftValid(draft, fixed)} onPress={() => void submit()}>
          {saving ? '…' : t(server ? 'common.save' : 'mcp_servers.create')}
        </Button>
      </View>
    </Modal>
  );
}

const INPUT = 'min-w-0 flex-1 rounded-md border border-line bg-surface-inset px-3 py-2 text-sm text-content';

function KeyValueRows({ label, hint, rows, onChange, existingKeys, existingEdits, onChangeExisting, onRemoveExisting, keyPlaceholder, valuePlaceholder, addLabel }: {
  label: string; hint: string; rows: Pair[]; onChange: (rows: Pair[]) => void; existingKeys: string[]; existingEdits: Record<string, string>;
  onChangeExisting: (key: string, value: string) => void; onRemoveExisting: (key: string) => void;
  keyPlaceholder: string; valuePlaceholder: string; addLabel: string;
}) {
  const update = (index: number, next: Partial<Pair>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...next } : row)));
  return (
    <View className="mb-3">
      <Text className="mb-1 text-xs font-medium text-content-secondary">{label}</Text>
      <View className="gap-2">
        {existingKeys.map(key => (
          <View key={`existing-${key}`} className="flex flex-row items-center gap-2">
            <View className="min-w-0 flex-1 justify-center rounded-md border border-line bg-surface-secondary px-3 py-2">
              <Text className="font-mono text-sm text-content-secondary" numberOfLines={1}>{key}</Text>
            </View>
            <TextInput value={existingEdits[key] ?? ''} onChangeText={value => onChangeExisting(key, value)} placeholder="••••••••" placeholderTextColor="rgb(var(--text-dim) / 1)" secureTextEntry className={INPUT} />
            <Pressable accessibilityRole="button" onPress={() => onRemoveExisting(key)} className="h-6 w-6 items-center justify-center rounded hover:bg-surface-hover">
              <Icon name="x" size={12} />
            </Pressable>
          </View>
        ))}
        {rows.map((row, index) => (
          <View key={index} className="flex flex-row items-center gap-2">
            <TextInput value={row.key} onChangeText={key => update(index, { key })} placeholder={keyPlaceholder} placeholderTextColor="rgb(var(--text-dim) / 1)" autoCapitalize="none" className={`${INPUT} font-mono`} />
            <TextInput value={row.value} onChangeText={value => update(index, { value })} placeholder={valuePlaceholder} placeholderTextColor="rgb(var(--text-dim) / 1)" secureTextEntry className={INPUT} />
            <Pressable accessibilityRole="button" onPress={() => onChange(rows.filter((_, i) => i !== index))} className="h-6 w-6 items-center justify-center rounded hover:bg-surface-hover">
              <Icon name="x" size={12} />
            </Pressable>
          </View>
        ))}
        <Pressable
          accessibilityRole="button"
          onPress={() => onChange([...rows, { key: '', value: '' }])}
          className="flex flex-row items-center gap-1.5 self-start rounded-md border border-dashed border-line-strong px-2.5 py-1.5 hover:bg-surface-hover"
        >
          <Icon name="plus" size={11} />
          <Text className="text-xs text-content-secondary">{addLabel}</Text>
        </Pressable>
      </View>
      <Text className="mt-1 text-xs text-content-dim">{hint}</Text>
    </View>
  );
}
