import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiConcurrencyPool,
  AsyncSemaphore,
  EpicBudgetTracker,
  TokenBucketRateLimiter,
} from '../../sidecars/beads-gatekeeper/concurrency-pool.js';

test('AsyncSemaphore enforces maxConcurrent, queues FIFO, and releases cleanly', async () => {
  assert.throws(() => new AsyncSemaphore(0), /capacity/i);

  const sem = new AsyncSemaphore(2);
  const order: string[] = [];
  let active = 0;
  let maxObserved = 0;

  const runTask = async (label: string, holdMs: number) => {
    const release = await sem.acquire();
    order.push(`start:${label}`);
    active += 1;
    maxObserved = Math.max(maxObserved, active);
    try {
      await new Promise((resolve) => setTimeout(resolve, holdMs));
      order.push(`end:${label}`);
    } finally {
      active -= 1;
      release();
    }
  };

  await Promise.all([
    runTask('A', 30),
    runTask('B', 30),
    runTask('C', 10),
    runTask('D', 10),
  ]);

  assert.equal(maxObserved, 2);
  assert.equal(order.indexOf('start:C') < order.indexOf('start:D'), true);
});

test('TokenBucketRateLimiter throttles depleted bursts and refills over time', async () => {
  let now = 1000;
  const slept: number[] = [];
  const bucket = new TokenBucketRateLimiter(
    { provider: 'deepseek', capacity: 2, refillPerSecond: 2 },
    {
      nowFn: () => now,
      sleepFn: async (ms: number) => {
        slept.push(ms);
        now += ms;
      },
    }
  );

  await bucket.consume(1);
  await bucket.consume(1);
  assert.equal(slept.length, 0);

  await bucket.consume(1);
  assert.equal(slept.length, 1);
  assert.equal(slept[0], 500);
});

test('EpicBudgetTracker trips pausedHumanNeeded on cost or retry caps and resumes cleanly', () => {
  const tracker = new EpicBudgetTracker({
    defaultMaxCostUsd: 2.0,
    defaultMaxEpicRetries: 3,
  });

  tracker.configureEpic({ epicId: 'bv-e1', maxCostUsd: 1.5, maxEpicRetries: 2 });
  tracker.recordUsage('bv-e1', 0.75, 1);
  assert.equal(tracker.getEpicState('bv-e1').pausedHumanNeeded, false);
  tracker.assertWithinBudget('bv-e1');

  tracker.recordUsage('bv-e1', 0.8, 0);
  const afterCost = tracker.getEpicState('bv-e1');
  assert.equal(afterCost.pausedHumanNeeded, true);
  assert.match(afterCost.pauseReason ?? '', /cost/i);
  assert.throws(() => tracker.assertWithinBudget('bv-e1'), /paused:human-needed/i);

  tracker.resumeEpic('bv-e1', { maxCostUsd: 3.0 });
  assert.equal(tracker.getEpicState('bv-e1').pausedHumanNeeded, false);
  tracker.assertWithinBudget('bv-e1');

  tracker.recordUsage('bv-e1', 0.1, 1);
  const afterRetries = tracker.getEpicState('bv-e1');
  assert.equal(afterRetries.pausedHumanNeeded, true);
  assert.match(afterRetries.pauseReason ?? '', /retr/i);
});

test('ApiConcurrencyPool coordinates semaphore, provider bucket, and epic budget', async () => {
  let now = 0;
  const budget = new EpicBudgetTracker({ defaultMaxCostUsd: 5, defaultMaxEpicRetries: 4 });
  const pool = new ApiConcurrencyPool({
    maxConcurrent: 2,
    providerLimits: [{ provider: 'glm', capacity: 2, refillPerSecond: 10 }],
    budgetTracker: budget,
    nowFn: () => now,
    sleepFn: async (ms) => {
      now += ms;
    },
  });

  const lease1 = await pool.acquire('glm', 'bv-epic-1');
  const lease2 = await pool.acquire('glm', 'bv-epic-1');
  assert.equal(pool.getActiveCount(), 2);

  lease1();
  lease2();
  assert.equal(pool.getActiveCount(), 0);

  budget.recordUsage('bv-epic-1', 5, 0);
  await assert.rejects(() => pool.acquire('glm', 'bv-epic-1'), /paused:human-needed/i);
});
