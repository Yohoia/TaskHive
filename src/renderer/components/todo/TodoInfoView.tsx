// The todo's task face, after the original's TodoInfoView (entry module 1627): project link,
// title, the assignment summary, tags and the source byline, the spec (task checkboxes toggle
// in place), the creator byline with edit / duplicate / copy, and the inline title + spec
// editor that the header swaps to "Edit todo" for.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { Todo } from '../../../../packages/types/src/todo';
import { actorName } from '../../../../packages/core/src/avatar';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { membersStore, projectsStore, tagsStore, teamsStore, type Tag } from '../../lib/stores';
import { toast } from '../../lib/toast';
import { copyText, createdStamp, findActor, setTaskChecked } from '../../lib/todos';
import { ProjectAvatar } from '../ProjectAvatar';
import { Button } from '../ui';
import { Icon } from '../icons';
import { ActorAvatar } from './ActorAvatar';
import { SpecMarkdown } from './SpecMarkdown';
import { TagPicker } from './Tags';
import { useSpecAttachments } from '../../lib/attachments';
import { AttachButton, ComposerAttachments, SpecWithAttachments } from '../attachments/Attachments';

function QuietIconButton({ label, onPress, disabled, children }: { label: string; onPress: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      className={`h-7 w-7 items-center justify-center rounded-md text-content-tertiary hover:bg-surface-hover ${disabled ? 'opacity-40' : ''}`}
    >
      {children}
    </Pressable>
  );
}

