import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BeadStateMachine } from '../../sidecars/beads-gatekeeper/bead-state-machine.js';
import {
  applyExpansionToStateMachine,
  planRecursiveExpansion,
  preScanWorkspaceFiles,
} from '../../sidecars/beads-gatekeeper/jit-expander.js';

test('preScanWorkspaceFiles lists matching files and extracts exported TypeScript symbols', async () => {
  const repoDir = mkdtempSync(join(tmpdir(), 'bv-prescan-'));
  try {
    mkdirSync(join(repoDir, 'src', 'core'), { recursive: true });
    writeFileSync(
      join(repoDir, 'src', 'core', 'math.ts'),
      [
        'export interface Vector2 { x: number; y: number; }',
        'export type Scalar = number;',
        'export const ZERO = 0;',
        'export async function computeNorm(v: Vector2) { return Math.hypot(v.x, v.y); }',
        'export class Matrix2 {}',
      ].join('\n'),
      'utf8'
    );

    const scanned = await preScanWorkspaceFiles(repoDir, ['src/**']);
    assert.equal(scanned.length, 1);
    assert.equal(scanned[0]?.filePath, 'src/core/math.ts');
    assert.deepEqual(scanned[0]?.exports, [
      'Vector2',
      'Scalar',
      'ZERO',
      'computeNorm',
      'Matrix2',
    ]);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('planRecursiveExpansion splits >3 src files into branches and <=3 src files into TDD triads', () => {
  const plan = planRecursiveExpansion({
    epicId: 'bv-e1',
    nodes: [
      {
        id: 'bv-big',
        title: 'Large subsystem',
        role: 'green',
        epicId: 'bv-e1',
        allowedFiles: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'],
        isBranch: true,
      },
      {
        id: 'bv-leaf',
        title: 'Small parser',
        role: 'green',
        epicId: 'bv-e1',
        allowedFiles: ['src/parser.ts', 'tests/unit/parser.test.ts'],
        verifyCmd: 'npm run test:unit',
      },
    ],
  });

  assert.equal(plan.branches.length, 1);
  assert.equal(plan.branches[0]?.id, 'bv-big-expand');
  assert.equal(plan.branches[0]?.role, 'expansion');

  assert.equal(plan.triads.length, 1);
  const triad = plan.triads[0];
  assert.equal(triad.red.id, 'bv-leaf-red');
  assert.equal(triad.red.role, 'red');
  assert.deepEqual(triad.red.allowedFiles, ['tests/unit/parser.test.ts']);

  assert.equal(triad.green.id, 'bv-leaf-green');
  assert.equal(triad.green.role, 'green');
  assert.deepEqual(triad.green.allowedFiles, ['src/parser.ts']);
  assert.deepEqual(triad.green.dependsOn, ['bv-leaf-red']);

  assert.equal(triad.review.id, 'bv-leaf-review');
  assert.equal(triad.review.role, 'review');
  assert.deepEqual(triad.review.allowedFiles, []);
  assert.deepEqual(triad.review.dependsOn, ['bv-leaf-green']);

  const sm = new BeadStateMachine();
  const registered = applyExpansionToStateMachine(sm, plan);
  assert.equal(registered.length, 4);
  assert.equal(sm.getBead('bv-leaf-red')?.role, 'red');
  assert.equal(sm.getBead('bv-leaf-green')?.role, 'green');
  assert.equal(sm.getBead('bv-leaf-review')?.role, 'review');
});
