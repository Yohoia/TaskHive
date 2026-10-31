// Local reconstruction of the original /conversations/:id/steer queue (entry module 1461),
// backed by SQLite and the existing executor. Delivery is acknowledged by pi's user event.
import { getStore } from './store';
export interface SteerEntry { id: string; conversationId: string; runId: string; content: string; createdAt: number; interrupt: boolean; status: 'queued' | 'delivered' | 'held' | 'retracted'; deliveredAt?: number; reason?: string }
const byCreation = (a: SteerEntry, b: SteerEntry) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);
export const pendingSteers = (conversationId: string) => getStore().list<SteerEntry>('steers').filter(row => row.conversationId === conversationId && ['queued', 'held'].includes(row.status)).sort(byCreation);
export const queuedForRun = (runId: string) => getStore().list<SteerEntry>('steers').filter(row => row.runId === runId && row.status === 'queued').sort(byCreation);
export const wireSteer = (row: SteerEntry) => ({ messageId: row.id, content: row.content, createdAt: row.createdAt, runId: row.runId, status: row.status, ...(row.reason ? { reason: row.reason } : {}) });
export function holdSteers(runId: string, reason: string): SteerEntry[] {
  return getStore().transaction(() => queuedForRun(runId).map(row => getStore().put('steers', { ...row, status: 'held' as const, reason })));
}