export function TodoInfoView({ todo, onTodo, assignment, editing, onEditingChange }: {
  todo: Todo; onTodo: (next: Todo | ((prev: Todo) => Todo)) => void; assignment: ReactNode;
  editing: boolean; onEditingChange: (editing: boolean) => void;
}) {
  const { t, locale } = useT();
  const router = useRouter();
  const projects = useStore(projectsStore);
  const members = useStore(membersStore);
  const allTags = useStore(tagsStore);
  const [title, setTitle] = useState(todo.title);
  const [spec, setSpec] = useState(todo.spec ?? '');
  // Spec attachments (paperclip, paste, drop) land as markers in the spec text (module 1627).
  const specInput = useRef<TextInput>(null);
  const { teamId } = useStore(teamsStore);
  const specFiles = useSpecAttachments(teamId, spec, setSpec, specInput, editing);
  const [saving, setSaving] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [copied, setCopied] = useState(false);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  // The form follows the live todo while it is not being edited.
  useEffect(() => {
    if (editingRef.current) return;
    setTitle(todo.title);
    setSpec(todo.spec ?? '');
  }, [todo]);

  const project = projects.find(row => row.id === todo.projectId);
  const tags = allTags.filter(tag => tag.projectId === todo.projectId);
  const creator = findActor(members, todo.createdBy);
  const fail = (error: unknown) => toast.error(localizeApiError(t, error));
  const patchLive = (body: Partial<Todo>, rollback: Partial<Todo>) => {
    onTodo(prev => ({ ...prev, ...body }));
    api<Todo>(`/api/todos/${encodeURIComponent(todo.id)}`, { method: 'PATCH', body }).then(onTodo).catch((error: unknown) => {
      onTodo(prev => ({ ...prev, ...rollback }));
      fail(error);
    });
  };

  const save = async () => {
    if (!title.trim() || specFiles.pending) return;
    setSaving(true);
    try {
      const updated = await api<Todo>(`/api/todos/${encodeURIComponent(todo.id)}`, { method: 'PATCH', body: { title: title.trim(), spec: spec.trim() } });
      onTodo(updated);
      onEditingChange(false);
      setTitle(updated.title);
      setSpec(updated.spec ?? '');
    } catch (error) {
      fail(error);
    } finally {
      setSaving(false);
    }
  };

  const cancelEdit = () => {
    setTitle(todo.title);
    setSpec(todo.spec ?? '');
    onEditingChange(false);
  };

  const toggleTask = (index: number, checked: boolean) => {
    const source = todo.spec ?? '';
    const next = setTaskChecked(source, index, checked);
    if (next !== source) patchLive({ spec: next }, { spec: source });
  };

  const duplicate = async () => {
    setDuplicating(true);
    try {
      const copy = await api<Todo>(`/api/projects/${encodeURIComponent(todo.projectId)}/todos`, {
        method: 'POST',
        body: { title: todo.title, spec: todo.spec, tagIds: todo.tagIds.length > 0 ? todo.tagIds : undefined },
      });
      if (todo.assignment) await api(`/api/todos/${encodeURIComponent(copy.id)}`, { method: 'PATCH', body: { assignment: todo.assignment } });
      router.push(`/todo/${copy.id}`);
    } catch (error) {
      fail(error);
    } finally {
      setDuplicating(false);
    }
  };

  const copyBody = async () => {
    if (await copyText([todo.title, todo.spec].filter(Boolean).join('\n\n'))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const addTag = (tag: Tag) => tagsStore.set(rows => (rows.some(row => row.id === tag.id) ? rows : [...rows, tag]));

  return (
    <ScrollView className="flex-1" contentContainerStyle={{ flexGrow: 1 }}>
      <View className="w-full gap-3.5 self-center p-4 pb-12" style={{ maxWidth: 896 }}>
        {editing ? (
          <View className="gap-3">
            <TextInput
              value={title}
              onChangeText={setTitle}
              editable={!saving}
              autoFocus
              placeholder={t('todo_modal.title_placeholder')}
              placeholderTextColor="rgb(var(--text-dim) / 1)"
              className="rounded-md border border-line bg-surface-inset px-3 py-2 text-base font-semibold text-content"
            />
            <ComposerAttachments markers={specFiles.markers} onRemove={specFiles.remove} />
            <TextInput
              ref={specInput}
              value={spec}
              onChangeText={setSpec}
              editable={!saving}
              multiline
              placeholder={t('todo_modal.spec_placeholder')}
              placeholderTextColor="rgb(var(--text-dim) / 1)"
              className="min-h-64 rounded-md border border-line bg-surface-inset px-3 py-2 text-sm leading-6 text-content"
              style={{ textAlignVertical: 'top' }}
            />
            <View className="flex flex-row items-center justify-end gap-1.5">
              <Button variant="ghost" disabled={saving} onPress={cancelEdit}>{t('todo_modal.cancel')}</Button>
              <View className="mr-auto"><AttachButton onPress={specFiles.pick} disabled={saving} /></View>
              <Button small variant="primary" disabled={saving || !title.trim() || specFiles.pending} onPress={() => void save()}>
                {saving ? '…' : t('todo_modal.save')}
              </Button>
            </View>
          </View>
        ) : (
          <>
            <View className="gap-1.5">
              {project ? (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={project.name}
                  onPress={() => router.push(`/project/${project.id}`)}
                  className="-mx-1 flex min-w-0 flex-row items-center gap-1.5 self-start rounded px-1 py-0.5 hover:bg-surface-secondary"
                >
                  <ProjectAvatar name={project.name} iconUrl={project.iconUrl} size={14} rounded={3} />
                  <Text className="shrink text-xs text-content-tertiary" numberOfLines={1}>{project.name}</Text>
                </Pressable>
              ) : null}
              <Text className="text-lg font-semibold text-content" selectable>{todo.title}</Text>
            </View>

            {assignment}

            <View className="flex flex-row flex-wrap items-center gap-3">
              <TagPicker
                projectId={todo.projectId}
                tags={tags}
                tagIds={todo.tagIds}
                onChange={tagIds => patchLive({ tagIds }, { tagIds: todo.tagIds })}
                onTagCreated={addTag}
              />
              {todo.sourceTodo ? <Text className="text-[11px] text-content-tertiary">{t('todo_panel.source_byline', { seq: todo.sourceTodo.seqNum })}</Text> : null}
            </View>

            {(todo.spec ?? '').trim()
              ? <SpecWithAttachments content={todo.spec} render={(text, base) => <SpecMarkdown content={text} onToggleTask={(index, checked) => toggleTask(base + index, checked)} />} />
              : <Text className="text-sm italic text-content-dim">{t('todo_panel.no_spec')}</Text>}

            <View className="flex flex-row items-center gap-2">
              <View className="flex min-w-0 flex-1 flex-row items-center gap-1.5">
                {creator ? (
                  <>
                    <View className="flex min-w-0 shrink flex-row items-center gap-1">
                      <ActorAvatar actor={creator} size="xs" />
                      <Text className="shrink text-[11px] text-content-secondary" numberOfLines={1}>{actorName(creator)}</Text>
                    </View>
                    <Text className="text-[11px] text-content-dim">·</Text>
                  </>
                ) : null}
                <Text className="shrink-0 text-[11px] text-content-tertiary" numberOfLines={1}>
                  {t('todo_panel.created_byline', { date: createdStamp(todo.createdAt, locale) })}
                </Text>
              </View>
              <View className="-mr-1.5 flex flex-row items-center gap-0.5">
                <QuietIconButton label={t('todo_panel.edit')} onPress={() => onEditingChange(true)}><Icon name="pencil" size={13} /></QuietIconButton>
                <QuietIconButton label={t('todos.duplicate')} disabled={duplicating} onPress={() => void duplicate()}><Icon name="duplicate" size={13} /></QuietIconButton>
                <QuietIconButton label={t('todos.copy_text')} onPress={() => void copyBody()}>
                  {copied ? <View className="text-green-500"><Icon name="check" size={13} /></View> : <Icon name="copy" size={13} />}
                </QuietIconButton>
              </View>
            </View>
          </>
        )}
      </View>
    </ScrollView>
  );
}
