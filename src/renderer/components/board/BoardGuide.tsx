// The board guide, after the original's BoardGuideButton + BoardGuideModal (entry module 1439):
// a "?" in the board header opens five pages (create, phases, filter, workspace, preview; the
// workspace page only where the panes sit side by side) with dots, Back and Next/Finish. The
// pages are the original's text — they describe the full product, including the run-loop
// actions this local build does not have yet. Opened on request only.
import { useState, type ReactNode } from 'react';
import { Modal as RNModal, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { PROGRESS_COLUMNS, PROGRESS_COLUMN_PHASE } from '../../../../packages/core/src/progress';
import { useT, type TKey } from '../../lib/i18n';
import { hotkeyLabel } from '../../lib/hotkeys';
import { Button } from '../ui';
import { Icon, type IconName } from '../icons';
import { PhaseDot } from './ProgressCard';

const PAGES = ['create', 'phases', 'filter', 'workspace', 'preview'] as const;
type Page = (typeof PAGES)[number];

export function BoardGuideButton({ onPress }: { onPress: () => void }) {
  const { t } = useT();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t('board_guide.open')} onPress={onPress} className="h-7 w-7 items-center justify-center rounded-md active:bg-surface-hover">
      <Icon name="question" size={16} className="text-content-tertiary" />
    </Pressable>
  );
}

function Item({ icon, title, body, keys }: { icon: IconName; title: string; body: string; keys?: string | null }) {
  return (
    <View className="flex-row gap-3">
      <View className="h-7 w-7 items-center justify-center rounded-md border border-line bg-surface-inset">
        <Icon name={icon} size={14} className="text-content-tertiary" />
      </View>
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text className="flex-1 text-[13px] font-medium leading-5 text-content">{title}</Text>
          {keys ? <Kbd label={keys} /> : null}
        </View>
        <Text className="text-[13px] leading-5 text-content-secondary">{body}</Text>
      </View>
    </View>
  );
}

function Kbd({ label }: { label: string }) {
  return (
    <View className="h-5 items-center justify-center rounded-sm border border-line px-1.5">
      <Text className="text-[10px] text-content-tertiary">{label}</Text>
    </View>
  );
}

const Lede = ({ children }: { children: ReactNode }) => <Text className="text-[13px] leading-5 text-content-secondary">{children}</Text>;

