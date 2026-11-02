// Agent avatar style picker (original AvatarStyleGrid, entry module 1608): one 48px tile per
// AVATAR_STYLES entry previewing that style for a fixed seed, the picked one ringed with a check
// badge. Each preview is rendered locally with the same DiceBear collection as agent faces.
import { Pressable, Text, View } from 'react-native';
import { AVATAR_STYLES } from '../../../../packages/types/src/avatar';
import { Icon } from '../icons';
import { AgentAvatar } from './AgentAvatar';

export function AvatarStyleGrid({ value, seed, name, disabled, onChange }: {
  value: string; seed: string; name: string; disabled?: boolean; onChange: (style: string) => void;
}) {
  return (
    <View className="flex-row flex-wrap gap-2">
      {AVATAR_STYLES.map(style => {
        const selected = style === value;
        return (
          <View key={style} className="items-center gap-1">
            <Pressable
              accessibilityRole="radio"
              accessibilityLabel={style}
              accessibilityState={{ checked: selected, disabled }}
              aria-checked={selected}
              disabled={disabled}
              onPress={() => onChange(style)}
              className={`h-12 w-12 items-center justify-center rounded-xl border ${selected ? 'border-indigo-500' : 'border-line'} ${disabled ? 'opacity-70' : 'active:bg-surface-secondary'}`}
            >
              <AgentAvatar actor={{ id: seed, displayName: name }} size="lg" styleOverride={style} />
              {selected ? (
                <View className="absolute -right-1 -top-1 h-4 w-4 items-center justify-center rounded-full border-2 border-surface bg-indigo-500">
                  <Icon name="check" size={9} strokeWidth={3.5} color="#ffffff" />
                </View>
              ) : null}
            </Pressable>
            <Text className="text-[9px] text-content-dim">{style}</Text>
          </View>
        );
      })}
    </View>
  );
}
