// @scry.entry
// id: src.ui-board~fb6a96e2
// kind: code
// summary: >-
//   Render the four-lane Workflow Board with All, By Epic, and By Assignee grouping.
//   Also: ui, board, workflow-lanes, grouping, kanban
// status: active
// weight: 0.85
// tags: ["topic:ui", "ui", "scope:src", "src", "lanes", "typescript"]
// rationale: >-
//   Groups Ready, In Progress, Blocked, and Closed items in a read-only four-column board.
// applies: rendering workflow board lanes, switching group-by mode
// seeded_questions:
//   - "How does board.ts classify and group issues across the four workflow lanes?"
//   - "src/ui/views/board.ts renderBoardView"
// extras:
//   code_hash: f038cb656bc01903
// @scry.entry.end

import { listHierarchyScopeOptions, type BeadIssue, type BeadSnapshot } from '../../core/graph.js';
import {
  LANE_KEYS,
  filterWorkflowLanes,
  groupLaneItems,
  listBoardAssignees,
  type BoardFilterState,
  type LaneGroupBy,
  type LaneKey,
} from '../../core/lanes.js';

export interface BoardViewState {
  groupBy: LaneGroupBy;
  filters: BoardFilterState;
  tasksOnly?: boolean;
  compact?: boolean;
  collapsedLanes?: Set<LaneKey>;
  laneLimits?: Partial<Record<LaneKey, number>>;
}

interface BoardDomRefs {
  state: BoardViewState;
  onStateChange: () => void;
  searchInput: HTMLInputElement;
  epicSelect: HTMLSelectElement;
  prioritySelect: HTMLSelectElement;
  assigneeSelect: HTMLSelectElement;
  groupSelect: HTMLSelectElement;
  tasksOnlyCheckbox: HTMLInputElement;
  densityCheckbox: HTMLInputElement;
  laneCheckboxes: Map<LaneKey, HTMLInputElement>;
  grid: HTMLDivElement;
}

const boardRefsMap = new WeakMap<HTMLElement, BoardDomRefs>();

const LANE_DEFS: ReadonlyArray<{ key: LaneKey; label: string }> = [
  { key: 'ready', label: 'Ready' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'blocked', label: 'Blocked' },
  { key: 'closed', label: 'Closed' },
];

function syncSelectOptions(
  selectEl: HTMLSelectElement,
  items: Array<{ value: string; text: string }>,
  currentValue: string
): void {
  const same =
    selectEl.options.length === items.length &&
    items.every((item, idx) => {
      const opt = selectEl.options[idx];
      return opt && opt.value === item.value && opt.textContent === item.text;
    });

  if (!same) {
    selectEl.replaceChildren();
    for (const item of items) {
      const el = document.createElement('option');
      el.value = item.value;
      el.textContent = item.text;
      selectEl.appendChild(el);
    }
  }
  selectEl.value = currentValue;
}

