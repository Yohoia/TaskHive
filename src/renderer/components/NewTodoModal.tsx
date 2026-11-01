// The New task modal, after the original's NewTodoProvider + NewTodoForm (entry modules
// 1156/1158/1165): an h-11 header with the project picker, the title and a close button, then
// the editor (16px title line over the spec, the project's tags in the tray, Save). Opening it
// starts a fresh form (or the draft a failed save handed back); closing with edits asks first.
// Saving closes the form at once and reports through toasts, as the original does. The
// "Save and start" step needs the executor and is not offered. N (⌘N in the desktop shell)
// opens it with the project the current page shows.
import { useEffect, useRef, useState } from 'react';
import { Modal as RNModal, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { usePathname } from 'expo-router';
import { api } from '../lib/api';
import { localizeApiError } from '../lib/apiErrors';
import { useT } from '../lib/i18n';
import { useGlobalHotkey } from '../lib/hotkeys';
import { createStore, useStore } from '../lib/store';
import { closeNewTodo, loadProjectTags, newTodoStore, openNewTodo, projectsStore, type Tag } from '../lib/stores';
import { tagColor } from '../lib/todos';
import { toast } from '../lib/toast';
import type { Todo } from '../../../packages/types/src/todo';
import { Button, ConfirmDialog } from './ui';
import { Icon } from './icons';
import { anchorBelow, openActionMenu } from './ContextMenu';
import { ProjectAvatar } from './ProjectAvatar';
import { teamsStore } from '../lib/stores';
import { useSpecAttachments } from '../lib/attachments';
import { AttachButton, ComposerAttachments } from './attachments/Attachments';

interface Draft { projectId: string | null; title: string; spec: string; tagIds: string[] }

// A save that failed hands its draft back to the next open.
const draftStore = createStore<Draft | null>(null);

export function NewTodoModal({ hotkeysEnabled }: { hotkeysEnabled: boolean }) {
  const { open, projectId } = useStore(newTodoStore);
  const projects = useStore(projectsStore);
  const pathname = usePathname();
  const current = projects.find(project => pathname === `/project/${project.id}` || pathname.startsWith(`/project/${project.id}/`))?.id ?? null;
  useGlobalHotkey(hotkeysEnabled && !open ? () => openNewTodo(current) : null, 'newTodo');
  // Mounted only while open, so each opening starts from its own initial state.
  return open ? <NewTodoForm presetProjectId={projectId} /> : null;
}

async function submit(draft: Draft & { projectId: string }, t: ReturnType<typeof useT>['t']): Promise<void> {
  const id = toast.loading(t('todo_modal.saving_toast'));
  let todo: Todo;
  try {
    todo = await api<Todo>(`/api/projects/${encodeURIComponent(draft.projectId)}/todos`, {
      method: 'POST',
      body: { title: draft.title, spec: draft.spec, tagIds: draft.tagIds.length > 0 ? draft.tagIds : undefined },
    });
  } catch (error) {
    toast.error(t('todo_modal.save_failed_toast', { error: localizeApiError(t, error) }), { id });
    draftStore.set(draft);
    openNewTodo(draft.projectId);
    return;
  }
  toast.success(t('todo_modal.created_toast', { seq: todo.seqNum }), { id });
}

function NewTodoForm({ presetProjectId }: { presetProjectId: string | null }) {
  const { t } = useT();
  const { height } = useWindowDimensions();
  const projects = useStore(projectsStore);
  const [initial] = useState(() => {
    const draft = draftStore.get();
    draftStore.set(null);
    return draft;
  });
  const [projectId, setProjectId] = useState<string | null>(initial?.projectId ?? presetProjectId ?? (projects.length === 1 ? projects[0].id : null));
  const [title, setTitle] = useState(initial?.title ?? '');
  const [spec, setSpec] = useState(initial?.spec ?? '');
  const [tagIds, setTagIds] = useState<string[]>(initial?.tagIds ?? []);
  const [tags, setTags] = useState<Tag[]>([]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [startProject] = useState(projectId);
  // Spec attachments land as markers in the spec (paperclip, paste, drop); Save waits for uploads.
  const specInput = useRef<TextInput>(null);
  const { teamId } = useStore(teamsStore);
  const specFiles = useSpecAttachments(projects.find(row => row.id === projectId)?.teamId ?? teamId, spec, setSpec, specInput);

  // A single project is picked for the user once the list arrives.
  useEffect(() => {
    if (!projectId && projects.length === 1) setProjectId(projects[0].id);
  }, [projectId, projects]);

  useEffect(() => {
    if (!projectId) { setTags([]); return; }
    let live = true;
    void loadProjectTags(projectId).then(rows => { if (live) setTags(rows); });
    return () => { live = false; };
  }, [projectId]);

  const dirty = !!(title || spec || tagIds.length || projectId !== startProject);
  const ready = !!projectId && !!title.trim() && !specFiles.pending;
  const requestClose = () => (dirty ? setConfirmDiscard(true) : closeNewTodo());
  const save = () => {
    if (!projectId || !ready) return;
    closeNewTodo();
    void submit({ projectId, title: title.trim(), spec: spec.trim(), tagIds }, t);
  };
  const current = projects.find(project => project.id === projectId) ?? null;
  const pickable = projects.length > 0;

  return (
    <RNModal visible transparent animationType="fade" onRequestClose={requestClose}>
      <View className="h-full w-full items-center justify-center bg-scrim p-6">
        <View className="w-full overflow-hidden rounded-xl border border-line bg-surface-elevated shadow-2xl" style={{ maxWidth: 672, height: Math.min(Math.round(0.6 * height), Math.max(280, Math.round(0.88 * height))) }}>
          <View className="relative h-11 flex-row items-center border-b border-line px-3">
            <View className="z-10 min-w-0 max-w-[40%] flex-1 flex-row items-center">
              <Pressable
                accessibilityRole="button"
                disabled={!pickable}
                onPress={event => openActionMenu({
                  ...anchorBelow(event),
                  title: t('schedule.project_label'),
                  items: projects.map(project => ({
                    label: project.name,
                    prefix: <ProjectAvatar name={project.name} iconUrl={project.iconUrl} />,
                    selected: project.id === projectId,
                    onPress: () => { if (project.id !== projectId) setTagIds([]); setProjectId(project.id); },
                  })),
                })}
                className={`-ml-2 min-w-0 shrink flex-row items-center gap-2 rounded-md px-2 py-1 ${pickable ? 'active:bg-surface-secondary' : ''}`}
              >
                {current ? (
                  <>
                    <ProjectAvatar name={current.name} iconUrl={current.iconUrl} />
                    <Text className="shrink text-sm font-medium text-content" numberOfLines={1}>{current.name}</Text>
                  </>
                ) : (
                  <Text className="text-sm font-medium text-content-tertiary" numberOfLines={1}>
                    {t(projects.length === 0 ? 'sidebar.no_projects' : 'todo_modal.select_project')}
                  </Text>
                )}
                {pickable ? <Icon name="chevronDown" size={12} className="text-content-tertiary" /> : null}
              </Pressable>
            </View>
            <View pointerEvents="none" className="absolute inset-0 items-center justify-center px-12">
              <Text className="max-w-full text-sm font-medium text-content" numberOfLines={1}>{t('todo_modal.new_title')}</Text>
            </View>
            <View className="z-10 min-w-0 flex-1 flex-row items-center justify-end">
              <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={requestClose} className="-mr-1.5 rounded-md p-1.5 active:bg-surface-hover">
                <Icon name="x" size={15} className="text-content-tertiary" />
              </Pressable>
            </View>
          </View>
          <View className="flex-1 bg-surface-secondary">
            <ScrollView className="flex-1" contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 12 }} keyboardShouldPersistTaps="handled">
              <View className="gap-3">
                <TextInput
                  autoFocus
                  value={title}
                  onChangeText={setTitle}
                  placeholder={t('todo_modal.title_placeholder')}
                  placeholderTextColor="rgb(var(--text-dim) / 1)"
                  returnKeyType="next"
                  className="text-content"
                  style={{ fontSize: 16, fontWeight: '600', height: 34, padding: 0, margin: 0 }}
                />
                <View className="border-t border-line" />
              </View>
              <ComposerAttachments markers={specFiles.markers} onRemove={specFiles.remove} />
              <TextInput
                ref={specInput}
                multiline
                value={spec}
                onChangeText={setSpec}
                placeholder={t('todo_modal.spec_placeholder')}
                placeholderTextColor="rgb(var(--text-dim) / 1)"
                className="mt-3 min-h-32 flex-1 text-sm leading-6 text-content"
                style={{ textAlignVertical: 'top' }}
              />
            </ScrollView>
            <View className="flex-row items-center gap-2 border-t border-line px-3 py-2">
              <AttachButton onPress={specFiles.pick} />
              {projectId ? (
                <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1">
                  {tags.length > 0 ? <Text className="mr-1 text-xs text-content-tertiary">{t('todo_modal.tags_label')}</Text> : null}
                  {tags.map(tag => {
                    const on = tagIds.includes(tag.id);
                    return (
                      <Pressable
                        key={tag.id}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        onPress={() => setTagIds(prev => (on ? prev.filter(id => id !== tag.id) : [...prev, tag.id]))}
                        className={`rounded-full px-2 py-0.5 ${on ? '' : 'opacity-40'}`}
                        style={{ backgroundColor: tagColor(tag.color) }}
                      >
                        <Text className="text-[10px] font-medium text-white" numberOfLines={1}>{tag.name}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : <View className="flex-1" />}
              <Button small disabled={!ready} onPress={save}>{t('todo_modal.save')}</Button>
            </View>
          </View>
        </View>
      </View>
      {confirmDiscard ? (
        <ConfirmDialog
          title={t('todo_modal.discard_title')}
          message={t('todo_modal.discard_message')}
          cancelText={t('todo_modal.continue_editing')}
          confirmText={t('todo_modal.discard_confirm')}
          danger
          onClose={() => setConfirmDiscard(false)}
          onConfirm={() => { setConfirmDiscard(false); closeNewTodo(); }}
        />
      ) : null}
    </RNModal>
  );
}
