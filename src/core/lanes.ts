// @scry.entry
// id: src.core-lanes~2086a14d
// kind: code
// summary: >-
//   Classify Beads issues into Ready, In Progress, Blocked, and Closed workflow lanes.
//   Also: lanes, workflow-board, ready, blocked, grouping, epic, assignee
// status: active
// weight: 0.7
// tags: ["topic:workflow", "workflow", "scope:src", "src", "lanes", "beads"]
// rationale: >-
//   Powers the Workflow Board tab with deterministic status classification and grouping.
// applies: classifying workflow lanes, grouping board cards
// seeded_questions:
//   - "How does buildWorkflowLanes classify ready vs blocked issues?"
//   - "src/core/lanes.ts buildWorkflowLanes"
// extras:
//   code_hash: b25ac8dda8a486b2
// @scry.entry.end

import { collectSubtreeIssueIds, type BeadBlockedEntry, type BeadIssue } from './graph.js';

export const LANE_KEYS = ['ready', 'in_progress', 'blocked', 'closed'] as const;
export type LaneKey = (typeof LANE_KEYS)[number];

export interface WorkflowLanes {
  ready: BeadIssue[];
  in_progress: BeadIssue[];
  blocked: BeadIssue[];
  closed: BeadIssue[];
}

export interface BoardFilterState {
  search: string;
  epic: string;
  priority: string;
  assignee: string;
  visibleLanes: Set<LaneKey>;
}

export type LaneGroupBy = 'all' | 'epic' | 'assignee';

/**
 * Classify issues into Ready, In Progress, Blocked, and Closed lanes.
 */
export function buildWorkflowLanes(
  issues: BeadIssue[],
  blockedEntries: BeadBlockedEntry[] = []
): WorkflowLanes {
  const blockedIds = new Set<string>(blockedEntries.map((b) => b.id));
  const byId = new Map<string, BeadIssue>(issues.map((i) => [i.id, i]));

  for (const issue of issues) {
    for (const dep of issue.dependencies || []) {
      if ((dep.type || 'blocks') === 'blocks' && dep.depends_on_id) {
        const blocker = byId.get(dep.depends_on_id);
        if (!blocker || blocker.status !== 'closed') {
          blockedIds.add(issue.id);
        }
      }
    }
  }

  const lanes: WorkflowLanes = { ready: [], in_progress: [], blocked: [], closed: [] };
  for (const issue of issues) {
    const status = issue.status || 'open';
    if (status === 'closed') {
      lanes.closed.push(issue);
    } else if (status === 'in_progress') {
      lanes.in_progress.push(issue);
    } else if (status === 'blocked' || blockedIds.has(issue.id)) {
      lanes.blocked.push(issue);
    } else {
      lanes.ready.push(issue);
    }
  }
  return lanes;
}

/**
 * Group lane items by all, parent epic, or assignee.
 */
export function groupLaneItems(
  items: BeadIssue[],
  groupBy: LaneGroupBy
): Map<string, BeadIssue[]> {
  const groups = new Map<string, BeadIssue[]>();
  if (groupBy === 'all') {
    groups.set('All', items);
    return groups;
  }

  for (const item of items) {
    const parentDep = (item.dependencies || []).find(
      (d) => (d.type || '') === 'parent-child' && d.depends_on_id
    )?.depends_on_id;
    const key =
      groupBy === 'epic'
        ? item.parent || parentDep || 'No Epic'
        : item.assignee || 'Unassigned';
    const bucket = groups.get(key) || [];
    bucket.push(item);
    groups.set(key, bucket);
  }
  return groups;
}

/**
 * Return sorted unique assignee names from the snapshot issues.
 */
export function listBoardAssignees(issues: BeadIssue[]): string[] {
  const unique = new Set<string>();
  for (const issue of issues) {
    const trimmed = (issue.assignee || '').trim();
    if (trimmed) unique.add(trimmed);
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b));
}

/**
 * Classify workflow lanes on the full snapshot and then apply board filters.
 */
export function filterWorkflowLanes(
  issues: BeadIssue[],
  blockedEntries: BeadBlockedEntry[],
  filters: BoardFilterState
): WorkflowLanes {
  const lanes = buildWorkflowLanes(issues, blockedEntries);
  const allowedEpicIds = filters.epic !== 'all' ? collectSubtreeIssueIds(issues, filters.epic) : null;
  const query = filters.search.trim().toLowerCase();

  const matches = (issue: BeadIssue): boolean => {
    if (query) {
      const haystack = [issue.id, issue.title, issue.description || '', issue.assignee || '']
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    if (allowedEpicIds && !allowedEpicIds.has(issue.id)) {
      return false;
    }

    if (filters.priority !== 'all' && String(issue.priority ?? 2) !== filters.priority) {
      return false;
    }

    if (filters.assignee === 'unassigned') {
      if ((issue.assignee || '').trim()) return false;
    } else if (filters.assignee !== 'all' && issue.assignee !== filters.assignee) {
      return false;
    }

    return true;
  };

  return {
    ready: lanes.ready.filter(matches),
    in_progress: lanes.in_progress.filter(matches),
    blocked: lanes.blocked.filter(matches),
    closed: lanes.closed.filter(matches),
  };
}
