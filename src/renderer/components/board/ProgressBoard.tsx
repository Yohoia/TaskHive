// The four-column team board, after the original's ProgressBoard (entry module 1442). Columns
// come from the recovered groupProgressColumns (packages/core/src/progress.ts). On wide panes
// each column is a rounded-xl inset panel (flex-grow, 280px minimum) with its header inside
// (phase dot, label, count; "Needs you" splits mine from the rest, "Done" notes the 7-day
// window), skeleton cards while loading and the icon-box empty state. On narrow panes the board
// pages column by column — and when `lead` is given, the Chief conversation is the first page,
// with the header swapping between the conversation's and the board's. The board also hosts
// the cards' run dialogs: the start sheet, the Done confirmation and the interrupt confirmation.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, Text, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { PROGRESS_COLUMNS, PROGRESS_COLUMN_PHASE, type GateHolder, type ProgressColumn, type ProgressColumns } from '../../../../packages/core/src/progress';
import { useT, type TKey } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { progressStore, type Member, type Project } from '../../lib/stores';
import { cancelBuildStep } from '../../lib/builds';
import { toast } from '../../lib/toast';
import { ConfirmDialog } from '../ui';
import { Icon, type IconName } from '../icons';
import { StartBuildSheet, StopConfirm, useCompleteTodo } from '../todo/RunDialogs';
import { PhaseDot, ProgressCard, SkeletonCard, boardRunStore, deleteTodo, pendingDeleteStore } from './ProgressCard';

const COLUMN_MIN = 280;
const GAP = 12;
const EDGE = 16;
const PAGED_EDGE = 11;
const TOP = 12;
const HEADER = 44;
const EMPTY_ICON: Record<ProgressColumn, IconName> = { backlog: 'todoMention', building: 'sparkles', review: 'hand', done: 'listChecks' };

export interface BoardLead {
  page: ReactNode;
  header: ReactNode;
  boardHeader: ReactNode;
  shown: boolean;
  onShownChange: (shown: boolean) => void;
}

interface ProgressBoardProps {
  columns: ProgressColumns;
  projects: Project[];
  members: Member[];
  holders: Map<string, GateHolder>;
  loading: boolean;
  paged: boolean;
  lead?: BoardLead;
}

export function ProgressBoard({ columns, projects, members, holders, loading, paged: pagedLayout, lead }: ProgressBoardProps) {
  const { t } = useT();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const scrollRef = useRef<ScrollView>(null);
  const shownRef = useRef(lead?.shown ?? false);
  const pendingDelete = useStore(pendingDeleteStore);
  const pendingRun = useStore(boardRunStore);
  const { builds } = useStore(progressStore);
  const buildOf = new Map(builds.map(build => [build.id, build]));
  const { complete, dialog: completeDialog } = useCompleteTodo();
  useEffect(() => {
    if (pendingRun?.kind !== 'complete') return;
    boardRunStore.set(null);
    complete(pendingRun.todo);
  }, [pendingRun]);
  const interrupt = (discard: boolean) => {
    const todo = pendingRun?.todo;
    boardRunStore.set(null);
    if (!todo?.latestBuildId) return;
    const id = toast.loading(t('todos.interrupting'));
    cancelBuildStep(todo.latestBuildId, { discard })
      .then(() => toast.success(t('todos.interrupted_toast'), { id }))
      .catch(() => toast.error(t('todos.interrupt_failed'), { id }));
  };
  const paged = pagedLayout || !!lead;
  const edge = paged ? PAGED_EDGE : EDGE;
  const top = lead ? HEADER : 0;
  const bottom = paged ? 0 : TOP;
  const height = Math.max(0, size.height - TOP - bottom - top);
  const pageWidth = paged ? Math.max(0, size.width - 2 * edge) : undefined;
  const step = (pageWidth ?? 0) + GAP;
  const offsets = lead ? [0, ...PROGRESS_COLUMNS.map((_, index) => size.width + index * step)] : undefined;
  const projectOf = new Map(projects.map(project => [project.id, project]));

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height: h } = event.nativeEvent.layout;
    setSize(prev => (prev.width === width && prev.height === h ? prev : { width, height: h }));
  };

  // The conversation page and the toggle stay in step: scrolling reports, toggling scrolls.
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!lead) return;
    const shown = event.nativeEvent.contentOffset.x < size.width / 2;
    if (shown !== shownRef.current) {
      shownRef.current = shown;
      lead.onShownChange(shown);
    }
  };
  useEffect(() => {
    if (!lead || size.width === 0 || lead.shown === shownRef.current) return;
    shownRef.current = lead.shown;
    scrollRef.current?.scrollTo({ x: lead.shown ? 0 : size.width, animated: true });
  }, [lead?.shown, size.width]);

  return (
    <View className={lead ? 'flex-1 overflow-hidden' : 'flex-1'} onLayout={onLayout}>
      {size.height > 0 ? (
        <ScrollView
          ref={scrollRef}
          horizontal
          className="flex-1"
          showsHorizontalScrollIndicator={false}
          snapToInterval={pageWidth === undefined || offsets ? undefined : step}
          snapToOffsets={offsets}
          decelerationRate={paged ? 'fast' : 'normal'}
          disableIntervalMomentum={paged}
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentContainerStyle={{ paddingLeft: edge, paddingRight: paged ? edge : 0, paddingTop: TOP + top, paddingBottom: bottom, gap: GAP, flexGrow: 1, flexBasis: paged ? 'auto' : 0 }}
        >
          {paged ? <View pointerEvents="none" className="absolute bottom-0 right-0 top-0 bg-surface-inset" style={{ left: lead ? size.width : 0 }} /> : null}
          {lead ? (
            <View style={{ width: size.width, height: size.height, flexShrink: 0, marginLeft: -edge, marginTop: -(TOP + top), marginRight: edge - GAP }}>
              {lead.page}
            </View>
          ) : null}
          {PROGRESS_COLUMNS.map(column => (
            <Column
              key={column}
              column={column}
              width={pageWidth}
              height={height}
              paged={paged}
              loading={loading}
              count={columns[column].length}
              mine={column === 'review' ? columns.review.filter(todo => holders.get(todo.id) === 'me').length : undefined}
            >
              {columns[column].map(todo => (
                <ProgressCard
                  key={todo.id}
                  todo={todo}
                  project={projectOf.get(todo.projectId)}
                  members={members}
                  holder={column === 'review' ? holders.get(todo.id) : undefined}
                  build={todo.latestBuildId ? buildOf.get(todo.latestBuildId) : undefined}
                />
              ))}
            </Column>
          ))}
          {!paged ? <View style={{ width: 4, flexShrink: 0 }} /> : null}
        </ScrollView>
      ) : null}
      {lead && size.width > 0 ? (
        <View className="absolute left-0 right-0 top-0 bg-surface" style={{ height: HEADER }}>
          {lead.shown ? lead.header : lead.boardHeader}
        </View>
      ) : null}
      {pendingDelete ? (
        <ConfirmDialog
          title={t('todo_panel.delete_confirm')}
          message={`#${pendingDelete.seqNum} ${pendingDelete.title}`}
          confirmText={t('common.delete')}
          cancelText={t('common.cancel')}
          danger
          onClose={() => pendingDeleteStore.set(null)}
          onConfirm={() => { const todo = pendingDelete; pendingDeleteStore.set(null); void deleteTodo(todo); }}
        />
      ) : null}
      {pendingRun?.kind === 'start' ? <StartBuildSheet todo={pendingRun.todo} onClose={() => boardRunStore.set(null)} /> : null}
      {pendingRun?.kind === 'interrupt' ? (
        <StopConfirm
          title={t('todos.interrupt_confirm_title')}
          message={<Text className="mb-2 text-sm text-content" numberOfLines={1}>#{pendingRun.todo.seqNum} {pendingRun.todo.title}</Text>}
          confirmText={t('todos.interrupt')}
          onConfirm={interrupt}
          onClose={() => boardRunStore.set(null)}
        />
      ) : null}
      {completeDialog}
    </View>
  );
}

