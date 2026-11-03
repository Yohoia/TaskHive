// Todo detail, after the original's TodoDetail (entry module 1612). The header: the build
// agent's face (assignment), the title cluster (project, #seq, phase pill — or the past run's
// pill — and the title; pressing it flips between the task and the build conversation), the
// actions (… menu, run history) and the one primary run control: Start / Confirm / Done /
// Reopen / Run again, disabled placeholders while a step runs, "Back to latest" on a past run.
// The task face is TodoInfoView; the conversation face is the build's conversation with the
// artifact panel beside it (plan or changes, versions, plan comparison), which picks changes
// when the Build has a changes doc or runs without a plan, else the plan. `?tab=` and `?run=`
// mirror the face and the viewed past run like the original's route.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { BUSY_PHASES, type Todo } from '../../../../packages/types/src/todo';
import { Button, ConfirmDialog, LoadingRow } from '../../components/ui';
import { Icon } from '../../components/icons';
import { anchorBelow, openActionMenu } from '../../components/ContextMenu';
import { ProjectAvatar } from '../../components/ProjectAvatar';
import { SidePanelLayout, useSidePanel } from '../../components/SplitPane';
import { ActorAvatar } from '../../components/todo/ActorAvatar';
import { AssignmentModal, AssignmentSummary } from '../../components/todo/Assignment';
import { ArtifactPanelToggle, ArtifactSwitcher, BuildArtifact, DocVersionSwitcher, type ArtifactKind } from '../../components/todo/BuildArtifact';
import { BuildConversation, PastRunConversation } from '../../components/todo/BuildConversation';
import { PhasePill } from '../../components/todo/PhasePill';
import { BuildHistoryModal, StartBuildSheet, SwitchRunnerSheet, useCompleteTodo } from '../../components/todo/RunDialogs';
import { TodoInfoView } from '../../components/todo/TodoInfoView';
import { CenteredState } from '../../components/project/CenteredState';
import { ScreenHeader } from '../../components/project/ScreenHeader';
import { api } from '../../lib/api';
import { localizeApiError } from '../../lib/apiErrors';
import { gateForPhase, postBuildStep, refreshBuild, restoreConversation, useDocVersions, useDocument, useLiveBuild, type DocVersion } from '../../lib/builds';
import { canRestoreInPhase } from '../../../../packages/types/src/restore';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { loadProjectTags, membersStore, projectsStore, sessionStore, subscribeTeamEvents } from '../../lib/stores';
import { toast } from '../../lib/toast';
import { absoluteUrl, assignedAgentId, copyText, findActor, isMissing, ownerOptions, todoHref } from '../../lib/todos';

type Tab = 'task' | 'chat' | 'plan' | 'build';
const TABS: Tab[] = ['task', 'chat', 'plan', 'build'];
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || null;

