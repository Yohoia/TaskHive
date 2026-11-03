// Narrow local projection of recovered index.ts:403–475, 4670–4711. The evidence barrel is
// not importable. No hosted machines, tunnels or external runtimes are claimed by this adapter.
export interface MachineHardware { cpuModel: string | null; cpuCores: number; memTotalBytes: number }
export interface MachinePerf { loadAvg: [number, number, number] | null; memAvailableBytes: number; diskTotalBytes: number | null; diskFreeBytes: number | null; sampledAt: number }
export interface MachinePublic {
  runtimes?: string[]; disabledRuntimes?: string[];
  runtimeUsage?: import('../../core/src/runtime').RuntimeMachine['runtimeUsage'];
  id: string; name: string; teamId: string; deviceId: string;
  buildEnabled: boolean; shellEnabled: boolean; computerUseEnabled: boolean; maxConcurrentTasks: number | null;
  cliVersion: string; platform: string; arch: string; hardware: MachineHardware; workspacesDir: string;
  runner: 'desktop' | 'cli'; kind: 'byo'; enrolledBy: string; createdAt: number; updatedAt: number; v: number;
  isOnline: boolean; perf: MachinePerf | null;
  // Local adapter: actual fork state and in-flight conversations, not a cloud presence lease.
  running: number; runtimeStatus: 'idle' | 'starting' | 'running' | 'stopping' | 'error'; error?: string;
}
export interface MachineActivity { tasks: { kind: 'build' | 'chief'; phase: string; todo?: { id: string; title: string; phase: string; seqNum: number }; buildId?: string; threadId?: string; title?: string }[] }
