// Toolbar controls of the todo list (original module 1413 FilterMenu/FilterSection/SortMenu and
// module 1508 LayoutToggle): chip triggers opening a 240px popover under them.
import { type ReactNode, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '../icons';
import { useT } from '../../lib/i18n';
import type { TodosLayout } from '../../lib/todos';

function Chip({ label, icon, active, count, onPress }: { label: string; icon: 'filter' | 'sort'; active: boolean; count?: number; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className={`flex h-8 flex-row items-center gap-1.5 rounded-md border px-2.5 hover:bg-surface-hover ${active ? 'border-indigo-500/40 text-indigo-500' : 'border-line text-content-secondary'}`}
    >
      <Icon name={icon} size={12} />
      <Text className={`text-xs font-medium ${active ? 'text-indigo-500' : 'text-content-secondary'}`}>{label}</Text>
      {count ? <Text className="text-xs tabular-nums text-indigo-500">{count}</Text> : null}
    </Pressable>
  );
}

function Popover({ open, onClose, align = 'left', children }: { open: boolean; onClose: () => void; align?: 'left' | 'right'; children: ReactNode }) {
  if (!open) return null;
  return (
    <>
      <Pressable accessibilityRole="none" onPress={onClose} className="fixed inset-0 z-40" />
      <View
        style={{ width: 240 }}
        className={`absolute top-full z-50 mt-1 max-h-[70vh] overflow-scroll rounded-xl border border-line bg-surface-elevated py-1.5 shadow-lg ${align === 'right' ? 'right-0' : 'left-0'}`}
      >
        {children}
      </View>
    </>
  );
}

export function FilterMenu({ label, count, onClear, children }: { label: string; count: number; onClear: () => void; children: ReactNode }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <View className="relative">
      <Chip label={label} icon="filter" active={count > 0} count={count} onPress={() => setOpen(prev => !prev)} />
      <Popover open={open} onClose={() => setOpen(false)}>
        {children}
        {count > 0 ? (
          <>
            <View className="my-1 border-t border-line" />
            <Pressable onPress={() => { onClear(); setOpen(false); }} className="mx-1.5 flex flex-row items-center gap-2 rounded-md px-1.5 py-1.5 text-content-tertiary hover:bg-surface-hover">
              <Icon name="x" size={12} />
              <Text className="text-xs text-content-tertiary">{t('todos.clear_filters')}</Text>
            </Pressable>
          </>
        ) : null}
      </Popover>
    </View>
  );
}

export interface FilterOption { key: string; label: string; badge?: ReactNode; count?: number; dividerBefore?: boolean }

export function FilterSection({ label, options, value, onChange, emptyLabel, footer }: {
  label: string; options: FilterOption[]; value: ReadonlySet<string>; onChange: (next: Set<string>) => void;
  emptyLabel?: string; footer?: ReactNode;
}) {
  const toggle = (key: string) => {
    const next = new Set(value);
    if (next.has(key)) next.delete(key); else next.add(key);
    onChange(next);
  };
  return (
    <View>
      <Text className="px-3 pb-1 pt-1 text-[11px] font-semibold tracking-wide text-content-tertiary">{label}</Text>
      {options.length === 0 && emptyLabel ? (
        <Text className="px-3 py-1.5 text-xs text-content-tertiary">{emptyLabel}</Text>
      ) : options.map(option => {
        const checked = value.has(option.key);
        return (
          <View key={option.key}>
            {option.dividerBefore ? <View className="mx-3 my-1 border-t border-line" /> : null}
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked }}
              onPress={() => toggle(option.key)}
              className="mx-1.5 flex h-7 flex-row items-center gap-2 rounded-md px-1.5 hover:bg-surface-hover"
            >
              <View className={`h-4 w-4 items-center justify-center rounded border ${checked ? 'border-indigo-500 bg-indigo-500' : 'border-line-strong'}`}>
                {checked ? <Icon name="check" size={10} strokeWidth={3} color="#ffffff" /> : null}
              </View>
              {option.badge ? <View className="w-4 items-center">{option.badge}</View> : null}
              <Text className="flex-1 text-xs text-content" numberOfLines={1}>{option.label}</Text>
              {option.count != null ? <Text className="text-[11px] tabular-nums text-content-dim">{option.count}</Text> : null}
            </Pressable>
          </View>
        );
      })}
      {footer}
    </View>
  );
}

export function SortMenu<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View className="relative">
      <Chip label={label} icon="sort" active={value !== options[0]?.value} onPress={() => setOpen(prev => !prev)} />
      <Popover open={open} onClose={() => setOpen(false)} align="right">
        {options.map(option => (
          <Pressable
            key={option.value}
            accessibilityRole="menuitem"
            onPress={() => { onChange(option.value); setOpen(false); }}
            className="mx-1.5 flex h-7 flex-row items-center gap-2 rounded-md px-1.5 hover:bg-surface-hover"
          >
            <Text className={`flex-1 text-xs ${option.value === value ? 'font-medium text-content' : 'text-content-secondary'}`}>{option.label}</Text>
            {option.value === value ? <View className="text-indigo-500"><Icon name="check" size={13} strokeWidth={2.5} /></View> : null}
          </Pressable>
        ))}
      </Popover>
    </View>
  );
}

export function LayoutToggle({ layout, setLayout }: { layout: TodosLayout; setLayout: (layout: TodosLayout) => void }) {
  return (
    <View className="flex h-8 shrink-0 flex-row items-center rounded-md bg-surface-secondary p-1">
      {(['list', 'grid'] as const).map(key => (
        <Pressable
          key={key}
          accessibilityRole="tab"
          accessibilityState={{ selected: layout === key }}
          accessibilityLabel={key}
          onPress={() => setLayout(key)}
          style={{ width: 28 }}
          className={`h-6 items-center justify-center rounded ${layout === key ? 'bg-surface-elevated text-content shadow-sm' : 'text-content-tertiary'}`}
        >
          <Icon name={key} size={14} />
        </Pressable>
      ))}
    </View>
  );
}
