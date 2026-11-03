// The machine's external runtimes, after the original's machine page "Runtimes" section and the
// setup modal's ExternalRuntimePage: one row per supported CLI, ordered ready → off → not signed
// in → other, with its version and a switch. Switched off, the runtime's turns no longer run on
// this computer and it stops contributing models; the CLI itself is untouched.
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Switch } from '../ui';
import { Icon } from '../icons';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { useT, type TKey } from '../../lib/i18n';
import { EXTERNAL_RUNTIMES, runtimeLabel, type ExternalRuntime } from '../../lib/runtimes';
import type { MachinePublic } from '../../../../packages/types/src/machine';

type RowState = 'ready' | 'off' | 'signed_out' | 'missing' | 'probing' | 'error';
export function runtimeRowState(machine: MachinePublic, runtime: ExternalRuntime): RowState {
  const reading = machine.runtimeUsage?.[runtime];
  if (!reading) return 'probing';
  if (!machine.runtimes?.includes(runtime)) return 'missing';
  if (machine.disabledRuntimes?.includes(runtime)) return 'off';
  if (reading.status === 'signed_out') return 'signed_out';
  if (reading.status === 'checking') return 'probing';
  return reading.status === 'ok' || reading.status === 'no_limits' ? 'ready' : 'error';
}
const ORDER: RowState[] = ['ready', 'off', 'signed_out', 'error', 'probing', 'missing'];
const LABEL: Record<RowState, TKey> = {
  ready: 'machine_page.runtime_status_ready', off: 'machine_page.runtime_status_off', signed_out: 'machine_page.runtime_status_signed_out',
  missing: 'machine_page.runtime_status_missing', probing: 'runtime_probing', error: 'runtime_probe_failed',
};
const TONE: Record<RowState, string> = { ready: 'text-green-600', off: 'text-content-dim', signed_out: 'text-amber-600', missing: 'text-content-dim', probing: 'text-content-dim', error: 'text-danger' };

export function RuntimeList({ teamId, machine, editable, onChanged }: { teamId: string; machine: MachinePublic; editable: boolean; onChanged: () => Promise<unknown> | void }) {
  const { t } = useT();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key); setError(null);
    try { await action(); await onChanged(); } catch (cause) { setError(localizeApiError(t, cause)); } finally { setBusy(null); }
  };
  const rows = EXTERNAL_RUNTIMES.map(runtime => ({ runtime, state: runtimeRowState(machine, runtime) }))
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const toggle = (runtime: ExternalRuntime, on: boolean) => {
    const disabled = new Set(machine.disabledRuntimes ?? []); if (on) disabled.delete(runtime); else disabled.add(runtime);
    return run(runtime, () => api(`/api/teams/${encodeURIComponent(teamId)}/machines/${encodeURIComponent(machine.id)}`, { method: 'PATCH', body: { disabledRuntimes: [...disabled] } }));
  };
  const refresh = () => run('refresh', () => api(`/api/teams/${encodeURIComponent(teamId)}/runtimes/refresh`, { method: 'POST', body: {} }));
  return (
    <View className="gap-2">
      <View className="flex-row items-start gap-3">
        <Text className="flex-1 text-xs leading-5 text-content-tertiary">{t('machine_page.runtimes_desc')}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('runtime_refresh')} disabled={!!busy} onPress={() => void refresh()} className={`rounded p-1.5 ${busy ? 'opacity-50' : 'hover:bg-surface-hover'}`}>
          <Icon name="restore" size={14} />
        </Pressable>
      </View>
      <View className="overflow-hidden rounded-lg border border-line">
        {rows.map(({ runtime, state }, index) => {
          const reading = machine.runtimeUsage?.[runtime];
          const switchable = state === 'ready' || state === 'off';
          return (
            <View key={runtime} className={`flex-row items-center gap-3 px-3 py-2.5 ${index ? 'border-t border-line' : ''}`}>
              <View className="min-w-0 flex-1">
                <Text className="text-sm text-content">{runtimeLabel(t, runtime)}{reading?.version ? <Text className="text-xs text-content-dim">{` · ${reading.version}`}</Text> : null}</Text>
                <Text className={`text-[11px] ${TONE[state]}`}>{t(LABEL[state])}{state === 'ready' && reading?.models.length ? ` · ${reading.models.length}` : ''}</Text>
              </View>
              {switchable && editable ? <Switch value={state === 'ready'} disabled={!!busy} label={runtimeLabel(t, runtime)} onChange={on => void toggle(runtime, on)} /> : null}
            </View>
          );
        })}
      </View>
      {error ? <Text accessibilityRole="alert" className="text-xs text-danger">{error}</Text> : null}
    </View>
  );
}
