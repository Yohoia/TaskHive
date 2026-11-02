import { listMachines, selectMachine } from './machines';
// The Chief's team tools: the original's server-owned remote tools (RemoteToolDef, index.ts:4265).
// The defs ride the step to the executor as metadata; every call comes back here over IPC (runs.ts
// onToolCall, the local form of POST /api/machine/tool/[stepId] {name, params}) and answers text.
// The original server code is not available. Names and parameters follow the documented Todos MCP
// tool set, which mirrors the chief's own (web-remote llms-full.txt "Complete MCP tool reference",
// "Chief"), the barrel's comments on run_builds / confirm_builds / cancel_builds (index.ts:1954,
// 3961–3976) and its dispatch helpers (groupDispatchItems, continuesInPlace). Descriptions, result
// wording and the guards marked "local" are reconstructed. Every call is scoped to the step's team
// and goes through the UI routes' own functions (taskRuns.ts, todos.ts), so the board receives the
// same team events as when the user acts.
import { getStore } from './store';
import { activeRunOf, RunError, type ToolHandler } from './runs';
import { BUSY_TODO_PHASES, createTodo, updateTodo } from './todos';
import { cancelBuildStep, postBuildStep, startBuilds, todoAction, type ActingAgent, type Publish } from './taskRuns';
import {
  ACCOUNT_TODO_DAILY_CAP, DOC_MARKER_RE, MAX_OPEN_TODOS_PER_PROJECT, SUPERSEDED_BUILD_ERROR, continuesInPlace, groupDispatchItems,
  revisionSideForPhase, type DispatchItem,
} from '../../packages/types/src/build';
import { PROJECT_MARKER_RE, SKILL_MARKER_RE, TODO_MARKER_RE, projectRefMarker, todoRefMarker } from '../../packages/types/src/markers';
import type { RemoteToolDef } from '../shared/executor';
import { createSchedule, deleteSchedule, deleteTodoSchedules, listSchedules, updateSchedule, validTimeZone, zonedTime } from './schedules';
import { MAX_SCHEDULES_PER_TEAM } from '../../packages/types/src/schedule';
import { memoryCounts } from './memory';
import { watchTodo, unwatchTodo, watchViews } from './followups';

type Row = { id: string; [key: string]: any };
type Body = Record<string, any>;
const store = () => getStore();
const rows = (collection: string) => store().list<Row>(collection);
const CLOSED = ['done', 'closed'];
const DEDUPE_MS = 10 * 60000; // identical create_todo within 10 minutes returns the first (llms-full.txt, MCP create_todo)

// ── Chief prompt ─────────────────────────────────────────────────────────────────────────────
// Reconstructed from the product docs (llms-full.txt "Chief": Handing out work, What Chief
// reads; the spec layout of create_todo's guidance; the chip markers of index.ts:3410–3451).
const CHIEF_PROMPT = [
  'You are the Chief of a local TaskHive workspace: one orchestration conversation across the team\'s projects. You write no code yourself; every change runs as a separate build by a worker agent, in its own Git worktree on this computer.',
  'Your tools act on this team only. Progress is queried, not remembered: read live state with projects, todos, agents and conversation before you report or act.',
  'Handing out work:',
  '- A request for work becomes a backlog todo via create_todo; creating starts nothing. Split independent deliverables into separate todos.',
  '- You asked, so it runs: when the user tells you to run a todo (or gave a standing instruction such as "confirm the plan once it lands"), call run_builds right away. Chief suggested, so it asks first: if running, confirming or closing is your own idea, ask in plain text naming the todo, agent and reason, and wait for the reply (use ask_user for a concrete question card).',
  '- run_builds builds directly unless withPlan is true; use withPlan for anything that is not small and well defined, or when the user wants to review a plan. A planned build stops at the confirm gate.',
  '- confirm_builds only when the user\'s latest message approves that plan, never on your own judgement. message_todo sends a revision to a build parked at confirm, review or failed. cancel_builds stops a running turn. complete_todos, close_todos and reopen_todos only on the user\'s word.',
  'Writing a spec (create_todo, update_todo): four parts only, in order: (1) the user\'s ask quoted verbatim as a `>` quote, (2) confirmed facts, each with its source (the user\'s words, detected, or a named todo or doc), (3) execution constraints with their source, (4) open questions. Do not invent requirements, acceptance criteria or designs; the build agent establishes those. If missing information would change the work, ask instead of guessing. Read a todo with todos(id) before rewriting its spec.',
  'Referencing: name a todo as [#<seq>](todo:<todoId>) and a project as [<name>](project:<projectId>), exactly as tool results print them and never inside backticks, so the app shows them as chips.',
  '- When the user asks for independent review, run_review invites the named reviewer at the confirm/review gate. Its critique triggers one producer revision, then waits for the user again. Never request another round on your own; do not claim it finished until conversation shows the completed round.',
  // llms-full.txt "Schedules" › "You can also tell Chief in plain words", "Chief" › "Scheduling in plain words".
  '- Scheduling: when the user asks for a recurring or one-time run ("every morning at eight", "tonight at 20:00"), set the rule with schedule_todo on the spot and confirm what you saved, including the next run it reports; remove one with unschedule_todo. Only schedule what the user explicitly asked for; if a schedule is your own idea, ask first. Times are the user\'s wall clock in their timezone. Each firing starts a fresh direct build that stops at review for the owner.',
  'Tasks you create or dispatch are watched in this topic. watch_todos subscribes explicitly; unwatch_todos stops it. Gate, failure and terminal updates are saved in this topic; automatic follow-ups only read and report, never approve or change work. Scheduled tasks keep their watches across runs.',
  'Not available in this local build: merging from this conversation, GitHub, connections and model providers (secrets go through set_secret / delete_secrets cards), remote machines and timed wake-ups, creating projects or agents. When asked for one, say so plainly and point to what the user can do in the app; never claim it happened.',
  'Answer in the language the user writes in.',
].join('\n');

