// Settings → API keys (original ApiKeysSettings + its key rows, entry module 1593; the create modal
// and access blocks, modules 1110/1111): keys with an access summary, expandable rows that edit
// the Git read/write scopes in place (optimistic PATCH, rolled back on failure), the plaintext
// shown once after creation, and revoke behind a confirm. The MCP tool block only renders when
// the server lists tools (/api/user/mcp-tools — none locally).
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Checkbox, ConfirmDialog, LoadingRow, Modal, Switch, TextField } from '../ui';
import { Icon } from '../icons';
import { ErrorNotice, IconButton, LocalNote } from './rows';
import {
  GIT_SCOPES, accessSummary, createApiKey, fetchApiKeys, fetchMcpTools, gitEnabled, mcpEnabled, mcpSelection,
  patchApiKey, revokeApiKey, toggleGitScope, copyText, type GitScope, type McpTool,
} from '../../lib/settings';
import { apiKeysStore, type ApiKeyRow } from '../../lib/stores';
import { localizeApiError } from '../../lib/apiErrors';
import { useT } from '../../lib/i18n';

type KeyPatch = { gitScopes?: string[]; mcpTools?: string[] };

export function ApiKeysSettings() {
  const { t } = useT();
  const [keys, setKeys] = useState<ApiKeyRow[] | null>(null);
  const [tools, setTools] = useState<McpTool[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [plaintext, setPlaintext] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<ApiKeyRow | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [rows, toolRows] = await Promise.all([fetchApiKeys(), fetchMcpTools()]);
      setKeys(rows);
      setTools(toolRows);
      apiKeysStore.set(rows);
      setError(null);
    } catch (cause) {
      setKeys(prev => prev ?? []);
      setError(localizeApiError(t, cause));
    }
  }, [t]);
  useEffect(() => { void load(); }, [load]);

  const save = async (key: ApiKeyRow, patch: KeyPatch) => {
    setError(null);
    setKeys(prev => prev?.map(row => (row.id === key.id ? {
      ...row,
      ...('mcpTools' in patch ? { mcpTools: patch.mcpTools?.length ? patch.mcpTools : undefined } : {}),
      ...('gitScopes' in patch ? { gitScopes: patch.gitScopes?.length ? patch.gitScopes : undefined } : {}),
    } : row)) ?? null);
    try {
      await patchApiKey(key.id, patch);
    } catch (cause) {
      setKeys(prev => prev?.map(row => (row.id === key.id ? key : row)) ?? null);
      setError(localizeApiError(t, cause));
    }
  };

  const revoke = async () => {
    if (!revoking) return;
    setRevokeBusy(true);
    setError(null);
    try {
      await revokeApiKey(revoking.id);
      setKeys(prev => prev?.filter(row => row.id !== revoking.id) ?? null);
    } catch (cause) {
      setError(localizeApiError(t, cause));
    } finally {
      setRevokeBusy(false);
      setRevoking(null);
    }
  };

  return (
    <View className="gap-4">
      <View className="flex-row justify-end">
        <Button variant="primary" small onPress={() => setCreating(true)}>
          <Icon name="plus" size={12} color="#ffffff" />
          <Text className="text-xs font-medium text-white">{t('account.new_key')}</Text>
        </Button>
      </View>
      {error ? <ErrorNotice message={error} /> : null}
      {plaintext ? (
        <View className="gap-2.5 rounded-xl border border-line bg-surface-secondary p-4">
          <Text className="text-xs text-amber-600 dark:text-amber-500">{t('account.key_created_once')}</Text>
          <Text selectable className="font-mono text-xs text-content">{plaintext}</Text>
          <View className="flex-row">
            <Button small onPress={() => void copyText(plaintext).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => undefined)}>
              {t(copied ? 'account.copied' : 'account.copy')}
            </Button>
          </View>
        </View>
      ) : null}
      {keys === null ? (
        <LoadingRow label={t('loading')} />
      ) : keys.length === 0 ? (
        <View className="items-center gap-2 rounded-xl border border-line bg-surface-secondary px-6 py-10">
          <View className="text-content-dim"><Icon name="key" size={20} /></View>
          <Text className="text-sm font-medium text-content">{t('account.api_keys_empty')}</Text>
          <Text className="max-w-sm text-center text-xs leading-5 text-content-tertiary">{t('account.api_keys_desc')}</Text>
          <View className="mt-2"><Button small variant="primary" onPress={() => setCreating(true)}>{t('account.new_key')}</Button></View>
        </View>
      ) : (
        <View className="overflow-hidden rounded-xl border border-line">
          {keys.map((key, index) => (
            <KeyRow
              key={key.id}
              apiKey={key}
              tools={tools}
              divided={index < keys.length - 1}
              open={openId === key.id}
              onToggleOpen={() => setOpenId(openId === key.id ? null : key.id)}
              onSave={patch => void save(key, patch)}
              onRevoke={() => setRevoking(key)}
              revoking={revokeBusy && revoking?.id === key.id}
            />
          ))}
        </View>
      )}
      <LocalNote>{t('settings_git_local')}</LocalNote>

      {creating ? (
        <CreateKeyModal
          tools={tools}
          onClose={() => setCreating(false)}
          onCreated={(row, key) => {
            setKeys(prev => [row, ...(prev ?? [])]);
            setPlaintext(key);
            setCopied(false);
          }}
        />
      ) : null}
      {revoking ? (
        <ConfirmDialog
          title={t('account.revoke')}
          message={t('account.revoke_confirm')}
          confirmText={t('account.revoke')}
          cancelText={t('common.cancel')}
          danger
          busy={revokeBusy}
          onConfirm={() => void revoke()}
          onClose={() => setRevoking(null)}
        />
      ) : null}
    </View>
  );
}

