// Todos SetupModal / SetupSteps (1109 / 1134), with the local machine and repository paths.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import type { DesktopMachineState } from '../../../../packages/types/src/desktop';
import { Button, LoadingRow, Modal } from '../ui';
import { Icon } from '../icons';
import { AgentAvatar } from '../chief/parts';
import { ProviderAddModal } from '../resources/ProviderModals';
import { CreateAgentForm } from '../team/CreateAgentModal';
import { NewProjectForm } from '../project/NewProjectForm';
import { activeSetupStep, externalRuntimeSeed, previousSetupStep, type SetupStep, type SetupSurface } from '../../lib/setup';
import { EXTERNAL_RUNTIMES, machineCanRunRuntime, runtimeLabel } from '../../lib/runtimes';
import { RuntimeList, runtimeRowState } from '../runtime/RuntimeList';
import { desktopBridge } from '../../lib/bridge';
import { enrollLocalMachine } from '../../lib/machines';
import { agentActors, updateChief } from '../../lib/chief';
import { loadMembers, loadProjects } from '../../lib/stores';
import { localizeApiError } from '../../lib/apiErrors';
import { useT, type TKey } from '../../lib/i18n';
import { useSetup } from './SetupProvider';

export function SetupModal({ surface }: { surface: SetupSurface }) {
  const { t } = useT();
  const { data, error: loadError, status, isAdmin, close, reload } = useSetup();
  const [stage, setStage] = useState<SetupStep>('machine');
  const [panel, setPanel] = useState<'builtin' | 'runtimes' | 'chief' | 'agent' | 'project' | null>(null);
  const [addingProvider, setAddingProvider] = useState(false);
  const [machineState, setMachineState] = useState<DesktopMachineState | null | undefined>(desktopBridge() ? undefined : null);
  const [busy, setBusy] = useState(false);
  const [childBusy, setChildBusy] = useState(false);
  const [error, setError] = useState<{ message: string; retry: 'enroll' | 'refresh' } | null>(null);
  const automaticAttempted = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { const bridge = desktopBridge(); if (!bridge) return; let active = true;
    const unsubscribe = bridge.machine.onState(state => { if (active) setMachineState(state); });
    void bridge.machine.getState().then(state => { if (active) setMachineState(state); }).catch(() => { if (active) setMachineState(null); });
    return () => { active = false; unsubscribe(); };
  }, []);
  const canEnrollHere = !!data && !!desktopBridge() && !!machineState && machineState.status !== 'external' && !machineState.foreignHost && (!machineState.teamId || machineState.teamId === data.teamId);
  const withMachineStep = !canEnrollHere;
  const enroll = useCallback(async () => {
    if (!data || busy) return;
    setBusy(true); setError(null);
    try { await enrollLocalMachine(data.teamId); await reload(); const state = await desktopBridge()?.machine.getState(); if (mounted.current && state) setMachineState(state); }
    catch (cause) { if (mounted.current) setError({ message: localizeApiError(t, cause), retry: 'enroll' }); }
    finally { if (mounted.current) setBusy(false); }
  }, [data, busy, reload, t]);
  useEffect(() => {
    if (isAdmin && canEnrollHere && !machineState?.teamId && !status.step1Done && !automaticAttempted.current) { automaticAttempted.current = true; void enroll(); }
  }, [isAdmin, canEnrollHere, machineState?.teamId, status.step1Done, enroll]);
  const refresh = async () => { setBusy(true); setError(null); try { await reload(); } catch (cause) { setError({ message: localizeApiError(t, cause), retry: 'refresh' }); } finally { setBusy(false); } };
  const active = activeSetupStep(status, stage, withMachineStep);
  const chief = data?.chief.agentActor ?? null;
  const agents = data ? agentActors(data.members) : [];
  const steps: { key: SetupStep; title: TKey; desc: TKey; done: boolean; enabled: boolean }[] = [
    ...(withMachineStep ? [{ key: 'machine' as const, title: 'onboarding.step1_title' as const, desc: 'onboarding.step1_desc' as const, done: status.step1Done, enabled: true }] : []),
    { key: 'runtime', title: 'onboarding.step2_runtime_title', desc: 'onboarding.step2_runtime_desc', done: status.step2Done, enabled: status.step1Done },
    { key: 'team', title: 'onboarding.step_team_title', desc: 'onboarding.step_team_desc', done: !!chief, enabled: status.step1Done && status.step2Done },
    { key: 'project', title: 'onboarding.step3_project_title', desc: 'onboarding.step3_project_desc', done: status.hasProject, enabled: status.step1Done && status.step2Done && (!!chief || status.hasProject) },
  ];
  const current = steps.find(s => s.key === active)!;
  const back = panel ? () => setPanel(null) : previousSetupStep(active, withMachineStep) ? () => setStage(previousSetupStep(active, withMachineStep)!) : undefined;
  const title = panel === 'builtin' ? t('onboarding.step2_builtin_label') : panel === 'runtimes' ? t('onboarding.step2_external_label') : panel === 'chief' ? t('onboarding.team_create_chief') : panel === 'agent' ? t('create_agent.title') : panel === 'project' ? t('onboarding.step3_project_title') : t('onboarding.title');
  const builtinHint = t('onboarding.step2_builtin_hint').replace("Todos'", "TaskHive's").replace('Todos', 'TaskHive');
  const reason = surface === 'build_start' ? 'setup.reason_build' : ['chief_send', 'chief_hint', 'error_toast'].includes(surface) ? 'setup.reason_chief' : null;
  // The original's create-agent defaults (module 1109 `ge`): the first runnable external runtime's
  // first model, else the team's recommended built-in model.
  const seed = data ? externalRuntimeSeed(data.machines) : null;
  const agentDefaults = seed ? { runtime: seed.runtime, modelKey: `${seed.runtime}/${seed.modelId}` }
    : { runtime: 'pi', modelKey: data?.recommendedModel ? `${data.recommendedModel.provider}/${data.recommendedModel.modelId}` : undefined };
  // External CLIs summary row (module 1131): enabled, else available-but-off, else none; plus
  // the runtimes that need attention (not signed in, or the check failed).
  const localMachine = data?.machines[0] ?? null;
  const names = (rows: readonly string[]) => rows.map(runtime => runtimeLabel(t, runtime)).join(', ');
  const enabled = localMachine ? EXTERNAL_RUNTIMES.filter(runtime => runtimeRowState(localMachine, runtime) === 'ready' && machineCanRunRuntime(localMachine, runtime)) : [];
  const switchedOff = localMachine ? EXTERNAL_RUNTIMES.filter(runtime => runtimeRowState(localMachine, runtime) === 'off') : [];
  const attention = localMachine ? EXTERNAL_RUNTIMES.filter(runtime => ['signed_out', 'error'].includes(runtimeRowState(localMachine, runtime))) : [];
  const externalStatus = enabled.length ? t('onboarding.external_summary_on', { names: names(enabled) })
    : switchedOff.length ? t('onboarding.external_summary_off', { names: names(switchedOff) }) : t('onboarding.external_summary_none');
  const chiefCreated = async (agentId: string) => {
    if (!data) return;
    try { await updateChief(data.teamId, { agent: { agentId } }); }
    finally { await loadMembers(data.teamId); await reload(); }
  };
  const projectCreated = async () => { if (!data) return; await loadProjects(data.teamId); await reload(); close(); };

  return <>
    <Modal title={title} onClose={childBusy || busy ? () => undefined : close} wide desktopWidth={640} onBack={isAdmin && !childBusy && !busy ? back : undefined}>
      {!data && loadError ? <View className="gap-3"><Text accessibilityRole="alert" className="text-xs text-danger">{localizeApiError(t, loadError)}</Text><Button disabled={busy} onPress={() => void refresh()}>{t('common.retry')}</Button></View> : !data || machineState === undefined ? <LoadingRow label={t('loading')} /> : !isAdmin ? (
        <Text className="rounded-xl border border-line bg-surface-secondary px-4 py-3 text-xs leading-5 text-content-secondary">{t('setup.admin_required')}</Text>
      ) : <View className="gap-4">
        {error ? <View className="gap-2 rounded-lg border border-danger/30 bg-danger/5 p-3"><Text accessibilityRole="alert" className="text-xs text-danger">{error.message}</Text><Button small disabled={busy} onPress={() => void (error.retry === 'enroll' ? enroll() : refresh())}>{t('common.retry')}</Button></View> : null}
        {panel === 'runtimes' && localMachine ? <RuntimeList teamId={data.teamId} machine={localMachine} editable onChanged={reload} /> : panel === 'builtin' ? <>
          <Text className="text-xs leading-5 text-content-secondary">{builtinHint}</Text>
          {data.providers.map(provider => <View key={provider.id} className="flex-row items-center gap-2 rounded-lg border border-line px-3 py-2"><Icon name="layers" /><Text className="flex-1 text-sm text-content">{provider.label || provider.providerId}</Text><Text className="text-xs text-content-dim">{provider.models?.length ?? 0}</Text></View>)}
          <View className="flex-row"><Button small onPress={() => setAddingProvider(true)}>{t('onboarding.step2_provider_cta')}</Button></View>
          <Text className="text-xs leading-5 text-content-dim">{t('onboarding.step2_no_sub_body')}{' '}<Text className="text-indigo-500" onPress={() => void Linking.openURL('https://platform.deepseek.com/')}>DeepSeek ↗</Text>{' · '}<Text className="text-indigo-500" onPress={() => void Linking.openURL('https://opencode.ai/go')}>OpenCode Go ↗</Text></Text>
        </> : panel === 'chief' || panel === 'agent' ? <>
          {panel === 'chief' ? <Text className="text-xs leading-5 text-content-secondary">{t('onboarding.team_chief_hint')}</Text> : null}
          <CreateAgentForm key={panel} teamId={data.teamId} models={data.models} defaults={{ name: panel === 'chief' ? t('onboarding.chief_default_name') : '', ...agentDefaults }} onBusyChange={setChildBusy} onCreated={panel === 'chief' ? chiefCreated : async () => { await loadMembers(data.teamId); await reload(); }} onClose={() => { setChildBusy(false); setPanel(null); }} />
        </> : panel === 'project' ? <NewProjectForm teamId={data.teamId} onCreated={projectCreated} submitLabel={t('onboarding.step3_create')} /> : <>
          {reason ? <Text className="text-xs leading-5 text-content-secondary">{t(reason as TKey)}</Text> : null}
          <View className="flex-row items-center gap-2">
            {steps.map((step, index) => <View key={step.key} className="min-w-0 flex-1 flex-row items-center gap-2">
              {index > 0 ? <View className="h-px w-3 bg-line" /> : null}
              <Pressable accessibilityRole="button" accessibilityLabel={t(step.title)} disabled={!step.enabled || step.key === active} onPress={() => setStage(step.key)} className="min-w-0 flex-row items-center gap-2">
                <View className={`h-5 w-5 shrink-0 items-center justify-center rounded-full ${step.done ? 'bg-green-500' : step.key === active ? 'bg-indigo-600' : 'border border-line-strong'}`}>{step.done ? <Icon name="check" size={11} className="text-white" /> : <Text className={`text-[10px] ${step.key === active ? 'text-white' : 'text-content-dim'}`}>{index + 1}</Text>}</View>
                <Text className={`shrink text-xs ${step.key === active ? 'font-medium text-content' : 'text-content-tertiary'}`} numberOfLines={1}>{t(step.title)}</Text>
              </Pressable>
            </View>)}
          </View>
          <View className="flex-row items-start gap-3"><View className="flex-1 gap-1"><Text className="text-base font-semibold text-content">{t(current.title)}</Text><Text className="text-xs leading-5 text-content-secondary">{t(current.desc)}</Text></View>{active === 'machine' || active === 'runtime' ? <Pressable accessibilityRole="button" accessibilityLabel={t('onboarding.refresh')} disabled={busy} onPress={() => void refresh()} className="p-2"><Icon name="restore" size={14} /></Pressable> : null}</View>
          {active === 'machine' ? <>
            <Text className="text-xs leading-5 text-content-secondary">{t('local_machine_hint')}</Text>
            {data.machines.map(m => <View key={m.id} className="flex-row items-center gap-2 rounded-lg border border-line p-3"><Icon name="machine" /><Text className="flex-1 text-sm text-content">{m.name}</Text><Text className="text-xs text-content-dim">{t(m.isOnline ? 'machine_page.online' : 'machine_page.offline')}</Text></View>)}
            {!status.step1Done ? <Button disabled={busy} onPress={() => void enroll()}>{busy ? '…' : t('onboarding.this_mac_enroll')}</Button> : null}
            <Button variant="primary" disabled={!status.step1Done || busy} onPress={() => setStage('runtime')}>{t('onboarding.step3_next')}</Button>
          </> : active === 'runtime' ? <>
            <View className="gap-2"><Text className="text-xs font-medium text-content">{t('onboarding.step2_external_label')}</Text><Text className="text-[11px] leading-4 text-content-dim">{t('onboarding.step2_external_hint')}</Text><RuntimeCard external title={t('onboarding.external_manage')} ready={enabled.length > 0} status={externalStatus} warning={attention.length ? t('onboarding.external_summary_attention', { names: names(attention) }) : undefined} onPress={localMachine ? () => setPanel('runtimes') : undefined} /></View>
            <View className="gap-2"><Text className="text-xs font-medium text-content">{t('onboarding.step2_builtin_label')}</Text><Text className="text-[11px] leading-4 text-content-dim">{builtinHint}</Text><RuntimeCard title={t('create_agent.runtime_pi')} ready={data.providers.length > 0} status={t(data.providers.length > 0 ? 'onboarding.runtime_ready' : 'onboarding.runtime_needs_model')} onPress={() => setPanel('builtin')} /></View>
            <Button variant="primary" disabled={!status.step1Done || !status.step2Done || busy} onPress={() => setStage('team')}>{t('onboarding.step3_next')}</Button>
          </> : active === 'team' ? <>
            <View className="items-center gap-3 rounded-xl border border-line bg-surface-secondary px-4 py-6">
              {chief ? <View className="w-56 items-center gap-2 rounded-xl border border-line bg-surface-elevated p-4"><AgentAvatar actor={chief} /><Text className="text-sm font-medium text-content">{chief.displayName}</Text><Text className="text-xs text-content-dim">{chief.modelId}</Text></View> : <AddCard title={t('onboarding.team_create_chief')} onPress={() => setPanel('chief')} />}
              {chief ? <><View className="h-5 w-px bg-line-strong" /><View className="flex-row flex-wrap justify-center gap-3">{agents.filter(a => a.id !== chief.id).map(a => <View key={a.id} className="items-center gap-2 rounded-lg border border-line bg-surface p-3"><AgentAvatar actor={a} /><Text className="text-xs text-content">{a.displayName}</Text></View>)}<AddCard title={t('create_agent.title')} onPress={() => setPanel('agent')} /></View></> : null}
            </View>
            <Text className="text-xs leading-5 text-content-dim">{t('onboarding.team_agents_hint')}</Text>
            <Button variant="primary" disabled={!chief} onPress={() => setStage('project')}>{t('onboarding.step3_next')}</Button>
          </> : <>
            {data.projects.length ? <>{data.projects.map(project => <View key={project.id} className="flex-row items-center gap-3 rounded-lg border border-line p-3"><Icon name="folder" size={20} /><Text className="text-sm text-content">{project.name}</Text></View>)}<Button small onPress={() => setPanel('project')}>{t('onboarding.add_another_project')}</Button><Button variant="primary" onPress={close}>{t('onboarding.enter_workspace')}</Button></> : <NewProjectForm teamId={data.teamId} onCreated={projectCreated} submitLabel={t('onboarding.step3_create')} />}
          </>}
        </>}
      </View>}
    </Modal>
    {addingProvider && data ? <ProviderAddModal teamId={data.teamId} presets={[]} existing={data.providers} onSaved={async () => { await reload(); }} onClose={() => setAddingProvider(false)} /> : null}
  </>;
}

function RuntimeCard({ title, status, ready, external, warning, onPress }: { title: string; status: string; ready?: boolean; external?: boolean; warning?: string; onPress?: () => void }) {
  return <Pressable accessibilityRole={onPress ? 'button' : undefined} disabled={!onPress} onPress={onPress} className="flex-row items-center gap-3 rounded-xl border border-line bg-surface px-3.5 py-3">
    <View className="h-8 w-8 items-center justify-center rounded-lg border border-line"><Icon name={external ? 'machine' : 'layers'} size={16} /></View>
    <View className="flex-1 gap-1"><Text className="text-[13px] font-medium text-content">{title}</Text><Text className={`text-[11px] ${ready ? 'text-green-600' : 'text-content-dim'}`}>{status}</Text>{warning ? <Text className="text-[11px] text-amber-600">{warning}</Text> : null}</View>
    {onPress ? <Icon name="chevronRight" size={13} /> : null}
  </Pressable>;
}
function AddCard({ title, onPress }: { title: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} className="w-48 items-center gap-2 rounded-xl border border-dashed border-line-strong bg-surface p-5"><Icon name="plus" size={20} /><Text className="text-xs text-content-secondary">{title}</Text></Pressable>;
}
