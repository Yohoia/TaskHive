// Settings → Shortcuts (original ShortcutsSettings + KeymapList, entry modules 1599/1232): one row
// per hotkey with its key label chip, from lib/hotkeys keymapRows().
import { Text, View } from 'react-native';
import { KEYMAP_LABEL_KEYS, keymapRows } from '../../lib/hotkeys';
import { useT } from '../../lib/i18n';

export function ShortcutsSettings() {
  const { t } = useT();
  const rows = keymapRows();
  return (
    <View className="overflow-hidden rounded-xl border border-line">
      {rows.map((row, index) => (
        <View key={row.id} className={`flex-row items-center gap-3 px-4 py-2.5 ${index < rows.length - 1 ? 'border-b border-line' : ''}`}>
          <Text className="flex-1 text-[13px] text-content">{t(KEYMAP_LABEL_KEYS[row.id])}</Text>
          <View className="h-5 items-center justify-center rounded-sm border border-line px-1.5">
            <Text className="text-[10px] text-content-tertiary">{row.keys}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}
