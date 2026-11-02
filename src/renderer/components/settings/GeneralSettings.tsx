// Settings → General (original GeneralSettings, entry module 1594): the language picker (an action
// sheet of LOCALES, switching live) and the light/dark theme segment. The original's sign-out
// button is left out: the local session is fixed and has nothing to sign out of. Below the original
// rows sits the TaskHive-only Data section (DataSettings.tsx).
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '../icons';
import { InfoList, InfoRow, Segmented } from './rows';
import { LOCALES, LOCALE_LABELS, useT } from '../../lib/i18n';
import { useTheme, type ThemeMode } from '../../theme/tokens';
import { DataSettings } from './DataSettings';
import { TaskQueueSettings } from './TaskQueueSettings';

const THEMES: ThemeMode[] = ['light', 'dark'];

export function GeneralSettings() {
  const { t, locale, setLocale } = useT();
  const { mode, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-4">
      <View className="relative z-10">
        <InfoList>
          <InfoRow label={t('profile.language')}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setOpen(prev => !prev)}
              className="h-8 max-w-full flex-row items-center gap-1.5 self-start rounded-md border border-line bg-surface px-2.5 active:bg-surface-secondary"
            >
              <Text className="shrink text-xs text-content" numberOfLines={1}>{LOCALE_LABELS[locale]}</Text>
              <View className="shrink-0 text-content-dim"><Icon name="chevronDown" size={11} /></View>
            </Pressable>
          </InfoRow>
          <InfoRow label={t('sidebar.theme')} divided={false}>
            <Segmented
              value={mode}
              options={THEMES.map(key => ({ key, label: t(key === 'light' ? 'sidebar.theme_light' : 'sidebar.theme_dark') }))}
              onChange={setTheme}
            />
          </InfoRow>
        </InfoList>
        {open ? (
          <>
            <Pressable accessibilityRole="none" onPress={() => setOpen(false)} className="fixed inset-0 z-40" />
            <View accessibilityRole="menu" className="absolute right-4 top-12 z-50 min-w-[180px] rounded-lg border border-line bg-surface-elevated py-1 shadow-lg">
              <Text className="px-3 pb-1 pt-1.5 text-[11px] font-medium text-content-tertiary">{t('profile.language')}</Text>
              {LOCALES.map(option => (
                <Pressable
                  key={option}
                  accessibilityRole="menuitem"
                  accessibilityState={{ selected: option === locale }}
                  onPress={() => { setOpen(false); setLocale(option); }}
                  className="flex-row items-center justify-between gap-3 px-3 py-1.5 hover:bg-surface-hover"
                >
                  <Text className="text-sm text-content">{LOCALE_LABELS[option]}</Text>
                  {option === locale ? <View className="text-indigo-500"><Icon name="check" size={12} /></View> : null}
                </Pressable>
              ))}
            </View>
          </>
        ) : null}
      </View>
      {/* TaskHive-only: local data backup and restore, below the original's rows. */}
      <TaskQueueSettings />
      <DataSettings />
    </View>
  );
}
