// @scry.entry
// id: src.ui-app~d94924b2
// kind: code
// summary: >-
//   Coordinate the 4-tab Beads Visualizer shell, live refresh, filters, and inspector bridge.
//   Also: ui, app, tabs, live-refresh, inspector, quote-pill, typescript
// status: active
// weight: 0.85
// tags: ["topic:ui", "ui", "scope:src", "src", "beads", "inspector", "typescript"]
// rationale: >-
//   Binds the Epic Tree, Dependency DAG, Workflow Board, Gates view, and Issue Inspector together.
// applies: initializing visualizer ui, switching tabs, polling beads snapshots
// seeded_questions:
//   - "How does app.ts coordinate tab views, live polling, and inspector actions?"
//   - "src/ui/app.ts renderAllViews"
// extras:
//   code_hash: 488659702847796f
// @scry.entry.end

import { formatQuotePayload, type BeadIssue, type BeadSnapshot } from '../core/graph.js';
import { LANE_KEYS } from '../core/lanes.js';
import type {
  AutonomousControlAction,
  ManagedAgentRuntime,
  SidecarStateSnapshot,
} from '../../sidecars/beads-gatekeeper/types.js';
import {
  createHostBridge,
  formatExcerptQuote,
  formatInlineQuotesPayload,
  type InlineQuoteItem,
} from './host-bridge.js';
import { renderBoardView, type BoardViewState } from './views/board.js';
import { renderDagView, type DagViewState } from './views/dag.js';
import { renderGatesView, type GatesFilterState } from './views/gates.js';
import { renderInspector } from './views/inspector.js';
import { SelectionQuotePopover } from './views/quote-popover.js';
import { TREE_STATUS_OPTIONS, renderEpicTreeView, type TreeFilterState } from './views/tree.js';

type TabKey = 'tree' | 'dag' | 'board' | 'gates';

const bridge = createHostBridge();
let currentSnapshot: BeadSnapshot | null = null;
let currentSidecarState: SidecarStateSnapshot | null = null;
let selectedIssue: BeadIssue | null = null;
let selectedWorkspace = '';
let activeTab: TabKey = 'tree';
let pollTimer: number | null = null;
let autoPollEnabled = true;
let isRefreshing = false;
let snapshotRequestId = 0;
let selectionRequestId = 0;
let lastLoadError: string | null = null;
let quotePopover: SelectionQuotePopover | null = null;
let inlineQuotes: InlineQuoteItem[] = [];
let nextQuoteSeq = 1;

const gatesFilters: GatesFilterState = {
  awaitType: 'all',
  monitorStatus: 'all',
};

const collapsedIds = new Set<string>();
const treeFilters: TreeFilterState = {
  search: '',
  statuses: new Set<string>(TREE_STATUS_OPTIONS),
  priority: 'all',
};
const dagState: DagViewState = {
  visibleTypes: new Set(['blocks', 'parent-child', 'discovered-from', 'relates-to']),
  zoom: 1,
  scopeId: 'all',
  includeExternal: false,
};
const boardState: BoardViewState = {
  groupBy: 'all',
  filters: {
    search: '',
    epic: 'all',
    priority: 'all',
    assignee: 'all',
    visibleLanes: new Set(LANE_KEYS),
  },
};

function setActionStatus(text: string): void {
  const statusEl = document.getElementById('action-status');
  if (statusEl) statusEl.textContent = text;
}

function renderLoadError(message: string): void {
  const panel = document.getElementById(`view-${activeTab}`);
  if (!panel) return;
  const box = document.createElement('div');
  box.className = 'bv-load-error';
  box.dataset.testid = 'bv-load-error';
  box.textContent = message;
  panel.replaceChildren(box);
}

