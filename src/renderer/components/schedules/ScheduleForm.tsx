// The recurrence fields, after the original's ScheduleForm (web-beautified entry module 1091):
// kind tabs, date (once), weekday (weekly), minute chips (hourly) or hour + minute, tz hint.
import { useMemo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Select, Tabs } from '../ui';
import { LayeredStack } from '../chief/parts';
import { bcp47, useT, type TKey } from '../../lib/i18n';
import { SCHEDULE_KINDS, minuteChoices, pad2, scheduleDateOptions, weekdayName, type ScheduleDraft } from '../../lib/schedules';

function Chip({ active, onPress, children }: { active: boolean; onPress: () => void; children: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={`flex-1 items-center rounded-md border py-2 ${active ? 'border-indigo-400/60 bg-indigo-500/10' : 'border-line hover:bg-surface-hover'}`}
    >
      <Text className={`text-xs ${active ? 'text-indigo-600 dark:text-indigo-400' : 'text-content-secondary'}`}>{children}</Text>
    </Pressable>
  );
}

const Label = ({ children }: { children: string }) => <Text className="mb-1.5 text-xs font-medium text-content-secondary">{children}</Text>;

export function ScheduleForm({ value, onChange }: { value: ScheduleDraft; onChange: (next: ScheduleDraft) => void }) {
  const { t, locale } = useT();
  const tag = bcp47(locale);
  const dates = useMemo(() => scheduleDateOptions(value.date, t, tag, new Date()), [value.date, tag]); // t follows the locale
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const set = (patch: Partial<ScheduleDraft>) => onChange({ ...value, ...patch });

  return (
    <LayeredStack>
      <Tabs value={value.kind} tabs={SCHEDULE_KINDS.map(kind => ({ key: kind, label: t(`schedule.${kind}` as TKey) }))} onChange={kind => set({ kind })} />
      {value.kind === 'once' ? (
        <View>
          <Label>{t('schedule.date_label')}</Label>
          <Select value={value.date} options={dates} onChange={date => set({ date })} />
        </View>
      ) : null}
      {value.kind === 'weekly' ? (
        <View className="mb-3">
          <Label>{t('schedule.weekday_label')}</Label>
          <View className="flex flex-row gap-1">
            {Array.from({ length: 7 }, (_, weekday) => (
              <Chip key={weekday} active={value.weekday === weekday} onPress={() => set({ weekday })}>{weekdayName(weekday, tag, 'narrow')}</Chip>
            ))}
          </View>
        </View>
      ) : null}
      {value.kind === 'hourly' ? (
        <View className="mb-3">
          <Label>{t('schedule.time_label')}</Label>
          <View className="flex flex-row gap-1.5">
            {minuteChoices(value.minute).map(minute => (
              <Chip key={minute} active={value.minute === minute} onPress={() => set({ minute })}>{`:${pad2(minute)}`}</Chip>
            ))}
          </View>
        </View>
      ) : (
        <View>
          <Label>{t('schedule.time_label')}</Label>
          <View className="flex flex-row items-end gap-2">
            <View className="flex-1">
              <Select
                value={String(value.hour)}
                options={Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: pad2(hour) }))}
                onChange={hour => set({ hour: Number(hour) })}
              />
            </View>
            <View className="flex-1">
              <Select
                value={String(value.minute)}
                options={minuteChoices(value.minute).map(minute => ({ value: String(minute), label: pad2(minute) }))}
                onChange={minute => set({ minute: Number(minute) })}
              />
            </View>
          </View>
        </View>
      )}
      <Text className="text-[11px] text-content-tertiary">{t('schedule.tz_hint', { tz })}</Text>
    </LayeredStack>
  );
}
