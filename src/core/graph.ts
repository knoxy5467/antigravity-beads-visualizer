// @scry.entry
// id: src.core-graph~de0a9e0c
// kind: code
// summary: >-
//   Build recursive epic trees, dependency edges, completion counts, and quote payloads in TypeScript.
//   Also: graph, epic-tree, completion, quote-payload, parent-child, blocks, typescript
// status: active
// weight: 0.8
// tags: ["topic:graph", "graph", "scope:src", "src", "beads", "epics", "typescript"]
// rationale: >-
//   Centralizes pure read-only Beads hierarchy and quote formatting logic for UI and tests.
// applies: building epic trees, computing completion stats, formatting quote pills
// seeded_questions:
//   - "How does buildEpicTree nest meta-epics, sub-epics, and tasks?"
//   - "src/core/graph.ts buildEpicTree"
// extras:
//   code_hash: 775d9e137824936b
// @scry.entry.end

export interface BeadDependency {
  issue_id?: string;
  depends_on_id?: string;
  target?: string;
  type?: string;
  created_at?: string;
  created_by?: string;
}

export interface BeadComment {
  author: string;
  created_at?: string;
  text: string;
}

export interface BeadIssue {
  id: string;
  title: string;
  issue_type?: string;
  await_type?: string;
  await_id?: string;
  timeout?: string;
  status?: string;
  priority?: number;
  assignee?: string;
  parent?: string;
  description?: string;
  acceptance?: string;
  acceptance_criteria?: string;
  design?: string;
  notes?: string;
  dependencies?: BeadDependency[];
  comments?: BeadComment[];
  blocked_by?: string[];
  close_reason?: string;
  labels?: string[];
  created_at?: string;
  updated_at?: string;
  closed_at?: string;
  dependents?: BeadDependency[];
}

export interface IssueFilterState {
  search: string;
  statuses: Set<string>;
  priority: string;
  issueType?: string;
}

/**
 * Return true when an issue matches the shared search, status, priority, and type filters.
 */
