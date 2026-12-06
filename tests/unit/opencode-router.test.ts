import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ChildProcess, spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  AgyCliAgentAdapter,
  DesktopAgentAdapter,
  HybridAgentManager,
} from '../../sidecars/beads-gatekeeper/agent-manager.js';
import { OpenCodeCliAgentAdapter } from '../../sidecars/beads-gatekeeper/opencode-adapter.js';
import {
  DEFAULT_WORKER_ROSTER,
  validateCrossFamilyRoster,
  WorkerRouter,
} from '../../sidecars/beads-gatekeeper/worker-router.js';

function createFakeChild(pid: number) {
  const proc = new EventEmitter() as ChildProcess & {
    killedSignals: string[];
    stdout: PassThrough;
    stderr: PassThrough;
    stdin: PassThrough;
  };
  Object.defineProperty(proc, 'pid', { value: pid });
  proc.killedSignals = [];
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.stdin = new PassThrough();
  proc.kill = ((signal?: NodeJS.Signals | number) => {
    proc.killedSignals.push(String(signal ?? 'SIGTERM'));
    return true;
  }) as ChildProcess['kill'];
  return proc;
}

test('OpenCodeCliAgentAdapter spawns opencode run with agentProfile and parses JSON exit outcomes', async () => {
  const calls: Array<{ cmd: string; args: string[]; cwd?: string }> = [];
  const adapter = new OpenCodeCliAgentAdapter({
    opencodeExecutable: 'opencode',
    spawnFn: ((cmd: string, args: readonly string[], opts: { cwd?: string }) => {
      calls.push({ cmd, args: [...args], cwd: opts.cwd });
      const child = createFakeChild(7101);
      setImmediate(() => {
        child.stdout.write(`${JSON.stringify({ type: 'result', status: 'idle' })}\n`);
        child.emit('exit', 0);
      });
      return child;
    }) as unknown as typeof spawn,
  });

  const handle = adapter.spawn({
    workspacePath: '/repo',
    worktreePath: '/repo/.worktrees/bv-oc-1',
    beadId: 'bv-oc-1',
    agentProfile: 'implementer',
    prompt: 'Implement module X',
  });

  assert.equal(handle.pid, 7101);
  const result = await handle.done;
  assert.equal(result.status, 'idle');
  assert.equal(calls[0]?.cmd, 'opencode');
  assert.equal(calls[0]?.cwd, '/repo/.worktrees/bv-oc-1');
  assert.equal(calls[0]?.args.includes('--standalone'), true);
  assert.equal(calls[0]?.args.includes('implementer'), true);
});

test('OpenCodeCliAgentAdapter detects 429 quota_exhausted and supports PID cancellation', async () => {
  const quotaAdapter = new OpenCodeCliAgentAdapter({
    spawnFn: (() => {
      const child = createFakeChild(7102);
      setImmediate(() => {
        child.stderr.write('HTTP 429 rate_limit_exceeded');
        child.emit('exit', 1);
      });
      return child;
    }) as unknown as typeof spawn,
  });
  const quotaOutcome = await quotaAdapter.spawn({
    workspacePath: '/repo',
    beadId: 'bv-oc-2',
    prompt: 'Write tests',
  }).done;
  assert.equal(quotaOutcome.status, 'quota_exhausted');

  let activeChild: ReturnType<typeof createFakeChild> | undefined;
  const cancelAdapter = new OpenCodeCliAgentAdapter({
    spawnFn: (() => {
      activeChild = createFakeChild(7103);
      return activeChild;
    }) as unknown as typeof spawn,
  });
  const handle = cancelAdapter.spawn({
    workspacePath: '/repo',
    beadId: 'bv-oc-3',
    prompt: 'Long run',
  });
  assert.equal(cancelAdapter.cancel(7103), true);
  activeChild?.emit('exit', null);
  const cancelOutcome = await handle.done;
  assert.equal(cancelOutcome.status, 'stopped');
});