function createBoardDom(
  container: HTMLElement,
  state: BoardViewState,
  onStateChange: () => void
): BoardDomRefs {
  container.replaceChildren();

  const toolbar = document.createElement('div');
  toolbar.className = 'bv-subtoolbar bv-board-toolbar';
  toolbar.setAttribute('data-testid', 'board-toolbar');

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'bv-input';
  searchInput.placeholder = 'Search id, title, or assignee...';
  searchInput.setAttribute('data-testid', 'board-search-input');
  searchInput.setAttribute('aria-label', 'Board search');

  const epicSelect = document.createElement('select');
  epicSelect.className = 'bv-select';
  epicSelect.setAttribute('data-testid', 'board-epic-filter');
  epicSelect.setAttribute('aria-label', 'Board epic filter');

  const prioritySelect = document.createElement('select');
  prioritySelect.className = 'bv-select';
  prioritySelect.setAttribute('data-testid', 'board-priority-filter');
  prioritySelect.setAttribute('aria-label', 'Board priority filter');
  syncSelectOptions(
    prioritySelect,
    [
      { value: 'all', text: 'All Priorities' },
      { value: '0', text: 'P0' },
      { value: '1', text: 'P1' },
      { value: '2', text: 'P2' },
      { value: '3', text: 'P3' },
    ],
    state.filters.priority
  );

  const assigneeSelect = document.createElement('select');
  assigneeSelect.className = 'bv-select';
  assigneeSelect.setAttribute('data-testid', 'board-assignee-filter');
  assigneeSelect.setAttribute('aria-label', 'Board assignee filter');

  const groupLabel = document.createElement('label');
  groupLabel.className = 'bv-select-label';
  groupLabel.textContent = 'Group By: ';

  const groupSelect = document.createElement('select');
  groupSelect.className = 'bv-select';
  groupSelect.setAttribute('data-testid', 'board-group-select');
  syncSelectOptions(
    groupSelect,
    [
      { value: 'all', text: 'All' },
      { value: 'epic', text: 'By Epic' },
      { value: 'assignee', text: 'By Assignee' },
    ],
    state.groupBy
  );
  groupLabel.appendChild(groupSelect);

  const laneGroup = document.createElement('div');
  laneGroup.className = 'bv-filter-group bv-status-group';
  laneGroup.setAttribute('role', 'group');
  laneGroup.setAttribute('aria-label', 'Visible lanes');
  laneGroup.setAttribute('data-testid', 'board-lane-filter');

  const laneCheckboxes = new Map<LaneKey, HTMLInputElement>();
  for (const def of LANE_DEFS) {
    const label = document.createElement('label');
    label.className = 'bv-checkbox-label';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = def.key;
    cb.checked = state.filters.visibleLanes.has(def.key);
    cb.setAttribute('data-testid', `board-lane-${def.key}`);
    const text = document.createElement('span');
    text.textContent = def.label;
    label.append(cb, text);
    laneGroup.appendChild(label);
    laneCheckboxes.set(def.key, cb);
  }

  const tasksOnlyLabel = document.createElement('label');
  tasksOnlyLabel.className = 'bv-checkbox-label';
  const tasksOnlyCheckbox = document.createElement('input');
  tasksOnlyCheckbox.type = 'checkbox';
  tasksOnlyCheckbox.checked = Boolean(state.tasksOnly);
  tasksOnlyCheckbox.setAttribute('data-testid', 'board-tasks-only');
  const tasksOnlyText = document.createElement('span');
  tasksOnlyText.textContent = 'Tasks Only';
  tasksOnlyLabel.append(tasksOnlyCheckbox, tasksOnlyText);

  const densityLabel = document.createElement('label');
  densityLabel.className = 'bv-checkbox-label';
  const densityCheckbox = document.createElement('input');
  densityCheckbox.type = 'checkbox';
  densityCheckbox.checked = state.compact ?? true;
  densityCheckbox.setAttribute('data-testid', 'board-density-toggle');
  const densityText = document.createElement('span');
  densityText.textContent = 'Compact';
  densityLabel.append(densityCheckbox, densityText);

  toolbar.append(
    searchInput,
    epicSelect,
    prioritySelect,
    assigneeSelect,
    groupLabel,
    tasksOnlyLabel,
    densityLabel,
    laneGroup
  );

  const grid = document.createElement('div');
  grid.className = 'bv-board-grid';
  grid.setAttribute('data-testid', 'board-grid');

  container.append(toolbar, grid);

  const refs: BoardDomRefs = {
    state,
    onStateChange,
    searchInput,
    epicSelect,
    prioritySelect,
    assigneeSelect,
    groupSelect,
    tasksOnlyCheckbox,
    densityCheckbox,
    laneCheckboxes,
    grid,
  };

  searchInput.addEventListener('input', () => {
    refs.state.filters.search = searchInput.value;
    refs.onStateChange();
  });
  epicSelect.addEventListener('change', () => {
    refs.state.filters.epic = epicSelect.value;
    refs.onStateChange();
  });
  prioritySelect.addEventListener('change', () => {
    refs.state.filters.priority = prioritySelect.value;
    refs.onStateChange();
  });
  assigneeSelect.addEventListener('change', () => {
    refs.state.filters.assignee = assigneeSelect.value;
    refs.onStateChange();
  });
  groupSelect.addEventListener('change', () => {
    refs.state.groupBy = groupSelect.value as LaneGroupBy;
    refs.onStateChange();
  });
  tasksOnlyCheckbox.addEventListener('change', () => {
    refs.state.tasksOnly = tasksOnlyCheckbox.checked;
    refs.onStateChange();
  });
  densityCheckbox.addEventListener('change', () => {
    refs.state.compact = densityCheckbox.checked;
    refs.onStateChange();
  });
  for (const [laneKey, cb] of laneCheckboxes.entries()) {
    cb.addEventListener('change', () => {
      if (cb.checked) refs.state.filters.visibleLanes.add(laneKey);
      else refs.state.filters.visibleLanes.delete(laneKey);
      refs.onStateChange();
    });
  }

  boardRefsMap.set(container, refs);
  return refs;
}

