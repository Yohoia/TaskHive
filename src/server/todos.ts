// Todo create and edit, shared by the UI routes (POST /api/projects/:id/todos, PATCH
// /api/todos/:id — module 1000, entry:116316) and the chief's create_todo / update_todo
// (chiefTools.ts), so both fronts keep one set of rules. Errors are RunError(status, code) with the
// codes the routes always returned.
import { randomUUID } from 'node:crypto';
import { getStore } from './store';
import { RunError } from './runs';
import type { Publish } from './taskRuns';
import { BUSY_PHASES } from '../../packages/types/src/todo';

type Row = { id: string; [key: string]: any };
type Body = Record<string, any>;
const store = () => getStore();
const rows = (collection: string) => store().list<Row>(collection);
export const BUSY_TODO_PHASES = ['queued', ...BUSY_PHASES];

function owned(collection: string, key: string, teamId: string): Row {
  const doc = store().get<Row>(collection, key);
  if (!doc) throw new RunError(404, `${collection.slice(0, -1)}_not_found`);
  if (doc.teamId !== teamId) throw new RunError(404, 'not_found');
  return doc;
}
function title(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000) throw new RunError(400, 'invalid_title');
  return value.trim();
}
function tagIds(value: unknown, todo: { teamId: string; projectId: string }): string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string') || value.length > 500) throw new RunError(400, 'invalid_tagIds');
  for (const tagId of value) if (owned('tags', tagId, todo.teamId).projectId !== todo.projectId) throw new RunError(400, 'invalid_tagIds');
  return value;
}
export function assertAgent(agent: any, teamId: string): void {
  if (agent == null) return;
  if (typeof agent !== 'object' || Array.isArray(agent) || typeof agent.agentId !== 'string') throw new RunError(400, 'invalid_agent');
  if (agent.presetId != null && (typeof agent.presetId !== 'string' || !agent.presetId || agent.presetId.length > 100)) throw new RunError(400, 'invalid_run_presets');
  if (agent.thinkingLevel != null && (typeof agent.thinkingLevel !== 'string' || agent.thinkingLevel.length > 64)) throw new RunError(400, 'invalid_agent');
  owned('agents', agent.agentId, teamId);
}
export function assertAssignment(assignment: unknown, teamId: string): void {
  if (assignment == null) return;
  if (typeof assignment !== 'object' || Array.isArray(assignment)) throw new RunError(400, 'invalid_assignment');
  for (const [phase, agent] of Object.entries(assignment)) {
    if (!['plan', 'build'].includes(phase)) throw new RunError(400, 'invalid_assignment_phase');
    assertAgent(agent, teamId);
  }
}

// `source` is who typed it: the user, or an agent source (Todo.createdBy / sourceBuildId,
// index.ts:1838–1848); the owner is always the human behind it.
export function createTodo(project: Row, body: Body, source: { createdBy: string; ownerId: string; sourceBuildId?: string }, publish: Publish): Row {
  const tags = body.tagIds === undefined ? [] : tagIds(body.tagIds, { teamId: project.teamId, projectId: project.id });
  const name = title(body.title);
  const value = store().transaction(() => {
    const seqNum = Number(store().get<Row>('counters', project.id)?.value ?? rows('todos').filter(doc => doc.projectId === project.id).reduce((max, doc) => Math.max(max, doc.seqNum ?? 0), 0)) + 1;
    store().put('counters', { id: project.id, value: seqNum });
    return store().put('todos', { id: `todo-${randomUUID()}`, projectId: project.id, teamId: project.teamId, ownerId: source.ownerId, createdBy: source.createdBy, ...(source.sourceBuildId ? { sourceBuildId: source.sourceBuildId } : {}), title: name, spec: typeof body.spec === 'string' ? body.spec.slice(0, 1000000) : '', tagIds: tags, phase: 'todo', seqNum, createdAt: Date.now(), updatedAt: Date.now(), latestBuildId: null, assignment: null, buildHistory: [], hasChecklist: false, v: 1 });
  });
  publish(project.teamId, 'todo', value);
  return value;
}

export function updateTodo(todo: Row, body: Body, publish: Publish): Row {
  if (BUSY_TODO_PHASES.includes(todo.phase)) throw new RunError(409, 'run_active');
  const patch: Body = Object.fromEntries(['spec', 'assignment'].filter(key => key in body).map(key => [key, body[key]]));
  if ('title' in body) patch.title = title(body.title);
  if ('spec' in patch && typeof patch.spec !== 'string') throw new RunError(400, 'invalid_spec');
  if ('assignment' in patch) assertAssignment(patch.assignment, todo.teamId);
  if ('tagIds' in body) patch.tagIds = tagIds(body.tagIds, { teamId: todo.teamId, projectId: todo.projectId });
  // The owner is a person on the team (the original's owner picker lists user members only).
  if ('ownerId' in body) {
    if (typeof body.ownerId !== 'string' || !body.ownerId.trim() || body.ownerId.length > 200) throw new RunError(400, 'invalid_ownerId');
    patch.ownerId = body.ownerId.trim();
    if (!rows('members').some(row => row.teamId === todo.teamId && row.memberType === 'user' && row.actorId === patch.ownerId)) throw new RunError(400, 'owner_not_team_member');
  }
  const value = store().put('todos', { ...todo, ...patch, id: todo.id, updatedAt: Date.now(), v: Number(todo.v ?? 0) + 1 });
  publish(todo.teamId, 'todo', value);
  return value;
}
