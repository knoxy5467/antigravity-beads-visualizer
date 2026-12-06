// @scry.entry
// id: sidecars.bead-state-machine~38a80787
// kind: code
// summary: >-
//   Enforce per-Bead deterministic state transitions, role gate checks, DAG validation, and dispute handling.
//   Also: state-machine, deterministic-gate, cold-review, escalation, dispute-test, expansion-dag
// status: active
// weight: 0.95
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "state-machine", "tdd"]
// rationale: >-
//   Centralizes Bead lifecycle transitions and role-specific verification gates inside the sidecar.
// applies: transitioning bead states, validating red/green/expansion/review gates, handling disputes
// seeded_questions:
//   - "How does BeadStateMachine validate red, green, expansion, and review gates?"
//   - "sidecars/beads-gatekeeper/bead-state-machine.ts BeadStateMachine"
// extras:
//   code_hash: 8a1626eb80fbd94a
// @scry.entry.end

import { isValidBeadId } from '../../src/standalone/server.js';
import type {
  BeadContract,
  BeadExecutionRecord,
  BeadLifecycleState,
  BeadRoleType,
  PlanDagPayload,
  ReviewVerdict,
} from './types.js';
import { hasAllowedFilesOverlap, matchesPathPattern } from './worktree-manager.js';

export interface DeterministicGateInput {
  role: BeadRoleType;
  exitCode: number;
  stdout: string;
  stderr: string;
  revertedFiles: string[];
}

export interface DeterministicGateResult {
  passed: boolean;
  reason?: string;
  stderr?: string;
}

export interface DagValidationResult {
  valid: boolean;
  errors: string[];
}

const VALID_TRANSITIONS: Record<BeadLifecycleState, ReadonlySet<BeadLifecycleState>> = {
  BLOCKED: new Set(['READY', 'PAUSED_HUMAN_NEEDED']),
  READY: new Set(['CLAIMED_WORKTREE', 'PAUSED_HUMAN_NEEDED', 'DISPUTED']),
  CLAIMED_WORKTREE: new Set(['RUNNING_WORKER', 'PAUSED_HUMAN_NEEDED', 'DISPUTED', 'READY']),
  RUNNING_WORKER: new Set(['DETERMINISTIC_GATE', 'NEEDS_ESCALATION', 'PAUSED_HUMAN_NEEDED', 'DISPUTED']),
  DETERMINISTIC_GATE: new Set(['COLD_REVIEW_GATE', 'RUNNING_WORKER', 'NEEDS_ESCALATION', 'PAUSED_HUMAN_NEEDED', 'DISPUTED']),
  COLD_REVIEW_GATE: new Set(['MERGE_AND_CLOSE', 'AWAITING_CI', 'RUNNING_WORKER', 'NEEDS_ESCALATION', 'PAUSED_HUMAN_NEEDED', 'DISPUTED']),
  AWAITING_CI: new Set(['MERGE_AND_CLOSE', 'RUNNING_WORKER', 'NEEDS_ESCALATION', 'PAUSED_HUMAN_NEEDED']),
  MERGE_AND_CLOSE: new Set([]),
  NEEDS_ESCALATION: new Set(['READY', 'RUNNING_WORKER', 'PAUSED_HUMAN_NEEDED', 'DISPUTED']),
  PAUSED_HUMAN_NEEDED: new Set(['READY', 'RUNNING_WORKER', 'MERGE_AND_CLOSE', 'DISPUTED']),
  DISPUTED: new Set(['READY', 'PAUSED_HUMAN_NEEDED', 'NEEDS_ESCALATION']),
};

const RED_COLLECTION_ERROR_PATTERNS = [
  /SyntaxError\b/,
  /ImportError\b/,
  /ModuleNotFoundError\b/,
  /Cannot find module\b/,
  /\bTS\d{4}:/,
];

/**
 * Evaluate deterministic role gate rules for red, green, review, expansion, architect, and meta workers.
 */
