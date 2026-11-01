// Todo schedules (定时): the rules of the original's /api/schedules (web entry module 1590 list and
// delete at entry:204286–204292, the ScheduleEditModal save at entry:121115–121131) and the schedule
// sweep. The original server is not available: the model is TodoSchedule (index.ts:1768–1815,
// packages/types/src/schedule.ts); behaviour follows the product docs (web-remote llms-full.txt
// "Schedules", "Machines" › pinning and schedules, changelog "Schedule takeover", "skip a cycle when
// no machine can take it"). Next-run computation, the sweep cadence and the local event names are
// reconstructed. A fired cycle goes through the user's own start route (taskRuns.ts startBuilds)
// as a direct build with triggerSource 'schedule', so it stops at Review for the owner.
import { randomUUID } from 'node:crypto';
import { getStore } from './store';
import { RunError } from './runs';
import { selectMachine, listMachines } from './machines';
import { startBuilds, type Publish } from './taskRuns';
import { MAX_SCHEDULES_PER_TEAM, TODO_SCHEDULE_KINDS, type TodoScheduleKind, type TodoScheduleOutcome } from '../../packages/types/src/schedule';

type Row = { id: string; [key: string]: any };
type Body = Record<string, any>;
type Emit = (teamId: string, event: Body) => void;
const store = () => getStore();
const rows = (collection: string) => store().list<Row>(collection);
const MINUTE = 60000;

// ── Wall clock in an IANA zone ───────────────────────────────────────────────────────────────
// Rules follow the owner's wall clock (index.ts:1789 "occurrences follow the owner's wall clock"),
// so 09:00 stays 09:00 across daylight saving. Intl only; no tz database of our own.
const formats = new Map<string, Intl.DateTimeFormat>();
function format(tz: string): Intl.DateTimeFormat {
  let value = formats.get(tz);
  if (!value) {
    value = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formats.set(tz, value);
  }
  return value;
}
export function validTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 100) return false;
  try { format(tz); return true; } catch { return false; }
}
type Wall = { year: number; month: number; day: number; hour: number; minute: number };
function wallOf(at: number, tz: string): Wall & { weekday: number } {
  const parts: Record<string, number> = {};
  for (const part of format(tz).formatToParts(at)) if (part.type !== 'literal') parts[part.type] = Number(part.value);
  const { year, month, day, hour, minute } = parts as Wall;
  return { year, month, day, hour, minute, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
}
const offsetAt = (at: number, tz: string) => { const w = wallOf(at, tz); return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - Math.floor(at / MINUTE) * MINUTE; };
// The instant a wall time names. Repeated (fall-back) → the earlier one; skipped (spring-forward)
// → shifted forward by the gap, the way a clock that jumps from 02:00 to 03:00 reads 02:30 as 03:30.
export function zonedTime(tz: string, year: number, month: number, day: number, hour: number, minute: number): number {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const candidates = [...new Set([offsetAt(naive - 86400000, tz), offsetAt(naive + 86400000, tz), offsetAt(naive, tz)])].map(offset => naive - offset).sort((a, b) => a - b);
  const exact = candidates.find(at => { const w = wallOf(at, tz); return w.year === year && w.month === month && w.day === day && w.hour === hour && w.minute === minute; });
  return exact ?? naive - offsetAt(naive - 86400000, tz);
}
// The first occurrence strictly after `after`. 'once' is its own instant.
export function nextRunAfter(rule: Body, after: number): number {
  const kind = rule.kind as TodoScheduleKind;
  if (kind === 'once') return rule.at;
  const tz = rule.tz as string;
  if (kind === 'hourly') {
    // Walk real minutes so a repeated hour (fall back) fires twice, like the clock it follows.
    let at = Math.floor(after / MINUTE) * MINUTE + MINUTE;
    for (let i = 0; i < 6; i++) {
      const minute = wallOf(at, tz).minute;
      if (minute === rule.minute) return at;
      at += ((rule.minute - minute + 60) % 60 || 60) * MINUTE;
    }
    return at;
  }
  const start = wallOf(after, tz);
  for (let offset = 0; offset < 9; offset++) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + offset));
    if (kind === 'weekly' && date.getUTCDay() !== rule.weekday) continue;
    const at = zonedTime(tz, date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), rule.hour, rule.minute);
    if (at > after) return at;
  }
  throw new Error('no next occurrence');
}

