// The agent page's grant pickers, after the original's AgentSkillPicker / AgentMcpServerPicker
// (web-beautified entry modules 1548, ~193778): chips of the granted items (ids no longer in the
// team list are not shown), × asks before removing, + opens a searchable list to toggle items.
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ConfirmDialog, Modal, TextField } from '../ui';
import { Icon } from '../icons';
import { useT } from '../../lib/i18n';

export interface GrantItem { id: string; name: string; description?: string }

export function GrantPicker({ title, items, selected, onChange, saving, readOnly, emptyText, noneInTeamText, removeConfirm, icon, max }: {
  title: string; items: GrantItem[]; selected: string[]; onChange: (ids: string[]) => void; saving?: boolean;
  readOnly?: boolean; emptyText: string; noneInTeamText: string; removeConfirm?: (name: string) => string;
  icon: 'puzzle' | 'grid'; max?: number;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [removing, setRemoving] = useState<GrantItem | null>(null);
  const chips = selected.flatMap(id => items.find(item => item.id === id) ?? []);
  const live = chips.map(item => item.id);
  const query = search.trim().toLowerCase();
  const shown = query ? items.filter(item => item.name.toLowerCase().includes(query)) : items;

  const toggle = (id: string) => {
    if (live.includes(id)) onChange(live.filter(item => item !== id));
    else if (max === undefined || live.length < max) onChange([...live, id]);
  };

  return (
    <View className="flex flex-row flex-wrap items-center gap-1.5">
      {chips.map(item => (
        <View key={item.id} className="flex flex-row items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1">
          <Icon name={icon} size={10} />
          <Text className="text-xs text-content">{item.name}</Text>
          {readOnly ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.remove')}
              disabled={saving}
              onPress={() => (removeConfirm ? setRemoving(item) : onChange(live.filter(id => id !== item.id)))}
              className="rounded p-0.5 hover:bg-surface-hover"
            >
              <Icon name="x" size={10} />
            </Pressable>
          )}
        </View>
      ))}
      {readOnly ? (
        chips.length === 0 ? <Text className="text-xs text-content-dim">{emptyText}</Text> : null
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          disabled={saving}
          onPress={() => setOpen(true)}
          className="h-6 w-6 items-center justify-center rounded-full border border-dashed border-line-strong hover:bg-surface-hover"
        >
          <Icon name="plus" size={11} />
        </Pressable>
      )}

      {open ? (
        <Modal title={title} onClose={() => { setOpen(false); setSearch(''); }}>
          {items.length === 0 ? (
            <Text className="py-6 text-center text-xs text-content-dim">{noneInTeamText}</Text>
          ) : (
            <View>
              {items.length >= 10 ? <TextField value={search} onChangeText={setSearch} placeholder={t('common.search')} /> : null}
              <View className="max-h-80 overflow-scroll">
                {shown.length === 0 ? (
                  <Text className="py-6 text-center text-xs text-content-dim">{t('chat.mention_empty')}</Text>
                ) : shown.map((item, index) => {
                  const on = live.includes(item.id);
                  const full = !on && max !== undefined && live.length >= max;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on, disabled: full || saving }}
                      disabled={full || saving}
                      onPress={() => toggle(item.id)}
                      className={`flex flex-row items-center gap-2.5 px-1 py-2.5 ${index < shown.length - 1 ? 'border-b border-line' : ''} ${full ? 'opacity-40' : 'hover:bg-surface-hover'}`}
                    >
                      <Icon name={icon} size={14} />
                      <View className="min-w-0 flex-1">
                        <Text className="text-sm text-content" numberOfLines={1}>{item.name}</Text>
                        {item.description ? <Text className="text-[11px] text-content-tertiary" numberOfLines={1}>{item.description}</Text> : null}
                      </View>
                      {on ? <Icon name="check" size={14} className="text-accent" /> : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
        </Modal>
      ) : null}

      {removing && removeConfirm ? (
        <ConfirmDialog
          title={removeConfirm(removing.name)}
          confirmText={t('common.remove')}
          cancelText={t('common.cancel')}
          danger
          onConfirm={() => { onChange(live.filter(id => id !== removing.id)); setRemoving(null); }}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </View>
  );
}