function PageBody({ page, desktop }: { page: Page; desktop: boolean }) {
  const { t } = useT();
  const chief = t('chief.title');
  if (page === 'create') {
    return (
      <>
        <Lede>{t('board_guide.create_lede')}</Lede>
        <Item icon="plus" title={t('board_guide.create_button_title', { label: t('sidebar.new_task') })} body={t(desktop ? 'board_guide.create_button_body' : 'board_guide.create_button_body_drawer', { label: t('sidebar.new_task') })} keys={desktop ? hotkeyLabel('newTodo') : null} />
        <Item icon="hash" title={t('board_guide.create_chief_title')} body={t('board_guide.create_chief_body', { chief, backlog: t('inbox.col_backlog') })} />
      </>
    );
  }
  if (page === 'phases') {
    return (
      <>
        <Lede>{t('board_guide.phases_lede')}</Lede>
        <View className="gap-2.5 rounded-lg border border-line bg-surface-inset px-3 py-2.5">
          {[0, 1].map(row => (
            <View key={row} className="flex-row">
              {PROGRESS_COLUMNS.slice(2 * row, 2 * row + 2).map((column, index) => (
                <View key={column} className="flex-1 flex-row items-center gap-1.5">
                  <Text className="w-3 text-[10px] text-content-dim">{2 * row + index + 1}</Text>
                  <PhaseDot phase={PROGRESS_COLUMN_PHASE[column]} />
                  <Text className="text-[12px] text-content-secondary" numberOfLines={1}>{t(`inbox.col_${column}` as TKey)}</Text>
                </View>
              ))}
            </View>
          ))}
        </View>
        <Item icon="play" title={t('board_guide.phases_card_title')} body={t('board_guide.phases_card_body', { start: t('todos.start'), confirm: t('inbox.card_confirm'), done: t('build.done'), retry: t('inbox.card_retry'), reply: t('inbox.card_reply') })} />
        <Item icon="kebab" title={t('board_guide.phases_menu_title')} body={t(desktop ? 'board_guide.phases_menu_body_desktop' : 'board_guide.phases_menu_body_touch')} />
        {desktop ? <Item icon="arrowTool" title={t('board_guide.phases_drag_title')} body={t('board_guide.phases_drag_body', { backlog: t('inbox.col_backlog') })} /> : null}
        <Item icon="todoMention" title={t('board_guide.phases_detail_title')} body={t('board_guide.phases_detail_body', { confirm_plan: t('build.confirm_plan'), done: t('build.done'), run_again: t('build.run_again') })} />
      </>
    );
  }
  if (page === 'filter') {
    return (
      <>
        <Lede>{t('board_guide.filter_lede')}</Lede>
        <Item icon="filter" title={t('board_guide.filter_board_title')} body={t('board_guide.filter_board_body', { me: t('inbox.creator_me'), agent: t('inbox.creator_agent'), others: t('inbox.creator_others') })} />
        <Item icon="layers" title={t('board_guide.filter_column_title')} body={t('board_guide.filter_column_body', { building: t('inbox.col_building'), review: t('inbox.col_review') })} />
        <Item icon="chief" title={t('board_guide.filter_agent_title')} body={t('board_guide.filter_agent_body')} />
      </>
    );
  }
  if (page === 'workspace') {
    return (
      <>
        <Lede>{t('board_guide.workspace_lede', { workspace: t('sidebar.workspace'), chief })}</Lede>
        <Item icon="messages" title={t('board_guide.workspace_chat_title')} body={t('board_guide.workspace_chat_body', { chief })} />
        <Item icon="panelRight" title={t('board_guide.workspace_board_title')} body={t('board_guide.workspace_board_body')} keys={hotkeyLabel('artifactPanel')} />
        <Item icon="expand" title={t('board_guide.workspace_fold_title')} body={t('board_guide.workspace_fold_body', { chief })} keys={hotkeyLabel('foldMain')} />
      </>
    );
  }
  const sync = desktop ? hotkeyLabel('syncComputer') : null;
  const keymap = desktop ? hotkeyLabel('keymap') : null;
  return (
    <>
      <Lede>{t('board_guide.preview_lede')}</Lede>
      <Item icon="sync" title={t('board_guide.preview_sync_title', { sync: t('branch_sync.title') })} body={t(sync ? 'board_guide.preview_sync_body_hotkey' : 'board_guide.preview_sync_body')} keys={sync} />
      <Item icon="copy" title={t('board_guide.preview_git_title', { git: t('build.tab_git') })} body={t('board_guide.preview_git_body')} />
      {keymap ? (
        <View className="mt-1 flex-row items-center gap-2 border-t border-line pt-3">
          <Text className="text-[12px] text-content-tertiary">{t('board_guide.keymap_hint')}</Text>
          <Kbd label={keymap} />
        </View>
      ) : null}
    </>
  );
}

export function BoardGuideModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useT();
  const { width } = useWindowDimensions();
  const desktop = width >= 768;
  const pages = desktop ? PAGES : PAGES.filter(page => page !== 'workspace');
  const [index, setIndex] = useState(0);
  if (!visible) return null;
  const at = Math.min(index, pages.length - 1);
  const page = pages[at];
  const last = at === pages.length - 1;
  const close = () => { setIndex(0); onClose(); };
  return (
    <RNModal visible transparent animationType="fade" onRequestClose={close}>
      <View className="h-full w-full items-center justify-center bg-scrim p-6">
        <View className="w-full rounded-xl border border-line bg-surface-elevated shadow-2xl" style={{ maxWidth: 520 }}>
          <View className="flex-row items-center justify-between border-b border-line px-4 py-3">
            <Text className="text-sm font-semibold text-content">{t(`board_guide.${page}_title` as TKey)}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={close} className="rounded p-1 hover:bg-surface-hover">
              <Icon name="x" size={14} />
            </Pressable>
          </View>
          <View style={{ height: 360 }}>
            <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
              <PageBody page={page} desktop={desktop} />
            </ScrollView>
          </View>
          <View className="flex-row items-center gap-2 px-4 pb-3 pt-1">
            <View className="flex-row items-center gap-1.5" accessibilityLabel={t('board_guide.progress', { n: at + 1, total: pages.length })}>
              {pages.map((key, dot) => <View key={key} className={`h-1.5 w-1.5 rounded-full ${dot === at ? 'bg-indigo-500' : 'bg-line'}`} />)}
            </View>
            <View className="flex-1" />
            {at > 0 ? <Button onPress={() => setIndex(at - 1)}>{t('board_guide.back')}</Button> : null}
            <Button variant="primary" onPress={() => (last ? close() : setIndex(at + 1))}>{t(last ? 'board_guide.finish' : 'board_guide.next')}</Button>
          </View>
        </View>
      </View>
    </RNModal>
  );
}
