// Row primitives of the original settings screens: InfoRow / the bordered row list (entry module
// 1139), the dense segmented control the theme row uses (Tabs dense, module 1093), the copy icon
// button (module 1595) and the inline error notice.
import { type ReactNode, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon, type IconName } from '../icons';
import { copyText } from '../../lib/settings';
import { useT } from '../../lib/i18n';

export function InfoList({ children }: { children: ReactNode }) {
  return <View className="overflow-hidden rounded-xl border border-line">{children}</View>;
}

export function InfoRow({ label, children, divided = true }: { label: string; children?: ReactNode; divided?: boolean }) {
  return (
    <View className={`flex-row items-center justify-between gap-3 bg-surface-secondary px-4 py-3 ${divided ? 'border-b border-line' : ''}`}>
      <Text className="shrink-0 text-xs font-medium text-content-secondary">{label}</Text>
      {children}
    </View>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: {
  value: T; options: { key: T; label: ReactNode; a11yLabel?: string }[]; onChange: (key: T) => void;
}) {
  return (
    <View className="flex-row rounded-md bg-surface-tertiary p-0.5">
      {options.map(option => {
        const active = option.key === value;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="tab"
            accessibilityLabel={option.a11yLabel}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.key)}
            className={`h-6 items-center justify-center rounded px-2.5 ${active ? 'bg-surface shadow-sm' : ''}`}
          >
            {typeof option.label === 'string'
              ? <Text className={`text-xs ${active ? 'font-medium text-content' : 'text-content-tertiary'}`}>{option.label}</Text>
              : option.label}
          </Pressable>
        );
      })}
    </View>
  );
}

export function IconButton({ icon, onPress, label, size = 14, disabled, className = '' }: {
  icon: IconName; onPress: () => void; label?: string; size?: number; disabled?: boolean; className?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      className={`items-center justify-center rounded p-1.5 text-content-tertiary hover:bg-surface-hover ${disabled ? 'opacity-40' : ''} ${className}`}
    >
      <Icon name={icon} size={size} />
    </Pressable>
  );
}

export function CopyIconButton({ text }: { text: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(copied ? 'account.copied' : 'account.copy')}
      onPress={() => {
        void copyText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }).catch(() => undefined);
      }}
      className={`items-center justify-center rounded p-1.5 hover:bg-surface-hover ${copied ? 'text-green-500' : 'text-content-tertiary'}`}
    >
      <Icon name={copied ? 'check' : 'copy'} size={13} />
    </Pressable>
  );
}

export function ErrorNotice({ message }: { message: string }) {
  return (
    <View className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2">
      <Text className="text-xs text-red-500">{message}</Text>
    </View>
  );
}

// A local-semantics note (no channel / no endpoint locally), styled like the original's dim hints.
export function LocalNote({ children }: { children: string }) {
  return (
    <View className="flex-row items-start gap-2 px-1">
      <View className="pt-px text-content-dim"><Icon name="infoCircle" size={13} /></View>
      <Text className="flex-1 text-[11px] leading-4 text-content-dim">{children}</Text>
    </View>
  );
}