function Column({ column, width, height, paged, loading, count, mine, children }: {
  column: ProgressColumn; width?: number; height: number; paged: boolean; loading: boolean; count: number; mine?: number; children: ReactNode;
}) {
  const { t } = useT();
  const sizeStyle = width !== undefined
    ? { width, height, flexShrink: 0 }
    : { height, flexGrow: 1, flexShrink: 0, flexBasis: 0, minWidth: COLUMN_MIN };
  return (
    <View className={`rounded-xl border border-transparent ${paged ? '' : 'bg-surface-inset'}`} style={sizeStyle}>
      <View className={`flex-row items-center gap-2 ${paged ? 'px-2 pt-1' : 'px-3 pt-3'} pb-2`}>
        <PhaseDot phase={PROGRESS_COLUMN_PHASE[column]} />
        <Text className="text-xs font-medium text-content-secondary">{t(`inbox.col_${column}` as TKey)}</Text>
        {loading ? null : column === 'review' && count > 0 ? (
          <>
            {mine ? (
              <View className="h-4 min-w-4 items-center justify-center rounded-full bg-indigo-500 px-1">
                <Text className="text-[10px] font-medium tabular-nums text-white">{mine}</Text>
              </View>
            ) : null}
            {count > (mine ?? 0) ? (
              <Text accessibilityLabel={t('inbox.col_review_others', { count: count - (mine ?? 0) })} className="text-xs tabular-nums text-content-tertiary">
                {mine ? `+${count - mine}` : count}
              </Text>
            ) : null}
          </>
        ) : (
          <Text className={`text-xs tabular-nums ${column === 'building' && count > 0 ? 'text-indigo-500' : 'text-content-tertiary'}`}>{count}</Text>
        )}
        {column === 'done' ? <Text className="text-[11px] text-content-dim">{t('inbox.col_done_hint')}</Text> : null}
      </View>
      {loading ? (
        <View className={paged ? 'gap-2 px-1' : 'gap-2 px-2'}>
          {['w-3/4', 'w-1/2'].map(size => <SkeletonCard key={size} titleWidth={size} />)}
        </View>
      ) : count === 0 ? (
        <View className="flex-1 items-center justify-center px-4 pb-6">
          <View className="items-center gap-3">
            <View className="h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface">
              <Icon name={EMPTY_ICON[column]} size={18} strokeWidth={1.75} className="text-content-tertiary" />
            </View>
            <Text className="text-center text-xs text-content-tertiary">{t(`inbox.empty_${column}` as TKey)}</Text>
          </View>
        </View>
      ) : (
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: paged ? 4 : 8, paddingBottom: 8, gap: 8, flexGrow: 1 }}>
          {children}
        </ScrollView>
      )}
    </View>
  );
}
