// The shared UI primitives, implemented once and used by every page (rule 1: one implementation).
// Styling follows the recovered tokens: surfaces from global.css variables, Tailwind's own scale.
import { type ReactNode, useState } from 'react';
import { ActivityIndicator, Modal as RNModal, Pressable, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Dropdown } from './Dropdown';
import { Icon } from './icons';
import { useT } from '../lib/i18n';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export function Button({ variant = 'secondary', disabled, onPress, children, small }: {
  variant?: ButtonVariant; disabled?: boolean; onPress: () => void; children: ReactNode; small?: boolean;
}) {
  const base = `inline-flex flex-row items-center justify-center gap-1.5 rounded-md font-medium ${small ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm'} ${
    disabled ? 'opacity-40' : 'hover:brightness-[0.98] active:brightness-95'
  }`;
  const styles: Record<ButtonVariant, string> = {
    primary: 'bg-accent text-white',
    secondary: 'border border-line bg-surface-elevated text-content-secondary hover:bg-surface-hover',
    danger: 'border border-danger/40 bg-transparent text-danger hover:bg-danger/10',
    ghost: 'text-content-secondary hover:bg-surface-hover',
  };
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} className={`${base} ${styles[variant]}`}>
      {children}
    </Pressable>
  );
}

export function TextField({ label, value, onChangeText, placeholder, multiline, mono, password, hint, disabled }: {
  label?: string; value: string; onChangeText: (value: string) => void; placeholder?: string;
  multiline?: boolean; mono?: boolean; password?: boolean; hint?: string; disabled?: boolean;
}) {
  return (
    <View className="mb-3">
      {label ? <Text className="mb-1 text-xs font-medium text-content-secondary">{label}</Text> : null}
      <TextInput
        value={value}
        accessibilityLabel={label ?? placeholder}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="rgb(var(--text-dim) / 1)"
        multiline={multiline}
        secureTextEntry={password}
        editable={!disabled}
        className={`rounded-md border border-line bg-surface-inset px-3 py-2 text-sm text-content ${mono ? 'font-mono' : ''} ${multiline ? 'min-h-24 text-align-top' : ''} ${disabled ? 'opacity-50' : ''}`}
      />
      {hint ? <Text className="mt-1 text-xs text-content-dim">{hint}</Text> : null}
    </View>
  );
}

