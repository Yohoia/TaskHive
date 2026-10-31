// The workspace, after the original's index route + ChiefBoardSplit (entry modules 1436/1437):
// the Chief conversation with the team board as its side panel (beside, stacked, or paged with
// the conversation as the first page — see components/SplitPane). `?id=` and the chief
// selection stay in step both ways: a param selects the thread (switching team for `?team=`),
// and a new selection is written back into the params. Narrow windows get the drawer button in
// the leading slot.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { groupProgressColumns, gateHolderOf, type GateHolder } from '../../../packages/core/src/progress';
import { useStore } from '../lib/store';
import { chiefStore, currentThreadIdOf, loadProgress, membersStore, progressStore, projectsStore, sessionStore, teamsStore, threadsStore } from '../lib/stores';
import { selectThreadIn } from '../lib/shell';
import { hotkeyLabel } from '../lib/hotkeys';
import { useT } from '../lib/i18n';
import { useDrawer } from '../components/AppDrawer';
import { PanelIcon, SidePanelLayout, useSidePanel } from '../components/SplitPane';
import { ChatHeader, ChatView, useChiefData } from '../components/chat/ChatView';
import { ProgressBoard } from '../components/board/ProgressBoard';
import { useBoardFilters } from '../components/board/BoardFilters';
import { BoardGuideButton, BoardGuideModal } from '../components/board/BoardGuide';
import { Icon } from '../components/icons';

const first = (value: string | string[] | undefined): string | null => (Array.isArray(value) ? value[0] : value) ?? null;

