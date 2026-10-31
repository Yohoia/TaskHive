// Shared local machine data for registry pages and existing task/Chief pickers.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { desktopBridge } from './bridge';
import { subscribeTeamEvents } from './stores';
import type { DesktopMachineEnroll, DesktopMachineIdentity } from '../../../packages/types/src/desktop';
import type { MachinePublic } from '../../../packages/types/src/machine';
export type { MachinePublic, MachineActivity } from '../../../packages/types/src/machine';
export function useMachines(teamId: string | null) {
  const latestTeam = useRef(teamId); latestTeam.current = teamId;
  const [machines, setMachines] = useState<MachinePublic[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const reload = useCallback(async () => {
    if (!teamId) { setMachines([]); return; }
    try { const rows = await api<MachinePublic[]>(`/api/teams/${encodeURIComponent(teamId)}/machines`); if (latestTeam.current === teamId) { setMachines(rows); setError(null); } }
    catch (failure) { if (latestTeam.current === teamId) setError(failure); }
  }, [teamId]);
  useEffect(() => {
    setMachines(null); void reload();
    const timer = setInterval(() => { void reload(); }, 5000);
    const unsubscribe = subscribeTeamEvents(event => { if (['machine', 'machine_delete', 'machine_presence', 'reconnect'].includes(event.type)) void reload(); });
    return () => { clearInterval(timer); unsubscribe(); };
  }, [reload]);
  return { machines, error, reload };
}
export async function enrollLocalMachine(teamId: string): Promise<void> {
  const bridge = desktopBridge();
  const identity = bridge ? await bridge.machine.identity() : await api<DesktopMachineIdentity>('/api/machine/identity');
  const registration = await api<DesktopMachineEnroll>('/api/machine/enroll', { method: 'POST', body: { teamId, deviceId: identity.deviceId, name: identity.name } });
  if (bridge) await bridge.machine.enroll(registration);
  else await api('/api/machine/activate', { method: 'POST', body: registration });
}
export async function startLocalMachine(): Promise<void> {
  const bridge = desktopBridge();
  if (bridge) await bridge.machine.start(); else await api('/api/machine/start', { method: 'POST', body: {} });
}
