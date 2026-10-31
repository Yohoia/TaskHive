// Server error codes → the original's localized messages (web-beautified entry module ~965,
// localizeApiError): mapped codes print their string, network failures the network message,
// anything else the caller's fallback or the generic "failed". Codes that only the local server
// returns (execution not connected, …) map to the TaskHive overlay.
import { ApiError } from './api';
import type { TKey, Translate, TParams } from './i18n';

const CODES: Record<string, TKey> = {
  invalid_question: 'invalid_question',
  invalid_question_answer: 'invalid_question_answer',
  question_not_found: 'question_not_found',
  question_closed: 'question_closed',
  question_unavailable: 'question_unavailable',

  machine_busy: 'machine_busy',
  machine_other_team: 'machine_other_team',
  machine_build_disabled: 'machine_build_disabled',
  machine_offline: 'machine_offline',
  machine_at_capacity: 'machine_at_capacity',
  machine_not_found: 'machine_not_found',
  invalid_device: 'invalid_device',
  invalid_machine_name: 'invalid_machine_name',
  invalid_machine_registration: 'invalid_machine_registration',
  unsupported_machine_setting: 'unsupported_machine_setting',
  invalid_concurrency: 'invalid_concurrency',

  repository_not_bound: 'repository_not_bound',
  todo_agent_missing: 'todo_agent_missing',
  invalid_repository_path: 'invalid_repository_path',
  repository_not_found: 'repository_not_found',
  repository_root_required: 'repository_root_required',
  git_operation_failed: 'git_operation_failed',
  plan_missing: 'plan_missing',
  no_active_run: 'no_active_run',
  diff_too_large: 'diff_too_large',
  executor_interrupted: 'executor_interrupted',
  run_cancelled: 'run_cancelled',
  empty_plan: 'empty_plan',
  model_output_truncated: 'model_output_truncated',
  run_view_outdated: 'run_view_outdated',
  nothing_to_review: 'nothing_to_review',
  invalid_review_note: 'invalid_review_note',
  empty_review: 'empty_review',
  merge_conflict: 'merge_conflict_local',
  merge_unresolved: 'merge_unresolved',
  merge_attempt_changed: 'merge_attempt_changed',
  merge_worktree_dirty: 'merge_worktree_dirty',
  merge_base_moved: 'merge_base_moved',
  merge_target_missing: 'merge_target_missing',
  nothing_to_merge: 'nothing_to_merge',
  checklist_not_connected: 'checklist_not_connected',
  duplicate_message: 'duplicate_message',
  default_branch_missing: 'default_branch_missing',
  workspace_missing: 'workspace_missing',
  setup_required: 'setup.required',
  todo_not_found: 'todos.error_todo_not_found',
  todo_phase_conflict: 'todos.error_todo_phase_conflict',
  plan_not_ready: 'todos.error_plan_not_ready',
  nothing_to_retry: 'todos.error_nothing_to_retry',
  owner_not_team_member: 'todos.error_owner_not_team_member',
  not_owner: 'todos.error_not_owner',
  invalid_timezone: 'todos.error_invalid_timezone',
  agent_locked: 'todos.error_agent_locked',
  machine_locked: 'todos.error_machine_locked',
  duplicate_name: 'secrets.error_duplicate_name',
  duplicate_provider: 'providers.error_duplicate_provider',
  duplicate_slug: 'mcp_servers.error_duplicate_slug',
  schedule_limit: 'schedule.error_limit',
  time_past: 'schedule.error_time_past',
  agent_not_in_team: 'schedule.error_agent_not_in_team',
  chief_thread_limit: 'chief.conversations_limit',
  too_many_files: 'new_skill.error_too_many_files',
  invalid_repo_url: 'external_repo.error_invalid_url',
  invalid_branch: 'external_repo.error_invalid_branch',
  'No agent configured for the chief': 'chief.no_agent',
  agent_model_missing: 'agent_model_missing',
  model_unavailable: 'model_unavailable',
  run_active: 'run_active',
  executor_missing: 'executor_unavailable',
  executor_exited: 'executor_unavailable',
  // Local-only codes: the honest "not connected yet" answers of the local server.
  runtime_not_connected: 'runtime_not_connected',
  schedule_runner_not_connected: 'schedule_runner_not_connected',
  machine_runtime_not_connected: 'runtime_not_connected',
  provider_verification_not_implemented: 'provider_verification_unavailable',
  git_import_not_implemented: 'local_only_note',
  connection_catalog_not_implemented: 'local_only_note',
  hosted_machines_not_available_locally: 'local_only_note',
  models_required: 'providers_models_required',
  api_key_required: 'providers_api_key_required',
  invalid_providerId: 'providers_invalid_id',
  skill_md_required: 'new_skill.error_no_skill_md',
  invalid_slug: 'invalid_slug',
  invalid_baseUrl: 'invalid_base_url',
  invalid_name: 'invalid_name',
  invalid_tools: 'common.failed',
};

export function apiErrorCode(error: unknown): string | null {
  if (error instanceof ApiError) return error.code ?? null;
  return error instanceof Error ? error.message : null;
}

export function localizeApiError(t: Translate, error: unknown, fallback?: string, params?: TParams): string {
  if (error instanceof TypeError || (error instanceof DOMException && error.name === 'AbortError')) return t('common.error_network');
  const code = apiErrorCode(error);
  const key = code ? CODES[code] : undefined;
  if (key) return t(key, params);
  if (code) console.warn('[apiError] unmapped error', error);
  return fallback ?? t('common.failed');
}