/**
 * Render the Workflow Board with filters, grouping, and visible lanes.
 */
export function renderBoardView(
  container: HTMLElement,
  snapshot: BeadSnapshot,
  selectedId: string | null,
  state: BoardViewState,
  onStateChange: () => void,
  onSelect: (issue: BeadIssue) => void
): void {
  const hasMountedDom =
    container.querySelector('[data-testid="board-toolbar"]') !== null &&
    container.querySelector('[data-testid="board-grid"]') !== null;
  let refs = hasMountedDom ? boardRefsMap.get(container) : undefined;
  if (!refs) {
    refs = createBoardDom(container, state, onStateChange);
  } else {
    refs.state = state;
    refs.onStateChange = onStateChange;
  }

  const epicOptions = listHierarchyScopeOptions(snapshot.issues);
  if (state.filters.epic !== 'all' && !epicOptions.some((opt) => opt.id === state.filters.epic)) {
    state.filters.epic = 'all';
  }
  syncSelectOptions(
    refs.epicSelect,
    [
      { value: 'all', text: 'All Epics' },
      ...epicOptions.map((opt) => ({ value: opt.id, text: opt.label })),
    ],
    state.filters.epic
  );

  const assignees = listBoardAssignees(snapshot.issues);
  if (
    state.filters.assignee !== 'all' &&
    state.filters.assignee !== 'unassigned' &&
    !assignees.includes(state.filters.assignee)
  ) {
    state.filters.assignee = 'all';
  }
  syncSelectOptions(
    refs.assigneeSelect,
    [
      { value: 'all', text: 'All Assignees' },
      { value: 'unassigned', text: 'Unassigned' },
      ...assignees.map((name) => ({ value: name, text: name })),
    ],
    state.filters.assignee
  );

  if (refs.searchInput.value !== state.filters.search) {
    refs.searchInput.value = state.filters.search;
  }
  refs.prioritySelect.value = state.filters.priority;
  refs.groupSelect.value = state.groupBy;
  refs.tasksOnlyCheckbox.checked = Boolean(state.tasksOnly);
  refs.densityCheckbox.checked = state.compact ?? true;
  for (const laneKey of LANE_KEYS) {
    const cb = refs.laneCheckboxes.get(laneKey);
    if (cb) cb.checked = state.filters.visibleLanes.has(laneKey);
  }

  const boardIssues = state.tasksOnly
    ? snapshot.issues.filter((item) => (item.issue_type || 'task').toLowerCase() !== 'epic')
    : snapshot.issues;
  const lanes = filterWorkflowLanes(boardIssues, snapshot.blocked, state.filters);
  const visibleDefs = LANE_DEFS.filter((def) => state.filters.visibleLanes.has(def.key));
  const grid = refs.grid;
  grid.replaceChildren();

  if (visibleDefs.length === 0) {
    grid.style.removeProperty('--bv-lane-cols');
    const empty = document.createElement('div');
    empty.className = 'bv-empty-state';
    empty.setAttribute('data-testid', 'board-empty-lanes');
    empty.textContent = 'Select at least one lane to view cards.';
    grid.appendChild(empty);
    return;
  }

  grid.style.setProperty('--bv-lane-cols', String(visibleDefs.length));
  const collapsedLanes = state.collapsedLanes ?? (state.collapsedLanes = new Set());
  const laneLimits = state.laneLimits ?? (state.laneLimits = {});
  const isCompact = state.compact ?? true;

  for (const def of visibleDefs) {
    const col = document.createElement('section');
    col.className = 'bv-lane';
    col.setAttribute('data-testid', `lane-${def.key}`);

    const items = lanes[def.key];
    const isCollapsed = collapsedLanes.has(def.key);
    const header = document.createElement('div');
    header.className = 'bv-lane-header';
    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'bv-lane-collapse-btn';
    collapseBtn.setAttribute('data-testid', `board-lane-collapse-${def.key}`);
    collapseBtn.textContent = `${isCollapsed ? '+' : '-'} ${def.label}`;
    collapseBtn.addEventListener('click', () => {
      if (collapsedLanes.has(def.key)) collapsedLanes.delete(def.key);
      else collapsedLanes.add(def.key);
      onStateChange();
    });
    const count = document.createElement('span');
    count.className = 'bv-badge';
    count.textContent = String(items.length);
    header.append(collapseBtn, count);
    col.appendChild(header);

    if (isCollapsed) {
      grid.appendChild(col);
      continue;
    }

    if (items.length === 0) {
      const emptyLane = document.createElement('div');
      emptyLane.className = 'bv-lane-empty';
      emptyLane.textContent = 'No matching issues.';
      col.appendChild(emptyLane);
      grid.appendChild(col);
      continue;
    }

    const limit = laneLimits[def.key] ?? 12;
    const cappedItems = items.slice(0, limit);
    const groups = groupLaneItems(cappedItems, state.groupBy);
    for (const [groupKey, groupItems] of groups.entries()) {
      if (state.groupBy !== 'all') {
        const groupHeader = document.createElement('div');
        groupHeader.className = 'bv-lane-group-title';
        groupHeader.textContent = groupKey;
        col.appendChild(groupHeader);
      }
      for (const item of groupItems) {
        const typeKey = (item.issue_type || 'task').toLowerCase();
        const statusKey = item.status || 'open';
        const card = document.createElement('button');
        card.type = 'button';
        card.className = isCompact ? 'bv-lane-card is-compact' : 'bv-lane-card';
        if (statusKey === 'in_progress') card.classList.add('is-in-progress');
        if (selectedId === item.id) card.classList.add('is-selected');
        card.setAttribute('data-issue-type', typeKey);
        card.setAttribute('data-status', statusKey);
        card.setAttribute('data-priority', String(item.priority ?? 2));
        card.setAttribute('data-testid', `board-card-${item.id}`);

        const cardId = document.createElement('div');
        cardId.className = 'bv-card-id';
        const typePill = document.createElement('span');
        typePill.className = `bv-type-badge bv-type-${typeKey}`;
        typePill.textContent = typeKey.toUpperCase();
        cardId.append(typePill, document.createTextNode(` ${item.id} | P${item.priority ?? 2}`));

        const cardTitle = document.createElement('div');
        cardTitle.className = 'bv-card-title';
        cardTitle.textContent = item.title;

        card.append(cardId, cardTitle);
        if (!isCompact) {
          const cardMeta = document.createElement('div');
          cardMeta.className = 'bv-card-meta';
          cardMeta.textContent = item.assignee || 'unassigned';
          card.appendChild(cardMeta);
        }
        card.addEventListener('click', () => onSelect(item));
        col.appendChild(card);
      }
    }

    if (items.length > cappedItems.length) {
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'bv-btn bv-btn-sm';
      moreBtn.setAttribute('data-testid', `board-lane-more-${def.key}`);
      moreBtn.textContent = `Show more (${items.length - cappedItems.length} remaining)`;
      moreBtn.addEventListener('click', () => {
        laneLimits[def.key] = limit + 20;
        onStateChange();
      });
      col.appendChild(moreBtn);
    }

    grid.appendChild(col);
  }
}
