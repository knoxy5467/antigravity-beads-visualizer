// @scry.entry
// id: sidecars.jit-expander~85ffb9aa
// kind: code
// summary: >-
//   Pre-scan exported workspace symbols and expand Sub-Epics into recursive branches or cross-family TDD triads.
//   Also: jit-expander, pre-scan, tdd-triad, red-green-review, sub-epic, sidecar
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "expansion", "tdd"]
// rationale: >-
//   Prevents brittle upfront plans by expanding Sub-Epics just-in-time with verified symbol maps and <=3 file leaves.
// applies: pre-scanning source files, splitting large sub-epics, generating red-green-review triads
// seeded_questions:
//   - "How does planRecursiveExpansion turn <=3-file leaves into cross-family TDD triads?"
//   - "sidecars/beads-gatekeeper/jit-expander.ts planRecursiveExpansion"
// extras:
//   code_hash: 976c720d6bad5e53
// @scry.entry.end

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { BeadStateMachine, validateExpansionDag } from './bead-state-machine.js';
import type { BeadExecutionRecord, PlanDagNode, PlanDagPayload } from './types.js';
import { matchesPathPattern, normalizeRepoPath } from './worktree-manager.js';

export interface PreScannedFile {
  filePath: string;
  exports: string[];
}

export interface TriadNodeSpec {
  id: string;
  title: string;
  role: 'red' | 'green' | 'review';
  epicId: string;
  allowedFiles: string[];
  dependsOn: string[];
  verifyCmd?: string;
}

export interface LeafTddTriad {
  leafId: string;
  red: TriadNodeSpec;
  green: TriadNodeSpec;
  review: TriadNodeSpec;
}

export interface ExpansionBranchSpec {
  id: string;
  title: string;
  role: 'expansion';
  epicId: string;
  allowedFiles: string[];
}

export interface RecursiveExpansionPlan {
  epicId: string;
  branches: ExpansionBranchSpec[];
  triads: LeafTddTriad[];
}

const EXPORT_SYMBOL_RE =
  /^\s*export\s+(?:async\s+)?(?:function|class|interface|type|const|enum)\s+([A-Za-z0-9_]+)/gm;

/**
 * Scan workspace TypeScript files and extract exported symbol names without LLM tokens.
 */
export async function preScanWorkspaceFiles(
  workspacePath: string,
  targetPatterns: string[] = ['src/**', 'sidecars/**', 'tests/**']
): Promise<PreScannedFile[]> {
  const root = resolve(workspacePath);
  const results: PreScannedFile[] = [];

  const walk = async (dirPath: string): Promise<void> => {
    const entries = await readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
          continue;
        }
        await walk(fullPath);
      } else if (entry.isFile() && extname(entry.name).toLowerCase() === '.ts') {
        const relPath = normalizeRepoPath(fullPath.slice(root.length + 1));
        if (!targetPatterns.some((pattern) => matchesPathPattern(relPath, pattern))) {
          continue;
        }
        try {
          const content = await readFile(fullPath, 'utf8');
          const exports: string[] = [];
          EXPORT_SYMBOL_RE.lastIndex = 0;
          let match: RegExpExecArray | null;
          while ((match = EXPORT_SYMBOL_RE.exec(content)) !== null) {
            if (match[1]) {
              exports.push(match[1]);
            }
          }
          results.push({ filePath: relPath, exports });
        } catch {
          // Skip unreadable files during pre-scan.
        }
      }
    }
  };

  if (existsSync(root)) {
    await walk(root);
  }
  return results.sort((a, b) => a.filePath.localeCompare(b.filePath));
}

function splitBranchOrLeaf(node: PlanDagNode): {
  isBranch: boolean;
  srcFiles: string[];
  testFiles: string[];
} {
  const normalized = (node.allowedFiles || []).map(normalizeRepoPath).filter(Boolean);
  const testFiles = normalized.filter((f) => matchesPathPattern(f, 'tests/**'));
  const srcFiles = normalized.filter((f) => !matchesPathPattern(f, 'tests/**'));
  return {
    isBranch: Boolean(node.isBranch) || srcFiles.length > 3,
    srcFiles,
    testFiles,
  };
}

/**
 * Validate an expansion DAG and emit recursive branch beads or strict Red-Green-Review TDD triads.
 */
export function planRecursiveExpansion(payload: PlanDagPayload): RecursiveExpansionPlan {
  const validation = validateExpansionDag(payload);
  if (!validation.valid) {
    throw new Error(`Invalid expansion DAG: ${validation.errors.join(' ')}`);
  }

  const branches: ExpansionBranchSpec[] = [];
  const triads: LeafTddTriad[] = [];

  for (const node of payload.nodes) {
    const epicId = node.epicId || payload.epicId;
    const classified = splitBranchOrLeaf(node);
    if (classified.isBranch) {
      branches.push({
        id: `${node.id}-expand`,
        title: `Expand sub-epic: ${node.title}`,
        role: 'expansion',
        epicId,
        allowedFiles: [...node.allowedFiles],
      });
      continue;
    }

    const redId = `${node.id}-red`;
    const greenId = `${node.id}-green`;
    const reviewId = `${node.id}-review`;

    triads.push({
      leafId: node.id,
      red: {
        id: redId,
        title: `RED tests: ${node.title}`,
        role: 'red',
        epicId,
        allowedFiles: classified.testFiles.length > 0 ? classified.testFiles : ['tests/**'],
        dependsOn: [...(node.dependsOn ?? [])],
        verifyCmd: node.verifyCmd,
      },
      green: {
        id: greenId,
        title: `GREEN code: ${node.title}`,
        role: 'green',
        epicId,
        allowedFiles: classified.srcFiles,
        dependsOn: [redId],
        verifyCmd: node.verifyCmd,
      },
      review: {
        id: reviewId,
        title: `REVIEW diff: ${node.title}`,
        role: 'review',
        epicId,
        allowedFiles: [],
        dependsOn: [greenId],
      },
    });
  }

  return {
    epicId: payload.epicId,
    branches,
    triads,
  };
}

/**
 * Register all branch expansion beads and leaf TDD triads into BeadStateMachine.
 */
export function applyExpansionToStateMachine(
  stateMachine: BeadStateMachine,
  plan: RecursiveExpansionPlan
): BeadExecutionRecord[] {
  const created: BeadExecutionRecord[] = [];

  for (const branch of plan.branches) {
    created.push(
      stateMachine.registerBead({
        beadId: branch.id,
        epicId: branch.epicId,
        role: 'expansion',
        allowedFiles: branch.allowedFiles,
        maxRetries: 3,
        maxReviewRejects: 2,
      })
    );
  }

  for (const triad of plan.triads) {
    for (const step of [triad.red, triad.green, triad.review]) {
      created.push(
        stateMachine.registerBead({
          beadId: step.id,
          epicId: step.epicId,
          role: step.role,
          allowedFiles: step.allowedFiles,
          verifyCmd: step.verifyCmd,
          maxRetries: 3,
          maxReviewRejects: 2,
        })
      );
    }
  }

  return created;
}
