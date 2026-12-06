import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { GatekeeperEngine } from '../../sidecars/beads-gatekeeper/gatekeeper.js';
import { GateWatchCoordinator } from '../../sidecars/beads-gatekeeper/gate-watcher.js';
import { SidecarStateStore } from '../../sidecars/beads-gatekeeper/state-store.js';
import type { DoltHealthState, OptInWorkspaceConfig } from '../../sidecars/beads-gatekeeper/types.js';

test('SidecarStateStore reads default snapshot, persists state atomically, and drains commands', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bv-store-'));
  try {
    const store = new SidecarStateStore(dataDir);
    const empty = await store.readState();
    assert.deepEqual(empty.doltStates, []);
    assert.deepEqual(empty.gateStates, []);
    assert.deepEqual(empty.agents, []);

    await store.writeState({
      updatedAt: '2026-11-27T00:00:00Z',
      daemonPid: 1234,
      doltStates: [],
      gateStates: [],
      agents: [],
    });
    const loaded = await store.readState();
    assert.equal(loaded.daemonPid, 1234);

    await store.appendCommand({
      type: 'resolve_gate',
      workspacePath: '/synthetic/repo',
      gateId: 'bv-gate-1',
      reason: 'Approved',
      requestedAt: '2026-11-27T00:00:01Z',
    });
    const firstDrain = await store.drainCommands();
    assert.equal(firstDrain.length, 1);
    assert.equal(firstDrain[0]?.type, 'resolve_gate');

    const secondDrain = await store.drainCommands();
    assert.equal(secondDrain.length, 0);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('GatekeeperEngine skips disabled or unhealthy workspaces and deduplicates waiter notifications', async () => {
  const wsConfig: OptInWorkspaceConfig = {
    workspacePath: '/synthetic/repo-a',
    autoStartDolt: true,
    autoCheckGates: true,
    pollIntervalMs: 10000,
    maxConcurrentWorkers: 2,
  };
  const disabledConfig: OptInWorkspaceConfig = {
    workspacePath: '/synthetic/repo-b',
    autoStartDolt: false,
    autoCheckGates: false,
    pollIntervalMs: 10000,
    maxConcurrentWorkers: 1,
  };

  const calls: string[] = [];
  const notifications: Array<{ waiter: string; gateId: string; status: string }> = [];

  const engine = new GatekeeperEngine({
    now: () => '2026-11-27T00:00:00Z',
    runBd: async (args, cwd) => {
      const cmd = args.join(' ');
      calls.push(`${cwd}:${cmd}`);
      if (cmd.startsWith('gate discover')) {
        return JSON.stringify([{ gate_id: 'bv-gate-ci' }]);
      }
      if (cmd.startsWith('gate check')) {
        return JSON.stringify({
          resolved: [{ id: 'bv-gate-ci', waiters: ['conv-101'] }],
          escalated: [{ id: 'bv-gate-fail', waiters: ['conv-202'], reason: 'CI failed' }],
        });
      }
      if (cmd.startsWith('mol ready')) {
        return JSON.stringify([{ id: 'bv-mol-1' }]);
      }
      if (cmd.startsWith('reclaim')) {
        return JSON.stringify([]);
      }
      if (cmd.startsWith('gate resolve')) {
        return JSON.stringify({ closed: true });
      }
      return '[]';
    },
    notifyWaiter: async (waiter, gateId, status) => {
      notifications.push({ waiter, gateId, status });
    },
  });

  const conflictHealth: DoltHealthState = {
    workspacePath: '/synthetic/repo-a',
    port: 3307,
    database: 'bv',
    status: 'port_conflict',
  };
  const skippedConflict = await engine.runCycleForWorkspace(wsConfig, conflictHealth);
  assert.equal(calls.length, 0);
  assert.match(skippedConflict.lastError || '', /port_conflict/i);

  const healthyDolt: DoltHealthState = {
    workspacePath: '/synthetic/repo-a',
    port: 3307,
    database: 'bv',
    status: 'running',
  };
  const state1 = await engine.runCycleForWorkspace(wsConfig, healthyDolt);
  assert.equal(state1.discoveredCount, 1);
  assert.deepEqual(state1.resolvedGates, ['bv-gate-ci']);
  assert.deepEqual(state1.escalatedGates, ['bv-gate-fail']);
  assert.deepEqual(state1.readyMolecules, ['bv-mol-1']);
  assert.equal(notifications.length, 2);

  // Second tick with identical results must not re-notify the same waiters
  await engine.runCycleForWorkspace(wsConfig, healthyDolt);
  assert.equal(notifications.length, 2);

  // Disabled autoCheckGates skips bd calls
  const disabledCallsBefore = calls.length;
  await engine.runCycleForWorkspace(disabledConfig, {
    workspacePath: '/synthetic/repo-b',
    port: 3308,
    database: 'bv',
    status: 'running',
  });
  assert.equal(calls.length, disabledCallsBefore);

  await engine.resolveHumanGate('/synthetic/repo-a', 'bv-gate-human', 'Approved by user');
  assert.ok(calls.some((c) => c.includes('gate resolve bv-gate-human --reason Approved by user --json')));
  await assert.rejects(() => engine.resolveHumanGate('/synthetic/repo-a', 'add', 'Bad ID'));
});

test('SidecarStateStore persists extended restart fields and drains hook-events.jsonl', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bv-hook-store-'));
  try {
    const store = new SidecarStateStore(dataDir);
    await store.writeState({
      updatedAt: '2026-11-27T01:00:00Z',
      daemonPid: 4321,
      restartedAt: '2026-11-27T01:00:00Z',
      doltStates: [],
      gateStates: [],
      agents: [],
      monitoredGates: [
        {
          workspacePath: '/synthetic/repo-a',
          gateId: 'bv-gate-open-1',
          status: 'monitoring',
          waiters: ['conv-1'],
          lastCheckedAt: '2026-11-27T00:59:00Z',
        },
      ],
      hookEvents: [
        {
          id: 'hk-1',
          hookName: 'pre-push',
          workspacePath: '/synthetic/repo-a',
          status: 'started',
          timestamp: '2026-11-27T00:58:00Z',
        },
      ],
      notifiedKeys: ['/synthetic/repo-a:resolved:bv-gate-ci:conv-101'],
      workflowRuns: [],
    });

    const loaded = await store.readState();
    assert.equal(loaded.restartedAt, '2026-11-27T01:00:00Z');
    assert.equal(loaded.monitoredGates?.length, 1);
    assert.equal(loaded.hookEvents?.length, 1);
    assert.deepEqual(loaded.notifiedKeys, ['/synthetic/repo-a:resolved:bv-gate-ci:conv-101']);

    await store.appendHookEvent({
      id: 'hk-2',
      hookName: 'stop-gate',
      workspacePath: '/synthetic/repo-a',
      gateId: 'bv-gate-open-1',
      status: 'failed',
      exitCode: 1,
      detail: 'Missing six-key notes.',
      timestamp: '2026-11-27T01:00:05Z',
    });

    const drained = await store.drainHookEvents();
    assert.equal(drained.length, 1);
    assert.equal(drained[0]?.id, 'hk-2');

    const drainedAgain = await store.drainHookEvents();
    assert.equal(drainedAgain.length, 0);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('GatekeeperEngine hydrates monitored gates after restart, checks bd gate list, and times out stalled hooks', async () => {
  const wsConfig: OptInWorkspaceConfig = {
    workspacePath: '/synthetic/repo-a',
    autoStartDolt: true,
    autoCheckGates: true,
    pollIntervalMs: 10000,
    maxConcurrentWorkers: 2,
  };
  const healthyDolt: DoltHealthState = {
    workspacePath: '/synthetic/repo-a',
    port: 3307,
    database: 'bv',
    status: 'running',
  };

  const notifications: Array<{ waiter: string; gateId: string; status: string }> = [];
  const calls: string[] = [];

  const engine = new GatekeeperEngine({
    hookTimeoutMs: 30_000,
    now: () => '2026-11-27T02:00:00Z',
    runBd: async (args) => {
      const cmd = args.join(' ');
      calls.push(cmd);
      if (cmd.startsWith('gate list')) {
        return JSON.stringify([
          { id: 'bv-gate-open-1', title: 'Wait for CI', await_type: 'gh:run', status: 'open', waiters: ['conv-1'] },
        ]);
      }
      if (cmd.startsWith('gate check')) {
        return JSON.stringify({
          resolved: [{ id: 'bv-gate-ci', waiters: ['conv-101'] }],
          escalated: [],
        });
      }
      return '[]';
    },
    notifyWaiter: async (waiter, gateId, status) => {
      notifications.push({ waiter, gateId, status });
    },
  });

  engine.hydrate({
    monitoredGates: [
      {
        workspacePath: '/synthetic/repo-a',
        gateId: 'bv-gate-open-1',
        status: 'monitoring',
        waiters: ['conv-1'],
        lastCheckedAt: '2026-11-27T01:50:00Z',
      },
    ],
    hookEvents: [
      {
        id: 'hk-stalled',
        hookName: 'pre-push',
        workspacePath: '/synthetic/repo-a',
        gateId: 'bv-gate-open-1',
        status: 'started',
        timestamp: '2026-11-27T01:58:00Z',
      },
    ],
    notifiedKeys: [
      `${
        process.platform === 'win32' ? resolve('/synthetic/repo-a').toLowerCase() : resolve('/synthetic/repo-a')
      }:resolved:bv-gate-ci:conv-101`,
    ],
  });

  const timedOutEvents = engine.ingestHookEvents([], Date.parse('2026-11-27T02:00:00Z'));
  assert.equal(timedOutEvents.find((e) => e.id === 'hk-stalled')?.status, 'timed_out');

  const state = await engine.runCycleForWorkspace(wsConfig, healthyDolt);
  assert.ok(calls.some((c) => c.startsWith('gate list')));
  assert.equal(state.monitoredGates?.length, 1);
  assert.equal(state.monitoredGates?.[0]?.gateId, 'bv-gate-open-1');
  assert.equal(state.monitoredGates?.[0]?.rehydrated, true);
  assert.equal(state.failedHooks?.length, 1);
  assert.equal(state.failedHooks?.[0]?.status, 'timed_out');
  assert.equal(notifications.length, 0);
});

test('GateWatchCoordinator runs continuous watch ticks, triggers callbacks, and supports pause/checkNow', async () => {
  const triggered: Array<{ gateId: string; status: string }> = [];
  let checkCount = 0;
  const engine = new GatekeeperEngine({
    runBd: async (args) => {
      if (args[0] === 'gate' && args[1] === 'discover') {
        return JSON.stringify([{ id: 'bv-gate-ci' }]);
      }
      if (args[0] === 'gate' && args[1] === 'list') {
        return JSON.stringify([
          {
            id: 'bv-gate-ci',
            title: 'Gate: CI',
            await_type: 'gh:run',
            await_id: 'run-42',
            waiters: ['conv-1'],
          },
        ]);
      }
      if (args[0] === 'gate' && args[1] === 'check') {
        checkCount += 1;
        return JSON.stringify({
          resolved: checkCount >= 2 ? [{ id: 'bv-gate-ci', waiters: ['conv-1'] }] : [],
          escalated: [],
        });
      }
      return '[]';
    },
    onGateTriggered: async (event) => {
      triggered.push({ gateId: event.gateId, status: event.status });
    },
  });

  const watcher = new GateWatchCoordinator({ gatekeeper: engine });
  const firstState = await watcher.checkNow('/synthetic/repo-watch', 15000);
  assert.equal(firstState.watchActive, false);
  assert.equal(firstState.pollIntervalMs, 15000);
  assert.equal(firstState.monitoredGates?.[0]?.awaitId, 'run-42');

  const startedState = await watcher.start('/synthetic/repo-watch', 15000);
  assert.equal(startedState.watchActive, true);
  assert.ok(startedState.nextCheckAt);
  assert.equal(watcher.isWatching('/synthetic/repo-watch'), true);
  assert.ok(triggered.some((item) => item.gateId === 'bv-gate-ci' && item.status === 'resolved'));

  watcher.stop('/synthetic/repo-watch');
  assert.equal(watcher.isWatching('/synthetic/repo-watch'), false);
  watcher.stopAll();
});

test('GatekeeperEngine.createGate runs bd gate create and validates inputs', async () => {
  const calls: string[] = [];
  const engine = new GatekeeperEngine({
    runBd: async (args) => {
      calls.push(args.join(' '));
      return JSON.stringify({ id: 'bv-gate-new-1' });
    },
  });

  const created = await engine.createGate('/synthetic/repo-a', {
    gateType: 'timer',
    blocksId: 'bv-task-inspector',
    title: 'Gate: Wait 30m',
    timeout: '30m',
    reason: 'Wait before release.',
  });

  assert.equal(created.id, 'bv-gate-new-1');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^gate create --blocks bv-task-inspector --type=timer/);
  assert.match(calls[0], /--timeout 30m/);
  assert.match(calls[0], /--title Gate: Wait 30m/);
  assert.match(calls[0], /--reason Wait before release\./);

  await assert.rejects(() =>
    engine.createGate('/synthetic/repo-a', {
      gateType: 'human',
      blocksId: '--bad-id',
    })
  );
});