function resetWorkspaceViewState(): void {
  selectionRequestId += 1;
  currentSnapshot = null;
  selectedIssue = null;
  lastLoadError = null;
  dagState.scopeId = 'all';
  dagState.includeExternal = false;
  boardState.filters.epic = 'all';
  boardState.filters.assignee = 'all';

  const tabKeys: TabKey[] = ['tree', 'dag', 'board', 'gates'];
  for (const key of tabKeys) {
    document.getElementById(`view-${key}`)?.replaceChildren();
  }

  const bodyEl = document.getElementById('inspector-body');
  if (bodyEl) {
    bodyEl.textContent = 'Select an epic or task to inspect details.';
  }
  const quoteBtn = document.getElementById('quote-btn') as HTMLButtonElement | null;
  if (quoteBtn) quoteBtn.disabled = true;

  const badgeEl = document.querySelector('[data-testid="bv-workspace-badge"]');
  if (badgeEl) badgeEl.textContent = 'loading...';
}

function renderInlineQuoteList(): void {
  const listEl = document.getElementById('quote-list');
  const previewEl = document.getElementById('quote-preview');
  const clearBtn = document.getElementById('quote-clear-btn');
  const sendAllBtn = document.getElementById('quote-send-all-btn');
  const combined = formatInlineQuotesPayload(inlineQuotes);

  if (previewEl) {
    previewEl.textContent = combined;
  }
  clearBtn?.classList.toggle('is-hidden', inlineQuotes.length === 0);
  sendAllBtn?.classList.toggle('is-hidden', inlineQuotes.length === 0);

  if (!listEl) return;
  listEl.replaceChildren();
  inlineQuotes.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'bv-quote-card';
    card.setAttribute('data-testid', `bv-quote-card-${index}`);

    const head = document.createElement('div');
    head.className = 'bv-quote-card-head';

    const title = document.createElement('span');
    title.className = 'bv-badge';
    title.textContent = item.label || `Excerpt ${index + 1}`;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'bv-btn bv-btn-sm';
    removeBtn.textContent = 'Remove';
    removeBtn.setAttribute('data-testid', `bv-quote-remove-${index}`);
    removeBtn.addEventListener('click', () => {
      inlineQuotes = inlineQuotes.filter((q) => q.id !== item.id);
      renderInlineQuoteList();
      void bridge.syncQuotes(inlineQuotes);
      setActionStatus('Removed quote from inline comment list.');
    });

    head.append(title, removeBtn);

    const excerpt = document.createElement('div');
    excerpt.className = 'bv-muted-label';
    excerpt.textContent = item.excerpt.slice(0, 140);

    const commentInput = document.createElement('input');
    commentInput.type = 'text';
    commentInput.className = 'bv-input';
    commentInput.placeholder = 'Add inline comment...';
    commentInput.value = item.comment;
    commentInput.setAttribute('data-testid', `bv-quote-comment-input-${index}`);
    commentInput.addEventListener('input', () => {
      item.comment = commentInput.value;
      const updated = formatInlineQuotesPayload(inlineQuotes);
      if (previewEl) previewEl.textContent = updated;
      void bridge.syncQuotes(inlineQuotes);
    });

    card.append(head, excerpt, commentInput);
    listEl.appendChild(card);
  });
}

async function addInlineQuote(excerpt: string, label?: string, comment = ''): Promise<void> {
  inlineQuotes.push({
    id: `q-${nextQuoteSeq++}`,
    label,
    excerpt,
    comment,
  });
  renderInlineQuoteList();
  await bridge.syncQuotes(inlineQuotes);
  setActionStatus(
    label ? `Prepared quote pill for ${label} (${inlineQuotes.length} total).` : `Attached quote pill to chat (${inlineQuotes.length} total).`
  );
}

async function handleQuote(issue: BeadIssue): Promise<void> {
  await addInlineQuote(formatQuotePayload(issue), issue.id, '');
}

async function handleAgentMessage(issue: BeadIssue, target: 'current' | 'new'): Promise<void> {
  const msg = `Regarding ${issue.id} (${issue.title}) [${issue.status ?? 'open'}]: please review and proceed.`;
  const result = await bridge.sendAgentMessage(msg, target);
  setActionStatus(result);
}

