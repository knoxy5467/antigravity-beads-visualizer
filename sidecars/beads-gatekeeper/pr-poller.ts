// @scry.entry
// id: sidecars.pr-poller~2002aea7
// kind: code
// summary: >-
//   Poll GitHub pull requests and CI runs without LLM tokens, attaching failed logs and advancing passing Beads.
//   Also: pr-poller, gh-pr-view, ci-checks, awaiting-ci, zero-token, sidecar
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "github", "ci"]
// rationale: >-
//   Watches GitHub Actions checks in deterministic code so zero LLM tokens burn while waiting for CI.
// applies: polling pull request checks, fetching failed run logs, advancing awaiting_ci beads
// seeded_questions:
//   - "How does GitHubPrPoller poll AWAITING_CI beads and attach failed CI logs?"
//   - "sidecars/beads-gatekeeper/pr-poller.ts GitHubPrPoller"
// extras:
//   code_hash: 671e7cee959fcfc6
// @scry.entry.end

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { BeadStateMachine } from './bead-state-machine.js';

const execFileAsync = promisify(execFile);
const DEFAULT_POLL_INTERVAL_MS = 45_000;
const MAX_FAILURE_LOG_CHARS = 4000;
const FAIL_CONCLUSIONS = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT']);
const PASS_CONCLUSIONS = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

export type GhRunner = (args: string[], cwd: string) => Promise<string>;

export interface GitHubPrPollerOptions {
  pollIntervalMs?: number;
  nowFn?: () => number;
  runGh?: GhRunner;
}

export interface PrPollResult {
  beadId: string;
  prNumber: number;
  outcome: 'passed' | 'failed' | 'pending';
  failedRunId?: string;
}

interface StatusCheckItem {
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string;
  detailsUrl?: string;
}

interface GhPrViewPayload {
  state?: string;
  mergeable?: string;
  reviewDecision?: string;
  statusCheckRollup?: StatusCheckItem[];
}

async function defaultRunGh(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync('gh', args, {
    cwd,
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
  });
  return stdout;
}

function extractRunId(detailsUrl?: string): string | undefined {
  if (!detailsUrl) {
    return undefined;
  }
  const match = detailsUrl.match(/\/actions\/runs\/(\d+)/);
  return match?.[1];
}

/**
 * Poll GitHub PR checks for AWAITING_CI Beads and route failures or merges without LLM tokens.
 */
export class GitHubPrPoller {
  readonly #pollIntervalMs: number;
  readonly #nowFn: () => number;
  readonly #runGh: GhRunner;
  readonly #lastPolledByBead = new Map<string, number>();
  readonly #processedFailedRuns = new Set<string>();

  constructor(options: GitHubPrPollerOptions = {}) {
    this.#pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.#nowFn = options.nowFn ?? Date.now;
    this.#runGh = options.runGh ?? defaultRunGh;
  }

  /**
   * Poll all AWAITING_CI Beads whose poll interval has elapsed.
   */
  async pollOnce(stateMachine: BeadStateMachine, cwd: string): Promise<PrPollResult[]> {
    const now = this.#nowFn();
    const awaiting = stateMachine
      .getBeads()
      .filter((b) => b.state === 'AWAITING_CI' && typeof b.prNumber === 'number');

    const results: PrPollResult[] = [];

    for (const bead of awaiting) {
      const prNumber = bead.prNumber as number;
      const lastPolled = this.#lastPolledByBead.get(bead.beadId);
      if (lastPolled !== undefined && now - lastPolled < this.#pollIntervalMs) {
        continue;
      }
      this.#lastPolledByBead.set(bead.beadId, now);

      let parsed: GhPrViewPayload;
      try {
        const raw = await this.#runGh(
          ['pr', 'view', String(prNumber), '--json', 'statusCheckRollup,reviewDecision,state,mergeable'],
          cwd
        );
        parsed = JSON.parse(raw) as GhPrViewPayload;
      } catch {
        continue;
      }

      const checks = Array.isArray(parsed.statusCheckRollup) ? parsed.statusCheckRollup : [];
      const failingCheck = checks.find((c) =>
        FAIL_CONCLUSIONS.has(String(c.conclusion ?? '').toUpperCase())
      );

      if (failingCheck) {
        const runId = extractRunId(failingCheck.detailsUrl);
        if (runId && this.#processedFailedRuns.has(`${bead.beadId}:${runId}`)) {
          continue;
        }
        if (runId) {
          this.#processedFailedRuns.add(`${bead.beadId}:${runId}`);
        }
        let logText = `CI check ${failingCheck.name || failingCheck.context || 'unknown'} failed.`;
        if (runId) {
          try {
            const failedLogs = await this.#runGh(['run', 'view', runId, '--log-failed'], cwd);
            if (failedLogs.trim()) {
              logText = failedLogs.trim().slice(-MAX_FAILURE_LOG_CHARS);
            }
          } catch {
            // Keep summary failure message if log fetch fails.
          }
        }
        stateMachine.recordCiFailure(bead.beadId, logText);
        results.push({ beadId: bead.beadId, prNumber, outcome: 'failed', failedRunId: runId });
        continue;
      }

      const allPassed =
        checks.length > 0 &&
        checks.every((c) => PASS_CONCLUSIONS.has(String(c.conclusion ?? '').toUpperCase())) &&
        parsed.reviewDecision !== 'CHANGES_REQUESTED';

      if (allPassed) {
        stateMachine.transition(bead.beadId, 'MERGE_AND_CLOSE');
        results.push({ beadId: bead.beadId, prNumber, outcome: 'passed' });
        continue;
      }

      results.push({ beadId: bead.beadId, prNumber, outcome: 'pending' });
    }

    return results;
  }
}
