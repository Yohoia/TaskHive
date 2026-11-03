// CLI catalogs and subscription windows are machine readings, never Pi provider credentials.
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { ExternalRuntime, RuntimeMachine } from '../../../../packages/core/src/runtime';
import type { MachinePublic } from '../../../../packages/types/src/machine';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { runtimeLabel } from '../../lib/runtimes';
import { relativeTime } from '../../lib/relTime';
import { bcp47, useT, type TKey } from '../../lib/i18n';
import { Button, Card, EmptyState, LoadingRow } from '../ui';

type Reading = NonNullable<RuntimeMachine['runtimeUsage']>[ExternalRuntime];
export function RuntimeReport({ teamId, runtime, machines, reload, usage = false }: {
  teamId: string; runtime?: ExternalRuntime; machines: MachinePublic[] | null; reload: () => Promise<unknown>; usage?: boolean;
}) {
  const { t, locale } = useT();
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [showEmail, setShowEmail] = useState(false);
  const refresh = async () => {
    setBusy(true); setError(null);
    try { await api(`/api/teams/${encodeURIComponent(teamId)}/runtime-usage/refresh`, { method: 'POST', body: { ...(runtime ? { runtime } : {}) } }); await reload(); }
    catch (cause) { setError(localizeApiError(t, cause)); } finally { setBusy(false); }
  };
  const grouped = new Map<string, { runtime: ExternalRuntime; reading: NonNullable<Reading>; machines: MachinePublic[] }>();
  for (const machine of machines ?? []) for (const [id, reading] of Object.entries(machine.runtimeUsage ?? {})) {
    const r = id as ExternalRuntime;
    if (!reading || runtime && runtime !== r || !machine.runtimes?.includes(r)) continue;
    if (usage && (machine.disabledRuntimes?.includes(r) || ['not_installed', 'signed_out', 'checking'].includes(reading.status))) continue;
    const key = usage ? `${r}/${reading.account?.id || reading.account?.email || (reading.status === 'no_limits' ? 'api' : machine.id)}` : `${r}/${machine.id}`;
    const prev = grouped.get(key);
    grouped.set(key, { runtime: r, reading: prev && prev.reading.checkedAt > reading.checkedAt ? prev.reading : reading, machines: [...(prev?.machines ?? []), machine] });
  }
  return <View className="gap-3">
    <View className="flex-row justify-end"><Button small disabled={busy} onPress={() => void refresh()}>{t('runtime_usage.refresh')}</Button></View>
    {error ? <Text accessibilityRole="alert" className="text-xs text-danger">{error}</Text> : null}
    {machines === null ? <LoadingRow label={t('loading')} /> : grouped.size === 0 ? <EmptyState icon="usage" title={t(usage ? 'runtime_usage.empty_title' : 'runtime_error_unavailable')} /> : [...grouped.entries()].map(([key, row]) => {
      const reading = row.reading; const email = reading.account?.email; const windows = reading.windows ?? [];
      return <Card key={key}><View className="gap-3">
        <View className="flex-row items-center justify-between gap-3"><Text className="text-sm font-medium text-content">{runtimeLabel(t, row.runtime)}{reading.account?.plan ? ` · ${reading.account.plan}` : ''}</Text><Text className="text-[11px] text-content-dim">{reading.version ?? ''}</Text></View>
        {usage ? <Pressable accessibilityRole="button" accessibilityLabel={t(showEmail ? 'runtime_usage.hide_email' : 'runtime_usage.show_email')} disabled={!email} onPress={() => setShowEmail(!showEmail)}><Text className="text-xs text-content-secondary">{email ? showEmail ? email : email.replace(/^(.).*(@.*)$/, '$1•••$2') : t('runtime_usage.account_unknown')}</Text></Pressable> : null}
        <Text className="text-xs text-content-tertiary">{row.machines.map(m => m.name).join(', ')} · {t('runtime_usage.updated', { time: relativeTime(reading.checkedAt, locale) })}</Text>
        {usage && row.machines.every(m => !m.isOnline) ? <Text className="text-xs text-content-dim">{t('runtime_usage.offline_hint')}</Text> : null}
        {reading.status === 'signed_out' ? <Text className="text-xs text-amber-600">{t('machine_page.runtime_status_signed_out')}</Text> : reading.status === 'error' ? <Text className="text-xs text-danger">{t('runtime_probe_failed')}</Text> : usage ? <>
          {reading.status === 'no_limits' ? <Text className="text-xs leading-5 text-content-dim">{t('runtime_usage.no_limits')}</Text> : null}
          {windows.map(window => <View key={window.key} className="gap-1.5"><View className="flex-row justify-between"><Text className="text-xs text-content-secondary">{t(`runtime_usage.window_${window.key}` as TKey) === `runtime_usage.window_${window.key}` ? window.label ?? window.key : t(`runtime_usage.window_${window.key}` as TKey)}</Text><Text className="text-xs text-content">{window.utilization === null ? '—' : `${Math.round(window.utilization)}%`}</Text></View>
            {window.utilization !== null ? <View className="h-1.5 overflow-hidden rounded-full bg-surface-tertiary"><View className={window.utilization >= 90 ? 'h-full bg-red-500' : 'h-full bg-indigo-500'} style={{ width: `${window.utilization}%` }} /></View> : null}
            {window.resetsAt ? <Text className="text-[11px] text-content-dim">{t('runtime_usage.resets', { time: new Date(window.resetsAt).toLocaleString(bcp47(locale)) })}</Text> : null}
          </View>)}
          {!windows.length && reading.status !== 'no_limits' ? <Text className="text-xs leading-5 text-content-dim">{row.runtime === 'dsh' || row.runtime === 'zcode' ? t(`runtime_usage.${row.runtime}_no_figures` as TKey, { link: row.runtime === 'dsh' ? 'DeepSeek' : 'ZCode' }) : '—'}</Text> : null}
        </> : <View className="gap-1">{reading.models.map(model => <Text key={model.id} selectable className="font-mono text-xs text-content-secondary">{model.label || model.id}{model.label && model.label !== model.id ? ` · ${model.id}` : ''}</Text>)}</View>}
      </View></Card>;
    })}
  </View>;
}
