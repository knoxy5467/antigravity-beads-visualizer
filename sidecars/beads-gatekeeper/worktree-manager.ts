// @scry.entry
// id: sidecars.worktree-manager~61b5aa03
// kind: code
// summary: >-
//   Isolate Bead workers in Git worktrees, enforce allowed_files path locks, and revert out-of-scope edits.
//   Also: worktree, path-lock, git-diff, revert, read-only-tests, sidecar
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "git", "worktree"]
// rationale: >-
//   Enforces strict file-scope boundaries and disjoint parallel edits across concurrent worker worktrees.
// applies: creating bead worktrees, checking path-lock overlaps, reverting out-of-scope edits
// seeded_questions:
//   - "How does WorktreeManager enforce allowed_files and lock tests/** during type:green?"
//   - "sidecars/beads-gatekeeper/worktree-manager.ts WorktreeManager"
// extras:
//   code_hash: 988f6ea0484515fa
// @scry.entry.end

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { isValidBeadId } from '../../src/standalone/server.js';
import type { BeadRoleType } from './types.js';

const execFileAsync = promisify(execFile);

export type GitRunner = (args: string[], cwd: string) => Promise<string>;

export interface WorktreeInfo {
  beadId: string;
  worktreePath: string;
  branchName: string;
}

export interface EnforcePathResult {
  keptFiles: string[];
  revertedFiles: string[];
  hadViolations: boolean;
}

async function defaultRunGit(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
  });
  return stdout;
}

/**
 * Normalize a repository-relative path to POSIX slashes without leading dot-slash.
 */
export function normalizeRepoPath(filePath: string): string {
  return filePath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

function globToRegExp(pattern: string): RegExp {
  const normalized = normalizeRepoPath(pattern);
  let regex = '^';
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 3;
          continue;
        }
        regex += '.*';
        i += 2;
        continue;
      }
      regex += '[^/]*';
      i += 1;
      continue;
    }
    if (ch === '?') {
      regex += '[^/]';
      i += 1;
      continue;
    }
    if (/[.+^${}()|[\]\\]/.test(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
    i += 1;
  }
  regex += '$';
  return new RegExp(regex);
}

/**
 * Return true when a repository path matches a glob or prefix pattern.
 */
export function matchesPathPattern(filePath: string, pattern: string): boolean {
  const normFile = normalizeRepoPath(filePath);
  const normPattern = normalizeRepoPath(pattern);
  if (!normFile || !normPattern) {
    return false;
  }
  if (normPattern.endsWith('/')) {
    return normFile.startsWith(normPattern);
  }
  return globToRegExp(normPattern).test(normFile);
}

function patternPrefix(pattern: string): string {
  const norm = normalizeRepoPath(pattern);
  const wildcardIdx = norm.search(/[*?]/);
  if (wildcardIdx === -1) {
    return norm;
  }
  const before = norm.slice(0, wildcardIdx);
  const slashIdx = before.lastIndexOf('/');
  return slashIdx === -1 ? '' : before.slice(0, slashIdx + 1);
}

function singlePatternOverlaps(a: string, b: string): boolean {
  const normA = normalizeRepoPath(a);
  const normB = normalizeRepoPath(b);
  if (!normA || !normB) {
    return false;
  }
  if (normA === normB) {
    return true;
  }
  if (matchesPathPattern(normA, normB) || matchesPathPattern(normB, normA)) {
    return true;
  }
  const prefA = patternPrefix(normA);
  const prefB = patternPrefix(normB);
  if (normA.includes('*') && prefA && normB.startsWith(prefA)) {
    return true;
  }
  if (normB.includes('*') && prefB && normA.startsWith(prefB)) {
    return true;
  }
  if (normA.includes('*') && normB.includes('*')) {
    if (!prefA || !prefB) {
      return true;
    }
    return prefA.startsWith(prefB) || prefB.startsWith(prefA);
  }
  return false;
}

/**
 * Return true when two allowed_files pattern lists overlap.
 */
