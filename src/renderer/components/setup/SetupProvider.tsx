// Local equivalent of Todos SetupProvider (web module 1108). No billing or telemetry.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { api } from '../../lib/api';
import { deriveOnboardingStatus, registerSetupGate, setupReadyFor, type SetupSurface } from '../../lib/setup';
import { isTeamAdmin, type ChiefData, type ModelRef } from '../../lib/chief';
import { useStore } from '../../lib/store';
import { sessionStore, subscribeTeamEvents, teamsStore, type Member, type Project, type ProviderRow, type TeamModel } from '../../lib/stores';
import type { MachinePublic } from '../../lib/machines';
import { SetupModal } from './SetupModal';

export interface SetupData {
  teamId: string;
  machines: MachinePublic[];
  models: TeamModel[];
  recommendedModel: ModelRef | null;
  members: Member[];
  projects: Project[];
  providers: ProviderRow[];
  chief: ChiefData;
}
interface SetupContextValue {
  data: SetupData | null;
  error: unknown;
  status: ReturnType<typeof deriveOnboardingStatus> & { loading: boolean };
  isAdmin: boolean;
  content: { teamId: string; surface: SetupSurface } | null;
  open: (surface: SetupSurface) => void;
  close: () => void;
  reload: () => Promise<SetupData | null>;
  ensureReady: (surface: SetupSurface, teamId?: string) => Promise<boolean>;
}
const SetupContext = createContext<SetupContextValue | null>(null);
export function useSetup(): SetupContextValue {
  const value = useContext(SetupContext);
  if (!value) throw new Error('SetupProvider is required');
  return value;
}

export function SetupProvider({ children }: { children: ReactNode }) {
  const { teamId } = useStore(teamsStore);
  const { session } = useStore(sessionStore);
  const router = useRouter(); const pathname = usePathname();
  const params = useGlobalSearchParams<{ setup?: string | string[]; team?: string | string[] }>();
  const [snapshot, setSnapshot] = useState<SetupData | null>(null);
  const [failure, setFailure] = useState<{ teamId: string; error: unknown } | null>(null);
  const [content, setContent] = useState<SetupContextValue['content']>(null);
  const latestTeam = useRef(teamId); latestTeam.current = teamId;
  const requestId = useRef(0);
  const firstRunTeam = useRef<string | null>(null);
  const data = snapshot?.teamId === teamId ? snapshot : null;
  const error = failure?.teamId === teamId ? failure.error : null;
  const status = useMemo(() => ({ ...deriveOnboardingStatus(data?.machines ?? [], data?.members.filter(m => m.memberType === 'agent') ?? [], data?.projects ?? [], data?.models ?? []), loading: !data && !error }), [data, error]);
  const isAdmin = !!data && isTeamAdmin(data.members, session?.esUserId);
  const open = useCallback((surface: SetupSurface) => { if (latestTeam.current) setContent({ teamId: latestTeam.current, surface }); }, []);
  const close = useCallback(() => setContent(null), []);

  const reload = useCallback(async (): Promise<SetupData | null> => {
    if (!teamId) return null;
    const serial = ++requestId.current;
    const path = `/api/teams/${encodeURIComponent(teamId)}`;
    try {
      const [machines, catalog, members, projects, providers, chief] = await Promise.all([
        api<MachinePublic[]>(`${path}/machines`),
        api<{ models: TeamModel[]; recommended?: ModelRef | null }>(`${path}/models`),
        api<Member[]>(`${path}/members`), api<Project[]>(`/api/projects?teamId=${encodeURIComponent(teamId)}`),
        api<{ providers: ProviderRow[] }>(`${path}/providers`), api<ChiefData>(`${path}/chief`),
      ]);
      if (latestTeam.current !== teamId) return null;
      const next = { teamId, machines, models: catalog.models, recommendedModel: catalog.recommended ?? null, members, projects, providers: providers.providers, chief };
      if (requestId.current === serial) { setSnapshot(next); setFailure(null); }
      return next;
    } catch (error) {
      if (latestTeam.current === teamId && requestId.current === serial) setFailure({ teamId, error });
      throw error;
    }
  }, [teamId]);

  const ensureReady = useCallback(async (surface: SetupSurface, expectedTeam?: string) => {
    if (!teamId || (expectedTeam && expectedTeam !== teamId)) return false;
    const fresh = await reload();
    if (!fresh) return false;
    const state = deriveOnboardingStatus(fresh.machines, fresh.members.filter(m => m.memberType === 'agent'), fresh.projects, fresh.models);
    if (setupReadyFor(state, surface)) return true;
    open(surface); return false;
  }, [teamId, reload, open]);
  useEffect(() => registerSetupGate(ensureReady), [ensureReady]);
  useEffect(() => { void reload().catch(() => undefined); }, [reload]);
  useEffect(() => subscribeTeamEvents(event => {
    if (['machine', 'machine_delete', 'machine_presence', 'member', 'member_delete', 'provider', 'provider_delete', 'project', 'project_delete', 'chief', 'reconnect'].includes(event.type)) void reload().catch(() => undefined);
  }), [reload]);

  const setupParam = Array.isArray(params.setup) ? params.setup[0] : params.setup;
  const targetTeam = Array.isArray(params.team) ? params.team[0] : params.team;
  useEffect(() => {
    if (!setupParam || !teamId || status.loading || (targetTeam && targetTeam !== teamId)) return;
    firstRunTeam.current = teamId;
    router.setParams({ setup: undefined });
    if (!status.isComplete) open('link');
  }, [setupParam, targetTeam, teamId, status.loading, status.isComplete, router, open]);
  useEffect(() => {
    if (!teamId || firstRunTeam.current === teamId || !isAdmin || setupParam || pathname === '/team/new' || status.loading || status.isComplete || (session as (typeof session & { impersonating?: boolean }))?.impersonating) return;
    firstRunTeam.current = teamId; open('first_run');
  }, [teamId, isAdmin, setupParam, pathname, status.loading, status.isComplete, session, open]);

  return <SetupContext.Provider value={{ data, error, status, isAdmin, content, open, close, reload, ensureReady }}>
    {children}
    {content?.teamId === teamId ? <SetupModal key={teamId} surface={content.surface} /> : null}
  </SetupContext.Provider>;
}