// ── Scheduler state: one per process (the Next route bundle and server bundle share globalThis) ──
interface Scheduler { dataDir: string; now: () => number; publish: Publish; emit: Emit; timer: ReturnType<typeof setTimeout> | null; sweeping: Promise<void> | null; stopped: boolean; timers?: boolean }
declare global { var __taskhiveScheduler: Scheduler | undefined; }
const clock = () => globalThis.__taskhiveScheduler?.dataDir === store().dataDir ? globalThis.__taskhiveScheduler.now() : Date.now();

// ── Validation ───────────────────────────────────────────────────────────────────────────────
const int = (value: unknown, min: number, max: number, key: string): number => {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) throw new RunError(400, `invalid_${key}`);
  return value as number;
};
// The preset (TodoSchedulePreset, index.ts:1778): only the fields its kind uses are kept.
function preset(body: Body, teamId: string, now: number): Body {
  const kind = body.kind;
  if (!TODO_SCHEDULE_KINDS.includes(kind)) throw new RunError(400, 'invalid_kind');
  if (!validTimeZone(body.tz)) throw new RunError(400, 'invalid_timezone');
  const out: Body = { kind, tz: body.tz };
  if (kind === 'once') {
    out.at = int(body.at, 0, 8.64e15, 'at');
    if (out.at <= now) throw new RunError(400, 'time_past');
  } else {
    out.minute = int(body.minute, 0, 59, 'minute');
    if (kind !== 'hourly') out.hour = int(body.hour, 0, 23, 'hour');
    if (kind === 'weekly') out.weekday = int(body.weekday, 0, 6, 'weekday');
  }
  // A pin must name this team's machine when saved; one that later disappears fails its cycles.
  if (body.machineId != null) {
    if (typeof body.machineId !== 'string' || !listMachines(teamId).some(machine => machine.id === body.machineId)) throw new RunError(404, 'machine_not_found');
    out.machineId = body.machineId;
  } else out.machineId = null;
  if (body.agent != null) {
    const agent = body.agent;
    if (typeof agent !== 'object' || Array.isArray(agent) || typeof agent.agentId !== 'string') throw new RunError(400, 'invalid_agent');
    if (store().get<Row>('agents', agent.agentId)?.teamId !== teamId) throw new RunError(400, 'agent_not_in_team');
    if (agent.thinkingLevel != null && typeof agent.thinkingLevel !== 'string') throw new RunError(400, 'invalid_agent');
    out.agent = { agentId: agent.agentId, ...(agent.thinkingLevel ? { thinkingLevel: agent.thinkingLevel } : {}) };
  } else out.agent = null;
  return out;
}
// Management is the todo's CURRENT owner's (index.ts:1799; llms-full.txt "Who can manage rules").
function ownedTodo(todoId: unknown, userId: string): Row {
  const todo = typeof todoId === 'string' ? store().get<Row>('todos', todoId) : undefined;
  if (!todo) throw new RunError(404, 'todo_not_found');
  if (todo.ownerId !== userId) throw new RunError(403, 'not_owner');
  return todo;
}

// GET /api/schedules?team= rows: the rule plus the response-only todo summary (index.ts:1813).
export function scheduleView(row: Row): Row {
  const todo = store().get<Row>('todos', row.todoId);
  const project = todo && store().get<Row>('projects', todo.projectId);
  return { ...row, todo: todo ? { id: todo.id, seqNum: todo.seqNum, title: todo.title, phase: todo.phase, ownerId: todo.ownerId, projectName: project?.name } : null };
}
export const listSchedules = (teamId: string, todoId?: string): Row[] =>
  rows('schedules').filter(row => row.teamId === teamId && (!todoId || row.todoId === todoId)).sort((a, b) => a.createdAt - b.createdAt).map(scheduleView);

// Local event names (the original's list reloads on its own; these keep other open pages current).
const announce = (publish: Publish, row: Row) => publish(row.teamId, 'schedule', scheduleView(row));
const announceDelete = (emit: Emit, row: Row) => emit(row.teamId, { type: 'schedule_delete', scheduleId: row.id, todoId: row.todoId, v: (row.v ?? 1) + 1 });