export function hasAllowedFilesOverlap(patternsA: string[], patternsB: string[]): boolean {
  for (const a of patternsA) {
    for (const b of patternsB) {
      if (singlePatternOverlaps(a, b)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Track active disjoint file-pattern locks across concurrent Beads.
 */
export class PathLockRegistry {
  readonly #locks = new Map<string, string[]>();

  /**
   * Acquire a path lock for one Bead or throw if an active Bead holds an overlapping pattern.
   */
  acquire(beadId: string, patterns: string[]): void {
    const normalized = patterns.map(normalizeRepoPath).filter(Boolean);
    for (const [ownerId, ownerPatterns] of this.#locks.entries()) {
      if (ownerId === beadId) {
        continue;
      }
      if (hasAllowedFilesOverlap(ownerPatterns, normalized)) {
        throw new Error(
          `Path lock conflict between ${beadId} and active bead ${ownerId}.`
        );
      }
    }
    this.#locks.set(beadId, normalized);
  }

  /**
   * Release any path lock held by one Bead.
   */
  release(beadId: string): void {
    this.#locks.delete(beadId);
  }

  /**
   * Return all active Bead path locks.
   */
  getLocks(): Array<{ beadId: string; patterns: string[] }> {
    return Array.from(this.#locks.entries()).map(([beadId, patterns]) => ({
      beadId,
      patterns: [...patterns],
    }));
  }

  /**
   * Restore persisted path locks after a daemon restart.
   */
  hydrate(locks: Array<{ beadId: string; patterns: string[] }>): void {
    this.#locks.clear();
    for (const lock of locks) {
      if (lock?.beadId && Array.isArray(lock.patterns)) {
        this.#locks.set(lock.beadId, lock.patterns.map(normalizeRepoPath).filter(Boolean));
      }
    }
  }
}

export interface WorktreeManagerOptions {
  runGit?: GitRunner;
}

/**
 * Manage isolated Git worktrees, role write locks, and safe cleanup for Bead workers.
 */
export class WorktreeManager {
  readonly #runGit: GitRunner;

  constructor(options: WorktreeManagerOptions = {}) {
    this.#runGit = options.runGit ?? defaultRunGit;
  }

  /**
   * Create an isolated Git worktree at .worktrees/<beadId> on branch bead/<beadId>.
   */
  async createWorktree(workspacePath: string, beadId: string): Promise<WorktreeInfo> {
    if (!isValidBeadId(beadId)) {
      throw new Error(`Invalid bead ID for worktree: ${beadId}`);
    }
    const repoRoot = resolve(workspacePath);
    const worktreesRoot = join(repoRoot, '.worktrees');
    const worktreePath = join(worktreesRoot, beadId);
    const branchName = `bead/${beadId}`;

    await mkdir(worktreesRoot, { recursive: true });
    if (!existsSync(worktreePath)) {
      await this.#runGit(
        ['worktree', 'add', '-b', branchName, worktreePath, 'HEAD'],
        repoRoot
      );
    }

    return {
      beadId,
      worktreePath,
      branchName,
    };
  }

  /**
   * Revert any modified or untracked files outside the Bead role write policy and allowedFiles.
   */
  async enforceAllowedFiles(
    worktreePath: string,
    role: BeadRoleType,
    allowedFiles: string[]
  ): Promise<EnforcePathResult> {
    const wtRoot = resolve(worktreePath);
    const statusRaw = await this.#runGit(
      ['status', '--porcelain', '--untracked-files=all'],
      wtRoot
    );
    const lines = statusRaw.split(/\r?\n/).filter((line) => line.trim().length > 0);
    const keptFiles: string[] = [];
    const revertedFiles: string[] = [];

    for (const line of lines) {
      const statusCode = line.slice(0, 2);
      let filePart = line.slice(3).trim();
      const arrowIdx = filePart.indexOf(' -> ');
      if (arrowIdx !== -1) {
        filePart = filePart.slice(arrowIdx + 4);
      }
      filePart = filePart.replace(/^"|"$/g, '');
      const relPath = normalizeRepoPath(filePart);
      if (!relPath) {
        continue;
      }

      if (this.isFileAllowedForRole(relPath, role, allowedFiles)) {
        keptFiles.push(relPath);
        continue;
      }

      if (statusCode === '??') {
        await rm(join(wtRoot, relPath), { recursive: true, force: true });
      } else {
        await this.#runGit(['checkout', '--', relPath], wtRoot);
      }
      revertedFiles.push(relPath);
    }

    return {
      keptFiles,
      revertedFiles,
      hadViolations: revertedFiles.length > 0,
    };
  }

  /**
   * Toggle read-only permissions on files under tests/ during type:green execution.
   */
  async setTestsReadOnly(worktreePath: string, readOnly: boolean): Promise<void> {
    const testsDir = join(resolve(worktreePath), 'tests');
    if (!existsSync(testsDir)) {
      return;
    }
    const mode = readOnly ? 0o444 : 0o644;
    await this.applyModeRecursively(testsDir, mode);
  }

  /**
   * Merge the Bead branch back into the repository branch and remove the worktree.
   */
  async mergeAndCleanupWorktree(workspacePath: string, beadId: string): Promise<void> {
    if (!isValidBeadId(beadId)) {
      throw new Error(`Invalid bead ID for worktree cleanup: ${beadId}`);
    }
    const repoRoot = resolve(workspacePath);
    const worktreePath = join(repoRoot, '.worktrees', beadId);
    const branchName = `bead/${beadId}`;

    await this.setTestsReadOnly(worktreePath, false);
    await this.#runGit(['merge', '--no-edit', branchName], repoRoot);
    await this.#runGit(['worktree', 'remove', '--force', worktreePath], repoRoot);
    await this.#runGit(['branch', '-d', branchName], repoRoot);
  }

  private isFileAllowedForRole(
    relPath: string,
    role: BeadRoleType,
    allowedFiles: string[]
  ): boolean {
    if (role === 'review' || role === 'expansion') {
      return false;
    }
    const inTests = matchesPathPattern(relPath, 'tests/**');
    if (role === 'red' && !inTests) {
      return false;
    }
    if (role === 'green' && inTests) {
      return false;
    }
    if (allowedFiles.length === 0) {
      return role === 'red' ? inTests : !inTests;
    }
    return allowedFiles.some((pattern) => matchesPathPattern(relPath, pattern));
  }

  private async applyModeRecursively(dirPath: string, mode: number): Promise<void> {
    const entries = await readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dirPath, entry.name);
      if (entry.isDirectory()) {
        await this.applyModeRecursively(fullPath, mode);
      } else if (entry.isFile()) {
        await chmod(fullPath, mode);
      }
    }
  }
}
