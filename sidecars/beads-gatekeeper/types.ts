// @scry.entry
// id: sidecars.gatekeeper-types~0c45aed4
// kind: code
// summary: >-
//   Define TypeScript contracts for opt-in workspaces, Dolt health, gate monitoring, and managed agents.
//   Also: sidecar, types, dolt-supervisor, gatekeeper, agent-manager, typescript
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "types", "beads"]
// rationale: >-
//   Aligns sidecar modules, MCP control tools, and UI views around one strict TypeScript schema.
// applies: configuring opt-in workspaces, reading sidecar state, dispatching hybrid agents
// seeded_questions:
//   - "What TypeScript interfaces define the Beads Gatekeeper sidecar state and commands?"
//   - "sidecars/beads-gatekeeper/types.ts SidecarStateSnapshot"
// extras:
//   code_hash: e1e71364d5b5283b
// @scry.entry.end

export interface OptInWorkspaceConfig {
  workspacePath: string;
  autoStartDolt: boolean;
  autoCheckGates: boolean;
  autoDriveWorkflows?: boolean;
  defaultWorkflowRuntime?: ManagedAgentRuntime;
  pollIntervalMs: number;
  maxConcurrentWorkers: number;
}

export interface SidecarConfig {
  workspaces: OptInWorkspaceConfig[];
}

export interface DoltMetadata {
  doltMode: 'server' | 'embedded';
  doltServerPort: number;
  doltDatabase: string;
}

export interface DoltHealthState {
  workspacePath: string;
  port: number;
  database: string;
  status: 'running' | 'stopped' | 'port_conflict' | 'error';
  pid?: number;
  lastError?: string;
}

export type GateHookStatus = 'started' | 'passed' | 'failed' | 'timed_out';

export interface GateHookEvent {
  id: string;
  hookName: string;
  workspacePath: string;
  gateId?: string;
  beadId?: string;
  status: GateHookStatus;
  exitCode?: number;
  detail?: string;
  timestamp: string;
}

export interface MonitoredGateRecord {
  workspacePath: string;
  gateId: string;
  title?: string;
  awaitType?: string;
  awaitId?: string;
  timeout?: string;
  createdAt?: string;
  status: 'monitoring' | 'resolved' | 'escalated';
  waiters: string[];
  lastCheckedAt: string;
  rehydrated?: boolean;
}

export type WorkflowTrigger =
  | 'ready_work'
  | 'gate_resolved'
  | 'gate_hook_failed'
  | 'manual_epic';

export interface WorkflowDispatchRecord {
  id: string;
  workspacePath: string;
  beadId: string;
  trigger: WorkflowTrigger;
  runtime: ManagedAgentRuntime;
  conversationId?: string;
  pid?: number;
  status: 'dispatched' | 'completed' | 'failed';
  createdAt: string;
  detail?: string;
}

export interface GateMonitorState {
  workspacePath: string;
  lastRunAt: string;
  discoveredCount: number;
  resolvedGates: string[];
  escalatedGates: string[];
  readyMolecules: string[];
  monitoredGates?: MonitoredGateRecord[];
  failedHooks?: GateHookEvent[];
  lastError?: string;
  watchActive?: boolean;
  pollIntervalMs?: number;
  nextCheckAt?: string;
}

export type ManagedAgentRuntime = 'desktop' | 'agy' | 'opencode';

export type ManagedAgentStatus =
  | 'running'
  | 'idle'
  | 'stalled'
  | 'quota_exhausted'
  | 'failed'
  | 'stopped';

export interface ManagedAgentRecord {
  id: string;
  runtime: ManagedAgentRuntime;
  beadId: string;
  workspacePath: string;
  status: ManagedAgentStatus;
  pid?: number;
  conversationId?: string;
  startedAt: string;
  updatedAt: string;
  lastError?: string;
}

export interface SidecarStateSnapshot {
  updatedAt: string;
  daemonPid?: number;
  restartedAt?: string;
  doltStates: DoltHealthState[];
  gateStates: GateMonitorState[];
  agents: ManagedAgentRecord[];
  monitoredGates?: MonitoredGateRecord[];
  hookEvents?: GateHookEvent[];
  workflowRuns?: WorkflowDispatchRecord[];
  notifiedKeys?: string[];
  autonomous?: AutonomousSidecarState;
}

export type BeadRoleType =
  | 'architect'
  | 'expansion'
  | 'red'
  | 'green'
  | 'review'
  | 'meta';

export type BeadLifecycleState =
  | 'BLOCKED'
  | 'READY'
  | 'CLAIMED_WORKTREE'
  | 'RUNNING_WORKER'
  | 'DETERMINISTIC_GATE'
  | 'COLD_REVIEW_GATE'
  | 'AWAITING_CI'
  | 'MERGE_AND_CLOSE'
  | 'NEEDS_ESCALATION'
  | 'PAUSED_HUMAN_NEEDED'
  | 'DISPUTED';

export interface BeadContract {
  beadId: string;
  epicId: string;
  role: BeadRoleType;
  allowedFiles: string[];
  verifyCmd?: string;
  maxRetries: number;
  maxReviewRejects: number;
}

