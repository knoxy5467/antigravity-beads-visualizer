import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TREE_STATUS_OPTIONS,
  buildEpicTree,
  collectSubtreeIssueIds,
  computeCompletion,
  filterEpicTree,
  formatQuotePayload,
  listHierarchyScopeOptions,
  matchesIssueFilter,
  type BeadIssue,
} from '../../src/core/graph.js';

const SAMPLE_ISSUES: BeadIssue[] = [
  {
    id: 'bv-meta-1',
    title: 'Meta Epic',
    issue_type: 'epic',
    status: 'in_progress',
    priority: 0,
    dependencies: [],
  },
  {
    id: 'bv-sub-1',
    title: 'Sub Epic',
    issue_type: 'epic',
    status: 'open',
    priority: 1,
    dependencies: [{ depends_on_id: 'bv-meta-1', type: 'parent-child' }],
  },
  {
    id: 'bv-task-1',
    title: 'Leaf Task',
    issue_type: 'task',
    status: 'closed',
    priority: 1,
    dependencies: [{ depends_on_id: 'bv-sub-1', type: 'parent-child' }],
  },
];

test('buildEpicTree nests meta-epic -> sub-epic -> task with depth', () => {
  const { roots, edges } = buildEpicTree(SAMPLE_ISSUES);
  assert.equal(roots.length, 1);
  assert.equal(roots[0].id, 'bv-meta-1');
  assert.equal(roots[0].depth, 0);
  assert.equal(roots[0].children.length, 1);
  assert.equal(roots[0].children[0].id, 'bv-sub-1');
  assert.equal(roots[0].children[0].depth, 1);
  assert.equal(roots[0].children[0].children[0].id, 'bv-task-1');
  assert.equal(roots[0].children[0].children[0].depth, 2);
  assert.equal(edges.length, 2);
});

test('computeCompletion counts closed descendants', () => {
  const { roots } = buildEpicTree(SAMPLE_ISSUES);
  const stats = computeCompletion(roots[0]);
  assert.equal(stats.total, 3);
  assert.equal(stats.closed, 1);
});

test('formatQuotePayload builds clean context snippet', () => {
  const text = formatQuotePayload(SAMPLE_ISSUES[2]);
  assert.match(text, /bv-task-1/);
  assert.match(text, /Leaf Task/);
});

test('buildEpicTree merges and deduplicates blocked_by and blocks edges', () => {
  const { roots } = buildEpicTree([
    {
      id: 'bv-x',
      title: 'Blocked Node',
      blocked_by: ['bv-b1'],
      dependencies: [
        { depends_on_id: 'bv-b1', type: 'blocks' },
        { depends_on_id: 'bv-b2', type: 'blocks' },
      ],
    },
  ]);
  assert.deepEqual(roots[0].blockedBy, ['bv-b1', 'bv-b2']);
});

test('filterEpicTree shows open and in_progress together while excluding closed leaves', () => {
  const issues: BeadIssue[] = [
    ...SAMPLE_ISSUES,
    {
      id: 'bv-task-open',
      title: 'Open Task',
      issue_type: 'task',
      status: 'open',
      priority: 1,
      dependencies: [{ depends_on_id: 'bv-sub-1', type: 'parent-child' }],
    },
    {
      id: 'bv-task-active',
      title: 'Active Task',
      issue_type: 'task',
      status: 'in_progress',
      priority: 1,
      dependencies: [{ depends_on_id: 'bv-sub-1', type: 'parent-child' }],
    },
  ];
  assert.deepEqual(TREE_STATUS_OPTIONS, ['open', 'in_progress', 'blocked', 'closed']);
  const roots = filterEpicTree(issues, {
    search: '',
    statuses: new Set(['open', 'in_progress']),
    priority: 'all',
  });
  assert.equal(roots.length, 1);
  const subChildren = roots[0].children[0].children.map((c) => c.id);
  assert.deepEqual(subChildren, ['bv-task-open', 'bv-task-active']);
});