test('WorkerRouter enforces cross-family separation across red, green, and review', () => {
  const router = new WorkerRouter();
  assert.equal(router.getProfile('red').runtime, 'opencode');
  assert.equal(router.getProfile('red').agentProfile, 'test-author');
  assert.equal(router.getProfile('green').agentProfile, 'implementer');
  assert.equal(router.getProfile('green').modelFamily, 'deepseek');
  assert.equal(router.getProfile('review').runtime, 'agy');
  assert.equal(router.getProfile('review').agentProfile, 'hydrogen-reviewer');
  assert.equal(router.getProfile('review').modelFamily, 'gemini-hydrogen');
  assert.equal(router.getProfile('architect').runtime, 'desktop');

  assert.doesNotThrow(() => validateCrossFamilyRoster(DEFAULT_WORKER_ROSTER));

  assert.throws(
    () =>
      validateCrossFamilyRoster({
        ...DEFAULT_WORKER_ROSTER,
        green: {
          ...DEFAULT_WORKER_ROSTER.green,
          modelFamily: DEFAULT_WORKER_ROSTER.red.modelFamily,
        },
      }),
    /cross-family/i
  );

  assert.throws(
    () =>
      validateCrossFamilyRoster({
        ...DEFAULT_WORKER_ROSTER,
        review: {
          ...DEFAULT_WORKER_ROSTER.review,
          modelFamily: DEFAULT_WORKER_ROSTER.green.modelFamily,
        },
      }),
    /cross-family/i
  );
});

test('HybridAgentManager dispatches opencode workers, cancels cleanly, and hydrates dead PIDs as stopped', async () => {
  let activeChild: ReturnType<typeof createFakeChild> | undefined;
  const opencodeAdapter = new OpenCodeCliAgentAdapter({
    spawnFn: (() => {
      activeChild = createFakeChild(8201);
      return activeChild;
    }) as unknown as typeof spawn,
  });

  const manager = new HybridAgentManager({
    desktopAdapter: new DesktopAgentAdapter({ lsAddress: '' }),
    agyAdapter: new AgyCliAgentAdapter(),
    opencodeAdapter,
    isPidAlive: () => false,
  });

  const record = await manager.spawnAgent({
    workspacePath: '/repo',
    worktreePath: '/repo/.worktrees/bv-oc-4',
    beadId: 'bv-oc-4',
    runtime: 'opencode',
    agentProfile: 'implementer',
    prompt: 'Implement feature',
    maxConcurrentWorkers: 2,
  });
  assert.equal(record.runtime, 'opencode');
  assert.equal(record.pid, 8201);

  setImmediate(() => activeChild?.emit('exit', null));
  const cancelled = await manager.cancelAgent(record.id);
  assert.equal(cancelled.status, 'stopped');

  manager.hydrateAgents([
    {
      id: 'agent-old-oc',
      runtime: 'opencode',
      beadId: 'bv-oc-old',
      workspacePath: '/repo',
      status: 'running',
      pid: 99999,
      startedAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ]);
  const hydrated = manager.getAgents().find((a) => a.id === 'agent-old-oc');
  assert.equal(hydrated?.status, 'stopped');
});

test('OpenCodeCliAgentAdapter supports ACP transport with DeepSeek model selection', async () => {
  const calls: Array<{ cmd: string; args: string[]; cwd?: string }> = [];
  const sentMethods: string[] = [];
  const adapter = new OpenCodeCliAgentAdapter({
    opencodeExecutable: 'opencode',
    spawnFn: ((cmd: string, args: readonly string[], opts: { cwd?: string }) => {
      calls.push({ cmd, args: [...args], cwd: opts.cwd });
      const child = createFakeChild(7401);
      let buffer = '';
      child.stdin.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line) as { id: number; method: string };
          sentMethods.push(msg.method);
          if (msg.method === 'initialize') {
            child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } })}\n`);
          } else if (msg.method === 'session/new') {
            child.stdout.write(
              `${JSON.stringify({
                jsonrpc: '2.0',
                id: msg.id,
                result: {
                  sessionId: 'acp-ts-1',
                  configOptions: [
                    { id: 'model', options: [{ value: 'opencode-go/deepseek-v4.1-flash' }] },
                    { id: 'mode', options: [{ value: 'worker' }] },
                  ],
                },
              })}\n`
            );
          } else if (msg.method === 'session/set_config_option') {
            child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} })}\n`);
          } else if (msg.method === 'session/prompt') {
            child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } })}\n`);
            setImmediate(() => child.emit('exit', 0));
          }
        }
      });
      return child;
    }) as unknown as typeof spawn,
  });

  const handle = adapter.spawn({
    workspacePath: '/repo',
    worktreePath: '/repo/.worktrees/bv-acp-1',
    beadId: 'bv-acp-1',
    transport: 'acp',
    modelId: 'opencode-go/deepseek-v4.1-flash',
    prompt: 'Implement ACP worker',
  });

  const result = await handle.done;
  assert.equal(result.status, 'idle');
  assert.deepEqual(calls[0]?.args, ['acp']);
  assert.deepEqual(sentMethods, [
    'initialize',
    'session/new',
    'session/set_config_option',
    'session/set_config_option',
    'session/prompt',
  ]);
});