// ── Tool definitions (JSON Schema, passed to pi verbatim) ─────────────────────────────────────
const str = (description: string) => ({ type: 'string', description });
const bool = (description: string) => ({ type: 'boolean', description });
const todoIds = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20, description: 'Todo ids (1–20).' };
const object = (properties: Body, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
// The run_builds option set: one literal for the item schema and the top level, where it reads as
// a batch default (llms-full.txt changelog "run_builds accepts hoisted dispatch options").
const DISPATCH_OPTIONS = {
  agentId: str('Agent id or its exact unique name. Omitted: the todo\'s assigned agent, else the agent of the project\'s most recently assigned todo.'),
  thinkingLevel: str('Thinking level for the agent (off, minimal, low, medium, high, xhigh, max).'),
  withPlan: bool('Plan first and stop at the confirm gate for approval. Default false: build directly.'),
  reusePlan: bool('Rerun with the previous build\'s plan as the first plan version, stopping at confirm.'),
  withChecklist: bool('Verification checklist. Not available in this local build.'),
  machineId: str('Pin the enrolled local machine by its id; it must be online and accept tasks.'),
  presetId: str('Saved run configuration. Not available locally.'),
  reason: str('One line on why this build runs.'),
};
const read = (name: string, label: string, description: string, parameters: Body): RemoteToolDef => ({ name, label, description, parameters, replaySafe: true });
const write = (name: string, label: string, description: string, parameters: Body): RemoteToolDef => ({ name, label, description, parameters });

export const CHIEF_TOOL_DEFS: RemoteToolDef[] = [
  read('watches', 'Watched tasks', 'List tasks watched by this topic.', object({})),
  write('watch_todos', 'Watch tasks', 'Watch task gates/failures and completion in this topic; no task starts.', object({ todoIds, reason: str('Why to follow these tasks.'), wakeOn: { type: 'array', items: { type: 'string', enum: ['gate', 'done', 'merged', 'closed'] } } }, ['todoIds'])),
  write('unwatch_todos', 'Unwatch tasks', 'Stop watching tasks in this topic.', object({ todoIds }, ['todoIds'])),
  read('projects', 'Projects', 'List the team\'s projects: projectId, name, bound local Git repository, default branch and open todo count.', object({})),
  read('todos', 'Todos', 'Without id: list todos grouped by project (active ones by default). With id: read one todo in full — phase, assigned agent, latest build, full spec.', object({
    id: str('Read this todo in full.'),
    projectId: str('Only this project.'),
    phase: { type: 'array', items: { type: 'string', enum: ['todo', 'queued', 'planning', 'confirm', 'plan_reviewing', 'building', 'review', 'implement_reviewing', 'done', 'failed', 'closed', 'all'] }, description: 'Phases to include; ["all"] for every phase. Default: all but done and closed.' },
    query: str('Case-insensitive match on title and spec.'),
    limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Default 50.' },
    sort: { type: 'string', enum: ['created', 'updated'], description: 'Newest first by this time. Default updated.' },
  })),
  read('agents', 'Agents', 'List the team\'s agents that can run builds: agentId, name, model and thinking level, role description.', object({})),
  read('conversation', 'Conversation', 'Read a todo\'s latest build: its turns, plan and changes, the conversation transcript, and the turn in flight (phase, elapsed time, current tool, latest text).', object({ todoId: str('The todo.') }, ['todoId'])),
  write('create_todo', 'Create Todo', 'Create a backlog todo (phase todo) in a project. Starts nothing. An identical create within 10 minutes returns the existing todo.', object({
    projectId: str('Project to create it in.'), title: str('Short title.'), spec: str('Markdown spec in the four-part layout.'),
  }, ['projectId', 'title'])),
  write('update_todo', 'Update Todo', 'Update a todo\'s title, spec or tags. Read it with todos(id) first. Not while a turn runs.', object({
    id: str('The todo.'), title: str('New title.'), spec: str('New full spec.'), tagIds: { type: 'array', items: { type: 'string' }, description: 'Replace the tags (tag ids of its project).' },
  }, ['id'])),
  write('run_builds', 'Run Builds', 'Start builds now for up to 20 todos. Rerunning a failed todo continues its failed turn in place unless fromScratch is true.', {
    ...object({ items: { type: 'array', minItems: 1, maxItems: 20, items: object({ todoId: str('The todo.'), ...DISPATCH_OPTIONS }, ['todoId']) }, ...DISPATCH_OPTIONS, fromScratch: bool('Start failed todos over from the default branch instead of continuing in place.') }, ['items']),
  }),
  write('confirm_builds', 'Confirm Builds', 'Approve the plans waiting at the confirm gate and start implementation. Only on the user\'s explicit approval.', object({ todoIds }, ['todoIds'])),
  write('run_review', 'Run Review', 'On the user\'s request, invite an independent team agent to review a todo\'s plan or code changes at its gate. The critique triggers one producer revision, then returns to the human gate. Does not confirm, merge, or complete.', object({
    todoId: str('The todo.'), agentId: str('Reviewer id or exact unique name, optionally @prefixed.'), note: str('Optional review focus, at most 800 characters.'),
    thinkingLevel: str('Optional one-round thinking level.'), machineId: str('Optional enrolled local machine id.'),
  }, ['todoId', 'agentId'])),
  write('cancel_builds', 'Cancel Builds', 'Stop running builds; each todo rests at its gate (confirm or review) and can be messaged or run again.', object({ todoIds, discard: bool('Also discard the stopped turn\'s file changes.') }, ['todoIds'])),
  write('message_todo', 'Message Todo', 'Send a follow-up into a todo\'s build conversation: a plan revision at confirm, an implementation revision at review or failed.', object({
    todoId: str('The todo.'), message: str('The instruction, self-contained.'), interrupt: bool('Stop a running command first. Not available locally.'),
  }, ['todoId', 'message'])),
  write('complete_todos', 'Complete Todos', 'Mark accepted todos done (reversible with reopen_todos).', object({ todoIds }, ['todoIds'])),
  write('close_todos', 'Close Todos', 'Close dropped todos (reversible with reopen_todos).', object({ todoIds }, ['todoIds'])),
  write('reopen_todos', 'Reopen Todos', 'Reopen done or closed todos to their prior resting phase.', object({ todoIds }, ['todoIds'])),
  // Schedule tools: names and parameters from the MCP table (llms-full.txt "Todo lifecycle and
  // scheduled reruns"); scheduleId on schedule_todo edits a rule (changelog "The chief and the
  // schedule tools can create or edit a rule with an agent too") — reconstructed.
  read('schedules', 'Schedules', 'List the team\'s scheduled rerun rules (or one todo\'s with todoId): rule id, cadence, timezone, next run, last firing and outcome, machine and agent.', object({ todoId: str('Only this todo\'s rules.') })),
  write('schedule_todo', 'Schedule Todo', `Create a scheduled rerun rule on a todo you own, or edit one with scheduleId. Each firing starts a fresh direct build from the default branch that stops at review. A team holds at most ${MAX_SCHEDULES_PER_TEAM} rules.`, object({
    todoId: str('The todo.'), scheduleId: str('Edit this existing rule of the todo instead of creating one.'),
    kind: { type: 'string', enum: ['hourly', 'daily', 'weekly', 'once'], description: 'hourly (minute), daily (hour, minute), weekly (weekday, hour, minute) or once (at).' },
    minute: { type: 'integer', minimum: 0, maximum: 59, description: 'Minute of the hour, 0–59.' },
    hour: { type: 'integer', minimum: 0, maximum: 23, description: 'Hour of the day, 0–23.' },
    weekday: { type: 'integer', minimum: 0, maximum: 6, description: '0 = Sunday … 6 = Saturday.' },
    at: str('once: ISO 8601 timestamp, e.g. 2026-11-01T20:00 (read in tz) or with an offset.'),
    tz: str('IANA timezone, e.g. "Asia/Shanghai" or "America/New_York". Default: the user\'s timezone.'),
    machineId: str('Pin the enrolled local machine by id; omit or null for automatic selection (the default).'),
    agentId: str('Run as this agent (id or exact unique name). Omitted: the todo\'s own agent.'),
    thinkingLevel: str('Thinking level for agentId.'),
  }, ['todoId', 'kind'])),
  write('unschedule_todo', 'Unschedule Todo', 'Remove one scheduled rerun rule (scheduleId) or, without it, every rule from a todo you own.', object({ todoId: str('The todo.'), scheduleId: str('The rule to remove.') }, ['todoId'])),
];

// ── Results ──────────────────────────────────────────────────────────────────────────────────
const label = (text: string) => text.replace(/[[\]]/g, '');
const todoRef = (todo: Row) => todoRefMarker(`#${todo.seqNum}`, todo.id);
const projectRef = (project: Row) => projectRefMarker(label(String(project.name)), project.id);
const iso = (at: unknown) => (typeof at === 'number' ? new Date(at).toISOString().slice(0, 16).replace('T', ' ') : '—');
const seconds = (ms: number) => `${Math.max(1, Math.round(ms / 1000))}s`;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
// index.ts:3981 cancellerNote
const cancellerNote = (c: Row) => `stopped by ${c.name}${c.agent ? ' (agent)' : ''}${c.discarded ? ', its changes discarded' : ''}`;
// The route error codes in words the model can act on (todo phase named where it matters).
const REASONS: Record<string, string> = {
  repository_not_bound: 'its project has no local Git repository bound (the user binds one in project settings)',
  todo_agent_missing: 'no agent is assigned',
  agent_model_missing: 'the agent has no model configured',
  model_unavailable: 'the agent\'s model provider is not configured',
  plan_not_ready: 'there is no plan to confirm yet',
  run_active: 'a turn is running',
  no_active_run: 'nothing is running',
  nothing_to_retry: 'there is no failed turn to continue',
  checklist_not_connected: 'verification checklists are not available in this local build',
  workspace_missing: 'its worktree is gone; run it again with fromScratch',
  duplicate_message: 'this message was already sent',
  invalid_title: 'the title must be 1–1000 characters',
  invalid_spec: 'the spec must be text',
  invalid_tagIds: 'a tag id is not a tag of this project',
  tag_not_found: 'a tag id does not exist',
  not_owner: 'only the todo\'s owner can manage its schedules',
  schedule_limit: `the team already holds ${MAX_SCHEDULES_PER_TEAM} schedule rules; remove one first`,
  time_past: 'that time has already passed',
  agent_not_in_team: 'that agent is not in this team',
  invalid_timezone: 'tz must be an IANA timezone such as Asia/Shanghai',
  schedule_not_found: 'no such schedule rule',
  machine_not_found: 'no such enrolled machine in this team',
  [SUPERSEDED_BUILD_ERROR]: 'a newer build has started for it',
};
function reason(error: unknown, todo?: Row): string {
  if (!(error instanceof RunError)) return error instanceof Error ? error.message : String(error);
  if (error.message === 'todo_phase_conflict') return `its phase (${todo ? store().get<Row>('todos', todo.id)?.phase ?? todo.phase : 'current'}) does not allow this`;
  return REASONS[error.message] ?? error.message;
}

// ── Parameters ───────────────────────────────────────────────────────────────────────────────
// The schema reaches the model, but a model's arguments are untrusted input: each tool re-checks.
function params(raw: unknown): Body {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Parameters must be a JSON object.');
  return raw as Body;
}
function optString(p: Body, key: string, max = 1000): string | undefined {
  const value = p[key];
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string') throw new Error(`${key} must be a string.`);
  if (value.length > max) throw new Error(`${key} is longer than ${max} characters.`);
  return value;
}
function reqString(p: Body, key: string, max = 1000): string {
  const value = optString(p, key, max)?.trim();
  if (!value) throw new Error(`${key} is required.`);
  return value;
}
function optBool(p: Body, key: string): boolean | undefined {
  if (p[key] == null) return undefined;
  if (typeof p[key] !== 'boolean') throw new Error(`${key} must be true or false.`);
  return p[key];
}
// A model sometimes passes the chip marker instead of the bare id; take the id out of it.
const bareId = (raw: string) => /(?:todo|project):([A-Za-z0-9_-]+)/.exec(raw)?.[1] ?? raw.trim();
function idList(p: Body, key = 'todoIds'): string[] {
  const value = p[key];
  if (!Array.isArray(value) || !value.length || value.length > 20 || value.some(item => typeof item !== 'string')) throw new Error(`${key} must be an array of 1–20 todo ids.`);
  return [...new Set(value.map(bareId))];
}

export interface ChiefContext {
  threadId?: string;
  teamId: string;
  // The chief's own id: the create_todo source (Todo.sourceBuildId, index.ts:1847) its caps count.
  chiefId: string;
  agent: Row;
  user: Row;
  publish: Publish;
  // Team events without a doc (schedule_delete); optional so older callers keep working.
  emit?: (teamId: string, event: Body) => void;
}

export function chiefToolset(ctx: ChiefContext): { prompt: string; defs: RemoteToolDef[]; onTool: ToolHandler } {
  const { teamId, publish } = ctx;
  const acting = { id: ctx.agent.id as string, name: String(ctx.agent.displayName ?? 'Chief') };
  const by: ActingAgent = acting;
  const teamRows = (collection: string) => rows(collection).filter(row => row.teamId === teamId);
  // Team scope: an id from another team reads exactly like one that does not exist.
  const todoIn = (raw: unknown): Row => {
    const todo = typeof raw === 'string' ? store().get<Row>('todos', bareId(raw)) : undefined;
    if (!todo || todo.teamId !== teamId) throw new Error(`No todo ${String(raw)} in this team.`);
    return todo;
  };
  const projectIn = (raw: string): Row => {
    const project = store().get<Row>('projects', bareId(raw));
    if (!project || project.teamId !== teamId) throw new Error(`No project ${raw} in this team. Call projects for the ids.`);
    return project;
  };
  const agents = () => teamRows('agents').sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
  const agentName = (agentId?: string) => (agentId && store().get<Row>('agents', agentId)?.displayName) || null;
  const agentRoster = () => agents().map(agent => `${agent.displayName} (agentId: ${agent.id})`).join(', ') || 'none — the user adds agents on the Team page';
  const requestedReviews = new Set<string>();
  // Per-todo batch tools: one line per todo, a failure never hides the others' results.
  const each = (ids: string[], act: (todo: Row) => string) => ids.map(raw => {
    let todo: Row | undefined;
    try { todo = todoIn(raw); return `- ${todoRef(todo)}: ${act(todo)}`; }
    catch (error) { return `- ${todo ? todoRef(todo) : raw}: not done — ${reason(error, todo)}`; }
  }).join('\n');

  const tools: Record<string, (p: Body) => string | Promise<string>> = {
    watches() { return JSON.stringify(watchViews(teamId, ctx.threadId)); },
    watch_todos(p) { if (!ctx.threadId) throw new Error('No topic selected'); return each(idList(p), todo => { watchTodo(teamId, ctx.threadId!, todo.id, p.reason, p.wakeOn); return 'watching in this topic'; }); },
    unwatch_todos(p) { if (!ctx.threadId) throw new Error('No topic selected'); return each(idList(p), todo => { unwatchTodo(teamId, ctx.threadId!, todo.id); return 'watch removed from this topic'; }); },
    projects() {
      const list = teamRows('projects').sort((a, b) => a.createdAt - b.createdAt);
      if (!list.length) return 'This team has no projects yet; the user creates one in the app (New project).';
      return list.map(project => {
        const open = rows('todos').filter(todo => todo.projectId === project.id && !CLOSED.includes(todo.phase)).length;
        return `- ${projectRef(project)} — projectId: ${project.id}; repository: ${project.localPath ? `local Git ${project.localPath}` : 'none bound (runs need one)'}; default branch: ${project.defaultBranch || '—'}; open todos: ${open}`;
      }).join('\n');
    },

    todos(p) {
      if (p.id != null) return readTodo(todoIn(p.id));
      const projectId = optString(p, 'projectId');
      const project = projectId ? projectIn(projectId) : undefined;
      const phases = p.phase == null ? null : Array.isArray(p.phase) && p.phase.every((x: unknown) => typeof x === 'string') ? (p.phase as string[]).map(x => x.toLowerCase()) : (() => { throw new Error('phase must be an array of phases.'); })();
      const query = optString(p, 'query')?.toLowerCase();
      const limit = p.limit == null ? 50 : Number.isInteger(p.limit) && p.limit >= 1 && p.limit <= 500 ? p.limit : (() => { throw new Error('limit must be 1–500.'); })();
      const sortKey = p.sort === 'created' ? 'createdAt' : 'updatedAt';
      const matched = teamRows('todos')
        .filter(todo => !project || todo.projectId === project.id)
        .filter(todo => (phases ? phases.includes('all') || phases.includes(todo.phase) : !CLOSED.includes(todo.phase)))
        .filter(todo => !query || `${todo.title}\n${todo.spec ?? ''}`.toLowerCase().includes(query))
        .sort((a, b) => (b[sortKey] ?? 0) - (a[sortKey] ?? 0));
      if (!matched.length) return 'No todos match.';
      const shown = matched.slice(0, limit);
      const byProject = new Map<string, Row[]>();
      for (const todo of shown) byProject.set(todo.projectId, [...(byProject.get(todo.projectId) ?? []), todo]);
      const blocks = [...byProject].map(([id, list]) => {
        const owner = store().get<Row>('projects', id);
        return [`${owner ? projectRef(owner) : id}:`, ...list.map(todo => `- ${todoRef(todo)} ${todo.title} — ${todo.phase}${agentName(todo.assignment?.build?.agentId) ? `; agent: ${agentName(todo.assignment.build.agentId)}` : ''}`)].join('\n');
      });
      return [...blocks, ...(matched.length > shown.length ? [`Showing ${shown.length} of ${matched.length}; narrow with projectId, phase or query, or raise limit.`] : [])].join('\n\n');
    },

    agents() {
      const list = agents();
      if (!list.length) return 'This team has no agents; the user adds one on the Team page.';
      return [...list.map(agent => `- ${agent.displayName} — agentId: ${agent.id}; model: ${agent.provider && agent.modelId ? `${agent.provider}/${agent.modelId}` : 'none set'}${agent.thinkingLevel ? `; thinking: ${agent.thinkingLevel}` : ''}${agent.id === ctx.agent.id ? '; this is you' : ''}; memory entries: ${memoryCounts(teamId)[agent.id] ?? 0}${agent.description ? `; ${clip(String(agent.description).replace(/\s+/g, ' '), 200)}` : ''}`),
        ...listMachines(teamId).map(machine => `Machine: ${machine.name} — machineId: ${machine.id}; ${machine.isOnline ? 'online' : 'offline'}; ${machine.buildEnabled ? 'accepting tasks' : 'builds disabled'}; running: ${machine.running}`),
        'Only this computer can run tasks locally; machineId may pin its enrolled worker.'].join('\n');
    },

    conversation(p) { return readConversation(todoIn(reqString(p, 'todoId'))); },

    create_todo(p) {
      const project = projectIn(reqString(p, 'projectId'));
      const title = reqString(p, 'title');
      const spec = optString(p, 'spec', 1000000) ?? '';
      const now = Date.now();
      const mine = rows('todos').filter(todo => todo.sourceBuildId === ctx.chiefId);
      // Checked before the cap, so a retry storm at the boundary still resolves to its todo.
      const same = mine.find(todo => todo.projectId === project.id && todo.title === title && (todo.spec ?? '') === spec && now - todo.createdAt < DEDUPE_MS);
      if (same) return `Already created ${todoRef(same)} "${same.title}" in ${projectRef(project)} (todoId: ${same.id}, phase: ${same.phase}); an identical create within 10 minutes returns the existing todo.`;
      if (mine.filter(todo => now - todo.createdAt < 86400000).length >= ACCOUNT_TODO_DAILY_CAP) throw new Error(`Not created: the chief may create ${ACCOUNT_TODO_DAILY_CAP} todos per 24 hours.`);
      if (rows('todos').filter(todo => todo.projectId === project.id && !CLOSED.includes(todo.phase)).length >= MAX_OPEN_TODOS_PER_PROJECT) throw new Error(`Not created: ${projectRef(project)} already holds ${MAX_OPEN_TODOS_PER_PROJECT} open todos.`);
      const todo = createTodo(project, { title, spec }, { createdBy: ctx.agent.id, ownerId: ctx.user.id, sourceBuildId: ctx.chiefId }, publish);
      if (ctx.threadId) watchTodo(teamId, ctx.threadId, todo.id, 'Created in this topic', undefined, true);
      return `Created ${todoRef(todo)} "${todo.title}" in ${projectRef(project)} (todoId: ${todo.id}, phase: todo). Nothing is running; run_builds starts it when the user asks.`;
    },

    update_todo(p) {
      const todo = todoIn(reqString(p, 'id'));
      const patch: Body = {};
      if (p.title != null) patch.title = p.title;
      if (p.spec != null) patch.spec = optString(p, 'spec', 1000000) ?? '';
      if (p.tagIds != null) patch.tagIds = p.tagIds;
      if (!Object.keys(patch).length) throw new Error('Nothing to update: pass title, spec or tagIds.');
      try { updateTodo(todo, patch, publish); } catch (error) { throw new Error(`Not updated: ${reason(error, todo)}.`); }
      return `Updated ${todoRef(todo)}: ${Object.keys(patch).join(', ')}.`;
    },

    async run_builds(p) {
      if (!Array.isArray(p.items) || !p.items.length || p.items.length > 20 || p.items.some((item: unknown) => !item || typeof item !== 'object' || typeof (item as Body).todoId !== 'string')) {
        throw new Error('NOTHING STARTED: items must be an array of 1–20 objects with a todoId, e.g. {"items":[{"todoId":"todo-…","agentId":"agent-…","withPlan":true}]}.');
      }
      const fromScratch = optBool(p, 'fromScratch') ?? false;
      const lines: string[] = [];
      let started = 0;
      const fresh: { todo: Row; item: DispatchItem }[] = [];
      for (const raw of p.items as Body[]) {
        // Per-item options override the hoisted batch defaults.
        const opts: Body = { ...pickOptions(p), ...pickOptions(raw) };
        let todo: Row | undefined;
        try {
          todo = todoIn(raw.todoId);
          if (ctx.threadId) watchTodo(teamId, ctx.threadId, todo.id, opts.reason ?? 'Dispatched in this topic', undefined, true);
          if (opts.withChecklist === true) throw new Error('verification checklists (withChecklist) are not available in this local build; run it without');
          if (opts.machineId) selectMachine(teamId, opts.machineId, todo.latestBuildId, 1, true);
          if (opts.presetId) throw new Error('saved run configurations (presetId) are not available locally; pass agentId and thinkingLevel instead');
          if (todo.phase === 'confirm') throw new Error('its plan waits at the confirm gate; confirm_builds approves it, message_todo revises it');
          if (BUSY_TODO_PHASES.includes(todo.phase)) throw new Error(`it is already running (${todo.phase}); cancel_builds stops it`);
          const selection = agentFor(todo, opts);
          const item: DispatchItem = { todoId: todo.id, ...(opts.machineId ? { machineId: opts.machineId } : {}), ...(selection ? { agent: selection } : {}), ...(opts.withPlan != null ? { withPlan: opts.withPlan } : {}), ...(opts.reusePlan != null ? { reusePlan: opts.reusePlan } : {}) };
          if (continuesInPlace(todo as never, item, fromScratch)) {
            // Each turn re-resolves its agent from the todo's assignment (index.ts:2457), so a named agent is saved first.
            if (selection) updateTodo(todo, { assignment: { build: selection } }, publish);
            try {
              const result = postBuildStep(todo.latestBuildId, { action: 'retry' }, publish, by);
              lines.push(`- ${todoRef(todo)}: ${result.queued ? 'queued continuation of' : 'continued'} its failed turn in place (build ${todo.latestBuildId}, run ${result.runId})`); started++;
              continue;
            } catch (error) { if (!(error instanceof RunError && error.message === 'nothing_to_retry')) throw error; }
          }
          fresh.push({ todo, item });
        } catch (error) { lines.push(`- ${todo ? todoRef(todo) : String(raw.todoId)}: not started — ${reason(error, todo)}`); }
      }
      const byId = new Map(fresh.map(entry => [entry.todo.id, entry.todo]));
      for (const group of groupDispatchItems(fresh.map(entry => entry.item), id => byId.get(id)!.projectId)) {
        const project = store().get<Row>('projects', group.projectId)!;
        try {
          const { buildIds } = await startBuilds(project, { todoIds: group.todoIds, withPlan: group.withPlan, reusePlan: group.reusePlan, withChecklist: false, ...(group.machineId ? { machineId: group.machineId } : {}), ...(group.agent ? { assignment: { build: group.agent } } : {}) }, publish, by);
          const how = group.reusePlan ? 'reusing the previous plan; it waits at the confirm gate' : group.withPlan ? 'planning first; it stops at the confirm gate for approval' : 'building directly; it stops at review';
          group.todoIds.forEach((id, index) => lines.push(`- ${todoRef(byId.get(id)!)}: started build ${buildIds[index]}, ${how}; accepted into the persistent queue, awaiting dispatch`));
          started += buildIds.length;
        } catch (error) { for (const id of group.todoIds) lines.push(`- ${todoRef(byId.get(id)!)}: not started — ${reason(error, byId.get(id))}`); }
      }
      return [started ? `Started ${started} of ${p.items.length}.` : 'NOTHING STARTED.', ...lines].join('\n');
    },

    confirm_builds(p) {
      return each(idList(p), todo => {
        // confirm_builds is the todo owner's (llms-full.txt, MCP confirm_builds).
        if (todo.ownerId !== ctx.user.id) throw new Error('only its owner can confirm its plan');
        if (!todo.latestBuildId) throw new Error('it has no build yet; run_builds with withPlan starts one');
        const result = postBuildStep(todo.latestBuildId, { action: 'confirm' }, publish, by);
        return `plan confirmed; implementation ${result.queued ? 'queued' : 'started'} (run ${result.runId})`;
      });
    },

    run_review(p) {
      const todo = todoIn(reqString(p, 'todoId'));
      if (!todo.latestBuildId) throw new Error('it has no build to review');
      if (requestedReviews.has(todo.id)) throw new Error('a review was already requested for this todo in this conversation turn; wait for the user before requesting another round');
      const selected = agentFor(todo, { agentId: reqString(p, 'agentId'), thinkingLevel: optString(p, 'thinkingLevel') });
      const { runId, queued } = postBuildStep(todo.latestBuildId, { action: 'review', agentId: selected!.agentId, thinkingLevel: selected!.thinkingLevel,
        note: optString(p, 'note', 800), machineId: optString(p, 'machineId') }, publish, by);
      requestedReviews.add(todo.id);
      return `${todoRef(todo)}: independent review ${queued ? 'queued' : 'started'} (run ${runId}); one producer revision follows a successful critique, then the todo waits at its human gate. Read conversation for the outcome.`;
    },

    cancel_builds(p) {
      const discard = optBool(p, 'discard') ?? false;
      return each(idList(p), todo => {
        if (todo.phase === 'queued' && todo.latestBuildId) { cancelBuildStep(todo.latestBuildId, null, false, by, publish); return 'cancelled its queued request; no new turn will start'; }
        const run = todo.latestBuildId ? activeRunOf(todo.latestBuildId) : null;
        if (!run) throw new Error(`nothing is running (phase ${todo.phase})`);
        cancelBuildStep(todo.latestBuildId, null, discard, by, publish);
        return `stopping its ${run.phase} turn${discard ? ' and discarding that turn\'s changes' : ''}; it rests at ${run.phase.startsWith('plan') ? 'confirm' : 'review'}`;
      });
    },

    message_todo(p) {
      const todo = todoIn(reqString(p, 'todoId'));
      const message = reqString(p, 'message', 20000);
      const fail = (why: string) => `Not delivered to ${todoRef(todo)}: ${why}.`;
      if (optBool(p, 'interrupt')) return fail('interrupting a running command is not available in this local build');
      if (!todo.latestBuildId) return fail('it has no build yet; run_builds starts one');
      if (activeRunOf(todo.latestBuildId) || BUSY_TODO_PHASES.includes(todo.phase)) return fail('a turn is running and steering mid-turn is not available locally; wait until it parks, or cancel_builds');
      const side = revisionSideForPhase(todo.phase);
      if (!side) return fail(`its phase (${todo.phase}) takes no follow-up`);
      try {
        const { runId } = postBuildStep(todo.latestBuildId, { action: 'revision', side, feedback: message, origin: 'chief' }, publish, by);
        return `Delivered to ${todoRef(todo)}: a ${side === 'plan' ? 'plan' : 'implementation'} revision is running (run ${runId}).`;
      } catch (error) { return fail(reason(error, todo)); }
    },

    complete_todos(p) { return each(idList(p), todo => { todoAction(todo.id, 'complete', publish, by); return 'done'; }); },
    close_todos(p) { return each(idList(p), todo => { todoAction(todo.id, 'close', publish, by); return 'closed'; }); },
    reopen_todos(p) {
      return each(idList(p), todo => {
        if (!CLOSED.includes(todo.phase)) throw new Error(`it is not done or closed (phase ${todo.phase})`);
        return `reopened to ${todoAction(todo.id, todo.phase === 'done' ? 'uncomplete' : 'reopen', publish, by).phase}`;
      });
    },

    // ── Schedules (schedules.ts; the same functions as /api/schedules, acting for the local user) ──
    schedules(p) {
      const todo = p.todoId != null ? todoIn(reqString(p, 'todoId')) : undefined;
      const list = listSchedules(teamId, todo?.id);
      if (!list.length) return todo ? `${todoRef(todo)} has no schedule rules.` : 'This team has no schedule rules.';
      return list.map(scheduleLine).join('\n');
    },

    schedule_todo(p) {
      const todo = todoIn(reqString(p, 'todoId'));
      const kind = reqString(p, 'kind');
      const scheduleId = optString(p, 'scheduleId');
      const existing = scheduleId ? listSchedules(teamId, todo.id).find(row => row.id === scheduleId) : undefined;
      if (scheduleId && !existing) throw new Error(`No schedule rule ${scheduleId} on ${todoRef(todo)}; schedules lists them.`);
      const tz = optString(p, 'tz', 100) ?? existing?.tz ?? userTz;
      if (!validTimeZone(tz)) throw new RunError(400, 'invalid_timezone');
      const body: Body = { kind, tz };
      for (const key of ['minute', 'hour', 'weekday']) if (p[key] != null) body[key] = p[key];
      if (kind === 'once') body.at = instant(reqString(p, 'at', 64), tz);
      body.machineId = p.machineId === undefined ? existing?.machineId ?? null : optString(p, 'machineId', 200) ?? null;
      const agentId = optString(p, 'agentId', 200);
      body.agent = agentId ? agentFor(todo, { agentId, thinkingLevel: optString(p, 'thinkingLevel', 20) }) : existing?.agent ?? null;
      const row = existing ? updateSchedule(existing.id, body, ctx.user.id, publish) : createSchedule({ ...body, todoId: todo.id }, ctx.user.id, publish);
      if (ctx.threadId) watchTodo(teamId, ctx.threadId, todo.id, 'Scheduled in this topic', undefined, true);
      return `${existing ? 'Updated' : 'Scheduled'} ${scheduleLine(row)}\nEach firing starts a fresh direct build that stops at review for the owner.`;
    },

    unschedule_todo(p) {
      const todo = todoIn(reqString(p, 'todoId'));
      const emit = ctx.emit ?? (() => {});
      const scheduleId = optString(p, 'scheduleId');
      if (!scheduleId) {
        const removed = deleteTodoSchedules(todo.id, ctx.user.id, emit);
        return removed ? `Removed ${removed} schedule rule${removed === 1 ? '' : 's'} from ${todoRef(todo)}.` : `${todoRef(todo)} had no schedule rules.`;
      }
      if (!listSchedules(teamId, todo.id).some(row => row.id === scheduleId)) throw new Error(`No schedule rule ${scheduleId} on ${todoRef(todo)}; schedules lists them.`);
      deleteSchedule(scheduleId, ctx.user.id, emit);
      return `Removed schedule rule ${scheduleId} from ${todoRef(todo)}.`;
    },
  };

  // The user's timezone: on the desktop the server runs on the user's own computer.
  const userTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const wall = (at: number, tz: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function cadence(row: Row): string {
    if (row.kind === 'hourly') return `hourly at minute ${pad(row.minute)}`;
    if (row.kind === 'daily') return `daily at ${pad(row.hour)}:${pad(row.minute)}`;
    if (row.kind === 'weekly') return `weekly on ${WEEKDAYS[row.weekday]} at ${pad(row.hour)}:${pad(row.minute)}`;
    return `once at ${wall(row.at, row.tz)}`;
  }
  function scheduleLine(row: Row): string {
    const todo = store().get<Row>('todos', row.todoId);
    return `- rule ${row.id} on ${todo ? `${todoRef(todo)} ${todo.title}` : `deleted todo ${row.todoId}`}: ${cadence(row)} (${row.tz}); next run ${wall(row.nextRunAt, row.tz)}; `
      + `last fired ${row.lastFiredAt ? `${wall(row.lastFiredAt, row.tz)} — ${row.lastOutcome ?? 'pending'}` : 'never'}; machine: ${row.machineId ?? 'automatic'}; agent: ${row.agent ? `${agentName(row.agent.agentId) ?? row.agent.agentId}${row.agent.thinkingLevel ? ` (${row.agent.thinkingLevel})` : ''}` : 'the todo\'s own'}`;
  }
  // ISO 8601 `at`: with Z/offset it is absolute; without, it is the wall clock in tz.
  function instant(raw: string, tz: string): number {
    const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(raw.trim());
    if (!match) throw new Error('at must be an ISO 8601 timestamp such as 2026-11-01T20:00.');
    const [, y, mo, d, h, mi, offset] = match;
    const at = offset ? Date.parse(raw.trim().replace(' ', 'T')) : zonedTime(tz, +y, +mo, +d, +h, +mi);
    if (!Number.isFinite(at)) throw new Error('at is not a valid time.');
    return at;
  }

  // The run's agent (DispatchItem.agent); undefined keeps the todo's own assignment.
  function agentFor(todo: Row, opts: Body): DispatchItem['agent'] {
    const level = opts.thinkingLevel ? { thinkingLevel: opts.thinkingLevel } : {};
    if (opts.agentId) {
      // An id, or the exact unique name with a leading @ / agent: dropped (llms-full.txt changelog "Name an agent").
      const wanted = String(opts.agentId).trim().replace(/^@/, '').replace(/^agent:/i, '');
      const named = agents().filter(agent => String(agent.displayName).toLowerCase() === wanted.toLowerCase());
      const agent = agents().find(row => row.id === wanted) ?? (named.length === 1 ? named[0] : undefined);
      if (!agent) throw new Error(`agent "${opts.agentId}" ${named.length > 1 ? 'is ambiguous' : 'was not found'}; agents: ${agentRoster()}`);
      return { agentId: agent.id, ...level };
    }
    const own = todo.assignment?.build;
    if (own?.agentId) return opts.thinkingLevel ? { agentId: own.agentId, ...level } : undefined;
    // An unassigned todo inherits the agent of its project's most recently updated assigned todo
    // (llms-full.txt changelog "Inherit the project's last agent on unassigned run_builds calls").
    const donor = rows('todos').filter(row => row.projectId === todo.projectId && row.assignment?.build?.agentId && store().get('agents', row.assignment.build.agentId))
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
    if (donor) return { agentId: donor.assignment.build.agentId, ...(donor.assignment.build.thinkingLevel ? { thinkingLevel: donor.assignment.build.thinkingLevel } : {}), ...level };
    throw new Error(`no agent to run it: pass agentId, e.g. {"items":[{"todoId":"${todo.id}","agentId":"…"}]}; agents: ${agentRoster()}`);
  }

  function readTodo(todo: Row): string {
    const project = store().get<Row>('projects', todo.projectId);
    const build = todo.latestBuildId ? store().get<Row>('builds', todo.latestBuildId) : undefined;
    const plan = todo.assignment?.plan; const run = todo.assignment?.build;
    const agentLine = run?.agentId
      ? `${agentName(run.agentId) ?? run.agentId}${run.thinkingLevel ? ` (${run.thinkingLevel})` : ''}${plan?.agentId && plan.agentId !== run.agentId ? `; plans with ${agentName(plan.agentId) ?? plan.agentId}` : ''}`
      : 'none assigned';
    const tags = (todo.tagIds ?? []).map((id: string) => store().get<Row>('tags', id)?.name).filter(Boolean);
    return [
      `${todoRef(todo)} ${todo.title}`,
      `todoId: ${todo.id}; project: ${project ? projectRef(project) : todo.projectId}; phase: ${todo.phase}; owner: ${store().get<Row>('users', todo.ownerId)?.displayName ?? todo.ownerId}; created ${iso(todo.createdAt)} UTC; updated ${iso(todo.updatedAt)} UTC`,
      `Agent: ${agentLine}`,
      ...(tags.length ? [`Tags: ${tags.join(', ')}`] : []),
      build
        ? `Latest build: ${build.id} (${build.withPlan ? 'plan first' : 'direct'}; started by ${build.triggerSource ?? 'user'}; branch ${build.branch ?? '—'}${build.planDocId ? `; plan [plan](doc:${build.planDocId})` : ''}${build.diffHash ? '; has changes' : ''}${build.merged ? '; merged' : ''}${build.errorMessage ? `; error: ${build.errorMessage}` : ''}). Builds so far: ${(todo.buildHistory ?? []).length}; conversation reads it.`
        : 'No build yet.',
      'Spec:',
      String(todo.spec ?? '').trim() || '(empty)',
    ].join('\n');
  }

  function readConversation(todo: Row): string {
    const build = todo.latestBuildId ? store().get<Row>('builds', todo.latestBuildId) : undefined;
    if (!build) return `${todoRef(todo)} has no build yet (phase ${todo.phase}); run_builds starts one.`;
    const docOf = (id: unknown) => (typeof id === 'string' ? store().get<Row>('documents', id) : undefined);
    const plan = docOf(build.planDocId); const changes = docOf(build.changesDocId);
    const summary = changes?.changesSummary;
    const notice = (content: string) => {
      try { const p = JSON.parse(content); return `${p.kind}${p.name ? ` by ${p.name}` : ''}${p.agent ? ` via ${p.agent}` : ''}${p.error ? `: ${p.error}` : ''}`; } catch { return content; }
    };
    const transcript = rows('messages').filter(row => row.conversationId === build.id).sort((a, b) => a.createdAt - b.createdAt).map(row => row.role === 'system'
      ? `[notice] ${notice(String(row.content))}`
      : `[${row.role}${row.phase ? ` · ${row.phase}` : ''}] ${clip(String(row.content ?? '').trim(), 2000)}${row.stopReason ? ` (${row.cancelledBy ? cancellerNote(row.cancelledBy) : row.stopReason})` : ''}`);
    // Newest first within a fixed budget (the original reads incrementally; this local read is whole but capped).
    const kept: string[] = []; let budget = 12000;
    for (const line of [...transcript].reverse()) { if (kept.length && budget - line.length < 0) break; kept.unshift(line); budget -= line.length; }
    const run = activeRunOf(build.id);
    return [
      `Latest build ${build.id} of ${todoRef(todo)} "${todo.title}" — phase ${todo.phase}; ${build.withPlan ? 'plan first' : 'direct build'}; started by ${build.triggerSource ?? 'user'}; branch ${build.branch ?? '—'}${build.merged ? '; merged' : ''}.`,
      ...(plan ? [`Plan: [plan](doc:${plan.id}) v${plan.version}`] : []),
      ...(summary ? [`Changes v${changes!.version}: ${summary.files.length} files, +${summary.additions} −${summary.deletions} (${summary.files.slice(0, 10).map((file: Row) => file.path).join(', ')})`] : []),
      'Turns:',
      ...(build.runs ?? []).map((turn: Row, index: number) => `${index + 1}. ${turn.phase} ${turn.status}${turn.durationMs ? ` ${seconds(turn.durationMs)}` : ''}${turn.errorMessage ? ` — ${turn.errorMessage}` : ''}${turn.cancelledBy ? ` — ${cancellerNote(turn.cancelledBy)}` : ''}`),
      `Transcript${transcript.length > kept.length ? ` (${transcript.length - kept.length} older messages omitted)` : ''}:`,
      ...kept,
      run ? `In flight: ${run.phase} turn, running ${seconds(Date.now() - run.createdAt)}${run.tool ? `; tool: ${run.tool.toolName} ${clip(run.tool.detail, 200)}` : ''}${run.text ? `; latest text: …${run.text.slice(-600)}` : ''}` : 'No turn in flight.',
    ].join('\n');
  }

  return {
    // Time awareness (llms-full.txt changelog "Chief: time awareness — timezone, current-time line").
    prompt: `${CHIEF_PROMPT}\nYou run as the agent ${acting.name} (agentId: ${acting.id}); the user is ${ctx.user.displayName ?? 'the local user'}.\nThe user's timezone is ${userTz}; it is now ${wall(Date.now(), userTz)} there.`,
    defs: CHIEF_TOOL_DEFS,
    async onTool(name, raw) {
      const tool = Object.hasOwn(tools, name) ? tools[name] : undefined;
      if (!tool) throw new Error(`Unknown tool ${name}. This local build provides: ${CHIEF_TOOL_DEFS.map(def => def.name).join(', ')}.`);
      try { return await tool(params(raw)); } catch (error) { throw new Error(reason(error)); }
    },
  };
}

// AI review turns get the read-only `todos` and `conversation` remote tools so reviewers can read
// linked todos and the build chat (llms-full.txt:4501); same handlers, team scope and results.
const REVIEW_TOOL_NAMES = ['todos', 'conversation'];
export function reviewToolset(ctx: ChiefContext): { defs: RemoteToolDef[]; handles: (name: string) => boolean; onTool: ToolHandler } {
  const chief = chiefToolset(ctx);
  return {
    defs: CHIEF_TOOL_DEFS.filter(def => REVIEW_TOOL_NAMES.includes(def.name)),
    handles: name => REVIEW_TOOL_NAMES.includes(name),
    onTool: (name, raw) => {
      if (!REVIEW_TOOL_NAMES.includes(name)) throw new Error(`Unknown tool ${name}.`);
      return chief.onTool(name, raw);
    },
  };
}

const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
function pickOptions(source: Body): Body {
  const out: Body = {};
  for (const key of ['agentId', 'thinkingLevel', 'machineId', 'presetId', 'reason']) { const value = optString(source, key, 200); if (value !== undefined) out[key] = value; }
  for (const key of ['withPlan', 'reusePlan', 'withChecklist']) { const value = optBool(source, key); if (value !== undefined) out[key] = value; }
  if (out.thinkingLevel && !THINKING_LEVELS.includes(out.thinkingLevel)) throw new Error(`thinkingLevel must be one of ${THINKING_LEVELS.join(', ')}`);
  return out;
}

// ChipRefs (index.ts:3984): the todos / projects / skills / docs a message list's markers name,
// resolved in one batch and only within the conversation's team. Todos carry the response-only
// projectName the original adds.
export function messageChips(messages: Row[], teamId: string): Record<'todos' | 'projects' | 'skills' | 'machines' | 'docs', Record<string, Row>> {
  const chips = { todos: {} as Record<string, Row>, projects: {} as Record<string, Row>, skills: {} as Record<string, Row>, machines: {}, docs: {} as Record<string, Row> };
  const scoped = (collection: string, id: string) => { const row = store().get<Row>(collection, id); return row?.teamId === teamId ? row : undefined; };
  for (const message of messages) {
    const content = String(message.content ?? '');
    for (const match of content.matchAll(TODO_MARKER_RE)) { const todo = scoped('todos', match[2]); if (todo) chips.todos[todo.id] = { ...todo, projectName: store().get<Row>('projects', todo.projectId)?.name ?? null }; }
    for (const match of content.matchAll(PROJECT_MARKER_RE)) { const project = scoped('projects', match[2]); if (project) chips.projects[project.id] = project; }
    for (const match of content.matchAll(SKILL_MARKER_RE)) { const skill = scoped('skills', match[2]); if (skill) { const { files, ...meta } = skill; chips.skills[skill.id] = meta as Row; } }
    for (const match of content.matchAll(DOC_MARKER_RE)) { const doc = scoped('documents', match[2]); if (doc) chips.docs[doc.id] = doc; }
  }
  return chips;
}
