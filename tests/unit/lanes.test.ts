import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LANE_KEYS,
  buildWorkflowLanes,
  filterWorkflowLanes,
  groupLaneItems,
  listBoardAssignees,
} from '../../src/core/lanes.js';
import type { BeadBlockedEntry, BeadIssue } from '../../src/core/graph.js';

const LANE_ISSUES: BeadIssue[] = [
  { id: 'bv-1', title: 'Done Task', status: 'closed', priority: 0, assignee: 'agent-alpha', parent: 'bv-epic-1' },
  { id: 'bv-2', title: 'Active Task', status: 'in_progress', priority: 1, assignee: 'agent-beta', parent: 'bv-epic-1' },
  { id: 'bv-3', title: 'Blocked Task', status: 'open', priority: 1, assignee: 'agent-alpha', parent: 'bv-epic-2' },
  { id: 'bv-4', title: 'Ready Task', status: 'open', priority: 2, assignee: 'agent-beta', parent: 'bv-epic-2' },
  {
    id: 'bv-5',
    title: 'Dep Blocked Task',
    status: 'open',
    priority: 2,
    dependencies: [{ depends_on_id: 'bv-2', type: 'blocks' }],
  },
];

const BLOCKED: BeadBlockedEntry[] = [
  { id: 'bv-3', title: 'Blocked Task', status: 'open', priority: 1, issue_type: 'task', blocked_by_count: 1, blocked_by: ['bv-2'] },
];

test('buildWorkflowLanes classifies ready, in_progress, blocked, and closed', () => {
  const lanes = buildWorkflowLanes(LANE_ISSUES, BLOCKED);
  assert.deepEqual(lanes.closed.map((i) => i.id), ['bv-1']);
  assert.deepEqual(lanes.in_progress.map((i) => i.id), ['bv-2']);
  assert.deepEqual(lanes.blocked.map((i) => i.id), ['bv-3', 'bv-5']);
  assert.deepEqual(lanes.ready.map((i) => i.id), ['bv-4']);
});

test('groupLaneItems groups by all, epic, and assignee', () => {
  const allGroups = groupLaneItems(LANE_ISSUES, 'all');
  assert.equal(allGroups.get('All')?.length, 5);

  const epicGroups = groupLaneItems(LANE_ISSUES, 'epic');
  assert.equal(epicGroups.get('bv-epic-1')?.length, 2);
  assert.equal(epicGroups.get('No Epic')?.length, 1);

  const assigneeGroups = groupLaneItems(LANE_ISSUES, 'assignee');
  assert.equal(assigneeGroups.get('agent-alpha')?.length, 2);
  assert.equal(assigneeGroups.get('Unassigned')?.length, 1);
});

test('groupLaneItems falls back to parent-child dependency when parent is omitted', () => {
  const groups = groupLaneItems(
    [
      {
        id: 'bv-child-1',
        title: 'Child',
        status: 'open',
        dependencies: [{ depends_on_id: 'bv-sub-gates', type: 'parent-child' }],
      },
    ],
    'epic'
  );
  assert.equal(groups.get('bv-sub-gates')?.length, 1);
});

test('filterWorkflowLanes filters by search, epic, priority, and assignee', () => {
  const issues: BeadIssue[] = [
    { id: 'bv-epic-1', title: 'Epic 1', issue_type: 'epic', status: 'in_progress', priority: 0, assignee: 'agent-alpha' },
    {
      id: 'bv-sub-1',
      title: 'Sub 1',
      issue_type: 'epic',
      status: 'open',
      priority: 1,
      assignee: 'agent-beta',
      dependencies: [{ depends_on_id: 'bv-epic-1', type: 'parent-child' }],
    },
    {
      id: 'bv-t1',
      title: 'Inspector UI',
      issue_type: 'task',
      status: 'open',
      priority: 1,
      assignee: 'agent-beta',
      dependencies: [{ depends_on_id: 'bv-sub-1', type: 'parent-child' }],
    },
    {
      id: 'bv-t2',
      title: 'Unassigned Work',
      issue_type: 'task',
      status: 'open',
      priority: 2,
    },
  ];

  const baseFilters = {
    search: '',
    epic: 'all',
    priority: 'all',
    assignee: 'all',
    visibleLanes: new Set(LANE_KEYS),
  };

  const bySearch = filterWorkflowLanes(issues, [], { ...baseFilters, search: 'inspector' });
  assert.deepEqual(bySearch.ready.map((i) => i.id), ['bv-t1']);

  const byEpic = filterWorkflowLanes(issues, [], { ...baseFilters, epic: 'bv-epic-1' });
  assert.deepEqual(byEpic.ready.map((i) => i.id), ['bv-sub-1', 'bv-t1']);

  const byPriority = filterWorkflowLanes(issues, [], { ...baseFilters, priority: '2' });
  assert.deepEqual(byPriority.ready.map((i) => i.id), ['bv-t2']);

  const byUnassigned = filterWorkflowLanes(issues, [], { ...baseFilters, assignee: 'unassigned' });
  assert.deepEqual(byUnassigned.ready.map((i) => i.id), ['bv-t2']);

  const byAssignee = filterWorkflowLanes(issues, [], { ...baseFilters, assignee: 'agent-beta' });
  assert.deepEqual(byAssignee.ready.map((i) => i.id), ['bv-sub-1', 'bv-t1']);
});

test('filterWorkflowLanes classifies blocked status on full snapshot before filtering', () => {
  const issues: BeadIssue[] = [
    { id: 'bv-closed-blocker', title: 'Closed Blocker', status: 'closed', priority: 0 },
    {
      id: 'bv-ready-task',
      title: 'Ready Task',
      status: 'open',
      priority: 2,
      dependencies: [{ depends_on_id: 'bv-closed-blocker', type: 'blocks' }],
    },
  ];
  const lanes = filterWorkflowLanes(issues, [], {
    search: '',
    epic: 'all',
    priority: '2',
    assignee: 'all',
    visibleLanes: new Set(LANE_KEYS),
  });
  assert.deepEqual(lanes.ready.map((i) => i.id), ['bv-ready-task']);
  assert.deepEqual(lanes.blocked, []);
});

test('listBoardAssignees returns sorted unique non-empty assignees', () => {
  assert.deepEqual(listBoardAssignees(LANE_ISSUES), ['agent-alpha', 'agent-beta']);
});

test('filterWorkflowLanes returns empty lanes when epic filter does not match any issue', () => {
  const lanes = filterWorkflowLanes(LANE_ISSUES, BLOCKED, {
    search: '',
    epic: 'bv-does-not-exist',
    priority: 'all',
    assignee: 'all',
    visibleLanes: new Set(LANE_KEYS),
  });
  assert.deepEqual(lanes.ready, []);
  assert.deepEqual(lanes.in_progress, []);
  assert.deepEqual(lanes.blocked, []);
  assert.deepEqual(lanes.closed, []);
});