export interface ReviewDefect {
  file: string;
  line?: number;
  message: string;
}

export interface ReviewVerdict {
  verdict: 'PASS' | 'REJECT';
  defects: ReviewDefect[];
  summary?: string;
}

export interface BeadExecutionRecord {
  beadId: string;
  epicId: string;
  role: BeadRoleType;
  state: BeadLifecycleState;
  allowedFiles: string[];
  verifyCmd?: string;
  worktreePath?: string;
  branchName?: string;
  retryCount: number;
  maxRetries: number;
  reviewRejects: number;
  maxReviewRejects: number;
  lastStderr?: string;
  lastDefects?: ReviewDefect[];
  disputeReason?: string;
  prNumber?: number;
  updatedAt: string;
}

export interface ProviderRateLimitConfig {
  provider: string;
  capacity: number;
  refillPerSecond: number;
}

export interface EpicBudgetConfig {
  epicId: string;
  maxCostUsd: number;
  maxEpicRetries: number;
}

export interface EpicBudgetState {
  epicId: string;
  maxCostUsd: number;
  maxEpicRetries: number;
  spentUsd: number;
  totalRetries: number;
  pausedHumanNeeded: boolean;
  pauseReason?: string;
  updatedAt: string;
}

export type WorkerWritePolicy =
  | 'specs-and-scry'
  | 'none'
  | 'tests-only'
  | 'src-only'
  | 'read-only'
  | 'scry-and-beads';

export interface WorkerRoleProfile {
  role: BeadRoleType;
  runtime: ManagedAgentRuntime;
  agentProfile?: string;
  modelFamily: string;
  provider: string;
  writePolicy: WorkerWritePolicy;
}

export interface PlanDagNode {
  id: string;
  title: string;
  role: BeadRoleType;
  epicId: string;
  allowedFiles: string[];
  dependsOn?: string[];
  verifyCmd?: string;
  isBranch?: boolean;
}

export interface PlanDagPayload {
  epicId: string;
  nodes: PlanDagNode[];
}

export type BdCtlMethod =
  | 'status'
  | 'context'
  | 'plan_apply'
  | 'takeover'
  | 'pause'
  | 'resume'
  | 'dispute'
  | 'complete';

export interface BdCtlRequest {
  id: string;
  method: BdCtlMethod;
  params?: Record<string, unknown>;
}

export interface BdCtlResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface MetaBarrierRecord {
  barrierId: string;
  epicId: string;
  triggerReason: 'leaf_cadence' | 'sub_epic_complete';
  closedLeafIds: string[];
  subEpicId?: string;
  status: 'open' | 'completed';
  updatedContractsSummary?: string;
  createdAt: string;
  completedAt?: string;
}

export interface GateScriptRunRecord {
  runId: string;
  gateId: string;
  pid?: number;
  status: 'running' | 'exited' | 'resolved' | 'escalated' | 'monitoring';
  exitCode?: number;
  expectedExitCodes: number[];
  failExitCodes: number[];
  restartPolicy: 'rerun' | 'fail';
  attempt: number;
  command: string;
  args: string[];
  cwd: string;
  reattached?: boolean;
  startedAt: string;
  completedAt?: string;
}

export interface AutonomousSidecarState {
  beads: BeadExecutionRecord[];
  epicBudgets: EpicBudgetState[];
  activeLocks: Array<{ beadId: string; patterns: string[] }>;
  metaBarriers?: MetaBarrierRecord[];
  gateScriptRuns?: GateScriptRunRecord[];
}

export type AutonomousControlAction = 'pause' | 'resume' | 'takeover' | 'dispute';

export type GateCreateType = 'human' | 'timer' | 'gh:run' | 'gh:pr';

export interface CreateGateParams {
  gateType: GateCreateType;
  blocksId: string;
  title?: string;
  reason?: string;
  awaitId?: string;
  timeout?: string;
}

export type SidecarCommand =
  | {
      type: 'resolve_gate';
      workspacePath: string;
      gateId: string;
      reason: string;
      requestedAt: string;
    }
  | {
      type: 'spawn_agent';
      workspacePath: string;
      beadId: string;
      runtime: ManagedAgentRuntime;
      prompt: string;
      requestedAt: string;
    }
  | {
      type: 'drive_epic';
      workspacePath: string;
      epicId: string;
      runtime: ManagedAgentRuntime;
      prompt?: string;
      requestedAt: string;
    }
  | {
      type: 'autonomous_control';
      workspacePath: string;
      action: AutonomousControlAction;
      targetId: string;
      reason?: string;
      requestedAt: string;
    }
  | {
      type: 'gate_watch';
      workspacePath: string;
      action: 'check_now' | 'start' | 'stop';
      intervalMs?: number;
      requestedAt: string;
    }
  | {
      type: 'create_gate';
      workspacePath: string;
      gateType: GateCreateType;
      blocksId: string;
      title?: string;
      reason?: string;
      awaitId?: string;
      timeout?: string;
      requestedAt: string;
    };