export default function WorkspacePage() {
  const { t } = useT();
  const { open: openDrawer, docked } = useDrawer();
  const params = useLocalSearchParams<{ id?: string | string[]; team?: string | string[] }>();
  const navigation = useNavigation();
  const threads = useStore(threadsStore);
  const { selected, threadsLoaded } = useStore(chiefStore);
  const currentId = currentThreadIdOf(threads, selected, threadsLoaded);
  const paramId = first(params.id);
  const paramTeam = first(params.team);
  const written = useRef<string | null>(null);
  const pending = useRef<string | null>(null);

  // ?id= (and ?team=) → selection, unless the param is the one this page just wrote.
  useEffect(() => {
    if (paramId && paramId === written.current) return;
    if (paramId || paramTeam) selectThreadIn(paramId, paramTeam);
    pending.current = paramId;
  }, [paramId, paramTeam]);

  // Selection → ?id=, once a requested thread has been picked up (or is known not to exist).
  useEffect(() => {
    const requested = pending.current;
    if (requested && currentId !== requested && (!threadsLoaded || threads.some(thread => thread.id === requested))) return;
    pending.current = null;
    if ((currentId ?? null) !== paramId) {
      written.current = currentId;
      navigation.setParams({ id: currentId ?? undefined, team: undefined } as never);
    }
  }, [currentId, threads, threadsLoaded, paramId, navigation]);

  const { teamId } = useStore(teamsStore);
  useFocusEffect(useCallback(() => {
    if (teamId) void loadProgress(teamId);
  }, [teamId]));
  const { todos, builds, loaded } = useStore(progressStore);
  const projects = useStore(projectsStore);
  const members = useStore(membersStore);
  const { session } = useStore(sessionStore);
  const meId = session?.esUserId ?? null;
  const columns = useMemo(() => groupProgressColumns(todos), [todos]);
  const holders = useMemo(() => {
    const map = new Map<string, GateHolder>();
    for (const todo of columns.review) map.set(todo.id, gateHolderOf(todo, builds.find(build => build.id === todo.latestBuildId), meId));
    return map;
  }, [columns, builds, meId]);
  const { shown, filterMenu } = useBoardFilters(columns, holders, projects, meId);
  const needsYou = columns.review.filter(todo => holders.get(todo.id) === 'me').length;
  const running = columns.building.length;
  const [guide, setGuide] = useState(false);
  const chief = useChiefData();

  const panel = useSidePanel({ openKey: 'tds.chat-board-open', ratioKey: 'tds.chat-board-ratio', foldKey: 'tds.chat-board-chat-folded' });
  const paged = panel.measured && panel.mode === 'paged';
  const vertical = panel.mode === 'stacked';
  const label = t('inbox.title');

  const leading = docked ? null : (
    <Pressable accessibilityRole="button" accessibilityLabel={t('sidebar.expand_sidebar')} onPress={openDrawer} className="relative h-7 w-7 items-center justify-center rounded-md active:bg-surface-hover">
      <Icon name="menu" size={16} className="text-content-secondary" />
    </Pressable>
  );

  const boardHeader = (headerLeading: ReactNode, toggleRoom: boolean, foldToggle: boolean) => (
    <View className="h-11 flex-row items-center gap-1.5 border-b border-line px-3">
      {headerLeading}
      <Text className="-mr-1 text-sm font-medium text-content" numberOfLines={1}>{label}</Text>
      <BoardGuideButton onPress={() => setGuide(true)} />
      <View className="flex-1" />
      {filterMenu}
      {foldToggle && panel.split ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={withKey(panel.mainFolded ? t('chief.show_chat') : t('chief.hide_chat'), hotkeyLabel('foldMain'))}
          onPress={() => panel.setMainFolded(!panel.mainFolded)}
          className="h-7 w-7 items-center justify-center rounded-md active:bg-surface-hover"
        >
          <Icon name={panel.mainFolded ? 'shrink' : 'expand'} size={14} strokeWidth={1.8} className="text-content-tertiary" />
        </Pressable>
      ) : null}
      {toggleRoom ? <View className="w-7" /> : null}
    </View>
  );

  const board = (lead?: Parameters<typeof ProgressBoard>[0]['lead']) => (
    <ProgressBoard columns={shown} projects={projects} members={members} holders={holders} loading={!loaded} paged={paged || !docked} lead={lead} />
  );

  return (
    <View className="flex-1 bg-surface">
      {paged ? (
        <View className="flex-1" onLayout={panel.onLayout}>
          {board({
            page: <ChatView headerless />,
            header: <ChatHeader leading={leading} toggleRoom chief={chief} />,
            boardHeader: boardHeader(leading, true, false),
            shown: !panel.open,
            onShownChange: isShown => panel.setOpen(!isShown),
          })}
        </View>
      ) : (
        <SidePanelLayout
          panel={panel}
          main={<ChatView leading={leading} toggleRoom={vertical || !panel.split} />}
          side={(
            <View className="min-w-0 flex-1">
              {boardHeader(!panel.split || panel.mainFolded ? leading : null, !vertical || panel.mainFolded, true)}
              {board()}
            </View>
          )}
        />
      )}
      <View className="absolute right-3 top-2 z-30">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: panel.open }}
          accessibilityLabel={withKey(label, hotkeyLabel('artifactPanel'))}
          onPress={() => panel.setOpen(!panel.open)}
          className={`h-7 w-7 items-center justify-center rounded-md active:bg-surface-hover ${panel.open ? 'bg-surface-secondary' : ''}`}
        >
          {!panel.open && running > 0
            ? <Text className="text-xs font-medium tabular-nums text-indigo-500">{running}</Text>
            : <PanelIcon open={panel.open} side={vertical ? 'bottom' : 'right'} />}
        </Pressable>
        {needsYou > 0 && (!panel.open || paged) ? (
          <View pointerEvents="none" className="absolute -right-1 -top-1 h-3.5 min-w-[14px] items-center justify-center rounded-full bg-indigo-500 px-0.5">
            <Text className="text-[9px] font-medium leading-none text-white">{needsYou > 9 ? '9+' : needsYou}</Text>
          </View>
        ) : null}
      </View>
      <BoardGuideModal visible={guide} onClose={() => setGuide(false)} />
    </View>
  );
}

const withKey = (text: string, key: string | null) => (key ? `${text} ${key}` : text);
