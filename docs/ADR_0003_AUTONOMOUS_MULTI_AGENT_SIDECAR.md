<!-- @scry.entry
id: docs.adr-0003-autonomous-sidecar~20954215
kind: design
summary: >-
  Architecture Decision Record for the Antigravity-hosted autonomous multi-agent sidecar, OpenCode attachment, and cross-family TDD pipeline. Also: adr-0003, beads-sidecar, bd-ctl, opencode, worktree, state-machine, semaphore
status: active
weight: 0.95
tags: ["topic:architecture", "architecture", "scope:docs", "docs", "adr", "sidecar", "beads", "opencode"]
rationale: >-
  Evolves beads-gatekeeper into a deterministic control plane that separates design, expansion, testing, implementation, and review across model families.
applies: designing autonomous sidecar subsystems, routing cross-family workers, attaching external OpenCode clients
seeded_questions:
  - "How does the Antigravity-hosted sidecar coordinate OpenCode workers, worktrees, and cross-family TDD gates?"
  - "docs/ADR_0003_AUTONOMOUS_MULTI_AGENT_SIDECAR.md"
@scry.entry.end -->

# ADR-0003: Antigravity-Hosted Autonomous Multi-Agent Sidecar Control Plane

## 1. Context

The `beads-gatekeeper` sidecar already supervises `dolt sql-server`, checks Beads gates, and starts Antigravity Desktop or `agy` workers.
An autonomous multi-agent pipeline needs deterministic control over worker concurrency, Git worktree isolation, path locks, cross-family model routing, and external client attachment without extra LLM polling tokens.

## 2. Decisions

### 2.1 In-Place Sidecar Evolution Under Antigravity Lifecycle
We evolve `sidecars/beads-gatekeeper/` in place into the unified `beads-sidecar` control plane.
Antigravity (`agy`) manages the daemon through `sidecar.json` with `restart_policy: "on-failure"` and scoped `agent_permissions` (zero wildcards).
The sidecar keeps existing Dolt supervision, gate checks, and `state.json` snapshots for the MCP App UI.

### 2.2 Shared Local IPC Bridge and Serialized Mutation Queue
The sidecar exposes a local newline-delimited JSON-RPC socket (`\\.\pipe\beads-sidecar` on Windows, `/tmp/beads-sidecar.sock` on POSIX).
A `SerializedMutationQueue` processes all incoming state mutations in strict FIFO order so workers and external clients never race on `.beads/` or worktree state.
Both Antigravity and external OpenCode clients invoke the shared `bd-ctl` CLI (`status`, `context`, `plan-apply`, `takeover`, `pause`, `resume`, `dispute`, `complete`) over this socket.

### 2.3 Cross-Family Pluggable Worker Adapters
The sidecar routes each Bead role through pluggable adapters (`desktop`, `agy`, and `opencode run --standalone --agent <role>`):
1. `type:architect` and `type:meta` run in Antigravity (`desktop` or `agy`) on Gemini 4 Carbon or Neon.
2. `type:expansion` runs via `opencode run --agent expander` (GLM-5.3-Flash or Gemini 3.8 Flash) and emits a JSON DAG.
3. `type:red` runs via `opencode run --agent test-author` (Claude Haiku 4.5 or Gemini 3.8 Flash) with write access to `tests/**` only.
4. `type:green` runs via `opencode run --agent implementer` (DeepSeek-V4.1-Flash) with write access to `src/**` only and `tests/**` read-only.
5. `type:review` runs via `opencode run --agent reviewer` (Qwen3-Coder-Next) in read-only mode and emits a strict JSON verdict.

### 2.4 Per-Bead State Machine, Worktree Isolation, and Path Enforcement
Every Bead follows a deterministic state machine (`BLOCKED` through `MERGE_AND_CLOSE`, `NEEDS_ESCALATION`, `PAUSED_HUMAN_NEEDED`, and `DISPUTED`).
Each active Bead receives an isolated Git worktree at `.worktrees/<bead-id>`.
Before any verification command runs, the sidecar checks `git diff --name-only` and reverts any file outside the Bead `allowed_files` contract.
During `type:green`, `tests/**` stays read-only. If an implementer finds a broken test, it calls `bd-ctl dispute <bead-id> "<reason>"` to pause the Bead and alert Antigravity.

### 2.5 API Concurrency, Rate Limits, and Epic Budget Caps
The sidecar enforces a global `AsyncSemaphore`, per-provider `TokenBucketRateLimiter` instances, and per-epic cost and retry caps (`EpicBudgetTracker`).
When an epic reaches its cost or retry limit, the sidecar flips it to `paused:human-needed` and waits for human resumption.

## 3. Phased Delivery Roadmap

1. **Phase 1 (Current):** Core types, API concurrency pool, rate limiters, epic budget caps, Git worktree and path-lock manager, per-bead state machine and role gates, OpenCode CLI adapter, cross-family router, serialized mutation queue, local socket IPC server, and `bd-ctl` CLI.
2. **Phase 2:** Just-in-time recursive Sub-Epic expansion, Scry contract brief builder, and `type:meta` drift sync barriers.
3. **Phase 3:** Zero-token `gh pr view` CI poller and autonomous workflow controls in the Beads Visualizer UI.