// Segmented choice for small enumerations (no native select in RNW).
export function ChoiceRow<T extends string>({ value, options, onChange }: {
  value: T; options: { key: T; label: string }[]; onChange: (key: T) => void;
}) {
  return (
    <View className="mb-3 flex flex-row flex-wrap gap-1.5">
      {options.map(option => (
        <Pressable
          key={option.key}
          accessibilityRole="button"
          onPress={() => onChange(option.key)}
          className={`rounded-md border px-3 py-1.5 text-sm ${
            value === option.key ? 'border-accent bg-accent/10 text-accent' : 'border-line text-content-secondary hover:bg-surface-hover'
          }`}
        >
          <Text>{option.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Card({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <View className="mb-4 rounded-xl border border-line bg-surface-elevated p-4">
      {title || action ? (
        <View className="mb-3 flex flex-row items-center justify-between">
          {title ? <Text className="text-sm font-semibold text-content">{title}</Text> : <View />}
          {action}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function ListRow({ title, subtitle, right, danger, onPress }: {
  title: ReactNode; subtitle?: ReactNode; right?: ReactNode; danger?: boolean; onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      className={`-mx-2 flex flex-row items-center gap-3 rounded-md px-2 py-2.5 ${onPress ? 'hover:bg-surface-hover' : ''}`}
    >
      <View className="min-w-0 flex-1">
        <Text className={`text-sm ${danger ? 'text-danger' : 'text-content'}`} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text className="mt-0.5 text-xs text-content-tertiary" numberOfLines={2}>{subtitle}</Text> : null}
      </View>
      {right}
    </Pressable>
  );
}

export function EmptyState({ icon, title, body }: { icon?: Parameters<typeof Icon>[0]['name']; title: string; body?: string }) {
  return (
    <View className="items-center rounded-xl border border-dashed border-line px-6 py-10">
      {icon ? <View className="mb-3 opacity-50"><Icon name={icon} size={24} /></View> : null}
      <Text className="text-sm font-medium text-content-secondary">{title}</Text>
      {body ? <Text className="mt-1 max-w-md text-center text-xs leading-5 text-content-dim">{body}</Text> : null}
    </View>
  );
}

export function Modal({ title, onClose, children, wide, onBack, desktopWidth }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; onBack?: () => void; desktopWidth?: number }) {
  const { t } = useT();
  return (
    <RNModal visible transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex h-full w-full items-center justify-center bg-scrim p-6">
        <View style={desktopWidth ? { maxWidth: desktopWidth } : undefined} className={`max-h-full rounded-xl border border-line bg-surface-elevated shadow-2xl ${wide ? 'w-full max-w-2xl' : 'w-full max-w-md'}`}>
          <View className="flex flex-row items-center gap-2 border-b border-line px-4 py-3">
            {onBack ? <Pressable accessibilityRole="button" accessibilityLabel={t('board_guide.back')} onPress={onBack} className="rounded p-1 hover:bg-surface-hover"><Text className="text-content">←</Text></Pressable> : null}
            <Text className="flex-1 text-sm font-semibold text-content">{title}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="close" onPress={onClose} className="rounded p-1 hover:bg-surface-hover">
              <Icon name="x" size={14} />
            </Pressable>
          </View>
          <View className="max-h-[70vh] overflow-scroll px-4 py-4">{children}</View>
        </View>
      </View>
    </RNModal>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : String(error);
  return <Text className="mt-1 text-xs text-danger">{message}</Text>;
}

export function LoadingRow({ label }: { label: string }) {
  return (
    <View className="flex flex-row items-center gap-2 py-6">
      <ActivityIndicator size="small" color="rgb(var(--text-tertiary) / 1)" />
      <Text className="text-sm text-content-tertiary">{label}</Text>
    </View>
  );
}

// One-shot plaintext display (API key on creation): copy button + explicit warning.
export function SecretOnce({ value, warning }: { value: string; warning: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  return (
    <View>
      <View className="flex flex-row items-center gap-2 rounded-md border border-line bg-surface-inset px-3 py-2">
        <Text className="flex-1 font-mono text-xs text-content" selectable>{value}</Text>
        <Button
          small
          onPress={() => {
            void navigator.clipboard?.writeText(value).catch(() => undefined);
            setCopied(true);
          }}
        >
          {t(copied ? 'account.copied' : 'account.copy')}
        </Button>
      </View>
      <Text className="mt-2 text-xs leading-4 text-danger">{warning}</Text>
    </View>
  );
}

// Tab strip (settings-style pages). The page owns the value; pages that the original deep-links
// by `?tab=` sync it with useTabParam below.
export function Tabs<T extends string>({ value, tabs, onChange }: {
  value: T; tabs: { key: T; label: string }[]; onChange: (key: T) => void;
}) {
  return (
    <View className="mb-5 flex flex-row gap-1 border-b border-line">
      {tabs.map(tab => (
        <Pressable
          key={tab.key}
          accessibilityRole="tab"
          accessibilityState={{ selected: value === tab.key }}
          onPress={() => onChange(tab.key)}
          className={`-mb-px border-b-2 px-3 py-2 ${value === tab.key ? 'border-content' : 'border-transparent hover:border-line-strong'}`}
        >
          <Text className={`text-sm font-medium ${value === tab.key ? 'text-content' : 'text-content-tertiary'}`}>{tab.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

// `?tab=` ⇄ state, tolerant of unknown values (the original's parse*Tab helpers fall back to the
// first tab).
export function useTabParam<T extends string>(keys: readonly T[], fallback: T = keys[0]): [T, (next: T) => void] {
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const router = useRouter();
  const raw = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const value = (keys as readonly string[]).includes(raw ?? '') ? (raw as T) : fallback;
  return [value, next => router.setParams({ tab: next })];
}

export function Checkbox({ checked, onChange, label, disabled }: {
  checked: boolean; onChange: (next: boolean) => void; label?: ReactNode; disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      aria-checked={checked}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      className={`flex flex-row items-center gap-2 py-1 ${disabled ? 'opacity-50' : ''}`}
    >
      <View className={`h-4 w-4 items-center justify-center rounded border ${checked ? 'border-accent bg-accent' : 'border-line-strong bg-surface-inset'}`}>
        {checked ? <Icon name="check" size={11} color="#ffffff" /> : null}
      </View>
      {label != null ? <Text className="text-sm text-content-secondary">{label}</Text> : null}
    </Pressable>
  );
}

export function Switch({ value, onChange, disabled, label }: { value: boolean; onChange: (next: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      className={`h-5 w-9 justify-center rounded-full px-0.5 ${value ? 'bg-accent' : 'bg-line-strong'} ${disabled ? 'opacity-50' : ''}`}
    >
      <View className={`h-4 w-4 rounded-full bg-white shadow-sm ${value ? 'self-end' : 'self-start'}`} />
    </Pressable>
  );
}

// A dropdown picker for options with a secondary hint.
export function Select<T extends string>({ value, options, onChange, placeholder, disabled }: {
  value: T | ''; options: { value: T | ''; label: string; hint?: string }[]; onChange: (value: T | '') => void;
  placeholder?: string; disabled?: boolean;
}) {
  const current = options.find(option => option.value === value);
  return (
    <View className="mb-3">
      <Dropdown disabled={disabled} trigger={trigger => <Pressable
        {...trigger}
        accessibilityRole="button"
        disabled={disabled}
        className={`flex flex-row items-center justify-between rounded-md border border-line bg-surface-inset px-3 py-2 ${disabled ? 'opacity-50' : 'hover:border-line-strong'}`}
      >
        <Text className={`text-sm ${current ? 'text-content' : 'text-content-dim'}`} numberOfLines={1}>{current?.label ?? placeholder ?? ''}</Text>
        <Icon name="chevronDown" size={14} />
      </Pressable>}>
        {close => options.map(option => (
          <Pressable
            key={option.value || '__empty'}
            accessibilityRole="menuitem"
            accessibilityState={{ selected: option.value === value }}
            onPress={() => { close(); onChange(option.value); }}
            className={`px-3 py-1.5 hover:bg-surface-hover ${option.value === value ? 'bg-surface-secondary' : ''}`}
          >
            <Text className="text-sm text-content">{option.label}</Text>
            {option.hint ? <Text className="text-xs text-content-tertiary">{option.hint}</Text> : null}
          </Pressable>
        ))}
      </Dropdown>
    </View>
  );
}

// "…" overflow menu: a trigger and a list of actions; destructive items render red.
export interface MenuItem { label: string; onPress: () => void; danger?: boolean; disabled?: boolean; hidden?: boolean }
export function Menu({ items, trigger, align = 'right' }: { items: MenuItem[]; trigger?: ReactNode; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const visible = items.filter(item => !item.hidden);
  return (
    <View className="relative" style={open ? { zIndex: 1000 } : undefined}>
      <Pressable accessibilityRole="button" accessibilityLabel="more" onPress={() => setOpen(prev => !prev)} className="rounded p-1 hover:bg-surface-hover">
        {trigger ?? <Icon name="more" size={16} />}
      </Pressable>
      {open ? (
        <>
          <Pressable accessibilityRole="none" onPress={() => setOpen(false)} className="fixed inset-0 z-40" />
          <View className={`absolute top-full z-50 mt-1 min-w-[180px] rounded-md border border-line bg-surface-elevated py-1 shadow-lg ${align === 'right' ? 'right-0' : 'left-0'}`}>
            {visible.map(item => (
              <Pressable
                key={item.label}
                accessibilityRole="menuitem"
                disabled={item.disabled}
                onPress={() => { setOpen(false); item.onPress(); }}
                className={`px-3 py-1.5 ${item.disabled ? 'opacity-40' : 'hover:bg-surface-hover'}`}
              >
                <Text className={`text-sm ${item.danger ? 'text-danger' : 'text-content'}`}>{item.label}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}

// Confirmation dialog (the original's useConfirm): title, message or custom body, a confirm
// button (danger variant for destructive actions) and cancel.
export function ConfirmDialog({ title, message, body, confirmText, cancelText, danger, busy, onConfirm, onClose }: {
  title: string; message?: string; body?: ReactNode; confirmText: string; cancelText: string;
  danger?: boolean; busy?: boolean; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      {message ? <Text className="mb-4 text-sm leading-6 text-content-secondary">{message}</Text> : null}
      {body}
      <View className="mt-2 flex flex-row justify-end gap-2">
        <Button onPress={onClose}>{cancelText}</Button>
        <Button variant={danger ? 'danger' : 'primary'} disabled={busy} onPress={onConfirm}>{confirmText}</Button>
      </View>
    </Modal>
  );
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'danger' }) {
  const tones = {
    neutral: 'border-line bg-surface-secondary text-content-tertiary',
    accent: 'border-accent/40 bg-accent/10 text-accent',
    danger: 'border-danger/40 bg-danger/10 text-danger',
  };
  return (
    <View className={`rounded-full border px-2 py-0.5 ${tones[tone]}`}>
      <Text className="text-[11px] leading-4">{children}</Text>
    </View>
  );
}
