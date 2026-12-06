import assert from 'node:assert/strict';
import test from 'node:test';
import { BeadStateMachine } from '../../sidecars/beads-gatekeeper/bead-state-machine.js';
import { GitHubPrPoller } from '../../sidecars/beads-gatekeeper/pr-poller.js';

function createAwaitingCiSm(beadId: string, prNumber: number, maxRetries = 2): BeadStateMachine {
  const sm = new BeadStateMachine();
  sm.registerBead({
    beadId,
    epicId: 'bv-e1',
    role: 'green',
    allowedFiles: ['src/core/dag.ts'],
    maxRetries,
    maxReviewRejects: 2,
  });
  sm.transition(beadId, 'READY');
  sm.transition(beadId, 'CLAIMED_WORKTREE');
  sm.transition(beadId, 'RUNNING_WORKER');
  sm.transition(beadId, 'DETERMINISTIC_GATE');
  sm.transition(beadId, 'COLD_REVIEW_GATE');
  sm.transition(beadId, 'AWAITING_CI', { prNumber });
  return sm;
}

test('GitHubPrPoller respects pollIntervalMs and transitions passing PRs to MERGE_AND_CLOSE', async () => {
  let nowMs = 100_000;
  const ghCalls: string[][] = [];
  const sm = createAwaitingCiSm('bv-pr-1', 42);

  const poller = new GitHubPrPoller({
    pollIntervalMs: 45_000,
    nowFn: () => nowMs,
    runGh: async (args) => {
      ghCalls.push(args);
      return JSON.stringify({
        state: 'OPEN',
        mergeable: 'MERGEABLE',
        reviewDecision: 'APPROVED',
        statusCheckRollup: [
          { name: 'ci', conclusion: 'SUCCESS', status: 'COMPLETED' },
          { name: 'playwright-ui', conclusion: 'SUCCESS', status: 'COMPLETED' },
        ],
      });
    },
  });

  const first = await poller.pollOnce(sm, '/repo');
  assert.equal(first.length, 1);
  assert.equal(first[0]?.outcome, 'passed');
  assert.equal(sm.getBead('bv-pr-1')?.state, 'MERGE_AND_CLOSE');
  assert.equal(ghCalls.length, 1);

  // Calling again before pollIntervalMs elapses skips gh invocation.
  nowMs += 10_000;
  const skipped = await poller.pollOnce(sm, '/repo');
  assert.equal(skipped.length, 0);
  assert.equal(ghCalls.length, 1);
});

test('GitHubPrPoller fetches failed run logs, transitions to RUNNING_WORKER, and deduplicates per run ID', async () => {
  let nowMs = 100_000;
  const logFetches: string[] = [];
  const sm = createAwaitingCiSm('bv-pr-2', 55, 3);

  const poller = new GitHubPrPoller({
    pollIntervalMs: 45_000,
    nowFn: () => nowMs,
    runGh: async (args) => {
      if (args[0] === 'pr' && args[1] === 'view') {
        return JSON.stringify({
          state: 'OPEN',
          mergeable: 'MERGEABLE',
          reviewDecision: 'REVIEW_REQUIRED',
          statusCheckRollup: [
            {
              name: 'ci',
              conclusion: 'FAILURE',
              status: 'COMPLETED',
              detailsUrl: 'https://github.com/org/repo/actions/runs/987654321/job/1',
            },
          ],
        });
      }
      if (args[0] === 'run' && args[1] === 'view') {
        logFetches.push(args[2] ?? '');
        return 'FAIL: AssertionError in tests/unit/dag.test.ts';
      }
      return '';
    },
  });

  const res1 = await poller.pollOnce(sm, '/repo');
  assert.equal(res1[0]?.outcome, 'failed');
  assert.equal(res1[0]?.failedRunId, '987654321');
  assert.equal(sm.getBead('bv-pr-2')?.state, 'RUNNING_WORKER');
  assert.equal(sm.getBead('bv-pr-2')?.retryCount, 1);
  assert.match(sm.getBead('bv-pr-2')?.lastStderr ?? '', /AssertionError/);
  assert.deepEqual(logFetches, ['987654321']);

  // Move back to AWAITING_CI and verify same runId is deduplicated.
  sm.transition('bv-pr-2', 'DETERMINISTIC_GATE');
  sm.transition('bv-pr-2', 'COLD_REVIEW_GATE');
  sm.transition('bv-pr-2', 'AWAITING_CI', { prNumber: 55 });

  nowMs += 50_000;
  const res2 = await poller.pollOnce(sm, '/repo');
  assert.equal(res2.length, 0);
  assert.deepEqual(logFetches, ['987654321']);
});

test('GitHubPrPoller leaves pending PRs in AWAITING_CI without waking workers', async () => {
  const sm = createAwaitingCiSm('bv-pr-3', 77);
  const poller = new GitHubPrPoller({
    runGh: async () =>
      JSON.stringify({
        state: 'OPEN',
        mergeable: 'MERGEABLE',
        reviewDecision: '',
        statusCheckRollup: [{ name: 'ci', status: 'IN_PROGRESS', conclusion: '' }],
      }),
  });

  const res = await poller.pollOnce(sm, '/repo');
  assert.equal(res[0]?.outcome, 'pending');
  assert.equal(sm.getBead('bv-pr-3')?.state, 'AWAITING_CI');
});
