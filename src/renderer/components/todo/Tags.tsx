// Tag pills, the colour swatch row and the todo tag picker (original modules 1143 TagPill, 1160
// ColorSwatchRow, 1159 TagPicker): pick existing tags in a modal, or create one inline with a colour.
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Button, Modal } from '../ui';
import { Icon } from '../icons';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { useT } from '../../lib/i18n';
import { toast } from '../../lib/toast';
import { DEFAULT_TAG_COLOR, TAG_COLORS, tagColor } from '../../lib/todos';
import type { Tag } from '../../lib/stores';

export function TagPill({ name, color, onPress }: { name: string; color?: string | null; onPress?: () => void }) {
  const pill = (
    <View className="rounded-full px-1.5 py-0.5" style={{ backgroundColor: tagColor(color) }}>
      <Text className="text-[10px] font-medium text-white" numberOfLines={1}>{name}</Text>
    </View>
  );
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress}>{pill}</Pressable> : pill;
}

export function ColorSwatchRow({ color, onChange }: { color: string; onChange: (color: string) => void }) {
  return (
    <View className="flex flex-row flex-wrap items-center gap-2">
      {TAG_COLORS.map(swatch => (
        <Pressable key={swatch} accessibilityRole="button" accessibilityLabel={swatch} onPress={() => onChange(swatch)}>
          <View
            className={`h-6 w-6 rounded-full ${swatch === color ? 'border-2 border-content' : 'border border-line'}`}
            style={{ backgroundColor: swatch }}
          />
        </Pressable>
      ))}
    </View>
  );
}

// Name + colour form used by the picker, the project filter menu and the tags manager.
export function NewTagForm({ busy, onSubmit, onCancel, submitLabel }: {
  busy: boolean; onSubmit: (name: string, color: string) => void; onCancel?: () => void; submitLabel: string;
}) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [color, setColor] = useState(DEFAULT_TAG_COLOR);
  const submit = () => { if (name.trim()) onSubmit(name.trim(), color); };
  return (
    <View className="gap-2">
      <ColorSwatchRow color={color} onChange={setColor} />
      <View className="flex flex-row items-center gap-2">
        <TextInput
          autoFocus
          value={name}
          onChangeText={setName}
          onSubmitEditing={submit}
          placeholder={t('todos.tag_placeholder')}
          placeholderTextColor="rgb(var(--text-dim) / 1)"
          className="min-w-0 flex-1 rounded-md border border-line bg-surface-inset px-3 py-1.5 text-sm text-content"
        />
        {onCancel ? <Button small onPress={onCancel}>{t('common.cancel')}</Button> : null}
        <Button small variant="primary" disabled={busy || !name.trim()} onPress={submit}>{submitLabel}</Button>
      </View>
    </View>
  );
}

export async function createTag(projectId: string, name: string, color: string): Promise<Tag> {
  return api<Tag>(`/api/projects/${encodeURIComponent(projectId)}/tags`, { method: 'POST', body: { name, color } });
}

// Compact picker of the detail page: the first two tags, "+N", and a tag button opening the modal.
export function TagPicker({ projectId, tags, tagIds, onChange, onTagCreated }: {
  projectId: string; tags: Tag[]; tagIds: string[]; onChange: (tagIds: string[]) => void; onTagCreated: (tag: Tag) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const selected = new Set(tagIds);
  const chosen = tagIds.map(id => tags.find(tag => tag.id === id)).filter((tag): tag is Tag => !!tag);
  const shown = chosen.slice(0, 2);
  const toggle = (tagId: string) => {
    const next = new Set(selected);
    if (next.has(tagId)) next.delete(tagId); else next.add(tagId);
    onChange([...next]);
  };
  const create = async (name: string, color: string) => {
    const existing = tags.find(tag => tag.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (!selected.has(existing.id)) onChange([...selected, existing.id]);
      setCreating(false);
      return;
    }
    setBusy(true);
    try {
      const tag = await createTag(projectId, name, color);
      onTagCreated(tag);
      onChange([...selected, tag.id]);
      setCreating(false);
    } catch (error) {
      toast.error(localizeApiError(t, error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="flex flex-row flex-wrap items-center gap-1.5">
      {shown.map(tag => <TagPill key={tag.id} name={tag.name} color={tag.color} onPress={() => toggle(tag.id)} />)}
      {chosen.length > shown.length ? (
        <View className="rounded-full bg-surface-tertiary px-1 py-0.5">
          <Text className="text-[10px] font-medium text-content-dim">+{chosen.length - shown.length}</Text>
        </View>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel={t('todos.add_tag')} onPress={() => { setCreating(false); setOpen(true); }} className="relative py-0.5 text-content-tertiary">
        <Icon name="tag" size={14} />
        <View className="absolute -right-1 -top-0.5 rounded-full bg-surface"><Icon name="plus" size={9} strokeWidth={3} /></View>
      </Pressable>
      {open ? (
        <Modal title={t('todos.tags')} onClose={() => setOpen(false)}>
          <View className="gap-3">
            <View className="flex flex-row flex-wrap gap-1.5">
              {tags.map(tag => {
                const on = selected.has(tag.id);
                return (
                  <Pressable
                    key={tag.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    onPress={() => toggle(tag.id)}
                    className={`rounded-full px-2 py-1 ${on ? '' : 'bg-surface-tertiary'}`}
                    style={on ? { backgroundColor: tagColor(tag.color) } : undefined}
                  >
                    <Text className={`text-xs font-medium ${on ? 'text-white' : 'text-content-dim'}`}>{tag.name}</Text>
                  </Pressable>
                );
              })}
              {tags.length === 0 ? <Text className="text-xs text-content-tertiary">{t('todos.no_tags')}</Text> : null}
            </View>
            <View className="border-t border-line pt-3">
              {creating ? (
                <NewTagForm busy={busy} submitLabel={t('todos.save_tag')} onSubmit={(name, color) => void create(name, color)} />
              ) : (
                <Pressable accessibilityRole="button" onPress={() => setCreating(true)} className="self-start">
                  <Text className="text-sm font-medium text-accent">+ {t('todos.new_tag')}</Text>
                </Pressable>
              )}
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}
