// The root boundary and the original's CrashScreen (entry module 950): an icon, the localized
// title/body, a reload button and the collapsible error details with a copy action — a failed
// page never leaves a blank window.
import React, { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Button } from './ui';
import { Icon } from './icons';
import { useT } from '../lib/i18n';
import { copyText } from '../lib/todos';

export class ErrorBoundary extends React.Component<{ children: ReactNode }, { error: Error | null; componentStack: string | null }> {
  state: { error: Error | null; componentStack: string | null } = { error: null, componentStack: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(_error: Error, info: React.ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? null });
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return <CrashScreen error={this.state.error} componentStack={this.state.componentStack} />;
  }
}

function CrashScreen({ error, componentStack }: { error: Error; componentStack: string | null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const details = [`${error.name}: ${error.message}`, error.stack, componentStack].filter(Boolean).join('\n\n');
  return (
    <View className="flex-1 items-center justify-center bg-surface px-8">
      <View className="w-full max-w-sm items-center">
        <Icon name="alertTriangle" size={26} className="text-content-tertiary" />
        <Text className="mt-4 text-base font-medium text-content">{t('crash.title')}</Text>
        <Text className="mt-2 text-center text-xs leading-5 text-content-secondary">{t('crash.body')}</Text>
        <View className="mt-6 w-full">
          <Button variant="primary" onPress={() => window.location.reload()}>{t('crash.reload')}</Button>
        </View>
        <Pressable accessibilityRole="button" onPress={() => setOpen(prev => !prev)} className="mt-5 flex-row items-center gap-1">
          <Text className="text-xs text-content-dim">{t('crash.details')}</Text>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={11} className="text-content-dim" />
        </Pressable>
        {open ? (
          <View className="mt-3 w-full rounded-xl border border-line p-3">
            <ScrollView className="max-h-48" showsVerticalScrollIndicator={false}>
              <Text selectable className="text-xs leading-4 text-content-dim">{details}</Text>
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              onPress={() => void copyText(details).then(ok => { if (ok) setCopied(true); })}
              className="mt-2 flex-row items-center gap-1 self-start"
            >
              <Icon name="copy" size={11} className="text-content-dim" />
              <Text className="text-xs text-content-dim">{t(copied ? 'crash.copied' : 'common.copy')}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}