export function evaluateDeterministicGate(
  input: DeterministicGateInput
): DeterministicGateResult {
  const combined = `${input.stdout}\n${input.stderr}`.trim();

  if (input.role === 'red') {
    for (const pattern of RED_COLLECTION_ERROR_PATTERNS) {
      if (pattern.test(combined)) {
        return {
          passed: false,
          reason: `Red test failed to collect or compile cleanly (${pattern.source}).`,
          stderr: combined,
        };
      }
    }
    if (input.exitCode === 0) {
      return {
        passed: false,
        reason: 'Red test exited with code 0; expected failing tests before implementation.',
        stderr: combined,
      };
    }
    return { passed: true };
  }

  if (input.role === 'green') {
    const testViolations = input.revertedFiles.filter((file) =>
      matchesPathPattern(file, 'tests/**')
    );
    if (testViolations.length > 0) {
      return {
        passed: false,
        reason: `Green worker modified locked test files: ${testViolations.join(', ')}.`,
        stderr: combined,
      };
    }
    if (input.exitCode !== 0) {
      return {
        passed: false,
        reason: `Green verify command exited with code ${input.exitCode}.`,
        stderr: combined,
      };
    }
    return { passed: true };
  }

  if (input.exitCode !== 0) {
    return {
      passed: false,
      reason: `Worker exited with code ${input.exitCode}.`,
      stderr: combined,
    };
  }
  return { passed: true };
}

/**
 * Validate a type:expansion or architect JSON DAG for valid IDs, disjoint siblings, and <=3 src files per leaf.
 */
