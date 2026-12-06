import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BeadStateMachine,
  evaluateDeterministicGate,
  parseReviewVerdict,
  validateExpansionDag,
} from '../../sidecars/beads-gatekeeper/bead-state-machine.js';

test('BeadStateMachine enforces valid transitions and happy path to MERGE_AND_CLOSE', () => {
  const sm = new BeadStateMachine({ now: () => '2026-12-01T00:00:00Z' });
  const created = sm.registerBead({
    beadId: 'bv-t1',
    epicId: 'bv-e1',
    role: 'green',
    allowedFiles: ['src/core/dag.ts'],
    maxRetries: 3,
    maxReviewRejects: 2,
  });
  assert.equal(created.state, 'BLOCKED');

  assert.throws(() => sm.transition('bv-t1', 'MERGE_AND_CLOSE'), /invalid transition/i);

  sm.transition('bv-t1', 'READY');
  sm.transition('bv-t1', 'CLAIMED_WORKTREE', {
    worktreePath: '/repo/.worktrees/bv-t1',
    branchName: 'bead/bv-t1',
  });
  sm.transition('bv-t1', 'RUNNING_WORKER');
  sm.transition('bv-t1', 'DETERMINISTIC_GATE');
  sm.transition('bv-t1', 'COLD_REVIEW_GATE');
  const closed = sm.transition('bv-t1', 'MERGE_AND_CLOSE');
  assert.equal(closed.state, 'MERGE_AND_CLOSE');
});

test('evaluateDeterministicGate enforces red collect-and-fail and green exit-0 rules', () => {
  const redPass = evaluateDeterministicGate({
    role: 'red',
    exitCode: 1,
    stdout: '1 failing test',
    stderr: 'AssertionError: expected 2 to equal 1',
    revertedFiles: [],
  });
  assert.equal(redPass.passed, true);

  const redZeroExit = evaluateDeterministicGate({
    role: 'red',
    exitCode: 0,
    stdout: 'all tests passed',
    stderr: '',
    revertedFiles: [],
  });
  assert.equal(redZeroExit.passed, false);

  const redSyntaxErr = evaluateDeterministicGate({
    role: 'red',
    exitCode: 2,
    stdout: '',
    stderr: 'SyntaxError: Unexpected token',
    revertedFiles: [],
  });
  assert.equal(redSyntaxErr.passed, false);

  const greenPass = evaluateDeterministicGate({
    role: 'green',
    exitCode: 0,
    stdout: 'ok',
    stderr: '',
    revertedFiles: [],
  });
  assert.equal(greenPass.passed, true);

  const greenTouchedTests = evaluateDeterministicGate({
    role: 'green',
    exitCode: 0,
    stdout: 'ok',
    stderr: '',
    revertedFiles: ['tests/unit/dag.test.ts'],
  });
  assert.equal(greenTouchedTests.passed, false);
});

test('validateExpansionDag rejects invalid IDs, overlapping siblings, and >3 src files on leaves', () => {
  const valid = validateExpansionDag({
    epicId: 'bv-e1',
    nodes: [
      {
        id: 'bv-leaf-1',
        title: 'Add module A',
        role: 'green',
        epicId: 'bv-e1',
        allowedFiles: ['src/a.ts', 'src/b.ts'],
      },
      {
        id: 'bv-leaf-2',
        title: 'Add module C',
        role: 'green',
        epicId: 'bv-e1',
        allowedFiles: ['src/c.ts'],
      },
    ],
  });
  assert.equal(valid.valid, true);

  const invalidOverlap = validateExpansionDag({
    epicId: 'bv-e1',
    nodes: [
      {
        id: 'bv-leaf-1',
        title: 'Edit auth',
        role: 'green',
        epicId: 'bv-e1',
        allowedFiles: ['src/auth/**'],
      },
      {
        id: 'bv-leaf-2',
        title: 'Edit login',
        role: 'green',
        epicId: 'bv-e1',
        allowedFiles: ['src/auth/login.ts'],
      },
    ],
  });
  assert.equal(invalidOverlap.valid, false);
  assert.match(invalidOverlap.errors.join(' '), /overlap/i);

  const tooManySrc = validateExpansionDag({
    epicId: 'bv-e1',
    nodes: [
      {
        id: 'bv-leaf-big',
        title: 'Big leaf',
        role: 'green',
        epicId: 'bv-e1',
        allowedFiles: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'],
      },
    ],
  });
  assert.equal(tooManySrc.valid, false);
  assert.match(tooManySrc.errors.join(' '), /3/);
});

