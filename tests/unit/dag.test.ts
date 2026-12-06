import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDagLayout,
  filterDagIssues,
  filterIssuesByDagScope,
  getNeighborHighlight,
  listDagScopeOptions,
} from '../../src/core/dag.js';
import type { BeadIssue } from '../../src/core/graph.js';

const DAG_ISSUES: BeadIssue[] = [
  { id: 'bv-a', title: 'Root Spec', status: 'closed', priority: 0, dependencies: [] },
  {
    id: 'bv-b',
    title: 'Data Adapter',
    status: 'in_progress',
    priority: 1,
    dependencies: [{ depends_on_id: 'bv-a', type: 'blocks' }],
  },
  {
    id: 'bv-c',
    title: 'UI View',
    status: 'open',
    priority: 1,
    dependencies: [
      { depends_on_id: 'bv-b', type: 'blocks' },
      { depends_on_id: 'bv-a', type: 'relates-to' },
    ],
  },
];

test('buildDagLayout computes topological columns and directed edges', () => {
  const layout = buildDagLayout(DAG_ISSUES);
  assert.equal(layout.nodes.length, 3);
  assert.equal(layout.edges.length, 3);
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  assert.ok((byId.get('bv-a')?.col ?? 99) < (byId.get('bv-b')?.col ?? 0));
  assert.ok((byId.get('bv-b')?.col ?? 99) < (byId.get('bv-c')?.col ?? 0));
});

test('getNeighborHighlight returns upstream blockers and downstream dependents', () => {
  const layout = buildDagLayout(DAG_ISSUES);
  const hl = getNeighborHighlight('bv-b', layout.edges);
  assert.equal(hl.upstream.has('bv-a'), true);
  assert.equal(hl.downstream.has('bv-c'), true);
});

test('listDagScopeOptions lists epics and standalone connected dependency structures', () => {
  const issues: BeadIssue[] = [
    { id: 'bv-epic-1', title: 'Epic One', issue_type: 'epic', status: 'in_progress' },
    {
      id: 'bv-e1-task',
      title: 'Epic Task',
      issue_type: 'task',
      status: 'open',
      dependencies: [{ depends_on_id: 'bv-epic-1', type: 'parent-child' }],
    },
    { id: 'bv-stand-1', title: 'Standalone One', issue_type: 'task', status: 'open' },
    {
      id: 'bv-stand-2',
      title: 'Standalone Two',
      issue_type: 'task',
      status: 'open',
      dependencies: [{ depends_on_id: 'bv-stand-1', type: 'blocks' }],
    },
    { id: 'bv-orphan', title: 'Isolated Task', issue_type: 'task', status: 'open' },
  ];

  const options = listDagScopeOptions(issues);
  assert.deepEqual(
    options.map((o) => ({ id: o.id, kind: o.kind, count: o.count })),
    [
      { id: 'bv-epic-1', kind: 'epic', count: 2 },
      { id: 'structure:bv-stand-1', kind: 'structure', count: 2 },
    ]
  );
});

test('filterIssuesByDagScope scopes to all, epic subtree, external links, and standalone structure', () => {
  const issues: BeadIssue[] = [
    { id: 'bv-meta', title: 'Meta', issue_type: 'epic', status: 'in_progress' },
    {
      id: 'bv-sub-a',
      title: 'Sub A',
      issue_type: 'epic',
      status: 'in_progress',
      dependencies: [{ depends_on_id: 'bv-meta', type: 'parent-child' }],
    },
    {
      id: 'bv-sub-b',
      title: 'Sub B',
      issue_type: 'epic',
      status: 'open',
      dependencies: [{ depends_on_id: 'bv-meta', type: 'parent-child' }],
    },
    {
      id: 'bv-a1',
      title: 'Task A1',
      issue_type: 'task',
      status: 'in_progress',
      dependencies: [{ depends_on_id: 'bv-sub-a', type: 'parent-child' }],
    },
    {
      id: 'bv-b1',
      title: 'Task B1',
      issue_type: 'task',
      status: 'open',
      dependencies: [
        { depends_on_id: 'bv-sub-b', type: 'parent-child' },
        { depends_on_id: 'bv-a1', type: 'blocks' },
      ],
    },
    { id: 'bv-s1', title: 'Stand 1', issue_type: 'task', status: 'open' },
    {
      id: 'bv-s2',
      title: 'Stand 2',
      issue_type: 'task',
      status: 'open',
      dependencies: [{ depends_on_id: 'bv-s1', type: 'relates-to' }],
    },
  ];

  assert.equal(filterIssuesByDagScope(issues, 'all').length, issues.length);

  const subBOnly = filterIssuesByDagScope(issues, 'bv-sub-b', false);
  assert.deepEqual(
    subBOnly.map((i) => i.id),
    ['bv-sub-b', 'bv-b1']
  );

  const subBWithExternal = filterIssuesByDagScope(
    issues,
    'bv-sub-b',
    true,
    new Set(['blocks', 'parent-child'])
  );
  assert.deepEqual(
    subBWithExternal.map((i) => i.id),
    ['bv-sub-b', 'bv-a1', 'bv-b1']
  );

  const structureOnly = filterIssuesByDagScope(issues, 'structure:bv-s1', false);
  assert.deepEqual(
    structureOnly.map((i) => i.id),
    ['bv-s1', 'bv-s2']
  );
});

test('filterDagIssues applies shared search, status, and priority filters on top of scope', () => {
  const issues: BeadIssue[] = [
    { id: 'bv-epic', title: 'Epic Root', issue_type: 'epic', status: 'in_progress', priority: 1 },
    {
      id: 'bv-a',
      title: 'Fix auth token',
      issue_type: 'task',
      status: 'open',
      priority: 0,
      assignee: 'agent-alpha',
      dependencies: [{ depends_on_id: 'bv-epic', type: 'parent-child' }],
    },
    {
      id: 'bv-b',
      title: 'Polish UI styles',
      issue_type: 'task',
      status: 'closed',
      priority: 2,
      assignee: 'agent-beta',
      dependencies: [{ depends_on_id: 'bv-a', type: 'blocks' }],
    },
  ];

  const openP0 = filterDagIssues(issues, 'all', false, new Set(['blocks', 'parent-child']), {
    search: 'auth',
    statuses: new Set(['open']),
    priority: '0',
  });
  assert.deepEqual(
    openP0.map((i) => i.id),
    ['bv-a']
  );

  const closedOnly = filterDagIssues(issues, 'all', false, new Set(['blocks', 'parent-child']), {
    search: '',
    statuses: new Set(['closed']),
    priority: 'all',
  });
  assert.deepEqual(
    closedOnly.map((i) => i.id),
    ['bv-b']
  );
});

test('buildDagLayout supports top-down hierarchical and radial cluster layouts', () => {
  const hierarchical = buildDagLayout(DAG_ISSUES, 'hierarchical');
  assert.equal(hierarchical.nodes.length, 3);
  const hById = new Map(hierarchical.nodes.map((n) => [n.id, n]));
  assert.ok((hById.get('bv-a')?.y ?? 9999) < (hById.get('bv-b')?.y ?? 0));
  assert.ok((hById.get('bv-b')?.y ?? 9999) < (hById.get('bv-c')?.y ?? 0));

  const radial = buildDagLayout(DAG_ISSUES, 'radial');
  assert.equal(radial.nodes.length, 3);
  const rById = new Map(radial.nodes.map((n) => [n.id, n]));
  assert.notEqual(rById.get('bv-a')?.x, rById.get('bv-b')?.x);
});
