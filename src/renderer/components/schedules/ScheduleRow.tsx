// One schedule in the list, after the original's row (web-beautified entry module 1590, `R`):
// clock tile with the last outcome dot, `#seq title` (or "task deleted") with its phase, the
// recurrence summary · project · agent · pinned machine, and next/last run on the right.
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '../icons';
import { PhasePill } from '../chief/parts';
import { bcp47, useT, type TKey } from '../../lib/i18n';
import { phaseColor } from '../../lib/phase';
import { relativeTime } from '../../lib/relTime';
import { nextRunLabel, scheduleSummary, type Schedule, type ScheduleOutcome } from '../../lib/schedules';
import type { MachineRow } from '../../lib/chief';

const OUTCOME_DOT: Record<ScheduleOutcome, string> = {
  started: 'bg-green-500',
  skipped_busy: 'bg-gray-400',
  skipped_quota: 'bg-amber-500',
  skipped_no_agent: 'bg-amber-500',
  skipped_offline: 'bg-amber-500',
  failed: 'bg-red-500',
};
const OUTCOME_TEXT: Partial<Record<ScheduleOutcome, string>> = {
  skipped_quota: 'text-amber-500',
  skipped_no_agent: 'text-amber-500',
  skipped_offline: 'text-amber-500',
  failed: 'text-red-500',
};

export type MachineState = { kind: 'auto' } | { kind: 'broken'; name: string | null } | { kind: 'pinned'; machine: MachineRow };

export function machineStateOf(machineId: string | null | undefined, machines: MachineRow[]): MachineState {
  if (!machineId) return { kind: 'auto' };
  const machine = machines.find(row => row.id === machineId);
  return machine ? { kind: 'pinned', machine } : { kind: 'broken', name: null };
}

function Dot({ children }: { children: ReactNode }) {
  return (
    <View className="flex min-w-0 shrink flex-row items-center gap-1.5">
      <Text className="text-xs text-content-dim">·</Text>
      {children}
    </View>
  );
}

export function ScheduleRow({ schedule, machineState, projectName, agentName, onPress }: {
  schedule: Schedule; machineState: MachineState; projectName?: string; agentName?: string; onPress: () => void;
}) {
  const { t, locale } = useT();
  const todo = schedule.todo;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const outcome = schedule.lastFiredAt ? schedule.lastOutcome ?? undefined : undefined;
  const outcomeText = outcome ? OUTCOME_TEXT[outcome] : undefined;
  const color = todo ? phaseColor(todo.phase) : null;
  const showPhase = !!todo && color !== 'gray' && color !== 'green';
  const outcomeLabel = t(`schedule.outcome_${outcome ?? 'none'}` as TKey);
  const machineTone = machineState.kind === 'broken' ? 'text-amber-500' : 'text-content-tertiary';

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="flex flex-row items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-3 hover:border-line-strong active:bg-surface-secondary"
    >
      <View className="shrink-0">
        <View className="h-10 w-10 items-center justify-center rounded-xl bg-amber-500/10">
          <Icon name="clock" size={18} color="#f59e0b" />
        </View>
        <View
          accessibilityLabel={outcomeLabel}
          className={`absolute -bottom-px -right-px h-3 w-3 rounded-full border-2 ${outcome ? `${OUTCOME_DOT[outcome]} border-surface` : 'border-line-strong bg-surface'}`}
        />
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex flex-row items-center gap-1.5">
          <Text className={`min-w-0 shrink text-[15px] font-semibold leading-5 tracking-tight ${todo ? 'text-content' : 'text-content-tertiary'}`} numberOfLines={1}>
            {todo ? (
              <>
                <Text className="font-normal text-content-dim">#{todo.seqNum}</Text> {todo.title}
              </>
            ) : t('schedule.todo_gone')}
          </Text>
          {todo && showPhase ? <PhasePill phase={todo.phase} /> : null}
        </View>
        <View className="flex flex-row flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <Text className="text-xs text-content-secondary" numberOfLines={1}>
            {scheduleSummary(schedule, t, bcp47(locale))}
            {schedule.kind !== 'once' && schedule.tz !== tz ? ` (${schedule.tz})` : ''}
          </Text>
          {projectName ? <Dot><Text className="min-w-0 shrink text-xs text-content-tertiary" numberOfLines={1}>{projectName}</Text></Dot> : null}
          {agentName ? <Dot><Text className="min-w-0 shrink text-xs text-content-tertiary" numberOfLines={1}>{agentName}</Text></Dot> : null}
          {machineState.kind !== 'auto' ? (
            <Dot>
              <Icon name="machine" size={11} className={machineTone} />
              <Text className={`min-w-0 shrink text-xs ${machineTone}`} numberOfLines={1}>
                {machineState.kind === 'pinned'
                  ? machineState.machine.name
                  : machineState.name ? `${machineState.name} · ${t('schedule.machine_unavailable')}` : t('schedule.machine_unavailable')}
              </Text>
            </Dot>
          ) : null}
        </View>
        {outcome && outcomeText ? <Text className={`text-xs ${outcomeText}`} numberOfLines={2}>{outcomeLabel}</Text> : null}
      </View>
      <View className="shrink-0 items-end gap-1">
        {schedule.nextRunAt ? (
          <Text className="text-xs tabular-nums text-content-secondary" numberOfLines={1}>
            {t('schedule.next_run', { time: nextRunLabel(schedule.nextRunAt, t, bcp47(locale)) })}
          </Text>
        ) : null}
        {schedule.lastFiredAt ? (
          <Text className="text-[11px] text-content-dim" numberOfLines={1}>
            {t('schedule.last_fired', { when: relativeTime(schedule.lastFiredAt, locale) })}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}
