import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  hasAllowedFilesOverlap,
  matchesPathPattern,
  normalizeRepoPath,
  PathLockRegistry,
  WorktreeManager,
} from '../../sidecars/beads-gatekeeper/worktree-manager.js';

test('normalizeRepoPath, matchesPathPattern, and hasAllowedFilesOverlap handle globs and separators', () => {
  assert.equal(normalizeRepoPath('.\\src\\core\\dag.ts'), 'src/core/dag.ts');
  assert.equal(matchesPathPattern('src\\core\\dag.ts', 'src/**'), true);
  assert.equal(matchesPathPattern('tests/unit/dag.test.ts', 'src/**'), false);
  assert.equal(matchesPathPattern('src/core/dag.ts', 'src/core/*.ts'), true);

  assert.equal(hasAllowedFilesOverlap(['src/a.ts'], ['src/b.ts']), false);
  assert.equal(hasAllowedFilesOverlap(['src/auth/**'], ['src/ui/**']), false);
  assert.equal(hasAllowedFilesOverlap(['src/auth/**'], ['src/auth/login.ts']), true);
  assert.equal(hasAllowedFilesOverlap(['src/**'], ['src/core/*.ts']), true);
});

test('PathLockRegistry acquires disjoint locks and rejects overlapping locks', () => {
  const locks = new PathLockRegistry();
  locks.acquire('bv-1', ['src/a.ts', 'tests/a.test.ts']);
  locks.acquire('bv-2', ['src/b.ts']);

  assert.throws(
    () => locks.acquire('bv-3', ['src/a.ts']),
    /bv-1/
  );
  assert.equal(locks.getLocks().length, 2);

  locks.release('bv-1');
  locks.acquire('bv-3', ['src/a.ts']);
  assert.equal(locks.getLocks().length, 2);
});

test('WorktreeManager rejects invalid bead IDs and enforces role write locks in a real git repo', async () => {
  const repoDir = mkdtempSync(join(tmpdir(), 'bv-wt-test-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 'synthetic@example.com'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'Synthetic Tester'], { cwd: repoDir });

    mkdirSync(join(repoDir, 'src'), { recursive: true });
    mkdirSync(join(repoDir, 'tests'), { recursive: true });
    writeFileSync(join(repoDir, 'src', 'app.ts'), 'export const value = 1;\n', 'utf8');
    writeFileSync(join(repoDir, 'tests', 'app.test.ts'), 'export const testOk = true;\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: repoDir });

    const manager = new WorktreeManager();
    await assert.rejects(
      () => manager.createWorktree(repoDir, '--bad-id'),
      /invalid bead id/i
    );

    const wt = await manager.createWorktree(repoDir, 'bv-wt-1');
    assert.equal(existsSync(wt.worktreePath), true);
    assert.equal(wt.branchName, 'bead/bv-wt-1');

    // Role red: keeps tests/app.test.ts and reverts src/app.ts.
    writeFileSync(join(wt.worktreePath, 'src', 'app.ts'), 'export const value = 999;\n', 'utf8');
    writeFileSync(join(wt.worktreePath, 'tests', 'app.test.ts'), 'export const testOk = false;\n', 'utf8');
    const redResult = await manager.enforceAllowedFiles(wt.worktreePath, 'red', ['tests/**']);
    assert.deepEqual(redResult.keptFiles, ['tests/app.test.ts']);
    assert.deepEqual(redResult.revertedFiles, ['src/app.ts']);
    assert.equal(redResult.hadViolations, true);
    assert.equal(readFileSync(join(wt.worktreePath, 'src', 'app.ts'), 'utf8'), 'export const value = 1;\n');

    // Role green: setTestsReadOnly locks tests/** and enforceAllowedFiles reverts untracked out-of-scope files.
    await manager.setTestsReadOnly(wt.worktreePath, true);
    const mode = statSync(join(wt.worktreePath, 'tests', 'app.test.ts')).mode & 0o222;
    assert.equal(mode, 0);
    await manager.setTestsReadOnly(wt.worktreePath, false);

    writeFileSync(join(wt.worktreePath, 'src', 'app.ts'), 'export const value = 2;\n', 'utf8');
    writeFileSync(join(wt.worktreePath, 'src', 'extra.ts'), 'export const extra = 1;\n', 'utf8');
    const greenResult = await manager.enforceAllowedFiles(wt.worktreePath, 'green', ['src/app.ts']);
    assert.deepEqual(greenResult.keptFiles, ['src/app.ts']);
    assert.equal(greenResult.revertedFiles.includes('src/extra.ts'), true);
    assert.equal(existsSync(join(wt.worktreePath, 'src', 'extra.ts')), false);

    // Role review: reverts all modifications.
    const reviewResult = await manager.enforceAllowedFiles(wt.worktreePath, 'review', ['src/**']);
    assert.equal(reviewResult.keptFiles.length, 0);
    assert.equal(reviewResult.hadViolations, true);

    // Commit a valid change and merge + cleanup worktree.
    writeFileSync(join(wt.worktreePath, 'src', 'app.ts'), 'export const value = 42;\n', 'utf8');
    execFileSync('git', ['add', 'src/app.ts'], { cwd: wt.worktreePath });
    execFileSync('git', ['commit', '-m', 'Update app value'], { cwd: wt.worktreePath });

    await manager.mergeAndCleanupWorktree(repoDir, 'bv-wt-1');
    assert.equal(existsSync(wt.worktreePath), false);
    assert.equal(readFileSync(join(repoDir, 'src', 'app.ts'), 'utf8'), 'export const value = 42;\n');
  } finally {
    try {
      const manager = new WorktreeManager();
      await manager.setTestsReadOnly(join(repoDir, '.worktrees', 'bv-wt-1'), false);
    } catch {
      // Ignore cleanup errors when worktree is already removed.
    }
    rmSync(repoDir, { recursive: true, force: true });
  }
});