test('filterEpicTree keeps non-matching parent when descendant matches selected status', () => {
  const issues: BeadIssue[] = [
    { id: 'bv-closed-epic', title: 'Closed Epic', issue_type: 'epic', status: 'closed', priority: 1 },
    {
      id: 'bv-open-child',
      title: 'Open Child',
      issue_type: 'task',
      status: 'open',
      priority: 1,
      dependencies: [{ depends_on_id: 'bv-closed-epic', type: 'parent-child' }],
    },
  ];
  const roots = filterEpicTree(issues, {
    search: '',
    statuses: new Set(['open']),
    priority: 'all',
  });
  assert.equal(roots.length, 1);
  assert.equal(roots[0].id, 'bv-closed-epic');
  assert.deepEqual(roots[0].children.map((c) => c.id), ['bv-open-child']);
});

test('filterEpicTree returns empty list when statuses set is empty', () => {
  const roots = filterEpicTree(SAMPLE_ISSUES, {
    search: '',
    statuses: new Set(),
    priority: 'all',
  });
  assert.deepEqual(roots, []);
});

test('listHierarchyScopeOptions returns pre-order epics with depth and subtree count', () => {
  const options = listHierarchyScopeOptions(SAMPLE_ISSUES);
  assert.equal(options.length, 2);
  assert.deepEqual(
    options.map((o) => ({ id: o.id, depth: o.depth, count: o.count, kind: o.kind })),
    [
      { id: 'bv-meta-1', depth: 0, count: 3, kind: 'epic' },
      { id: 'bv-sub-1', depth: 1, count: 2, kind: 'epic' },
    ]
  );
});

test('collectSubtreeIssueIds collects descendants via parent-child and parent field without cycling', () => {
  const issues: BeadIssue[] = [
    { id: 'bv-root', title: 'Root', issue_type: 'epic', dependencies: [{ depends_on_id: 'bv-leaf', type: 'parent-child' }] },
    { id: 'bv-child', title: 'Child', issue_type: 'epic', dependencies: [{ depends_on_id: 'bv-root', type: 'parent-child' }] },
    { id: 'bv-leaf', title: 'Leaf', issue_type: 'task', parent: 'bv-child' },
    { id: 'bv-other', title: 'Other', issue_type: 'task' },
  ];
  const subtree = collectSubtreeIssueIds(issues, 'bv-root');
  assert.deepEqual(Array.from(subtree).sort(), ['bv-child', 'bv-leaf', 'bv-root']);
  assert.equal(collectSubtreeIssueIds(issues, 'bv-missing').size, 0);
});

test('computeCompletion and filterEpicTree terminate cleanly on cyclic parent-child graphs', () => {
  const cyclicNodeA: BeadIssue = {
    id: 'bv-cyc-a',
    title: 'Cycle A',
    issue_type: 'epic',
    status: 'open',
    dependencies: [{ depends_on_id: 'bv-cyc-b', type: 'parent-child' }],
  };
  const cyclicNodeB: BeadIssue = {
    id: 'bv-cyc-b',
    title: 'Cycle B',
    issue_type: 'epic',
    status: 'closed',
    dependencies: [{ depends_on_id: 'bv-cyc-a', type: 'parent-child' }],
  };
  const treeNodeA = {
    ...cyclicNodeA,
    depth: 0,
    children: [] as any[],
    blockedBy: [],
  };
  const treeNodeB = {
    ...cyclicNodeB,
    depth: 1,
    children: [treeNodeA],
    blockedBy: [],
  };
  treeNodeA.children.push(treeNodeB);

  const stats = computeCompletion(treeNodeA);
  assert.deepEqual(stats, { total: 2, closed: 1 });

  const filtered = filterEpicTree([cyclicNodeA, cyclicNodeB], {
    search: '',
    statuses: new Set(['open', 'closed']),
    priority: 'all',
  });
  assert.deepEqual(filtered, []);
});

test('matchesIssueFilter supports issueType filtering alongside status and priority', () => {
  const taskIssue: BeadIssue = { id: 'bv-t1', title: 'Task 1', issue_type: 'task', status: 'open', priority: 1 };
  const gateIssue: BeadIssue = { id: 'bv-g1', title: 'Gate 1', issue_type: 'gate', status: 'open', priority: 1 };

  assert.equal(
    matchesIssueFilter(taskIssue, { search: '', statuses: new Set(['open']), priority: 'all', issueType: 'gate' }),
    false
  );
  assert.equal(
    matchesIssueFilter(gateIssue, { search: '', statuses: new Set(['open']), priority: 'all', issueType: 'gate' }),
    true
  );
});
