import assert from 'node:assert/strict';
import test from 'node:test';
import { MetaBarrierCoordinator } from '../../sidecars/beads-gatekeeper/meta-barrier.js';

test('MetaBarrierCoordinator triggers every N closed leaves and blocks expansion until completed', () => {
  const coordinator = new MetaBarrierCoordinator({
    syncEveryNLeaves: 3,
    now: () => '2026-12-02T00:00:00Z',
  });

  assert.equal(coordinator.recordLeafClosed('bv-e1', 'bv-l1'), null);
  assert.equal(coordinator.isExpansionBlocked('bv-e1'), false);
  assert.equal(coordinator.recordLeafClosed('bv-e1', 'bv-l2'), null);
  assert.equal(coordinator.isExpansionBlocked('bv-e1'), false);

  const barrier = coordinator.recordLeafClosed('bv-e1', 'bv-l3');
  assert.ok(barrier);
  assert.equal(barrier?.status, 'open');
  assert.equal(barrier?.triggerReason, 'leaf_cadence');
  assert.equal(coordinator.isExpansionBlocked('bv-e1'), true);

  const completed = coordinator.completeBarrier(
    barrier!.barrierId,
    'Updated Scry contract for parser v2.'
  );
  assert.equal(completed.status, 'completed');
  assert.equal(completed.updatedContractsSummary, 'Updated Scry contract for parser v2.');
  assert.equal(coordinator.isExpansionBlocked('bv-e1'), false);
});

test('MetaBarrierCoordinator triggers on sub-epic completion and supports hydrate round-trip', () => {
  const coordinator = new MetaBarrierCoordinator({ syncEveryNLeaves: 5 });
  const subBarrier = coordinator.onSubEpicComplete('bv-e2', 'bv-sub-1');
  assert.equal(subBarrier.triggerReason, 'sub_epic_complete');
  assert.equal(coordinator.isExpansionBlocked('bv-e2'), true);

  const snapshot = coordinator.getBarriers();
  const restored = new MetaBarrierCoordinator({ syncEveryNLeaves: 5 });
  restored.hydrate(snapshot);
  assert.equal(restored.isExpansionBlocked('bv-e2'), true);
  assert.equal(restored.getBarriers().length, 1);
});