export default function TodoDetailPage() {
  const { t } = useT();
  const params = useLocalSearchParams<{ id: string; tab?: string; run?: string }>();
  const id = params.id;
  const router = useRouter();
  const projects = useStore(projectsStore);
  const members = useStore(membersStore);
  const { session } = useStore(sessionStore);
  const [todo, setTodo] = useState<Todo | null>(null);
  const [loadError, setLoadError] = useState<{ missing: boolean; message: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [switchingRunner, setSwitchingRunner] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Version rewind (web entry:210333): confirm, then POST restore {toMessageId, documentId}.
  const [restoreVersion, setRestoreVersion] = useState<{ version: DocVersion; kind: ArtifactKind } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [startedBuildId, setStartedBuildId] = useState<string | null>(null);
  const [startedWithPlan, setStartedWithPlan] = useState<boolean | null>(null);
  const initialTab = first(params.tab);
  const [tab, setTabState] = useState<Tab | null>(TABS.includes(initialTab as Tab) ? initialTab as Tab : null);
  const [viewRunId, setViewRunIdState] = useState<string | null>(first(params.run));
  const [pickedDoc, setPickedDoc] = useState<{ docId: string; isPlan: boolean } | null>(null);
  const [compareFrom, setCompareFrom] = useState<string | null>(null);
  const { complete, dialog: completeDialog } = useCompleteTodo();
  const tRef = useRef(t);
  tRef.current = t;

  const setTab = useCallback((next: Tab | null) => { setTabState(next); router.setParams({ tab: next ?? undefined }); }, [router]);
  const setViewRunId = useCallback((next: string | null) => { setViewRunIdState(next); router.setParams({ run: next ?? undefined }); }, [router]);

  // Leaves once: our own delete and its todo_delete event both ask to go back.
  const leftRef = useRef(false);
  const goBack = useCallback(() => {
    if (leftRef.current) return;
    leftRef.current = true;
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);

  const liveBuildId = startedBuildId ?? todo?.latestBuildId ?? null;
  const liveBuild = useLiveBuild(liveBuildId);
  const history = todo?.buildHistory;
  const pastId = viewRunId && viewRunId !== liveBuildId ? viewRunId : null;
  const pastIndex = pastId ? history?.findIndex(entry => entry.id === pastId) ?? -1 : -1;
  const past = pastId ? { buildId: pastId, runNumber: pastIndex >= 0 && history ? history.length - pastIndex : null } : null;
  const shownBuildId = past?.buildId ?? liveBuildId;
  const shownBuild = useLiveBuild(shownBuildId);

  const load = useCallback(() => {
    if (!id) return;
    api<Todo>(`/api/todos/${encodeURIComponent(id)}`).then(row => {
      setTodo(row);
      setLoadError(null);
    }).catch((error: unknown) => {
      setLoadError({ missing: isMissing(error), message: localizeApiError(tRef.current, error) });
    });
  }, [id]);
  const loadBuild = useCallback(() => {
    if (liveBuildId) void refreshBuild(liveBuildId).catch(() => {});
  }, [liveBuildId]);

  useEffect(() => {
    leftRef.current = false;
    setTodo(null);
    setLoadError(null);
    setEditing(false);
    setStartedBuildId(null);
    setStartedWithPlan(null);
    setPickedDoc(null);
    setCompareFrom(null);
  }, [id]);
  // Refetch on every focus: the Stack keeps this page mounted while others edit the todo.
  useFocusEffect(useCallback(() => { load(); loadBuild(); }, [load, loadBuild, reloadKey]));

  useEffect(() => subscribeTeamEvents(event => {
    if (event.type === 'reconnect') load();
    else if (event.type === 'todo' && (event.doc as { id?: string } | undefined)?.id === id) {
      const doc = event.doc as unknown as Todo;
      // Stream docs may omit the run history; keep the one we fetched.
      setTodo(prev => (prev && (prev.v ?? 0) > (doc.v ?? 0) ? prev : { ...doc, buildHistory: doc.buildHistory ?? prev?.buildHistory }));
      if (!doc.buildHistory) load();
    } else if (event.type === 'todo_delete' && event.todoId === id) goBack();
  }), [id, load, goBack]);

  useEffect(() => { if (startedBuildId && todo?.latestBuildId === startedBuildId) setStartedBuildId(null); }, [todo?.latestBuildId, startedBuildId]);
  useEffect(() => { if (liveBuild && startedWithPlan !== null) setStartedWithPlan(null); }, [liveBuild, startedWithPlan]);
  // A past run that left the history (reset) or a failed fetch returns to the latest.
  useEffect(() => { if (pastId && history && pastIndex < 0) setViewRunId(null); }, [pastId, history, pastIndex, setViewRunId]);
  useEffect(() => { if (pastId) void refreshBuild(pastId).catch(error => { toast.error(localizeApiError(tRef.current, error)); setViewRunId(null); }); }, [pastId, setViewRunId]);
  useEffect(() => { if (todo?.projectId) void loadProjectTags(todo.projectId); }, [todo?.projectId]);

  const phase = todo?.phase ?? 'todo';
  const planDocId = shownBuild?.planDocId ?? null;
  const changesDocId = shownBuild?.changesDocId ?? null;
  const liveWithPlan = liveBuild?.withPlan ?? startedWithPlan ?? true;
  const withPlan = past ? shownBuild?.withPlan ?? true : liveWithPlan;
  const face: 'task' | 'chat' = tab !== 'task' && shownBuildId ? 'chat' : 'task';
  const artifact: ArtifactKind = tab === 'plan' ? 'plan' : tab === 'build' ? 'changes' : changesDocId || !withPlan ? 'changes' : 'plan';
  const isPlan = artifact === 'plan';
  const baseDocId = (isPlan ? planDocId : changesDocId) ?? null;
  const shownDocId = pickedDoc && pickedDoc.isPlan === isPlan ? pickedDoc.docId : baseDocId;
  const panel = useSidePanel({ openKey: 'tds.layout-mode', ratioKey: 'tds.artifact-pane-ratio', foldKey: 'tds.todo-chat-folded' });
  const { doc, loading: docLoading, notFound } = useDocument(face === 'chat' ? shownDocId : null);
  const { versions, loading: versionsLoading } = useDocVersions(face === 'chat' ? baseDocId : null, doc?.id === baseDocId ? doc : null, shownBuild?.v);
  useEffect(() => { setPickedDoc(null); }, [planDocId, changesDocId, shownBuild?.historyEpoch]);
  useEffect(() => { setCompareFrom(null); }, [shownBuildId, shownBuild?.historyEpoch]);
  const compareId = useMemo(() => (!compareFrom || (versions.length > 0 && !versions.some(row => row.id === compareFrom)) ? null : compareFrom), [compareFrom, versions]);
  const owners = useMemo(() => ownerOptions(members, session?.esUserId, t('todos.owner_me')), [members, session?.esUserId, t]);
  const agents = useMemo(() => members.filter(row => row.memberType === 'agent' && row.actor).map(row => row.actor!), [members]);

  if (!todo) {
    return (
      <View className="flex-1 bg-surface">
        <ScreenHeader onBack={goBack} />
        {loadError ? (
          <CenteredState
            icon={loadError.missing ? 'todoMention' : 'alertTriangle'}
            title={t(loadError.missing ? 'todos.missing_title' : 'todos.load_failed_title')}
            body={loadError.missing ? t('todos.missing_body') : loadError.message}
            action={loadError.missing
              ? <Button small onPress={goBack}>{t('todos.missing_back')}</Button>
              : <Button small onPress={() => { setLoadError(null); setReloadKey(key => key + 1); }}>{t('common.retry')}</Button>}
          />
        ) : <View className="items-center"><LoadingRow label={t('loading')} /></View>}
      </View>
    );
  }

  const current = todo;
  const project = projects.find(row => row.id === current.projectId);
  const ownerActor = findActor(members, current.ownerId);
  const agentActors = {
    plan: findActor(members, assignedAgentId(current.assignment, 'plan')),
    build: findActor(members, assignedAgentId(current.assignment, 'build')),
  };
  const busy = confirming || BUSY_PHASES.includes(phase);
  const gate = gateForPhase(phase);
  const fail = (error: unknown) => toast.error(localizeApiError(t, error));

  const patch = async (body: Record<string, unknown>) => {
    try {
      setTodo(await api<Todo>(`/api/todos/${encodeURIComponent(current.id)}`, { method: 'PATCH', body }));
    } catch (error) {
      fail(error);
    }
  };
  const confirmPlan = async () => {
    if (!liveBuildId) return;
    setConfirming(true);
    try {
      await postBuildStep(liveBuildId, { action: 'confirm' });
    } catch (error) {
      fail(error);
    } finally {
      setConfirming(false);
    }
  };
  const reopen = async () => {
    setReopening(true);
    try {
      setTodo(await api<Todo>(`/api/todos/${encodeURIComponent(current.id)}/${phase === 'closed' ? 'reopen' : 'uncomplete'}`, { method: 'POST' }));
      loadBuild();
    } catch (error) {
      fail(error);
    } finally {
      setReopening(false);
    }
  };
  const done = () => complete(current, () => { load(); loadBuild(); });
  const transition = async (action: 'close') => {
    try {
      setTodo(await api<Todo>(`/api/todos/${encodeURIComponent(current.id)}/${action}`, { method: 'POST' }));
    } catch (error) {
      fail(error);
    }
  };
  const remove = async () => {
    setConfirmDelete(false);
    const pending = toast.loading(t('todos.deleting'));
    try {
      await api(`/api/todos/${encodeURIComponent(current.id)}`, { method: 'DELETE' });
      toast.success(t('todos.deleted_toast'), { id: pending });
      goBack();
    } catch (error) {
      toast.error(localizeApiError(t, error), { id: pending });
    }
  };
  const openDoc = (docId: string) => {
    setTab('plan');
    setPickedDoc({ docId, isPlan: true });
    panel.setOpen(true);
  };
  const pickArtifact = (kind: ArtifactKind) => {
    setTab(kind === 'plan' ? 'plan' : 'build');
    setPickedDoc(null);
    setCompareFrom(null);
  };

  const small = (label: string, onPress?: () => void, disabled?: boolean) => (
    <Button small variant="primary" disabled={disabled || !onPress} onPress={onPress ?? (() => {})}>{label}</Button>
  );
  const primary: ReactNode = past
    ? <Button small onPress={() => { setViewRunId(null); setTab(null); }}>{t('build.history_back_latest')}</Button>
    : gate === 'confirm'
      ? planDocId ? small(t('build.confirm_plan'), () => void confirmPlan(), busy) : null
      : gate === 'review'
        ? small(t('build.done'), done, busy)
        : phase === 'done' || phase === 'closed'
          ? small(t('build.reopen'), () => void reopen(), reopening)
          : phase === 'failed'
            ? small(t('build.run_again'), () => setStarting(true), confirming)
            : phase === 'todo'
              ? small(t('todos.start'), () => setStarting(true), confirming)
            : shownBuildId || BUSY_PHASES.includes(phase)
              ? phase === 'planning' || (phase === 'queued' && withPlan && !planDocId)
                ? small(t('build.confirm_plan'))
                : phase === 'building' || phase === 'queued' ? small(t('build.done')) : null
              : small(t('todos.start'), () => setStarting(true), confirming);

  // The … menu (module 1620 TodoHeaderActions); Done sits there before a run reaches review.
  const completable = ['todo', 'queued', 'confirm', 'failed'].includes(phase);
  const openMenu = (event: Parameters<typeof anchorBelow>[0]) => openActionMenu({
    ...anchorBelow(event),
    title: `#${current.seqNum} ${current.title}`,
    items: [
      ...(liveBuild && !past ? [{ label: t('todos.switch_runner'), icon: 'person' as const, onPress: () => setSwitchingRunner(true) }] : []),
      ...(completable ? [{ label: t('build.done'), icon: 'check' as const, disabled: busy, onPress: done }] : []),
      { label: t('todos.copy_link'), icon: 'copy' as const, onPress: () => void copyText(absoluteUrl(todoHref(current.id))).then(() => toast.success(t('todos.link_copied'))) },
      ...(phase !== 'done' && phase !== 'closed' ? [{ label: t('todo_panel.close'), icon: 'circleSlash' as const, disabled: busy, onPress: () => void transition('close') }] : []),
      { label: t('todos.delete'), icon: 'trash' as const, danger: true, disabled: busy, onPress: () => setConfirmDelete(true) },
    ],
  });

  const titleCluster = (
    <Pressable
      accessibilityRole="button"
      disabled={!shownBuildId}
      accessibilityLabel={shownBuildId ? t(face === 'task' ? 'build.conversation' : 'build.step_task') : undefined}
      onPress={() => setTab(face === 'task' ? 'chat' : 'task')}
      className="min-w-0 shrink items-start active:opacity-70"
    >
      <View className="min-w-0 max-w-full flex-row items-center gap-1">
        {project ? <View className="shrink-0"><ProjectAvatar name={project.name} iconUrl={project.iconUrl} size={14} rounded={3} /></View> : null}
        <Text className="shrink-0 text-[11px] text-content-tertiary">#{current.seqNum}</Text>
        <View className="shrink-0">
          {past ? (
            <View className="flex-row items-center gap-0.5 rounded-full bg-surface-tertiary px-1.5 py-px">
              <Icon name="history" size={10} className="text-content-secondary" />
              <Text className="text-[10px] font-medium text-content-secondary">{past.runNumber ? t('build.history_run', { n: past.runNumber }) : t('build.history')}</Text>
            </View>
          ) : <PhasePill phase={phase} />}
        </View>
        <Text className="min-w-0 shrink text-xs font-medium text-content" numberOfLines={1}>{current.title}</Text>
        {shownBuildId ? <View className={face === 'task' ? 'rotate-180' : ''}><Icon name="chevronDown" size={10} className="shrink-0 text-content-tertiary" /></View> : null}
      </View>
    </Pressable>
  );

  const header = editing ? (
    <ScreenHeader onBack={goBack}>
      <Text className="flex-1 text-center text-sm font-medium text-content" numberOfLines={1}>{t('todo_modal.edit_title')}</Text>
      <View className="w-7" />
    </ScreenHeader>
  ) : (
    <ScreenHeader onBack={goBack}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('todos.edit_assignment')} onPress={() => setAssigning(true)} className="rounded-md p-1 hover:bg-surface-hover">
        <ActorAvatar actor={agentActors.build} size="sm" />
      </Pressable>
      <View className="min-w-0 flex-1 flex-row items-center gap-1.5">{titleCluster}</View>
      <View className="flex-row items-center justify-end gap-1.5">
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.more')} onPress={openMenu} className="h-7 w-7 items-center justify-center rounded-md hover:bg-surface-hover">
          <Icon name="more" size={14} className="text-content-tertiary" />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('build.history')} onPress={() => setShowHistory(true)} className="h-7 w-7 items-center justify-center rounded-md hover:bg-surface-hover">
          <Icon name="history" size={15} className="text-content-secondary" />
        </Pressable>
        {primary}
      </View>
      {face === 'chat' && !panel.split ? <ArtifactPanelToggle open={panel.open} onToggle={() => panel.setOpen(!panel.open)} /> : null}
    </ScreenHeader>
  );

  const hasArtifacts = !!(planDocId || changesDocId);
  const artifactHeader = (children?: ReactNode) => (
    <View className="z-10 h-11 flex-row items-center gap-2 border-b border-line bg-surface px-3">
      {hasArtifacts ? (
        <>
          <ArtifactSwitcher kind={artifact} hasPlan={!!planDocId} hasChanges={!!changesDocId} onChange={pickArtifact} />
          <DocVersionSwitcher
            kind={artifact}
            versions={versions}
            loading={versionsLoading}
            currentId={shownDocId}
            onSelect={docId => { setPickedDoc({ docId, isPlan }); if (docId === compareFrom) setCompareFrom(null); }}
            compareFromId={compareId}
            onCompare={setCompareFrom}
            restore={!past && liveBuildId ? { enabled: canRestoreInPhase(phase) && !busy && !liveBuild?.merged, onRestore: version => setRestoreVersion({ version, kind: artifact }) } : undefined}
          />
        </>
      ) : null}
      {children ?? <View className="flex-1" />}
      {panel.split ? <ArtifactPanelToggle open onToggle={() => panel.setOpen(false)} /> : null}
    </View>
  );
  const artifactPane = shownDocId && !notFound ? (
    <BuildArtifact
      doc={doc}
      loading={docLoading}
      notFound={notFound}
      diff={isPlan ? (compareId ? { kind: 'plan', docId: shownDocId, againstId: compareId } : null) : { kind: 'changes', docId: shownDocId, againstId: compareId }}
      projectId={current.projectId}
      renderHeader={artifactHeader}
    />
  ) : (
    <View className="flex-1">
      {artifactHeader()}
      <CenteredState icon={isPlan ? 'document' : 'changes'} title={t(isPlan ? 'document.plan_unavailable' : 'document.diff_unavailable')} />
    </View>
  );
  const conversation = past ? (
    <PastRunConversation key={past.buildId} buildId={past.buildId} runNumber={past.runNumber} todo={current} onDocOpen={withPlan ? openDoc : undefined} />
  ) : liveBuildId ? (
    <BuildConversation key={liveBuildId} buildId={liveBuildId} todo={current} onDocOpen={liveWithPlan ? openDoc : undefined} />
  ) : (
    <CenteredState icon="messageSquare" title={t('build.chat_empty')} />
  );

  return (
    <View className="flex-1 bg-surface">
      {header}
      {face === 'task' ? (
        <TodoInfoView
          todo={current}
          onTodo={next => setTodo(prev => (typeof next === 'function' ? (prev ? next(prev) : prev) : next))}
          assignment={<AssignmentSummary ownerActor={ownerActor} agentActors={agentActors} withPlan={withPlan} onPress={() => setAssigning(true)} />}
          editing={editing}
          onEditingChange={setEditing}
        />
      ) : (
        <SidePanelLayout
          panel={panel}
          main={panel.mode === 'paged' && panel.open ? artifactPane : conversation}
          side={artifactPane}
        />
      )}

      {starting ? (
        <StartBuildSheet
          todo={current}
          onClose={() => setStarting(false)}
          onStarted={(buildId, plan) => { setStartedBuildId(buildId); setStartedWithPlan(plan); setViewRunId(null); setTab(null); load(); }}
        />
      ) : null}
      {showHistory ? (
        <BuildHistoryModal
          todo={current}
          viewingId={past?.buildId ?? null}
          onView={run => { setViewRunId(run?.buildId ?? null); setTab(null); }}
          canRunAgain={phase === 'done' || phase === 'failed' || phase === 'closed'}
          onRunAgain={() => setStarting(true)}
          onClose={() => setShowHistory(false)}
        />
      ) : null}
      {completeDialog}
      {restoreVersion && liveBuildId ? (
        <ConfirmDialog danger title={t(`chat.restore_${restoreVersion.kind}_version`, { version: restoreVersion.version.version })} message={t(`chat.restore_${restoreVersion.kind}_version_hint`, { version: restoreVersion.version.version })}
          confirmText={t('chat.restore_confirm')} cancelText={t('common.cancel')} onClose={() => setRestoreVersion(null)}
          onConfirm={() => {
            const { version } = restoreVersion; setRestoreVersion(null);
            const id = toast.loading(t('chat.restoring_toast'));
            restoreConversation(liveBuildId, version.restoreMessageId!, version.id)
              .then(result => { if (result.restored) toast.success(t('chat.restored_toast'), { id }); else toast.error(t('chat.restore_failed'), { id }); setPickedDoc(null); setCompareFrom(null); loadBuild(); load(); })
              .catch(error => toast.error(localizeApiError(t, error), { id }));
          }} />
      ) : null}
      {confirmDelete ? (
        <ConfirmDialog
          title={t('todo_panel.delete_confirm')}
          body={(
            <View className="mb-4 flex flex-row items-baseline gap-1.5">
              <Text className="text-[11px] text-content-tertiary">#{current.seqNum}</Text>
              <Text className="flex-1 text-sm text-content" numberOfLines={1}>{current.title}</Text>
            </View>
          )}
          danger
          confirmText={t('common.delete')}
          cancelText={t('common.cancel')}
          onConfirm={() => void remove()}
          onClose={() => setConfirmDelete(false)}
        />
      ) : null}
      {switchingRunner && liveBuild && project && <SwitchRunnerSheet todo={current} build={liveBuild} teamId={project.teamId} onClose={() => setSwitchingRunner(false)} onSaved={() => { load(); loadBuild(); }} />}
      <AssignmentModal
        visible={assigning}
        onClose={() => setAssigning(false)}
        todo={current}
        ownerActor={ownerActor}
        agentActors={agentActors}
        owners={owners}
        agents={agents}
        withPlan={withPlan}
        onPatchTodo={body => void patch(body)}
      />
    </View>
  );
}
