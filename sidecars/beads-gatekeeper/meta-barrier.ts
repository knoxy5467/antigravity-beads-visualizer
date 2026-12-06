// @scry.entry
// id: sidecars.meta-barrier~f8b8684f
// kind: code
// summary: >-
//   Coordinate type:meta sync barriers every N closed leaves or Sub-Epic completions to audit drift and update Scry.
//   Also: meta-barrier, sync-barrier, drift-audit, scry-contracts, sidecar
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "meta", "scry"]
// rationale: >-
//   Blocks downstream JIT expansion until Gemini Carbon/Neon reconciles interface drift into Scry.
// applies: tracking closed leaf cadence, gating sub-epic expansion, completing meta barriers
// seeded_questions:
//   - "How does MetaBarrierCoordinator block JIT expansion until a type:meta barrier closes?"
//   - "sidecars/beads-gatekeeper/meta-barrier.ts MetaBarrierCoordinator"
// extras:
//   code_hash: 95d37463d10b2c68
// @scry.entry.end

import crypto from 'node:crypto';
import type { MetaBarrierRecord } from './types.js';

export interface MetaBarrierCoordinatorOptions {
  syncEveryNLeaves?: number;
  now?: () => string;
}

/**
 * Trigger and track type:meta sync barriers across epics and Sub-Epics.
 */
export class MetaBarrierCoordinator {
  readonly #syncEveryNLeaves: number;
  readonly #now: () => string;
  readonly #barriers = new Map<string, MetaBarrierRecord>();
  readonly #pendingLeavesByEpic = new Map<string, string[]>();

  constructor(options: MetaBarrierCoordinatorOptions = {}) {
    this.#syncEveryNLeaves = Math.max(1, options.syncEveryNLeaves ?? 5);
    this.#now = options.now ?? (() => new Date().toISOString());
  }

  /**
   * Restore persisted Meta barrier records after a daemon restart.
   */
  hydrate(records: MetaBarrierRecord[]): void {
    this.#barriers.clear();
    for (const record of records) {
      if (record?.barrierId) {
        this.#barriers.set(record.barrierId, {
          ...record,
          closedLeafIds: [...(record.closedLeafIds || [])],
        });
      }
    }
  }

  /**
   * Record a closed leaf Bead and open a Meta barrier when cadence reaches syncEveryNLeaves.
   */
  recordLeafClosed(epicId: string, leafBeadId: string): MetaBarrierRecord | null {
    const list = this.#pendingLeavesByEpic.get(epicId) ?? [];
    if (!list.includes(leafBeadId)) {
      list.push(leafBeadId);
    }
    this.#pendingLeavesByEpic.set(epicId, list);

    if (list.length < this.#syncEveryNLeaves) {
      return null;
    }

    this.#pendingLeavesByEpic.set(epicId, []);
    const barrier: MetaBarrierRecord = {
      barrierId: `meta-${crypto.randomUUID().slice(0, 8)}`,
      epicId,
      triggerReason: 'leaf_cadence',
      closedLeafIds: [...list],
      status: 'open',
      createdAt: this.#now(),
    };
    this.#barriers.set(barrier.barrierId, barrier);
    return { ...barrier, closedLeafIds: [...barrier.closedLeafIds] };
  }

  /**
   * Open a Meta sync barrier when an L1 Sub-Epic finishes.
   */
  onSubEpicComplete(epicId: string, subEpicId: string): MetaBarrierRecord {
    const pending = this.#pendingLeavesByEpic.get(epicId) ?? [];
    this.#pendingLeavesByEpic.set(epicId, []);

    const barrier: MetaBarrierRecord = {
      barrierId: `meta-${crypto.randomUUID().slice(0, 8)}`,
      epicId,
      subEpicId,
      triggerReason: 'sub_epic_complete',
      closedLeafIds: [...pending],
      status: 'open',
      createdAt: this.#now(),
    };
    this.#barriers.set(barrier.barrierId, barrier);
    return { ...barrier, closedLeafIds: [...barrier.closedLeafIds] };
  }

  /**
   * Close an open Meta barrier with updated Scry contract notes, unblocking downstream expansion.
   */
  completeBarrier(barrierId: string, updatedContractsSummary: string): MetaBarrierRecord {
    const barrier = this.#barriers.get(barrierId);
    if (!barrier) {
      throw new Error(`Unknown meta barrier: ${barrierId}`);
    }
    barrier.status = 'completed';
    barrier.updatedContractsSummary = updatedContractsSummary.trim();
    barrier.completedAt = this.#now();
    return { ...barrier, closedLeafIds: [...barrier.closedLeafIds] };
  }

  /**
   * Return true when any open Meta sync barrier blocks expansion for this epic.
   */
  isExpansionBlocked(epicId: string): boolean {
    for (const barrier of this.#barriers.values()) {
      if (barrier.epicId === epicId && barrier.status === 'open') {
        return true;
      }
    }
    return false;
  }

  /**
   * Return all tracked Meta barrier records.
   */
  getBarriers(): MetaBarrierRecord[] {
    return Array.from(this.#barriers.values()).map((b) => ({
      ...b,
      closedLeafIds: [...b.closedLeafIds],
    }));
  }
}
