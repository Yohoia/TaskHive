// The Tags tab of project settings (original module 1516 ProjectTagsManager): every tag with its
// usage count, inline rename/recolour, delete with confirmation, and a "+ New tag" row.
import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Button, ConfirmDialog, LoadingRow } from '../ui';
import { Icon } from '../icons';
import { ColorSwatchRow, NewTagForm, createTag } from '../todo/Tags';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { loadProjectTags, subscribeTeamEvents, tagsStore, type Tag } from '../../lib/stores';
import { toast } from '../../lib/toast';
import { DEFAULT_TAG_COLOR, tagColor, tagUsageCounts } from '../../lib/todos';
import type { Todo } from '../../../../packages/types/src/todo';

export function ProjectTagsManager({ projectId }: { projectId: string }) {
  const { t } = useT();
  const allTags = useStore(tagsStore);
  const [loaded, setLoaded] = useState(false);
  const [usage, setUsage] = useState<Record<string, number>>({});
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string; color: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Tag | null>(null);
  const tags = allTags.filter(tag => tag.projectId === projectId);

  useEffect(() => {
    let cancelled = false;
    const loadUsage = () => {
      api<Todo[]>(`/api/projects/${encodeURIComponent(projectId)}/todos`).then(rows => { if (!cancelled) setUsage(tagUsageCounts(rows)); }).catch(() => undefined);
    };
    void loadProjectTags(projectId).then(() => { if (!cancelled) setLoaded(true); });
    loadUsage();
    const unsubscribe = subscribeTeamEvents(event => {
      if (event.type === 'todo' || event.type === 'todo_delete' || event.type === 'reconnect') loadUsage();
    });
    return () => { cancelled = true; unsubscribe(); };
  }, [projectId]);

  const fail = (error: unknown) => toast.error(localizeApiError(t, error));
  const upsert = (tag: Tag) => tagsStore.set(rows => (rows.some(row => row.id === tag.id) ? rows.map(row => (row.id === tag.id ? tag : row)) : [...rows, tag]));

  const add = async (name: string, color: string) => {
    setBusy(true);
    try {
      upsert(await createTag(projectId, name, color));
      setAdding(false);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const rename = async () => {
    if (!editing || !editing.name.trim()) return;
    setBusy(true);
    try {
      upsert(await api<Tag>(`/api/tags/${encodeURIComponent(editing.id)}`, { method: 'PATCH', body: { name: editing.name.trim(), color: editing.color } }));
      setEditing(null);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (tag: Tag) => {
    setConfirm(null);
    setDeleting(tag.id);
    try {
      await api(`/api/tags/${encodeURIComponent(tag.id)}`, { method: 'DELETE' });
      tagsStore.set(rows => rows.filter(row => row.id !== tag.id));
    } catch (error) {
      fail(error);
    } finally {
      setDeleting(null);
    }
  };

  if (!loaded) return <LoadingRow label={t('loading')} />;

  return (
    <View className="gap-4">
      {tags.length === 0 ? (
        <View className="items-center rounded-xl border border-dashed border-line px-6 py-8">
          <Text className="text-sm text-content-tertiary">{t('tags.empty')}</Text>
        </View>
      ) : (
        <View className="overflow-hidden rounded-xl border border-line">
          {tags.map((tag, index) => (
            <View key={tag.id} className={`bg-surface-secondary px-4 py-3 ${index < tags.length - 1 ? 'border-b border-line' : ''}`}>
              {editing?.id === tag.id ? (
                <View className="gap-2">
                  <ColorSwatchRow color={editing.color} onChange={color => setEditing({ ...editing, color })} />
                  <View className="flex flex-row items-center gap-2">
                    <TextInput
                      value={editing.name}
                      onChangeText={name => setEditing({ ...editing, name })}
                      onSubmitEditing={() => void rename()}
                      autoFocus
                      className="min-w-0 flex-1 rounded-md border border-line bg-surface-inset px-3 py-1.5 text-sm text-content"
                    />
                    <Button small onPress={() => setEditing(null)}>{t('common.cancel')}</Button>
                    <Button small variant="primary" disabled={busy || !editing.name.trim()} onPress={() => void rename()}>{t('common.save')}</Button>
                  </View>
                </View>
              ) : (
                <View className="flex flex-row items-center gap-3">
                  <View className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: tagColor(tag.color) }} />
                  <Text className="flex-1 text-sm font-medium text-content" numberOfLines={1}>{tag.name}</Text>
                  <Text className="shrink-0 text-xs text-content-secondary">{t('tags.usage', { count: usage[tag.id] ?? 0 })}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common.edit')}
                    onPress={() => setEditing({ id: tag.id, name: tag.name, color: tag.color?.startsWith('#') ? tag.color : DEFAULT_TAG_COLOR })}
                    className="h-7 w-7 items-center justify-center rounded-md text-content-secondary hover:bg-surface-hover"
                  >
                    <Icon name="pencil" size={12} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common.delete')}
                    disabled={deleting === tag.id}
                    onPress={() => setConfirm(tag)}
                    className={`h-7 w-7 items-center justify-center rounded-md text-content-secondary hover:bg-surface-hover ${deleting === tag.id ? 'opacity-40' : ''}`}
                  >
                    <Icon name="trash" size={13} />
                  </Pressable>
                </View>
              )}
            </View>
          ))}
        </View>
      )}

      {adding ? (
        <View className="rounded-xl border border-line bg-surface-secondary px-4 py-3">
          <NewTagForm busy={busy} submitLabel={t('todos.save_tag')} onCancel={() => setAdding(false)} onSubmit={(name, color) => void add(name, color)} />
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setAdding(true)} className="rounded-xl border border-dashed border-line bg-surface-secondary px-4 py-3 hover:bg-surface-hover">
          <Text className="text-center text-sm text-content-dim">+ {t('todos.new_tag')}</Text>
        </Pressable>
      )}

      {confirm ? (
        <ConfirmDialog
          title={t('tags.delete_confirm')}
          message={`${confirm.name} · ${t('tags.usage', { count: usage[confirm.id] ?? 0 })}`}
          danger
          confirmText={t('common.delete')}
          cancelText={t('common.cancel')}
          onConfirm={() => void remove(confirm)}
          onClose={() => setConfirm(null)}
        />
      ) : null}
    </View>
  );
}
