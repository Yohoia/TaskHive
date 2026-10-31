// The original's ScreenHeader bar (h-11, bottom border): a back chevron, then the page's own title
// row or controls.
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Icon } from '../icons';
import { DrawerButton } from '../AppDrawer';
import { useT } from '../../lib/i18n';

export function ScreenHeader({ title, onBack, children }: { title?: ReactNode; onBack?: () => void; children?: ReactNode }) {
  const { t } = useT();
  const router = useRouter();
  const back = onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')));
  return (
    <View className="flex h-11 flex-row items-center gap-1.5 border-b border-line px-3">
      <DrawerButton />
      <Pressable accessibilityRole="button" accessibilityLabel={t('todos.missing_back')} onPress={back} className="rounded-md p-1 text-content-secondary hover:bg-surface-hover">
        <View className="rotate-180"><Icon name="chevronRight" size={16} /></View>
      </Pressable>
      {typeof title === 'string' ? <Text className="min-w-0 flex-1 text-sm font-medium text-content" numberOfLines={1}>{title}</Text> : title}
      {children}
    </View>
  );
}
