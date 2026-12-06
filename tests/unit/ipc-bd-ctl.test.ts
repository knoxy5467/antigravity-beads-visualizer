import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BeadStateMachine } from '../../sidecars/beads-gatekeeper/bead-state-machine.js';
import { parseBdCtlArgs, runBdCtlCli } from '../../sidecars/beads-gatekeeper/bd-ctl.js';
import { EpicBudgetTracker } from '../../sidecars/beads-gatekeeper/concurrency-pool.js';
import {
  sendIpcRequest,
  SerializedMutationQueue,
  SidecarIpcServer,
} from '../../sidecars/beads-gatekeeper/ipc-server.js';
import { PathLockRegistry } from '../../sidecars/beads-gatekeeper/worktree-manager.js';

function createTempSocketPath(): string {
  const id = crypto.randomUUID().slice(0, 8);
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\beads-sidecar-test-${id}`;
  }
  return join(tmpdir(), `beads-sidecar-test-${id}.sock`);
}

test('SerializedMutationQueue executes async mutations strictly sequentially and isolates errors', async () => {
  const queue = new SerializedMutationQueue();
  const trace: string[] = [];

  const p1 = queue.enqueue(async () => {
    trace.push('start-1');
    await new Promise((r) => setTimeout(r, 25));
    trace.push('end-1');
    return 1;
  });
  const p2 = queue.enqueue(async () => {
    trace.push('start-2');
    throw new Error('boom');
  });
  const p3 = queue.enqueue(async () => {
    trace.push('start-3');
    return 3;
  });

  assert.equal(await p1, 1);
  await assert.rejects(p2, /boom/);
  assert.equal(await p3, 3);
  assert.deepEqual(trace, ['start-1', 'end-1', 'start-2', 'start-3']);
});

test('SidecarIpcServer handles status, plan_apply, context, dispute, takeover, pause, resume, complete, and errors', async () => {
  const socketPath = createTempSocketPath();
  const stateMachine = new BeadStateMachine();
  const budgetTracker = new EpicBudgetTracker();
  const pathLocks = new PathLockRegistry();
  const server = new SidecarIpcServer({
    socketPath,
    stateMachine,
    budgetTracker,
    pathLocks,
  });

  await server.start();
  try {
    const planRes = await sendIpcRequest(socketPath, {
      id: 'req-1',
      method: 'plan_apply',
      params: {
        epicId: 'bv-e1',
        nodes: [
          {
            id: 'bv-t1',
            title: 'Implement core parser',
            role: 'green',
            epicId: 'bv-e1',
            allowedFiles: ['src/parser.ts'],
          },
        ],
      },
    });
    assert.equal(planRes.ok, true);

    const statusRes = await sendIpcRequest(socketPath, { id: 'req-2', method: 'status' });
    assert.equal(statusRes.ok, true);
    const statusData = statusRes.result as { beads: Array<{ beadId: string }> };
    assert.equal(statusData.beads.length, 1);

    const ctxRes = await sendIpcRequest(socketPath, {
      id: 'req-3',
      method: 'context',
      params: { beadId: 'bv-t1' },
    });
    assert.equal(ctxRes.ok, true);

    const disputeRes = await sendIpcRequest(socketPath, {
      id: 'req-4',
      method: 'dispute',
      params: { beadId: 'bv-t1', reason: 'Flawed test fixture' },
    });
    assert.equal(disputeRes.ok, true);
    assert.equal(stateMachine.getBead('bv-t1')?.state, 'DISPUTED');

    const pauseRes = await sendIpcRequest(socketPath, {
      id: 'req-5',
      method: 'pause',
      params: { epicId: 'bv-e1' },
    });
    assert.equal(pauseRes.ok, true);
    assert.equal(budgetTracker.getEpicState('bv-e1').pausedHumanNeeded, true);

    const resumeRes = await sendIpcRequest(socketPath, {
      id: 'req-6',
      method: 'resume',
      params: { epicId: 'bv-e1' },
    });
    assert.equal(resumeRes.ok, true);
    assert.equal(budgetTracker.getEpicState('bv-e1').pausedHumanNeeded, false);

    const takeoverRes = await sendIpcRequest(socketPath, {
      id: 'req-7',
      method: 'takeover',
      params: { beadId: 'bv-t1' },
    });
    assert.equal(takeoverRes.ok, true);
    assert.equal(stateMachine.getBead('bv-t1')?.state, 'PAUSED_HUMAN_NEEDED');

    const completeRes = await sendIpcRequest(socketPath, {
      id: 'req-8',
      method: 'complete',
      params: { beadId: 'bv-t1' },
    });
    assert.equal(completeRes.ok, true);
    assert.equal(stateMachine.getBead('bv-t1')?.state, 'MERGE_AND_CLOSE');

    const unknownRes = await sendIpcRequest(socketPath, {
      id: 'req-err',
      method: 'unknown_cmd' as 'status',
    });
    assert.equal(unknownRes.ok, false);
    assert.match(unknownRes.error ?? '', /unknown/i);
  } finally {
    await server.stop();
  }
});

test('parseBdCtlArgs and runBdCtlCli execute commands over the IPC socket', async () => {
  const socketPath = createTempSocketPath();
  const tempDir = mkdtempSync(join(tmpdir(), 'bv-bdctl-'));
  const dagFile = join(tempDir, 'dag.json');
  writeFileSync(
    dagFile,
    JSON.stringify({
      epicId: 'bv-e2',
      nodes: [
        {
          id: 'bv-t2',
          title: 'Write unit test',
          role: 'red',
          epicId: 'bv-e2',
          allowedFiles: ['tests/unit/sample.test.ts'],
        },
      ],
    }),
    'utf8'
  );

  const server = new SidecarIpcServer({
    socketPath,
    stateMachine: new BeadStateMachine(),
    budgetTracker: new EpicBudgetTracker(),
    pathLocks: new PathLockRegistry(),
  });
  await server.start();

  try {
    const parsed = parseBdCtlArgs(['--socket', socketPath, 'plan-apply', dagFile]);
    assert.equal(parsed.socketPath, socketPath);
    assert.equal(parsed.method, 'plan_apply');

    const applyOut = await runBdCtlCli(['--socket', socketPath, 'plan-apply', dagFile]);
    assert.equal(applyOut.ok, true);

    const statusOut = await runBdCtlCli(['--socket', socketPath, 'status']);
    assert.equal(statusOut.ok, true);
    const data = statusOut.result as { beads: Array<{ beadId: string }> };
    assert.equal(data.beads[0]?.beadId, 'bv-t2');
  } finally {
    await server.stop();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