async function selectIssue(issue: BeadIssue): Promise<void> {
  const reqId = ++selectionRequestId;
  const targetWorkspace = selectedWorkspace;
  selectedIssue = issue;
  const bodyEl = document.getElementById('inspector-body');
  const quoteBtn = document.getElementById('quote-btn') as HTMLButtonElement | null;
  if (!bodyEl || !quoteBtn || !currentSnapshot) return;

  quoteBtn.disabled = false;

  let comments = issue.comments || [];
  try {
    const fetched = await bridge.fetchIssueComments(issue.id, targetWorkspace || undefined);
    if (fetched.length > 0) comments = fetched;
  } catch {
    // Keep snapshot comments when detail fetch is unavailable.
  }

  if (reqId !== selectionRequestId || !currentSnapshot || selectedWorkspace !== targetWorkspace) {
    return;
  }

  renderInspector(bodyEl, issue, comments, currentSnapshot, {
    onSelectIssue: (targetIssue) => void selectIssue(targetIssue),
    onQuoteIssue: (targetIssue) => void handleQuote(targetIssue),
    onMessageAgent: (targetIssue, target) => void handleAgentMessage(targetIssue, target),
    onCopyText: (text) => {
      setActionStatus(`Spec path: ${text}`);
    },
  });

  renderAllViews();
}

function switchTab(nextTab: TabKey): void {
  activeTab = nextTab;
  const tabKeys: TabKey[] = ['tree', 'dag', 'board', 'gates'];
  for (const key of tabKeys) {
    const tabBtn = document.getElementById(`tab-${key}`);
    const panel = document.getElementById(`view-${key}`);
    if (tabBtn) tabBtn.classList.toggle('is-active', key === activeTab);
    if (panel) panel.classList.toggle('is-hidden', key !== activeTab);
  }
  const treeToolbar = document.getElementById('tree-toolbar');
  if (treeToolbar) {
    treeToolbar.classList.toggle('is-hidden', activeTab === 'board');
  }
  renderAllViews();
}

function renderAllViews(): void {
  if (!currentSnapshot) {
    if (lastLoadError) {
      renderLoadError(lastLoadError);
    }
    return;
  }
  const selectedId = selectedIssue ? selectedIssue.id : null;

  const treeEl = document.getElementById('view-tree');
  if (treeEl && activeTab === 'tree') {
    renderEpicTreeView(
      treeEl,
      currentSnapshot,
      selectedId,
      collapsedIds,
      treeFilters,
      (issue) => void selectIssue(issue),
      (id) => {
        if (collapsedIds.has(id)) collapsedIds.delete(id);
        else collapsedIds.add(id);
        renderAllViews();
      },
      (anchor, issue) => {
        quotePopover?.openForElement(anchor, formatQuotePayload(issue), issue.id);
      }
    );
  }

  const dagEl = document.getElementById('view-dag');
  if (dagEl && activeTab === 'dag') {
    renderDagView(
      dagEl,
      currentSnapshot,
      selectedId,
      dagState,
      (issue) => void selectIssue(issue),
      () => renderAllViews(),
      treeFilters
    );
  }

  const boardEl = document.getElementById('view-board');
  if (boardEl && activeTab === 'board') {
    renderBoardView(
      boardEl,
      currentSnapshot,
      selectedId,
      boardState,
      () => renderAllViews(),
      (issue) => void selectIssue(issue)
    );
  }

  const gatesEl = document.getElementById('view-gates');
  if (gatesEl && activeTab === 'gates') {
    renderGatesView(
      gatesEl,
      currentSnapshot,
      selectedId,
      (issue) => void selectIssue(issue),
      (issue) => void handleQuote(issue),
      (issue) => void handleAgentMessage(issue, 'current'),
      currentSidecarState,
      (issue) => void handleResolveGate(issue),
      (beadId, runtime, prompt) => void handleSpawnAgent(beadId, runtime, prompt),
      (epicId, runtime, prompt) => void handleDriveEpic(epicId, runtime, prompt),
      (action, targetId, reason) => void handleAutonomousControl(action, targetId, reason),
      treeFilters,
      gatesFilters,
      () => renderAllViews(),
      (action) => void handleGateWatch(action)
    );
  }
}