export function createSchedule(body: Body, userId: string, publish: Publish): Row {
  const todo = ownedTodo(body.todoId, userId);
  const now = clock();
  const value = preset(body, todo.teamId, now);
  const row = store().transaction(() => {
    if (rows('schedules').filter(item => item.teamId === todo.teamId).length >= MAX_SCHEDULES_PER_TEAM) throw new RunError(409, 'schedule_limit');
    return store().put('schedules', { id: `schedule-${randomUUID()}`, teamId: todo.teamId, projectId: todo.projectId, todoId: todo.id, ...value,
      nextRunAt: nextRunAfter(value, now), createdBy: userId, createdAt: now, updatedAt: now, v: 1 });
  });
  announce(publish, row);
  return scheduleView(row);
}

// PATCH carries the same preset without todoId (entry:121115). Server fields are kept; the next run
// is recomputed from now.
export function updateSchedule(id: string, body: Body, userId: string, publish: Publish): Row {
  const current = store().get<Row>('schedules', id);
  if (!current) throw new RunError(404, 'schedule_not_found');
  ownedTodo(current.todoId, userId);
  const now = clock();
  const merged = 'kind' in body ? { machineId: current.machineId, agent: current.agent, tz: current.tz, ...body } : { ...current, ...body };
  const value = preset(merged, current.teamId, now);
  const { minute, hour, weekday, at, ...kept } = current;
  const row = store().put('schedules', { ...kept, ...value, id: current.id, todoId: current.todoId, nextRunAt: nextRunAfter(value, now), updatedAt: now, v: (current.v ?? 1) + 1 });
  announce(publish, row);
  return scheduleView(row);
}

// Removal is the owner's; a rule whose todo is gone may be removed by anyone who sees it
// (module 1590 offers "task deleted → remove").
export function deleteSchedule(id: string, userId: string, emit: Emit): void {
  const row = store().get<Row>('schedules', id);
  if (!row) throw new RunError(404, 'schedule_not_found');
  if (store().get('todos', row.todoId)) ownedTodo(row.todoId, userId);
  store().delete('schedules', row.id);
  announceDelete(emit, row);
}
// unschedule_todo without scheduleId: every rule on the todo.
export function deleteTodoSchedules(todoId: string, userId: string, emit: Emit): number {
  ownedTodo(todoId, userId);
  const list = rows('schedules').filter(row => row.todoId === todoId);
  store().transaction(() => { for (const row of list) store().delete('schedules', row.id); });
  for (const row of list) announceDelete(emit, row);
  return list.length;
}

// ── The sweep ────────────────────────────────────────────────────────────────────────────────
// Every due rule is claimed once per sweep: lastFiredAt stamps the cycle and a recurring rule
// re-anchors to its next occurrence after now, so missed cycles never pile up (llms-full.txt "Missed
// cycles never pile up"); an overdue rule fires once on the next sweep, also after a restart.
async function fire(rule: Row, publish: Publish): Promise<{ outcome: TodoScheduleOutcome; error?: string }> {
  const todo = store().get<Row>('todos', rule.todoId);
  if (!todo) return { outcome: 'failed', error: 'todo_not_found' };
  // Closed shelves the todo; a schedule never revives it (index.ts:1772).
  if (todo.phase === 'closed') return { outcome: 'skipped_busy' };
  const project = store().get<Row>('projects', todo.projectId);
  if (!project) return { outcome: 'failed', error: 'project_not_found' };
  const agentId = rule.agent?.agentId ?? todo.assignment?.build?.agentId;
  if (!agentId || store().get<Row>('agents', agentId)?.teamId !== todo.teamId) return { outcome: 'skipped_no_agent' };
  // Automatic selection skips a cycle nothing can take; a pinned rule fires and fails on the spot
  // (llms-full.txt "That last row applies only to rules left on Automatic").
  if (!rule.machineId) {
    try { selectMachine(todo.teamId, undefined, todo.latestBuildId); }
    catch (error) {
      if (error instanceof RunError) return { outcome: error.message === 'machine_at_capacity' ? 'skipped_quota' : 'skipped_offline', error: error.message };
      throw error;
    }
  }
  const assignment = rule.agent ? { ...(todo.assignment ?? {}), build: rule.agent } : undefined;
  try {
    // "Run now" (llms-full.txt "What a firing does"): no plan, no Confirm, changes stop at Review.
    await startBuilds(project, { todoIds: [todo.id], withPlan: false, ...(rule.machineId ? { machineId: rule.machineId } : {}), ...(assignment ? { assignment } : {}) }, publish, undefined, { triggerSource: 'schedule', takeover: true });
    return { outcome: 'started' };
  } catch (error) {
    if (error instanceof RunError && error.message === 'todo_phase_conflict') return { outcome: 'skipped_busy' };
    return { outcome: 'failed', error: error instanceof Error ? error.message : 'start_failed' };
  }
}

