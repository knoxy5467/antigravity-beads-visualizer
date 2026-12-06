# Autonomous Sidecar and `bd-ctl`

The `beads-gatekeeper` sidecar daemon supervises local Beads state, Dolt servers, isolated `.worktrees/<id>` sandboxes, gate scripts, and worker runtimes (`desktop`, `agy`, `opencode`).

## Sidecar State Machine

Each Bead moves through deterministic states enforced by `BeadStateMachine`:

- `BLOCKED` -> `READY` -> `CLAIMED_WORKTREE` -> `RUNNING_WORKER`
- `DETERMINISTIC_GATE` -> `COLD_REVIEW_GATE` -> `AWAITING_CI` -> `MERGE_AND_CLOSE`
- `NEEDS_ESCALATION` (on retry or review cap overflow) or `PAUSED_HUMAN_NEEDED` (on epic budget cap or operator pause)

## Gate Script Runner and Restart Recovery

The sidecar runs gate scripts as detached processes and writes per-run metadata (`pid`, `expectedExitCodes`, `failExitCodes`, `statusFile`) to `state.json`.
When the sidecar restarts (`restart_policy: "on-failure"`), `GateScriptRunner.reconcile()` checks the atomic status file and live process ID:

- If the script exited while the sidecar was offline, it resolves or escalates from the recorded exit code.
- If the process still runs, it reattaches without spawning a duplicate process.

## `bd-ctl` Local IPC CLI

Both Antigravity and external OpenCode clients connect to the sidecar over a local socket (`\\.\pipe\beads-sidecar` on Windows or `/tmp/beads-sidecar.sock` on POSIX):

```bash
node dist/plugin/bin/bd-ctl.mjs status
node dist/plugin/bin/bd-ctl.mjs context <bead-id>
node dist/plugin/bin/bd-ctl.mjs plan-apply <dag.json>
node dist/plugin/bin/bd-ctl.mjs takeover <bead-id>
node dist/plugin/bin/bd-ctl.mjs pause <epic-id>
node dist/plugin/bin/bd-ctl.mjs resume <epic-id>
node dist/plugin/bin/bd-ctl.mjs dispute <bead-id> "Reason"

<!-- @scry.entry
id: wiki.autonomous-sidecar~2d7410fe
kind: design
summary: >-
  Design of the beads-gatekeeper sidecar state machine, gate runner, and bd-ctl IPC CLI.
  Also: sidecar, beads-gatekeeper, bd-ctl, state-machine, gate-runner, ipc
status: active
weight: 0.7
tags: ["topic:workflow", "workflow", "scope:wiki", "wiki", "sidecar", "bd-ctl"]
rationale: >-
  Records the deterministic sidecar states and IPC commands that operators and agents rely on.
applies: operating beads-gatekeeper, using bd-ctl, debugging sidecar recovery
seeded_questions:
  - "How does the beads-gatekeeper sidecar state machine work?"
  - "wiki/Autonomous-Sidecar-and-bd-ctl.md"
@scry.entry.end -->
```
