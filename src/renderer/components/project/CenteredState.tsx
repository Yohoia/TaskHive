// Centred empty/error state of the original (CenteredEmptyState, entry module 1095): a round icon
// plate, a title, an optional description and an action.
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Icon, type IconName } from '../icons';

export function CenteredState({ icon, title, body, action }: { icon?: IconName; title: string; body?: string; action?: ReactNode }) {
  return (
    <View className="flex-1 items-center justify-center px-8 pb-16">
      <View className="max-w-xs items-center gap-4">
        {icon ? (
          <View className="h-14 w-14 items-center justify-center rounded-full bg-surface-secondary text-content-tertiary">
            <Icon name={icon} size={24} strokeWidth={1.5} />
          </View>
        ) : null}
        <View className="gap-1">
          <Text className="text-center text-sm font-medium text-content">{title}</Text>
          {body ? <Text className="text-center text-xs leading-5 text-content-tertiary">{body}</Text> : null}
        </View>
        {action}
      </View>
    </View>
  );
}