export function sweepSchedules(): Promise<void> {
  const state = globalThis.__taskhiveScheduler;
  if (!state || state.stopped || state.dataDir !== store().dataDir) return Promise.resolve();
  if (state.sweeping) return state.sweeping;
  state.sweeping = (async () => {
    const now = state.now();
    const due = rows('schedules').filter(row => row.nextRunAt <= now).sort((a, b) => a.nextRunAt - b.nextRunAt);
    for (const candidate of due) {
      if (state.stopped) break;
      const claimed = store().transaction(() => {
        const row = store().get<Row>('schedules', candidate.id);
        if (!row || row.nextRunAt > now) return null;
        // A 'once' rule keeps its instant and retries each sweep until its run starts.
        return store().put('schedules', { ...row, lastFiredAt: now, nextRunAt: row.kind === 'once' ? row.at : nextRunAfter(row, now), v: (row.v ?? 1) + 1 });
      });
      if (!claimed) continue;
      let result: { outcome: TodoScheduleOutcome; error?: string };
      try { result = await fire(claimed, state.publish); } catch (error) { result = { outcome: 'failed', error: error instanceof Error ? error.message : 'start_failed' }; }
      const settled = store().transaction(() => {
        const row = store().get<Row>('schedules', claimed.id);
        if (!row) return null;
        // A 'once' rule is deleted the moment its run starts (index.ts:1797); the build is the record.
        if (row.kind === 'once' && result.outcome === 'started') { store().delete('schedules', row.id); return { deleted: row }; }
        const { lastError, ...rest } = row;
        return { row: store().put('schedules', { ...rest, lastOutcome: result.outcome, ...(result.error ? { lastError: result.error } : {}), v: (row.v ?? 1) + 1 }) };
      });
      if (settled?.deleted) announceDelete(state.emit, settled.deleted);
      else if (settled?.row) announce(state.publish, settled.row);
    }
  })().finally(() => { state.sweeping = null; });
  return state.sweeping;
}

// One loop in the local server process, ticking on each minute boundary. `now` and `timers` are for
// tests: an injected clock with no real timer, swept by calling sweepSchedules().
export function startScheduler(publish: Publish, emit: Emit, options: { now?: () => number; timers?: boolean } = {}): void {
  const dataDir = store().dataDir;
  const previous = globalThis.__taskhiveScheduler;
  if (previous && previous.dataDir === dataDir && !previous.stopped) {
    previous.publish = publish; previous.emit = emit;
    if (options.now) previous.now = options.now;
    return;
  }
  const state: Scheduler = { dataDir, now: options.now ?? Date.now, publish, emit, timer: null, sweeping: null, stopped: false, timers: options.timers };
  globalThis.__taskhiveScheduler = state;
  if (options.timers === false) return;
  const arm = () => {
    if (state.stopped) return;
    state.timer = setTimeout(() => { void sweepSchedules().catch(error => console.error('[TaskHive schedules]', error instanceof Error ? error.message : 'sweep failed')).finally(arm); }, MINUTE - (Date.now() % MINUTE) + 200);
    state.timer.unref?.();
  };
  arm();
}
// Stops the loop and waits for a sweep in flight (its starts finish their worktree preparation).
export async function stopScheduler(): Promise<void> {
  const state = globalThis.__taskhiveScheduler;
  if (!state) return;
  state.stopped = true;
  if (state.timer) clearTimeout(state.timer);
  await state.sweeping?.catch(() => {});
  if (globalThis.__taskhiveScheduler === state) globalThis.__taskhiveScheduler = undefined;
}
// Backup restore (backup.ts) holds the sweep while it stages; resume restarts it as it was (same
// clock, publish and timer mode), and does nothing when no scheduler was running.
export async function pauseScheduler(): Promise<() => void> {
  const state = globalThis.__taskhiveScheduler;
  if (!state || state.stopped) return () => {};
  await stopScheduler();
  return () => startScheduler(state.publish, state.emit, { now: state.now, timers: state.timers });
}
