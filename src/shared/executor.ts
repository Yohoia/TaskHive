// The server ⇄ local executor protocol over the fork IPC channel: a trimmed form of the original
// machine protocol (claim payload → `run`, /api/machine/token frames → `frame`, /api/machine/done
// → `done`, heartbeat `stop` → `cancel`, POST /api/machine/tool/[stepId] → `tool_call`/`tool_result`;
// see packages/types/src/index.ts MachineJob/ModelStep).

// A server-registered tool (index.ts:4265 RemoteToolDef): metadata only. The executor exposes it to
// pi verbatim and relays every call back to the server (machine-dist.js:2961 makeRemoteTools), so it
// stays semantics-blind. `parameters` is JSON Schema, passed through to the SDK as is.
export interface RemoteToolDef {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  replaySafe?: boolean;
  endsTurn?: boolean;
}

export interface ExecutorProvider {
  providerId: string;
  name: string;
  baseUrl: string;
  api: string;
  apiKey: string;
  authHeader: boolean;
  models: { id: string; [field: string]: unknown }[];
}

// A granted skill (MachineStepBase.skills, index.ts:4500). The original ships file metadata plus a
// claim-signed download url; the local server inlines the stored file contents instead.
export interface StepSkill {
  id: string;
  name: string;
  description: string;
  updatedAt: number;
  files: { name: string; content: string }[];
}

// A granted connection (StepMcpServerRef, index.ts:3055) and its decrypted credential
// (StepMcpServerCredential, index.ts:3075 — McpServerStaticCredential, index.ts:2989).
export interface StepMcpServerRef {
  id: string;
  label: string;
  slug: string;
  transport: 'http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
}
export interface StepMcpServerCredential {
  id: string;
  credential: { type: 'http'; headers: Record<string, string> } | { type: 'stdio'; env: Record<string, string> };
}

export interface ExecutorStep {
  runtime?: import('../../packages/core/src/runtime').RuntimeId;
  sessionId?: string;
  sessionTrack?: string;
  reportOnly?: boolean;
  durableRetry?: boolean;
  stepId: string;
  conversationId: string;
  // Working directory the agent runs in (a worktree, or the chief's own directory).
  cwd: string;
  agentDir: string;
  sessionDir: string;
  // persistent_turn resumes the conversation's session; ephemeral_turn starts clean.
  persistent: boolean;
  prompt: string;
  systemPrompt?: string;
  appendSystemPrompt?: string;
  // A Chief's optional summary model; null/absent keeps pi's main-model default.
  compactionModel?: { provider: string; modelId: string } | null;
  tools: string[];
  remoteTools?: RemoteToolDef[];
  agent: { provider: string; modelId: string; thinkingLevel?: string | null };
  providers: ExecutorProvider[];
  // The original's createSession2 `repoDir` (step.workspace ? cwd : null): a repository checkout
  // whose .pi/skills and .agents/skills join the session. Absent for the chief.
  repoDir?: string;
  // The acting agent's default skills (AgentActor.skills), materialized per step.
  skills?: StepSkill[];
  // Decrypted secret values (name → value), injected only into bash's child-process env.
  secretEnv?: Record<string, string>;
  // Granted connections and their credentials; the executor connects and lists their tools.
  mcpServers?: StepMcpServerRef[];
  mcpServerCredentials?: StepMcpServerCredential[];
  // Where `![name](attachment:<key>)` markers resolve (the original's MachineStep.images and the
  // `attachment` tool, index.ts:4501): the store root, the step's team, and the conversation's
  // directory for document copies. Set by dispatch (runs.ts) from the conversation.
  attachments?: { root: string; teamId: string; dir: string };
}

export type ExecutorFrame =
  | { text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool_start'; toolName: string; detail: string }
  | { type: 'tool_end'; toolName: string; isError: boolean; detail: string }
  | { type: 'retry'; attempt: number; maxAttempts: number }
  | { type: 'compact'; active: boolean }
  | { type: 'stage'; stage: 'prepare' | 'model' | 'wrapup'; state: 'start' | 'done' };

export interface ExecutorDone {
  sessionEstablished?: boolean;
  retrySafe?: boolean;
  text: string;
  stopReason?: string;
  stopError?: string;
  error?: string;
  cancelled?: boolean;
  durationMs: number;
  usage?: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number };
  compactionUsage?: ({ provider: string; modelId: string } & NonNullable<ExecutorDone['usage']>)[];
  // A persistent step's session leaf when the turn ended (machine turnReport, machine-dist.js:25286);
  // null = the session is still empty. Absent when no session was opened.
  sessionLeafEntryId?: string | null;
}

// A remote tool reply: the server's `{text}` (ok) or `{error}` (not ok); both reach the model as the
// tool's text, the way the machine's relayCall returns them (machine-dist.js:2916).
export type ExecutorInbound =
  | { type: 'run'; step: ExecutorStep }
  | { type: 'cancel'; stepId: string }
  | { type: 'steer'; stepId: string; entry: { id: string; content: string; createdAt: number; interrupt: boolean } }
  | { type: 'steer_retract'; stepId: string; messageId: string; requestId: string }
  | { type: 'settle'; stepId: string; decision: 'continue' | 'finish' }
  | { type: 'tool_result'; callId: string; ok: boolean; text: string; endTurn?: boolean };
export type ExecutorOutbound =
  | { type: 'ready' }
  | { type: 'idle'; stepId: string }
  | { type: 'steer_delivered'; stepId: string; messageId: string }
  | { type: 'steer_retracted'; stepId: string; messageId: string; requestId: string; removed: boolean }
  | { type: 'tool_call'; stepId: string; callId: string; name: string; params: unknown }
  | { type: 'frame'; stepId: string; frame: ExecutorFrame }
  | { type: 'done'; stepId: string; result: ExecutorDone };
