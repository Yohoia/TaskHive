// RuntimePicker (web entry module ~1083) and the switch confirmation (module 1394
// useRuntimeSwitch). The picker lists every runtime, available ones first; an external runtime no
// machine can run is disabled with "not signed in" or "no machine". Switching resolves the target
// runtime's first model, then asks for confirmation; nothing is sent when either step fails.
import { useCallback, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Dropdown } from '../Dropdown';
import { ConfirmDialog } from '../ui';
import { Icon } from '../icons';
import { useT } from '../../lib/i18n';
import { toast } from '../../lib/toast';
import { AGENT_RUNTIMES, runtimeAvailability, runtimeLabel, runtimeSwitchTarget, type RuntimeId, type RuntimeSwitchTarget } from '../../lib/runtimes';
import type { MachinePublic } from '../../../../packages/types/src/machine';
import type { TeamModel } from '../../lib/stores';

export function RuntimePicker({ value, machines, onChange, disabled }: {
  value: string | null | undefined; machines: readonly MachinePublic[] | null; onChange: (runtime: RuntimeId) => void; disabled?: boolean;
}) {
  const { t } = useT();
  const current = (value || 'pi') as RuntimeId;
  const rows = AGENT_RUNTIMES.map(runtime => ({ runtime, availability: runtimeAvailability(machines, runtime) }))
    .sort((a, b) => Number(a.availability !== 'available') - Number(b.availability !== 'available'));
  return (
    <View className="self-start">
      <Dropdown minWidth={240} disabled={disabled} trigger={trigger => <Pressable {...trigger} accessibilityRole="button" accessibilityLabel={t('create_agent.runtime_label')} disabled={disabled}
        className={`h-8 self-start flex-row items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 ${disabled ? 'opacity-50' : 'hover:bg-surface-secondary'}`}>
        <Text className="text-xs text-content">{runtimeLabel(t, current)}</Text>
        <Icon name="chevronDown" size={11} />
      </Pressable>}>
        {close => rows.map(({ runtime, availability }) => {
          const unavailable = availability !== 'available';
          return (
            <Pressable key={runtime} accessibilityRole="menuitem" accessibilityState={{ disabled: unavailable, selected: runtime === current }} disabled={unavailable}
              onPress={() => { close(); if (runtime !== current) onChange(runtime); }}
              className={`flex-row items-center gap-2 px-3 py-1.5 ${unavailable ? 'opacity-50' : 'hover:bg-surface-hover'} ${runtime === current ? 'bg-surface-secondary' : ''}`}>
              <View className="min-w-0 flex-1">
                <Text className="text-sm text-content">{runtimeLabel(t, runtime)}</Text>
                {unavailable ? <Text className="text-[11px] text-content-tertiary">{t(availability === 'signed_out' ? 'create_agent.runtime_signed_out' : 'create_agent.runtime_no_machine')}</Text> : null}
              </View>
              {runtime === current ? <Icon name="check" size={13} /> : null}
            </Pressable>
          );
        })}
      </Dropdown>
    </View>
  );
}

// Resolves the switch target, confirms it, and returns {runtime, provider, modelId,
// thinkingLevel: null} — or null when there is no model there or the user cancels.
export function useRuntimeSwitch(piModels: readonly TeamModel[] | null, machines: readonly MachinePublic[] | null) {
  const { t } = useT();
  const [pending, setPending] = useState<{ target: RuntimeSwitchTarget } | null>(null);
  const resolver = useRef<((value: RuntimeSwitchTarget | null) => void) | null>(null);
  const settle = (value: RuntimeSwitchTarget | null) => { resolver.current?.(value); resolver.current = null; setPending(null); };
  const request = useCallback((runtime: RuntimeId): Promise<RuntimeSwitchTarget | null> => {
    const target = runtimeSwitchTarget(runtime, piModels, machines);
    if (!target) { toast.error(t('agent_modal.runtime_switch_no_models')); return Promise.resolve(null); }
    resolver.current?.(null);
    return new Promise(resolve => { resolver.current = resolve; setPending({ target }); });
  }, [piModels, machines, t]);
  const dialog = pending ? (
    <ConfirmDialog
      title={t('agent_modal.runtime_switch_title', { runtime: runtimeLabel(t, pending.target.runtime) })}
      message={t('agent_modal.runtime_switch_message')}
      confirmText={t('agent_modal.runtime_switch_confirm')}
      cancelText={t('common.cancel')}
      onConfirm={() => settle(pending.target)}
      onClose={() => settle(null)}
    />
  ) : null;
  return { request, dialog };
}