async function handleGateWatch(action: 'check_now' | 'start' | 'stop'): Promise<void> {
  try {
    const status = await bridge.gateWatch(action, selectedWorkspace || undefined);
    setActionStatus(status);
    await refreshSnapshot(true);
  } catch (err) {
    setActionStatus(`Gate watch failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleResolveGate(issue: BeadIssue): Promise<void> {
  try {
    const status = await bridge.resolveGate(
      issue.id,
      `Approved from Beads Visualizer UI for ${issue.id}.`,
      selectedWorkspace || undefined
    );
    setActionStatus(status);
  } catch (err) {
    setActionStatus(`Gate resolve failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleSpawnAgent(
  beadId: string,
  runtime: ManagedAgentRuntime,
  prompt: string
): Promise<void> {
  try {
    const status = await bridge.spawnAgent(beadId, runtime, prompt, selectedWorkspace || undefined);
    setActionStatus(status);
  } catch (err) {
    setActionStatus(`Spawn worker failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleDriveEpic(
  epicId: string,
  runtime: ManagedAgentRuntime,
  prompt: string
): Promise<void> {
  try {
    const status = await bridge.driveEpic(epicId, runtime, prompt, selectedWorkspace || undefined);
    setActionStatus(status);
  } catch (err) {
    setActionStatus(`Drive epic failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function handleAutonomousControl(
  action: AutonomousControlAction,
  targetId: string,
  reason?: string
): Promise<void> {
  try {
    const status = await bridge.autonomousControl(action, targetId, reason, selectedWorkspace || undefined);
    setActionStatus(status);
  } catch (err) {
    setActionStatus(`Autonomous control failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function loadWorkspaces(): Promise<void> {
  const selectEl = document.getElementById('workspace-select') as HTMLSelectElement | null;
  if (!selectEl) return;
  try {
    const workspaces = await bridge.fetchWorkspaces();
    selectEl.replaceChildren();
    for (const ws of workspaces) {
      const opt = document.createElement('option');
      opt.value = ws;
      opt.textContent = ws;
      selectEl.appendChild(opt);
    }
    if (workspaces.length > 0 && !selectedWorkspace) {
      selectedWorkspace = workspaces[0] || '';
      selectEl.value = selectedWorkspace;
    }
  } catch {
    // Ignore workspace dropdown errors during initialization.
  }
}

function clearPollTimer(): void {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function scheduleNextPoll(): void {
  clearPollTimer();
  if (!autoPollEnabled) return;
  pollTimer = window.setTimeout(() => {
    pollTimer = null;
    void refreshSnapshot(false, true);
  }, 5000);
}

async function refreshSnapshot(forceFull = false, fromAutoPoll = false): Promise<void> {
  if (fromAutoPoll && isRefreshing) {
    return;
  }

  const badgeEl = document.querySelector('[data-testid="bv-workspace-badge"]');
  const bannerEl = document.querySelector('[data-testid="bv-env-banner"]');
  const statusEl = document.getElementById('action-status');
  const reqId = ++snapshotRequestId;
  clearPollTimer();
  isRefreshing = true;

  try {
    const etag = forceFull ? undefined : currentSnapshot?.etag;
    const data = await bridge.fetchSnapshot(etag, selectedWorkspace || undefined);
    if (reqId !== snapshotRequestId) return;
    if (data.unchanged) {
      lastLoadError = null;
      if (statusEl?.textContent?.startsWith('Snapshot load failed:')) {
        setActionStatus('');
      }
      return;
    }

    currentSnapshot = data;
    lastLoadError = null;
    try {
      currentSidecarState = await bridge.fetchSidecarStatus();
    } catch {
      // Keep core snapshot views active if sidecar status is unavailable.
    }
    if (badgeEl) badgeEl.textContent = data.workspace;
    if (bannerEl) {
      bannerEl.textContent = data.testEnv === 'synthetic' ? 'Synthetic Test Environment' : 'Live Mode';
    }
    if (statusEl?.textContent?.startsWith('Snapshot load failed:')) {
      setActionStatus('');
    }

    if (selectedIssue) {
      const updated = data.issues.find((item) => item.id === selectedIssue?.id);
      if (updated) selectedIssue = updated;
    }
    renderAllViews();
  } catch (err) {
    if (reqId !== snapshotRequestId) return;
    const message = err instanceof Error ? err.message : String(err);
    lastLoadError = message;
    setActionStatus(`Snapshot load failed: ${message}`);
    if (badgeEl && (!currentSnapshot || badgeEl.textContent === 'loading...')) {
      badgeEl.textContent = selectedWorkspace || 'unavailable';
    }
    if (!currentSnapshot) {
      renderLoadError(message);
    }
  } finally {
    if (reqId === snapshotRequestId) {
      isRefreshing = false;
      scheduleNextPoll();
    }
  }
}

function updateAutoPoll(enabled: boolean): void {
  autoPollEnabled = enabled;
  if (!enabled) {
    clearPollTimer();
    return;
  }
  if (!isRefreshing) {
    scheduleNextPoll();
  }
}

function bindEvents(): void {
  document.getElementById('tab-tree')?.addEventListener('click', () => switchTab('tree'));
  document.getElementById('tab-dag')?.addEventListener('click', () => switchTab('dag'));
  document.getElementById('tab-board')?.addEventListener('click', () => switchTab('board'));
  document.getElementById('tab-gates')?.addEventListener('click', () => switchTab('gates'));

  document.getElementById('refresh-btn')?.addEventListener('click', () => {
    void refreshSnapshot(true);
  });

  document.getElementById('quote-btn')?.addEventListener('click', () => {
    if (selectedIssue) void handleQuote(selectedIssue);
  });

  document.getElementById('quote-clear-btn')?.addEventListener('click', () => {
    inlineQuotes = [];
    renderInlineQuoteList();
    void bridge.clearQuote();
    setActionStatus('Cleared active quote pills.');
  });

  document.getElementById('quote-send-all-btn')?.addEventListener('click', () => {
    const combined = formatInlineQuotesPayload(inlineQuotes);
    if (!combined) return;
    void bridge.sendAgentMessage(combined, 'current').then((res) => {
      setActionStatus(res);
    });
  });

  const searchInput = document.getElementById('search-input') as HTMLInputElement | null;
  searchInput?.addEventListener('input', () => {
    treeFilters.search = searchInput.value;
    renderAllViews();
  });

  const statusCheckboxes = Array.from(
    document.querySelectorAll<HTMLInputElement>('#status-filter input[type="checkbox"]')
  );
  for (const checkbox of statusCheckboxes) {
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) treeFilters.statuses.add(checkbox.value);
      else treeFilters.statuses.delete(checkbox.value);
      renderAllViews();
    });
  }

  const prioritySelect = document.getElementById('priority-filter') as HTMLSelectElement | null;
  prioritySelect?.addEventListener('change', () => {
    treeFilters.priority = prioritySelect.value;
    renderAllViews();
  });

  const workspaceSelect = document.getElementById('workspace-select') as HTMLSelectElement | null;
  workspaceSelect?.addEventListener('change', () => {
    selectedWorkspace = workspaceSelect.value;
    resetWorkspaceViewState();
    void refreshSnapshot(true);
  });

  const autoPollToggle = document.getElementById('auto-poll-toggle') as HTMLInputElement | null;
  autoPollToggle?.addEventListener('change', () => {
    updateAutoPoll(autoPollToggle.checked);
  });
}

async function init(): Promise<void> {
  quotePopover = new SelectionQuotePopover({
    onQuote: async (text, label) => {
      await addInlineQuote(text, label, '');
    },
    onAddComment: async (text, comment, label) => {
      await addInlineQuote(text, label, comment);
    },
    onAsk: async (text, question, target, label) => {
      const excerpt = formatExcerptQuote(text, label);
      const msg = `${excerpt}\n\nQuestion: ${question}`;
      const result = await bridge.sendAgentMessage(msg, target);
      setActionStatus(result);
    },
  });
  bindEvents();
  const autoPollToggle = document.getElementById('auto-poll-toggle') as HTMLInputElement | null;
  autoPollEnabled = autoPollToggle ? autoPollToggle.checked : true;
  await loadWorkspaces();
  await refreshSnapshot(true);
}

void init();
