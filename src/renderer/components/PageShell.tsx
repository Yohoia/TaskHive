import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { DrawerButton } from './AppDrawer';

export interface PageShellProps {
  title: string;
  subtitle?: string;
  // A page-specific fact (local semantics, staff-only, …).
  note?: string;
  children?: ReactNode;
}

// Shared page scaffold: the original pages sit on a centred column over the surface colour, under
// the shell's sidebar.
export function PageShell({ title, subtitle, note, children }: PageShellProps) {
  return (
    <ScrollView className="flex-1 bg-surface">
      <View className="mx-auto w-full max-w-4xl px-6 pb-16 pt-6">
        <View className="flex flex-row items-center gap-2">
          <DrawerButton />
          <Text className="min-w-0 flex-1 text-2xl font-semibold leading-8 text-content">{title}</Text>
        </View>
        {subtitle ? <Text className="mt-1 text-sm text-content-secondary">{subtitle}</Text> : null}
        {note ? (
          <View className="mt-4 rounded-lg border border-line bg-surface-secondary px-4 py-3">
            <Text className="text-sm leading-5 text-content-secondary">{note}</Text>
          </View>
        ) : null}
        {children}
      </View>
    </ScrollView>
  );
}
