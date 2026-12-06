// @scry.entry
// id: src.ui-tree~51a43727
// kind: code
// summary: >-
//   Render the collapsible nested Beads epic tree with search, status, and priority filters.
//   Also: ui, tree, epic-hierarchy, filters, progress-bar
// status: active
// weight: 0.85
// tags: ["topic:ui", "ui", "scope:src", "src", "tree", "typescript"]
// rationale: >-
//   Displays L0 meta-epics, L1 sub-epics, and L2 leaf tasks with deterministic completion counts.
// applies: rendering epic tree view, filtering tree nodes, toggling collapse state
// seeded_questions:
//   - "How does tree.ts filter nested nodes while preserving matching descendants?"
//   - "src/ui/views/tree.ts renderEpicTreeView"
// extras:
//   code_hash: 35c8358edbaa9de4
// @scry.entry.end

import {
  TREE_STATUS_OPTIONS,
  computeCompletion,
  filterEpicTree,
  type BeadIssue,
  type BeadSnapshot,
  type BeadTreeNode,
  type TreeFilterState,
} from '../../core/graph.js';

export { TREE_STATUS_OPTIONS, type TreeFilterState };

function renderNodeElement(
  node: BeadTreeNode,
  selectedId: string | null,
  collapsedIds: Set<string>,
  onSelect: (issue: BeadIssue) => void,
  onToggleCollapse: (id: string) => void,
  onQuickQuote?: (anchor: HTMLElement, issue: BeadIssue) => void
): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'bv-node';

  const row = document.createElement('div');
  row.className = 'bv-node-row';

  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsedIds.has(node.id);

  if (hasChildren) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'bv-tree-toggle';
    toggle.setAttribute('data-testid', `tree-toggle-${node.id}`);
    toggle.setAttribute('aria-expanded', String(!isCollapsed));
    toggle.textContent = isCollapsed ? '+' : '-';
    toggle.addEventListener('click', () => onToggleCollapse(node.id));
    row.appendChild(toggle);
  } else {
    const spacer = document.createElement('span');
    spacer.className = 'bv-tree-spacer';
    row.appendChild(spacer);
  }

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'bv-node-btn';
  if (selectedId === node.id) {
    btn.classList.add('is-selected');
  }
  btn.setAttribute('data-testid', `tree-node-${node.id}`);

  const stats = computeCompletion(node);
  const labelWrap = document.createElement('span');
  labelWrap.className = 'bv-node-title-wrap';

  const depthPill = document.createElement('span');
  depthPill.className = 'bv-depth-pill';
  depthPill.textContent = `L${node.depth}`;

  const labelText = document.createElement('span');
  labelText.textContent = `${node.id}: ${node.title}`;
  labelWrap.append(depthPill, labelText);

  const meta = document.createElement('span');
  meta.className = 'bv-meta';
  meta.textContent = `P${node.priority ?? 2} | ${node.status ?? 'open'} (${stats.closed}/${stats.total})`;

  const progressTrack = document.createElement('span');
  progressTrack.className = 'bv-progress-track';
  const progressFill = document.createElement('span');
  progressFill.className = 'bv-progress-fill';
  const pct = stats.total > 0 ? Math.round((stats.closed / stats.total) * 100) : 0;
  progressFill.style.width = `${pct}%`;
  progressTrack.appendChild(progressFill);

  const bottomRow = document.createElement('span');
  bottomRow.className = 'bv-node-bottom';
  bottomRow.append(meta, progressTrack);

  btn.append(labelWrap, bottomRow);
  btn.addEventListener('click', () => onSelect(node));
  row.appendChild(btn);

  if (onQuickQuote) {
    const quoteTrigger = document.createElement('button');
    quoteTrigger.type = 'button';
    quoteTrigger.className = 'bv-btn bv-btn-sm bv-quick-quote-btn';
    quoteTrigger.textContent = 'Quote';
    quoteTrigger.setAttribute('data-testid', `quote-element-${node.id}`);
    quoteTrigger.setAttribute('aria-label', `Quote or ask about ${node.id}`);
    quoteTrigger.addEventListener('click', (event) => {
      event.stopPropagation();
      onQuickQuote(quoteTrigger, node);
    });
    row.appendChild(quoteTrigger);
  }

  wrapper.appendChild(row);

  if (hasChildren && !isCollapsed) {
    const childrenWrap = document.createElement('div');
    childrenWrap.className = 'bv-node-children';
    for (const child of node.children) {
      childrenWrap.appendChild(
        renderNodeElement(child, selectedId, collapsedIds, onSelect, onToggleCollapse, onQuickQuote)
      );
    }
    wrapper.appendChild(childrenWrap);
  }

  return wrapper;
}

/**
 * Render the Epic Tree panel into the target container element.
 */
export function renderEpicTreeView(
  container: HTMLElement,
  snapshot: BeadSnapshot,
  selectedId: string | null,
  collapsedIds: Set<string>,
  filters: TreeFilterState,
  onSelect: (issue: BeadIssue) => void,
  onToggleCollapse: (id: string) => void,
  onQuickQuote?: (anchor: HTMLElement, issue: BeadIssue) => void
): void {
  container.replaceChildren();
  const roots = filterEpicTree(snapshot.issues, filters);

  if (roots.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'bv-empty-state';
    empty.textContent = 'No epics or tasks match the active filters.';
    container.appendChild(empty);
    return;
  }

  for (const root of roots) {
    container.appendChild(
      renderNodeElement(root, selectedId, collapsedIds, onSelect, onToggleCollapse, onQuickQuote)
    );
  }
}
