import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { GateScriptRunner } from '../../sidecars/beads-gatekeeper/gate-script-runner.js';

test('GateScriptRunner probe mode resolves on expectedExitCodes, escalates on failExitCodes, and stays monitoring otherwise', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bv-gate-probe-'));
  try {
    const runner = new GateScriptRunner({ dataDir });

    const passRes = await runner.runProbe({
      gateId: 'bv-gate-pass',
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dataDir,
      expectedExitCodes: [0],
      failExitCodes: [2],
    });
    assert.equal(passRes.status, 'resolved');
    assert.equal(passRes.exitCode, 0);

    const failRes = await runner.runProbe({
      gateId: 'bv-gate-fail',
      command: process.execPath,
      args: ['-e', 'process.exit(2)'],
      cwd: dataDir,
      expectedExitCodes: [0],
      failExitCodes: [2],
    });
    assert.equal(failRes.status, 'escalated');
    assert.equal(failRes.exitCode, 2);

    const waitRes = await runner.runProbe({
      gateId: 'bv-gate-wait',
      command: process.execPath,
      args: ['-e', 'process.exit(75)'],
      cwd: dataDir,
      expectedExitCodes: [0],
      failExitCodes: [2],
    });
    assert.equal(waitRes.status, 'monitoring');
    assert.equal(waitRes.exitCode, 75);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('GateScriptRunner detached mode writes atomic status and reconciles offline exit, live PID reattach, and restartPolicy', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'bv-gate-detach-'));
  try {
    const runsDir = join(dataDir, 'gate-runs');
    mkdirSync(runsDir, { recursive: true });

    // 1. Offline exit recorded in gate-runs/<runId>.json -> resolve immediately on reconcile without re-running.
    writeFileSync(
      join(runsDir, 'run-offline-ok.json'),
      JSON.stringify({
        runId: 'run-offline-ok',
        gateId: 'bv-gate-1',
        pid: 90001,
        status: 'exited',
        exitCode: 0,
        expectedExitCodes: [0],
        failExitCodes: [1],
        restartPolicy: 'rerun',
        attempt: 1,
        command: process.execPath,
        args: ['-e', 'process.exit(0)'],
        cwd: dataDir,
        startedAt: '2026-12-02T00:00:00Z',
        completedAt: '2026-12-02T00:01:00Z',
      }),
      'utf8'
    );

    // 2. Running PID still alive -> reattach without spawning duplicate.
    writeFileSync(
      join(runsDir, 'run-live.json'),
      JSON.stringify({
        runId: 'run-live',
        gateId: 'bv-gate-2',
        pid: 90002,
        status: 'running',
        expectedExitCodes: [0],
        failExitCodes: [1],
        restartPolicy: 'rerun',
        attempt: 1,
        command: process.execPath,
        args: ['-e', 'process.exit(0)'],
        cwd: dataDir,
        startedAt: '2026-12-02T00:00:00Z',
      }),
      'utf8'
    );

    // 3. Dead PID with restartPolicy: 'fail' -> escalate.
    writeFileSync(
      join(runsDir, 'run-dead-fail.json'),
      JSON.stringify({
        runId: 'run-dead-fail',
        gateId: 'bv-gate-3',
        pid: 90003,
        status: 'running',
        expectedExitCodes: [0],
        failExitCodes: [1],
        restartPolicy: 'fail',
        attempt: 1,
        command: process.execPath,
        args: ['-e', 'process.exit(0)'],
        cwd: dataDir,
        startedAt: '2026-12-02T00:00:00Z',
      }),
      'utf8'
    );

    // 4. Dead PID with restartPolicy: 'rerun' -> increment attempt and relaunch.
    let relaunchedCount = 0;
    const runner = new GateScriptRunner({
      dataDir,
      isPidAlive: (pid) => pid === 90002,
      spawnDetached: () => {
        relaunchedCount += 1;
        return 99111;
      },
    });

    writeFileSync(
      join(runsDir, 'run-dead-rerun.json'),
      JSON.stringify({
        runId: 'run-dead-rerun',
        gateId: 'bv-gate-4',
        pid: 90004,
        status: 'running',
        expectedExitCodes: [0],
        failExitCodes: [1],
        restartPolicy: 'rerun',
        attempt: 1,
        command: process.execPath,
        args: ['-e', 'process.exit(0)'],
        cwd: dataDir,
        startedAt: '2026-12-02T00:00:00Z',
      }),
      'utf8'
    );

    await runner.hydrate();
    const reconciled = await runner.reconcile();

    const byId = new Map(reconciled.map((r) => [r.runId, r]));
    assert.equal(byId.get('run-offline-ok')?.status, 'resolved');
    assert.equal(byId.get('run-live')?.reattached, true);
    assert.equal(byId.get('run-live')?.status, 'running');
    assert.equal(byId.get('run-dead-fail')?.status, 'escalated');
    assert.equal(byId.get('run-dead-rerun')?.attempt, 2);
    assert.equal(byId.get('run-dead-rerun')?.pid, 99111);
    assert.equal(relaunchedCount, 1);

    // Real detached launch writes status file and completes cleanly.
    const realRunner = new GateScriptRunner({ dataDir });
    const launched = await realRunner.startDetached({
      gateId: 'bv-gate-real',
      command: process.execPath,
      args: ['-e', 'process.exit(0)'],
      cwd: dataDir,
      expectedExitCodes: [0],
      failExitCodes: [1],
      restartPolicy: 'rerun',
    });
    assert.equal(launched.gateId, 'bv-gate-real');
    assert.equal(typeof launched.pid, 'number');

    let settled = false;
    for (let i = 0; i < 30; i += 1) {
      const list = await realRunner.reconcile();
      const found = list.find((item) => item.runId === launched.runId);
      if (found?.status === 'resolved') {
        settled = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(settled, true);
  } finally {
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {
      // Ignore Windows temp handle cleanup race after detached process exit.
    }
  }
});