export function validateExpansionDag(payload: PlanDagPayload): DagValidationResult {
  const errors: string[] = [];
  if (!payload || !isValidBeadId(payload.epicId)) {
    errors.push(`Invalid epicId: ${payload?.epicId ?? 'missing'}.`);
  }
  if (!Array.isArray(payload?.nodes) || payload.nodes.length === 0) {
    errors.push('DAG payload must include at least one node.');
    return { valid: false, errors };
  }

  const seenIds = new Set<string>();
  for (const node of payload.nodes) {
    if (!isValidBeadId(node.id)) {
      errors.push(`Invalid node id: ${node.id}.`);
      continue;
    }
    if (seenIds.has(node.id)) {
      errors.push(`Duplicate node id: ${node.id}.`);
    }
    seenIds.add(node.id);

    if (!node.isBranch) {
      const srcFiles = (node.allowedFiles || []).filter(
        (file) => !matchesPathPattern(file, 'tests/**')
      );
      if (srcFiles.length > 3) {
        errors.push(
          `Leaf node ${node.id} exceeds 3 source files (${srcFiles.length}). Split into a branch.`
        );
      }
    }
  }

  for (let i = 0; i < payload.nodes.length; i += 1) {
    for (let j = i + 1; j < payload.nodes.length; j += 1) {
      const a = payload.nodes[i];
      const b = payload.nodes[j];
      if (
        !a.isBranch &&
        !b.isBranch &&
        hasAllowedFilesOverlap(a.allowedFiles || [], b.allowedFiles || [])
      ) {
        errors.push(
          `Sibling nodes ${a.id} and ${b.id} have overlapping allowed_files.`
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Parse and validate strict JSON output from a cold review worker.
 */
export function parseReviewVerdict(rawOutput: string): ReviewVerdict {
  const trimmed = rawOutput.trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(
      `Review worker output is not valid JSON: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Review verdict JSON must be an object.');
  }
  const obj = parsed as Partial<ReviewVerdict>;
  if (obj.verdict !== 'PASS' && obj.verdict !== 'REJECT') {
    throw new Error(`Invalid review verdict value: ${String(obj.verdict)}.`);
  }
  const defects = Array.isArray(obj.defects)
    ? obj.defects.filter(
        (d): d is { file: string; line?: number; message: string } =>
          Boolean(d && typeof d.file === 'string' && typeof d.message === 'string')
      )
    : [];
  return {
    verdict: obj.verdict,
    defects,
    summary: typeof obj.summary === 'string' ? obj.summary : undefined,
  };
}

export interface BeadStateMachineOptions {
  now?: () => string;
}

/**
 * Manage deterministic lifecycle transitions, retry caps, and disputes for active Beads.
 */
export class BeadStateMachine {
  readonly #now: () => string;
  readonly #beads = new Map<string, BeadExecutionRecord>();

  constructor(options: BeadStateMachineOptions = {}) {
    this.#now = options.now ?? (() => new Date().toISOString());
  }

  /**
   * Restore persisted Bead execution records after a daemon restart.
   */
  hydrate(records: BeadExecutionRecord[]): void {
    this.#beads.clear();
    for (const record of records) {
      if (record?.beadId) {
        this.#beads.set(record.beadId, {
          ...record,
          allowedFiles: [...(record.allowedFiles || [])],
          lastDefects: record.lastDefects ? [...record.lastDefects] : undefined,
        });
      }
    }
  }

  /**
   * Register a new Bead contract in BLOCKED state.
   */
  registerBead(contract: BeadContract): BeadExecutionRecord {
    const record: BeadExecutionRecord = {
      beadId: contract.beadId,
      epicId: contract.epicId,
      role: contract.role,
      state: 'BLOCKED',
      allowedFiles: [...contract.allowedFiles],
      verifyCmd: contract.verifyCmd,
      retryCount: 0,
      maxRetries: contract.maxRetries,
      reviewRejects: 0,
      maxReviewRejects: contract.maxReviewRejects,
      updatedAt: this.#now(),
    };
    this.#beads.set(contract.beadId, record);
    return this.cloneRecord(record);
  }

  /**
   * Transition a Bead to a permitted next state.
   */
  transition(
    beadId: string,
    nextState: BeadLifecycleState,
    patch: Partial<Pick<BeadExecutionRecord, 'worktreePath' | 'branchName' | 'prNumber'>> = {}
  ): BeadExecutionRecord {
    const record = this.requireBead(beadId);
    const allowed = VALID_TRANSITIONS[record.state];
    if (!allowed || !allowed.has(nextState)) {
      throw new Error(
        `Invalid transition for ${beadId}: ${record.state} -> ${nextState}.`
      );
    }
    record.state = nextState;
    if (patch.worktreePath !== undefined) record.worktreePath = patch.worktreePath;
    if (patch.branchName !== undefined) record.branchName = patch.branchName;
    if (patch.prNumber !== undefined) record.prNumber = patch.prNumber;
    record.updatedAt = this.#now();
    return this.cloneRecord(record);
  }

  /**
   * Apply a deterministic gate outcome, advancing to COLD_REVIEW_GATE or retrying/escalating.
   */
  recordGateResult(
    beadId: string,
    result: DeterministicGateResult
  ): BeadExecutionRecord {
    const record = this.requireBead(beadId);
    if (record.state !== 'DETERMINISTIC_GATE') {
      throw new Error(`Cannot record gate result in state ${record.state} for ${beadId}.`);
    }
    if (result.passed) {
      record.state = 'COLD_REVIEW_GATE';
      record.lastStderr = undefined;
      record.updatedAt = this.#now();
      return this.cloneRecord(record);
    }

    record.retryCount += 1;
    record.lastStderr = result.stderr || result.reason;
    record.state =
      record.retryCount >= record.maxRetries ? 'NEEDS_ESCALATION' : 'RUNNING_WORKER';
    record.updatedAt = this.#now();
    return this.cloneRecord(record);
  }

  /**
   * Apply a cold review verdict, advancing to MERGE_AND_CLOSE or retrying/escalating.
   */
  recordReviewVerdict(beadId: string, verdict: ReviewVerdict): BeadExecutionRecord {
    const record = this.requireBead(beadId);
    if (record.state !== 'COLD_REVIEW_GATE') {
      throw new Error(`Cannot record review verdict in state ${record.state} for ${beadId}.`);
    }
    if (verdict.verdict === 'PASS') {
      record.state = 'MERGE_AND_CLOSE';
      record.lastDefects = undefined;
      record.updatedAt = this.#now();
      return this.cloneRecord(record);
    }

    record.reviewRejects += 1;
    record.lastDefects = [...verdict.defects];
    record.state =
      record.reviewRejects >= record.maxReviewRejects
        ? 'NEEDS_ESCALATION'
        : 'RUNNING_WORKER';
    record.updatedAt = this.#now();
    return this.cloneRecord(record);
  }

  /**
   * Mark a Bead DISPUTED when an implementer reports a broken test via DISPUTE_TEST.
   */
  disputeBead(beadId: string, reason: string): BeadExecutionRecord {
    const record = this.requireBead(beadId);
    record.state = 'DISPUTED';
    record.disputeReason = reason.trim();
    record.updatedAt = this.#now();
    return this.cloneRecord(record);
  }

  /**
   * Pause a Bead for manual surgery from Antigravity or OpenCode.
   */
  takeoverBead(beadId: string): BeadExecutionRecord {
    const record = this.requireBead(beadId);
    record.state = 'PAUSED_HUMAN_NEEDED';
    record.updatedAt = this.#now();
    return this.cloneRecord(record);
  }

  /**
   * Mark a Bead MERGE_AND_CLOSE after human takeover completion.
   */
  completeBead(beadId: string): BeadExecutionRecord {
    const record = this.requireBead(beadId);
    record.state = 'MERGE_AND_CLOSE';
    record.updatedAt = this.#now();
    return this.cloneRecord(record);
  }

  /**
   * Record a CI failure for an AWAITING_CI Bead, retrying or escalating when retryCount hits maxRetries.
   */
  recordCiFailure(beadId: string, stderr: string): BeadExecutionRecord {
    const record = this.requireBead(beadId);
    if (record.state !== 'AWAITING_CI') {
      throw new Error(`Cannot record CI failure in state ${record.state} for ${beadId}.`);
    }
    record.retryCount += 1;
    record.lastStderr = stderr;
    record.state =
      record.retryCount >= record.maxRetries ? 'NEEDS_ESCALATION' : 'RUNNING_WORKER';
    record.updatedAt = this.#now();
    return this.cloneRecord(record);
  }

  /**
   * Pause all non-terminal Beads belonging to one epic.
   */
  pauseEpic(epicId: string): BeadExecutionRecord[] {
    const paused: BeadExecutionRecord[] = [];
    for (const record of this.#beads.values()) {
      if (
        record.epicId === epicId &&
        record.state !== 'MERGE_AND_CLOSE' &&
        record.state !== 'PAUSED_HUMAN_NEEDED'
      ) {
        record.state = 'PAUSED_HUMAN_NEEDED';
        record.updatedAt = this.#now();
        paused.push(this.cloneRecord(record));
      }
    }
    return paused;
  }

  /**
   * Resume all paused Beads belonging to one epic back to READY.
   */
  resumeEpic(epicId: string): BeadExecutionRecord[] {
    const resumed: BeadExecutionRecord[] = [];
    for (const record of this.#beads.values()) {
      if (record.epicId === epicId && record.state === 'PAUSED_HUMAN_NEEDED') {
        record.state = 'READY';
        record.updatedAt = this.#now();
        resumed.push(this.cloneRecord(record));
      }
    }
    return resumed;
  }

  /**
   * Return one Bead execution record if present.
   */
  getBead(beadId: string): BeadExecutionRecord | undefined {
    const record = this.#beads.get(beadId);
    return record ? this.cloneRecord(record) : undefined;
  }

  /**
   * Return all tracked Bead execution records.
   */
  getBeads(): BeadExecutionRecord[] {
    return Array.from(this.#beads.values()).map((r) => this.cloneRecord(r));
  }

  private requireBead(beadId: string): BeadExecutionRecord {
    const record = this.#beads.get(beadId);
    if (!record) {
      throw new Error(`Unknown bead in state machine: ${beadId}`);
    }
    return record;
  }

  private cloneRecord(record: BeadExecutionRecord): BeadExecutionRecord {
    return {
      ...record,
      allowedFiles: [...record.allowedFiles],
      lastDefects: record.lastDefects ? [...record.lastDefects] : undefined,
    };
  }
}