function KeyRow({ apiKey, tools, divided, open, onToggleOpen, onSave, onRevoke, revoking }: {
  apiKey: ApiKeyRow; tools: McpTool[]; divided: boolean; open: boolean;
  onToggleOpen: () => void; onSave: (patch: KeyPatch) => void; onRevoke: () => void; revoking: boolean;
}) {
  const { t } = useT();
  const mcp = mcpEnabled(apiKey);
  const git = gitEnabled(apiKey);
  const scopes = new Set(apiKey.gitScopes ?? []);
  const selectedTools = mcpSelection(apiKey, tools);
  return (
    <View className={`bg-surface-secondary ${divided ? 'border-b border-line' : ''}`}>
      <Pressable onPress={onToggleOpen} className="flex-row items-center gap-3 px-4 py-3 active:bg-surface-hover">
        <View className="text-content-tertiary" style={{ transform: [{ rotate: open ? '0deg' : '-90deg' }] }}>
          <Icon name="chevronDown" size={12} strokeWidth={2.5} />
        </View>
        <View className="flex-1">
          <Text className="text-sm text-content" numberOfLines={1}>{apiKey.name}</Text>
          <Text className="text-[10px] text-content-dim" numberOfLines={1}>{apiKey.prefix}…</Text>
        </View>
        <Text className={`text-[11px] ${mcp || git ? 'text-content-tertiary' : 'text-content-dim'}`}>{accessSummary(apiKey, tools, t)}</Text>
        <IconButton icon="trash" label={t('account.revoke')} disabled={revoking} onPress={onRevoke} />
      </Pressable>
      {open ? (
        <View className="gap-5 px-4 pb-4">
          <GitAccessBlock
            enabled={git}
            onToggleEnabled={() => onSave({ gitScopes: git ? [] : [...GIT_SCOPES] })}
            selected={scopes}
            onToggleScope={scope => onSave({ gitScopes: [...toggleGitScope(scopes, scope)] })}
          />
          {tools.length > 0 ? (
            <McpAccessBlock
              tools={tools}
              enabled={mcp}
              onToggleEnabled={() => onSave({ mcpTools: mcp ? [] : tools.map(tool => tool.name) })}
              selected={selectedTools}
              onToggleTool={name => {
                const next = new Set(selectedTools);
                if (next.has(name)) next.delete(name); else next.add(name);
                onSave({ mcpTools: [...next] });
              }}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function SwitchRow({ label, value, onChange }: { label: string; value: boolean; onChange: (next: boolean) => void }) {
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text className="text-sm text-content">{label}</Text>
      <Switch value={value} onChange={onChange} label={label} />
    </View>
  );
}

function GitAccessBlock({ enabled, onToggleEnabled, selected, onToggleScope }: {
  enabled: boolean; onToggleEnabled: () => void; selected: ReadonlySet<string>; onToggleScope: (scope: GitScope) => void;
}) {
  const { t } = useT();
  return (
    <View className="gap-3">
      <SwitchRow label={t('account.git_access')} value={enabled} onChange={onToggleEnabled} />
      {enabled ? (
        <View className="gap-2.5">
          {GIT_SCOPES.map(scope => (
            <Checkbox
              key={scope}
              label={t(scope === 'read' ? 'account.git_scope_read' : 'account.git_scope_write')}
              checked={selected.has(scope)}
              onChange={() => onToggleScope(scope)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function McpAccessBlock({ tools, enabled, onToggleEnabled, selected, onToggleTool }: {
  tools: McpTool[]; enabled: boolean; onToggleEnabled: () => void; selected: ReadonlySet<string>; onToggleTool: (name: string) => void;
}) {
  const { t } = useT();
  return (
    <View className="gap-3">
      <SwitchRow label={t('account.mcp_access')} value={enabled} onChange={onToggleEnabled} />
      {enabled ? (['read', 'write'] as const).map(group => {
        const items = tools.filter(tool => tool.group === group);
        if (items.length === 0) return null;
        return (
          <View key={group} className="gap-2.5">
            <Text className="text-[11px] font-medium uppercase tracking-wide text-content-tertiary">{t(group === 'read' ? 'account.mcp_group_read' : 'account.mcp_group_write')}</Text>
            {items.map(tool => (
              <Checkbox key={tool.name} label={tool.label} checked={selected.has(tool.name)} onChange={() => onToggleTool(tool.name)} />
            ))}
          </View>
        );
      }) : null}
    </View>
  );
}

function CreateKeyModal({ tools, onClose, onCreated }: {
  tools: McpTool[]; onClose: () => void; onCreated: (row: ApiKeyRow, plaintext: string) => void;
}) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [git, setGit] = useState(false);
  const [gitScopes, setGitScopes] = useState<Set<string>>(() => new Set(GIT_SCOPES));
  const [mcp, setMcp] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(tools.map(tool => tool.name)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const body: { name: string; gitScopes?: string[]; mcpTools?: string[] } = { name: name.trim() };
      if (mcp && selected.size) body.mcpTools = [...selected];
      if (git && gitScopes.size) body.gitScopes = [...gitScopes];
      const { key, ...row } = await createApiKey(body);
      onCreated(row, key);
      onClose();
    } catch (cause) {
      setError(localizeApiError(t, cause));
      setSaving(false);
    }
  };

  return (
    <Modal title={t('account.new_key')} onClose={saving ? () => undefined : onClose}>
      <View className="gap-5">
        <TextField value={name} onChangeText={setName} placeholder={t('account.key_name_placeholder')} />
        <GitAccessBlock
          enabled={git}
          onToggleEnabled={() => setGit(prev => !prev)}
          selected={gitScopes}
          onToggleScope={scope => setGitScopes(prev => toggleGitScope(prev, scope))}
        />
        {tools.length > 0 ? (
          <McpAccessBlock
            tools={tools}
            enabled={mcp}
            onToggleEnabled={() => setMcp(prev => !prev)}
            selected={selected}
            onToggleTool={toolName => setSelected(prev => {
              const next = new Set(prev);
              if (next.has(toolName)) next.delete(toolName); else next.add(toolName);
              return next;
            })}
          />
        ) : null}
        {error ? <Text className="text-xs text-red-500">{error}</Text> : null}
        {/* The local server requires a name, so Create waits for one (the original's is optional). */}
        <Button variant="primary" disabled={saving || !name.trim()} onPress={() => void submit()}>{t('account.create')}</Button>
      </View>
    </Modal>
  );
}
