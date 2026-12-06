<!-- @scry.entry
id: specs.autonomous-sidecar-spec~fe76770f
kind: spec
summary: >-
  Living Specification for the autonomous multi-agent sidecar state machine, concurrency pool, worktree locks, worker router, and bd-ctl IPC. Also: spec, autonomous-sidecar, bd-ctl, state-machine, worktree, semaphore
status: active
weight: 1.0
tags: ["topic:spec", "spec", "scope:specs", "specs", "sidecar", "beads", "opencode"]
rationale: >-
  Defines exact TypeScript interfaces and Gherkin acceptance criteria before Phase 1 implementation.
applies: implementing sidecar concurrency, enforcing worktree path locks, building bd-ctl IPC
seeded_questions:
  - "What are the TypeScript contracts and Gherkin scenarios for the autonomous multi-agent sidecar?"
  - "specs/autonomous-sidecar/spec.md"
@scry.entry.end -->

# Autonomous Multi-Agent Sidecar Living Specification

## 1. Data Contracts (TypeScript)

- `BeadRoleType`: `'architect' | 'expansion' | 'red' | 'green' | 'review' | 'meta'`
- `BeadLifecycleState`: `'BLOCKED' | 'READY' | 'CLAIMED_WORKTREE' | 'RUNNING_WORKER' | 'DETERMINISTIC_GATE' | 'COLD_REVIEW_GATE' | 'AWAITING_CI' | 'MERGE_AND_CLOSE' | 'NEEDS_ESCALATION' | 'PAUSED_HUMAN_NEEDED' | 'DISPUTED'`
- `BeadContract`: `beadId`, `epicId`, `role`, `allowedFiles`, `verifyCmd?`, `maxRetries`, `maxReviewRejects`
- `BeadExecutionRecord`: `beadId`, `epicId`, `role`, `state`, `worktreePath?`, `branchName?`, `retryCount`, `reviewRejects`, `lastStderr?`, `lastDefects?`, `disputeReason?`, `prNumber?`, `updatedAt`
- `ProviderRateLimitConfig`: `provider`, `capacity`, `refillPerSecond`
- `EpicBudgetConfig`: `epicId`, `maxCostUsd`, `maxEpicRetries`
- `WorkerRoleProfile`: `role`, `runtime`, `agentProfile?`, `modelFamily`, `provider`, `writePolicy`
- `BdCtlRequest`: `id`, `method`, `params?`
- `BdCtlResponse`: `id`, `ok`, `result?`, `error?`

## 2. Acceptance Scenarios

### Scenario A: API Semaphore, Rate Limits, and Epic Budget Caps
Given a global API semaphore with capacity `N`, per-provider token buckets, and an epic budget cap.
When concurrent workers request slots for disjoint epics.
Then the pool limits active calls to `N` and throttles excess provider bursts.
When an epic meets or exceeds `maxCostUsd` or `maxEpicRetries`.
Then the tracker marks the epic `pausedHumanNeeded: true` and blocks new dispatches until `resumeEpic` runs.

### Scenario B: Git Worktree Isolation and Path-Lock Enforcement
Given an active Bead with `allowedFiles` and role `red`, `green`, `review`, or `expansion`.
When the sidecar creates `.worktrees/<bead-id>` and runs `enforceAllowedFiles`.
Then the sidecar keeps changes inside the role write policy and reverts out-of-scope or forbidden modifications.
When two concurrent Beads request overlapping `allowedFiles`.
Then `PathLockRegistry` rejects the second lock with the conflicting Bead ID.
When `setTestsReadOnly` locks `tests/**` during `type:green`.
Then files under `tests/**` become read-only until cleanup restores write permissions.

### Scenario C: Per-Bead Deterministic State Machine and Role Gates
Given a Bead moving through `BLOCKED -> READY -> CLAIMED_WORKTREE -> RUNNING_WORKER -> DETERMINISTIC_GATE -> COLD_REVIEW_GATE -> MERGE_AND_CLOSE`.
When `role` is `red`.
Then the gate passes only if `exitCode !== 0` and output has no syntax, import, or TypeScript compile errors.
When `role` is `green`.
Then the gate passes only if `exitCode === 0` and no `tests/**` violation occurred.
When `role` is `expansion`.
Then `validateExpansionDag` rejects invalid IDs, overlapping sibling `allowedFiles`, or leaves with more than 3 source files.
When `role` is `review`.
Then `parseReviewVerdict` requires strict JSON with `PASS` or `REJECT` and defects.
When a worker exceeds `maxRetries` or hits 2 review rejections.
Then the state transitions to `NEEDS_ESCALATION`.
When `disputeBead` runs.
Then the state transitions to `DISPUTED` with the recorded reason.

### Scenario D: OpenCode Adapter and Cross-Family Router
Given `WorkerRouter` with default role profiles.
When `validateCrossFamilyRoster` checks the profiles.
Then `red`, `green`, and `review` each use a distinct `modelFamily`.
When `OpenCodeCliAgentAdapter` spawns a worker.
Then it runs `opencode run --standalone --agent <agentProfile> --format json` inside the worktree directory and supports PID cancellation.

### Scenario E: Local Socket IPC, Serialized Mutation Queue, and bd-ctl
Given `SidecarIpcServer` listening on the platform socket (`\\.\pipe\beads-sidecar` on Windows, `/tmp/beads-sidecar.sock` on POSIX).
When `bd-ctl` sends `status`, `context`, `plan-apply`, `takeover`, `pause`, `resume`, `dispute`, or `complete`.
Then `SerializedMutationQueue` runs each mutation sequentially in FIFO order and returns a JSON-RPC response.