export function matchesIssueFilter(issue: BeadIssue, filters: IssueFilterState): boolean {
  const status = issue.status || 'open';
  if (!filters.statuses.has(status)) {
    return false;
  }
  if (filters.priority !== 'all' && String(issue.priority ?? 2) !== filters.priority) {
    return false;
  }
  if (filters.issueType && filters.issueType !== 'all') {
    const issueType = (issue.issue_type || 'task').toLowerCase();
    if (issueType !== filters.issueType.toLowerCase()) {
      return false;
    }
  }
  const query = filters.search.trim().toLowerCase();
  if (!query) {
    return true;
  }
  const haystack = [
    issue.id,
    issue.title,
    issue.assignee || '',
    issue.await_type || '',
    issue.await_id || '',
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

export interface BeadBlockedEntry {
  id: string;
  title: string;
  status: string;
  priority: number;
  issue_type: string;
  blocked_by_count: number;
  blocked_by: string[];
}

export interface BeadStatsSummary {
  total_issues: number;
  open_issues: number;
  in_progress_issues: number;
  blocked_issues: number;
  closed_issues: number;
  ready_issues: number;
}

export interface BeadTreeNode extends BeadIssue {
  depth: number;
  children: BeadTreeNode[];
  blockedBy: string[];
}

export interface BeadEdge {
  from: string;
  to: string;
  type: string;
}

export interface BeadSnapshot {
  testEnv: string;
  workspace: string;
  issues: BeadIssue[];
  blocked: BeadBlockedEntry[];
  stats: BeadStatsSummary;
  etag: string;
}

export interface CompletionStats {
  total: number;
  closed: number;
}

export const TREE_STATUS_OPTIONS = ['open', 'in_progress', 'blocked', 'closed'] as const;
export type TreeStatus = (typeof TREE_STATUS_OPTIONS)[number];

export interface TreeFilterState {
  search: string;
  statuses: Set<string>;
  priority: string;
  issueType?: string;
}

export interface ScopeOption {
  id: string;
  label: string;
  depth: number;
  count: number;
  kind: 'epic' | 'structure';
}

/**
 * Build a nested tree of epics and child tasks from flat Beads issues.
 */
export function buildEpicTree(issues: BeadIssue[]): { roots: BeadTreeNode[]; edges: BeadEdge[] } {
  const byId = new Map<string, BeadTreeNode>();
  const edges: BeadEdge[] = [];

  for (const issue of issues) {
    byId.set(issue.id, { ...issue, depth: 0, children: [], blockedBy: [...(issue.blocked_by ?? [])] });
  }

  const hasParent = new Set<string>();
  for (const issue of issues) {
    const node = byId.get(issue.id);
    if (!node) continue;
    const deps = Array.isArray(issue.dependencies) ? issue.dependencies : [];
    for (const dep of deps) {
      const targetId = dep.depends_on_id || dep.target || '';
      const depType = dep.type || 'blocks';
      if (!targetId) continue;
      edges.push({ from: issue.id, to: targetId, type: depType });
      if (depType === 'parent-child') {
        const parent = byId.get(targetId);
        if (parent && parent.id !== node.id) {
          parent.children.push(node);
          hasParent.add(issue.id);
        }
      } else if (depType === 'blocks' && !node.blockedBy.includes(targetId)) {
        node.blockedBy.push(targetId);
      }
    }
  }

  for (const issue of issues) {
    if (hasParent.has(issue.id) || !issue.parent || issue.parent === issue.id) continue;
    const node = byId.get(issue.id);
    const parent = byId.get(issue.parent);
    if (node && parent) {
      parent.children.push(node);
      hasParent.add(issue.id);
    }
  }

  const roots: BeadTreeNode[] = [];
  for (const issue of issues) {
    if (!hasParent.has(issue.id)) {
      const rootNode = byId.get(issue.id);
      if (rootNode) roots.push(rootNode);
    }
  }

  const visited = new Set<string>();
  function assignDepth(node: BeadTreeNode, depth: number): void {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    node.depth = depth;
    for (const child of node.children) {
      assignDepth(child, depth + 1);
    }
  }

  for (const root of roots) {
    assignDepth(root, 0);
  }
  return { roots, edges };
}

/**
 * Count total and closed nodes inside a tree branch.
 */
export function computeCompletion(
  node: BeadTreeNode,
  visited: Set<string> = new Set()
): CompletionStats {
  if (visited.has(node.id)) {
    return { total: 0, closed: 0 };
  }
  const nextVisited = new Set(visited);
  nextVisited.add(node.id);
  let total = 1;
  let closed = node.status === 'closed' ? 1 : 0;
  for (const child of node.children) {
    const sub = computeCompletion(child, nextVisited);
    total += sub.total;
    closed += sub.closed;
  }
  return { total, closed };
}

/**
 * Format a read-only quote snippet for Antigravity chat context pills.
 */
export function formatQuotePayload(issue: BeadIssue): string {
  const status = issue.status || 'open';
  const priority = issue.priority !== undefined ? `P${issue.priority}` : 'P2';
  return `[Bead ${issue.id}] (${priority} | ${status}) ${issue.title || ''}`.trim();
}

/**
 * Return true when an issue matches the active Epic Tree filters.
 */
export function matchesTreeFilter(issue: BeadIssue, filters: TreeFilterState): boolean {
  const query = filters.search.trim().toLowerCase();
  if (query) {
    const haystack = [issue.id, issue.title, issue.description || '', issue.assignee || '']
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(query)) return false;
  }

  if (filters.statuses.size === 0) {
    return false;
  }
  const status = issue.status || 'open';
  const allDefaultSelected = TREE_STATUS_OPTIONS.every((opt) => filters.statuses.has(opt));
  if (!allDefaultSelected && !filters.statuses.has(status)) {
    return false;
  }

  if (filters.priority !== 'all') {
    const priority = String(issue.priority ?? 2);
    if (priority !== filters.priority) return false;
  }

  if (filters.issueType && filters.issueType !== 'all') {
    const issueType = (issue.issue_type || 'task').toLowerCase();
    if (issueType !== filters.issueType.toLowerCase()) return false;
  }

  return true;
}

function filterTreeBranch(
  node: BeadTreeNode,
  filters: TreeFilterState,
  visited: Set<string> = new Set()
): BeadTreeNode | null {
  if (visited.has(node.id)) {
    return null;
  }
  const nextVisited = new Set(visited);
  nextVisited.add(node.id);
  const filteredChildren = node.children
    .map((child) => filterTreeBranch(child, filters, nextVisited))
    .filter((child): child is BeadTreeNode => child !== null);

  if (matchesTreeFilter(node, filters) || filteredChildren.length > 0) {
    return { ...node, children: filteredChildren };
  }
  return null;
}

/**
 * Filter the nested Epic Tree while keeping ancestors of matching descendants.
 */
export function filterEpicTree(issues: BeadIssue[], filters: TreeFilterState): BeadTreeNode[] {
  return buildEpicTree(issues)
    .roots.map((root) => filterTreeBranch(root, filters))
    .filter((root): root is BeadTreeNode => root !== null);
}

/**
 * Collect an issue and all recursive child IDs in its hierarchy subtree.
 */
export function collectSubtreeIssueIds(issues: BeadIssue[], rootId: string): Set<string> {
  const knownIds = new Set(issues.map((issue) => issue.id));
  if (!knownIds.has(rootId)) return new Set();

  const childrenByParent = new Map<string, string[]>();
  const addChild = (parentId: string, childId: string): void => {
    if (!knownIds.has(parentId) || parentId === childId) return;
    const list = childrenByParent.get(parentId) || [];
    if (!list.includes(childId)) {
      list.push(childId);
      childrenByParent.set(parentId, list);
    }
  };

  for (const issue of issues) {
    let hasParentEdge = false;
    for (const dep of issue.dependencies || []) {
      const targetId = dep.depends_on_id || dep.target || '';
      if ((dep.type || 'blocks') === 'parent-child' && targetId) {
        addChild(targetId, issue.id);
        hasParentEdge = true;
      }
    }
    if (!hasParentEdge && issue.parent) {
      addChild(issue.parent, issue.id);
    }
  }

  const visited = new Set<string>();
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current)) continue;
    visited.add(current);
    for (const childId of childrenByParent.get(current) || []) {
      if (!visited.has(childId)) queue.push(childId);
    }
  }
  return visited;
}

/**
 * List epics and parent structures in pre-order for scope selectors.
 */
export function listHierarchyScopeOptions(issues: BeadIssue[]): ScopeOption[] {
  const { roots } = buildEpicTree(issues);
  const options: ScopeOption[] = [];
  const visited = new Set<string>();

  function visit(node: BeadTreeNode): void {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    if (node.issue_type === 'epic' || node.children.length > 0) {
      const count = computeCompletion(node).total;
      const prefix = node.depth > 0 ? `${'  '.repeat(node.depth)}|- ` : '';
      options.push({
        id: node.id,
        label: `${prefix}${node.id}: ${node.title} (${count})`,
        depth: node.depth,
        count,
        kind: 'epic',
      });
    }
    for (const child of node.children) {
      visit(child);
    }
  }

  for (const root of roots) {
    visit(root);
  }
  return options;
}
