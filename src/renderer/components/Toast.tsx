import { useSetup } from './setup/SetupProvider';
import { useT } from '../lib/i18n';
// The toast host: bottom-centred stack over every route, mounted once by the root layout.
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useStore } from '../lib/store';
import { dismiss, toastStore } from '../lib/toast';

export function ToastHost() {
  const toasts = useStore(toastStore);
  const setup = useSetup(); const { t } = useT();
  if (toasts.length === 0) return null;
  return (
    <View pointerEvents="box-none" className="absolute bottom-6 left-0 right-0 items-center gap-2">
      {toasts.map(item => (
        <Pressable
          key={item.id}
          accessibilityRole="alert"
          onPress={() => dismiss(item.id)}
          className="flex max-w-md flex-row items-center gap-2 rounded-lg border border-line bg-surface-elevated px-3.5 py-2 shadow-lg"
        >
          {item.kind === 'loading' ? <ActivityIndicator size="small" color="rgb(var(--text-tertiary) / 1)" /> : null}
          {item.kind === 'success' ? <Text className="text-xs text-green-600">✓</Text> : null}
          {item.kind === 'error' ? <Text className="text-xs text-danger">!</Text> : null}
          {item.kind === 'error' && item.message === t('setup.required') ? <Pressable accessibilityRole="button" onPress={() => { dismiss(item.id); setup.open('error_toast'); }}><Text className="text-sm font-medium text-indigo-500">{t('setup.required_action')}</Text></Pressable> : null}
          <Text className={`text-sm ${item.kind === 'error' ? 'text-danger' : 'text-content'}`}>{item.message}</Text>
        </Pressable>
      ))}
    </View>
  );
}
