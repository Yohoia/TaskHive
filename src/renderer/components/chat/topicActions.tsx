// Topic actions shared by the sidebar rows and the conversation header — the original's
// ChiefThreadsProvider renameThread / deleteThread / copyThreadLink (entry module 1068): rename
// through a confirm dialog with an input, delete after checking the topic's watches (loading,
// success and busy toasts), copy the topic's chief link. One host renders the dialogs.
import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { ConfirmDialog } from '../ui';
import { ApiError } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { tr, useT } from '../../lib/i18n';
import { createStore, useStore } from '../../lib/store';
import { deleteThread, fetchThreadWatches, renameThread, teamsStore, type ChiefThread } from '../../lib/stores';
import { chiefHref, threadLabel } from '../../lib/shell';
import { absoluteUrl, copyText } from '../../lib/todos';
import { toast } from '../../lib/toast';

type Dialog =
  | { kind: 'rename'; thread: ChiefThread }
  | { kind: 'delete'; thread: ChiefThread; watches: number }
  | null;

const dialogStore = createStore<Dialog>(null);

export function renameTopic(thread: ChiefThread): void {
  dialogStore.set({ kind: 'rename', thread });
}

// Rename without the dialog (inline editors): throws after toasting, like the original editThread.
export async function editTopicTitle(thread: ChiefThread, title: string): Promise<void> {
  const teamId = teamsStore.get().teamId;
  const next = title.trim();
  if (!teamId || !next || next === thread.title) return;
  try {
    await renameThread(teamId, thread.id, next);
  } catch (error) {
    toast.error(localizeApiError(tr, error));
    throw error;
  }
}

export async function deleteTopic(thread: ChiefThread): Promise<void> {
  const teamId = teamsStore.get().teamId;
  if (!teamId) return;
  let watches: unknown[];
  try {
    watches = await fetchThreadWatches(teamId, thread.id);
  } catch (error) {
    toast.error(localizeApiError(tr, error));
    return;
  }
  dialogStore.set({ kind: 'delete', thread, watches: watches.length });
}

export async function copyTopicLink(thread: ChiefThread): Promise<void> {
  await copyText(absoluteUrl(chiefHref(thread.teamId, thread.id)));
  toast.success(tr('todos.link_copied'));
}

async function runDelete(thread: ChiefThread): Promise<void> {
  const teamId = teamsStore.get().teamId;
  if (!teamId) return;
  const id = toast.loading(tr('chief.deleting_conversation'));
  try {
    await deleteThread(teamId, thread.id);
  } catch (error) {
    toast.error(error instanceof ApiError && error.status === 409 ? tr('chief.delete_conversation_busy') : localizeApiError(tr, error), { id });
    return;
  }
  toast.success(tr('chief.conversation_deleted'), { id });
}

export function TopicActionsHost() {
  const { t } = useT();
  const dialog = useStore(dialogStore);
  const close = () => dialogStore.set(null);

  if (!dialog) return null;
  if (dialog.kind === 'rename') {
    return <RenameDialog key={dialog.thread.id} thread={dialog.thread} onClose={close} />;
  }
  return (
    <ConfirmDialog
      title={t('chief.delete_conversation')}
      message={dialog.watches > 0 ? t('chief.delete_topic_watches', { count: dialog.watches }) : t('chief.delete_conversation_confirm')}
      confirmText={dialog.watches > 0 ? t('chief.delete_topic_ignore') : t('common.delete')}
      cancelText={t('common.cancel')}
      danger
      onClose={close}
      onConfirm={() => { close(); void runDelete(dialog.thread); }}
    />
  );
}

function RenameDialog({ thread, onClose }: { thread: ChiefThread; onClose: () => void }) {
  const { t } = useT();
  const [draft, setDraft] = useState(thread.title ?? '');
  const commit = () => {
    onClose();
    void editTopicTitle(thread, draft).catch(() => undefined);
  };
  return (
    <ConfirmDialog
      title={t('chief.rename_conversation')}
      confirmText={t('common.confirm')}
      cancelText={t('common.cancel')}
      onClose={onClose}
      onConfirm={commit}
      body={(
        <View className="mb-4 mt-1">
          <TextInput
            autoFocus
            value={draft}
            onChangeText={setDraft}
            onSubmitEditing={commit}
            selectTextOnFocus
            accessibilityLabel={threadLabel(t, thread)}
            placeholder={t('chief.conversation_title_placeholder')}
            placeholderTextColor="rgb(var(--text-dim) / 1)"
            className="rounded-md border border-line bg-surface-inset px-3 py-2 text-sm text-content"
          />
        </View>
      )}
    />
  );
}