test('parseReviewVerdict parses strict JSON and rejects malformed output', () => {
  const pass = parseReviewVerdict('{"verdict":"PASS","defects":[]}');
  assert.equal(pass.verdict, 'PASS');
  assert.equal(pass.defects.length, 0);

  const reject = parseReviewVerdict(
    '{"verdict":"REJECT","defects":[{"file":"src/a.ts","line":12,"message":"Missing guard"}]}'
  );
  assert.equal(reject.verdict, 'REJECT');
  assert.equal(reject.defects[0]?.line, 12);

  assert.throws(() => parseReviewVerdict('not json at all'), /json/i);
});

test('BeadStateMachine handles retry escalation, review reject escalation, dispute, takeover, and hydration', () => {
  const sm = new BeadStateMachine();
  sm.registerBead({
    beadId: 'bv-r1',
    epicId: 'bv-e1',
    role: 'green',
    allowedFiles: ['src/a.ts'],
    maxRetries: 2,
    maxReviewRejects: 2,
  });
  sm.transition('bv-r1', 'READY');
  sm.transition('bv-r1', 'CLAIMED_WORKTREE');
  sm.transition('bv-r1', 'RUNNING_WORKER');
  sm.transition('bv-r1', 'DETERMINISTIC_GATE');

  const firstFail = sm.recordGateResult('bv-r1', {
    passed: false,
    reason: 'exit 1',
    stderr: 'TypeError: boom',
  });
  assert.equal(firstFail.state, 'RUNNING_WORKER');
  assert.equal(firstFail.retryCount, 1);
  assert.equal(firstFail.lastStderr, 'TypeError: boom');

  sm.transition('bv-r1', 'DETERMINISTIC_GATE');
  const secondFail = sm.recordGateResult('bv-r1', {
    passed: false,
    reason: 'exit 1',
    stderr: 'Still failing',
  });
  assert.equal(secondFail.state, 'NEEDS_ESCALATION');
  assert.equal(secondFail.retryCount, 2);

  // Review rejection escalation
  sm.registerBead({
    beadId: 'bv-rev1',
    epicId: 'bv-e1',
    role: 'green',
    allowedFiles: ['src/b.ts'],
    maxRetries: 3,
    maxReviewRejects: 2,
  });
  sm.transition('bv-rev1', 'READY');
  sm.transition('bv-rev1', 'CLAIMED_WORKTREE');
  sm.transition('bv-rev1', 'RUNNING_WORKER');
  sm.transition('bv-rev1', 'DETERMINISTIC_GATE');
  sm.recordGateResult('bv-rev1', { passed: true });

  const rev1 = sm.recordReviewVerdict('bv-rev1', {
    verdict: 'REJECT',
    defects: [{ file: 'src/b.ts', line: 5, message: 'Bad check' }],
  });
  assert.equal(rev1.state, 'RUNNING_WORKER');
  assert.equal(rev1.reviewRejects, 1);

  sm.transition('bv-rev1', 'DETERMINISTIC_GATE');
  sm.recordGateResult('bv-rev1', { passed: true });
  const rev2 = sm.recordReviewVerdict('bv-rev1', {
    verdict: 'REJECT',
    defects: [{ file: 'src/b.ts', line: 8, message: 'Still bad' }],
  });
  assert.equal(rev2.state, 'NEEDS_ESCALATION');
  assert.equal(rev2.reviewRejects, 2);

  const disputed = sm.disputeBead('bv-rev1', 'Broken test assertion');
  assert.equal(disputed.state, 'DISPUTED');
  assert.equal(disputed.disputeReason, 'Broken test assertion');

  const takenOver = sm.takeoverBead('bv-rev1');
  assert.equal(takenOver.state, 'PAUSED_HUMAN_NEEDED');

  const paused = sm.pauseEpic('bv-e1');
  assert.equal(paused.length >= 1, true);
  const resumed = sm.resumeEpic('bv-e1');
  assert.equal(resumed.some((b) => b.beadId === 'bv-rev1' && b.state === 'READY'), true);

  const snapshot = sm.getBeads();
  const rehydrated = new BeadStateMachine();
  rehydrated.hydrate(snapshot);
  assert.equal(rehydrated.getBead('bv-rev1')?.state, 'READY');
});
