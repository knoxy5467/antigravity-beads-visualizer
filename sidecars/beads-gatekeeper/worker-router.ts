// @scry.entry
// id: sidecars.worker-router~409203e7
// kind: code
// summary: >-
//   Route Bead roles to cross-family model profiles across Antigravity and OpenCode workers.
//   Also: worker-router, cross-family, model-roster, roles, opencode, sidecar
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "routing", "models"]
// rationale: >-
//   Guarantees independent model families across test authoring, implementation, and cold diff review.
// applies: selecting worker profiles, validating cross-family separation
// seeded_questions:
//   - "How does WorkerRouter map Bead roles to independent model families?"
//   - "sidecars/beads-gatekeeper/worker-router.ts WorkerRouter"
// extras:
//   code_hash: 8f14f7be9de703ce
// @scry.entry.end

import type { BeadRoleType, WorkerRoleProfile } from './types.js';

export type WorkerRoster = Record<BeadRoleType, WorkerRoleProfile>;

export const DEFAULT_WORKER_ROSTER: WorkerRoster = {
  architect: {
    role: 'architect',
    runtime: 'desktop',
    modelFamily: 'gemini',
    provider: 'google',
    writePolicy: 'specs-and-scry',
  },
  expansion: {
    role: 'expansion',
    runtime: 'opencode',
    agentProfile: 'expander',
    modelFamily: 'glm',
    provider: 'zhipu',
    writePolicy: 'none',
  },
  red: {
    role: 'red',
    runtime: 'opencode',
    agentProfile: 'test-author',
    modelFamily: 'claude-haiku',
    provider: 'anthropic',
    writePolicy: 'tests-only',
  },
  green: {
    role: 'green',
    runtime: 'opencode',
    agentProfile: 'implementer',
    modelFamily: 'deepseek',
    provider: 'deepseek',
    writePolicy: 'src-only',
  },
  review: {
    role: 'review',
    runtime: 'agy',
    agentProfile: 'hydrogen-reviewer',
    modelFamily: 'gemini-hydrogen',
    provider: 'google',
    writePolicy: 'read-only',
  },
  meta: {
    role: 'meta',
    runtime: 'desktop',
    modelFamily: 'gemini',
    provider: 'google',
    writePolicy: 'scry-and-beads',
  },
};

/**
 * Verify that red, green, and review roles use distinct model families.
 */
export function validateCrossFamilyRoster(roster: WorkerRoster): void {
  const redFamily = roster.red.modelFamily.trim().toLowerCase();
  const greenFamily = roster.green.modelFamily.trim().toLowerCase();
  const reviewFamily = roster.review.modelFamily.trim().toLowerCase();

  if (redFamily === greenFamily) {
    throw new Error(
      `Cross-family violation: red and green share modelFamily "${roster.red.modelFamily}".`
    );
  }
  if (greenFamily === reviewFamily) {
    throw new Error(
      `Cross-family violation: green and review share modelFamily "${roster.green.modelFamily}".`
    );
  }
}

/**
 * Resolve validated worker runtime and agent profiles for each Bead role.
 */
export class WorkerRouter {
  readonly #roster: WorkerRoster;

  constructor(overrides: Partial<WorkerRoster> = {}) {
    this.#roster = {
      ...DEFAULT_WORKER_ROSTER,
      ...overrides,
    };
    validateCrossFamilyRoster(this.#roster);
  }

  /**
   * Return the configured worker profile for a Bead role.
   */
  getProfile(role: BeadRoleType): WorkerRoleProfile {
    return { ...this.#roster[role] };
  }

  /**
   * Return all configured worker profiles.
   */
  getRoster(): WorkerRoster {
    return {
      architect: { ...this.#roster.architect },
      expansion: { ...this.#roster.expansion },
      red: { ...this.#roster.red },
      green: { ...this.#roster.green },
      review: { ...this.#roster.review },
      meta: { ...this.#roster.meta },
    };
  }
}
