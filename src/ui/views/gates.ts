// @scry.entry
// id: src.ui-gates~3709746f
// kind: code
// summary: >-
//   Render the Gates and Approvals view with blocker chips, sidecar monitor, and host bridge actions.
//   Also: ui, gates, approvals, blockers, sidecar, agents, a2a
// status: active
// weight: 0.85
// tags: ["topic:ui", "ui", "scope:src", "src", "gates", "typescript"]
// rationale: >-
//   Surfaces open and resolved gates with blocker links, sidecar health, and worker dispatch controls.
// applies: rendering gates panel, inspecting gate blockers, queuing gate resolution and worker spawns
// seeded_questions:
//   - "How does gates.ts display sidecar health, managed agents, and gate controls?"
//   - "src/ui/views/gates.ts renderGatesView"
// extras:
//   code_hash: 29cf6162acae510c
// @scry.entry.end

import { matchesIssueFilter, type BeadIssue, type BeadSnapshot, type IssueFilterState } from '../../core/graph.js';
import type {
  AutonomousControlAction,
  CreateGateParams,
  GateCreateType,
  ManagedAgentRuntime,
  MonitoredGateRecord,
  SidecarStateSnapshot,
} from '../../../sidecars/beads-gatekeeper/types.js';

export interface GatesFilterState {
  awaitType: string;
  monitorStatus: string;
}

function parseRuntimeValue(value: string): ManagedAgentRuntime {
  if (value === 'agy' || value === 'opencode') return value;
  return 'desktop';
}

/**
 * Render the Gates and Approvals view with sidecar status and worker controls.
 */
export function renderGatesView(
  container: HTMLElement,
  snapshot: BeadSnapshot,
  selectedId: string | null,
  onSelect: (issue: BeadIssue) => void,
  _onQuote: (issue: BeadIssue) => void,
  onSendDecision: (issue: BeadIssue) => void,
  sidecarState?: SidecarStateSnapshot | null,
  onResolveGate?: (issue: BeadIssue) => void,
  onSpawnAgent?: (beadId: string, runtime: ManagedAgentRuntime, prompt: string) => void,
  onDriveEpic?: (epicId: string, runtime: ManagedAgentRuntime, prompt: string) => void,
  onAutonomousControl?: (action: AutonomousControlAction, targetId: string, reason?: string) => void,
  issueFilters?: IssueFilterState,
  gatesFilters?: GatesFilterState,
  onGatesFilterChange?: () => void,
  onGateWatch?: (action: 'check_now' | 'start' | 'stop') => void,
  onCreateGate?: (params: CreateGateParams) => void
): void {
  container.replaceChildren();

  const sidecarPanel = document.createElement('section');
  sidecarPanel.className = 'bv-sidecar-panel';
  sidecarPanel.setAttribute('data-testid', 'bv-sidecar-status');

  const sidecarHeader = document.createElement('h3');
  sidecarHeader.className = 'bv-section-title';
  sidecarHeader.textContent = 'Sidecar Gatekeeper and Workers';
  sidecarPanel.appendChild(sidecarHeader);

  const createCollapsible = (title: string): { details: HTMLDetailsElement; body: HTMLDivElement } => {
    const details = document.createElement('details');
    details.open = true;
    details.className = 'bv-collapsible';
    const summary = document.createElement('summary');
    summary.textContent = title;
    const body = document.createElement('div');
    body.className = 'bv-collapsible-body';
    details.append(summary, body);
    return { details, body };
  };

  const workersSection = createCollapsible('Dolt & Workers');
  const doltGrid = document.createElement('div');
  doltGrid.className = 'bv-sidecar-grid';
  if (sidecarState && sidecarState.doltStates.length > 0) {
    for (const dolt of sidecarState.doltStates) {
      const badge = document.createElement('span');
      badge.className = 'bv-badge';
      badge.textContent = `Dolt ${dolt.database}:${dolt.port} (${dolt.status})`;
      doltGrid.appendChild(badge);
    }
  } else {
    const idleNote = document.createElement('span');
    idleNote.className = 'bv-muted-label';
    idleNote.textContent = 'No opt-in Dolt servers reported by sidecar.';
    doltGrid.appendChild(idleNote);
  }
  workersSection.body.appendChild(doltGrid);

  const agentsWrap = document.createElement('div');
  agentsWrap.className = 'bv-sidecar-agents';
  agentsWrap.setAttribute('data-testid', 'bv-sidecar-agents');
  if (sidecarState && sidecarState.agents.length > 0) {
    for (const agent of sidecarState.agents) {
      const row = document.createElement('div');
      row.className = 'bv-compact-item';
      row.textContent = `${agent.id} | ${agent.runtime} | ${agent.beadId} | ${agent.status}`;
      agentsWrap.appendChild(row);
    }
  } else {
    const none = document.createElement('div');
    none.className = 'bv-muted-label';
    none.textContent = 'No managed workers active.';
    agentsWrap.appendChild(none);
  }
  workersSection.body.appendChild(agentsWrap);
  sidecarPanel.appendChild(workersSection.details);

  const gatesSection = createCollapsible('Monitored Gates & Hooks');
  const monitoredWrap = document.createElement('div');
  monitoredWrap.className = 'bv-sidecar-subsection';
  monitoredWrap.setAttribute('data-testid', 'bv-monitored-gates');
  const monitoredGates = sidecarState?.monitoredGates ?? [];
  if (monitoredGates.length > 0) {
    for (const gate of monitoredGates) {
      const row = document.createElement('div');
      row.className = 'bv-compact-item';
      row.textContent = `Monitored gate ${gate.gateId} (${gate.status}${gate.rehydrated ? ', restored' : ''})`;
      monitoredWrap.appendChild(row);
    }
  } else {
    const none = document.createElement('div');
    none.className = 'bv-muted-label';
    none.textContent = 'No monitored gates recorded.';
    monitoredWrap.appendChild(none);
  }
  gatesSection.body.appendChild(monitoredWrap);

  const hooksWrap = document.createElement('div');
  hooksWrap.className = 'bv-sidecar-subsection';
  hooksWrap.setAttribute('data-testid', 'bv-hook-events');
  const hookEvents = sidecarState?.hookEvents ?? [];
  if (hookEvents.length > 0) {
    for (const hook of hookEvents.slice(-5)) {
      const row = document.createElement('div');
      row.className = 'bv-compact-item';
      row.textContent = `Hook ${hook.hookName} | ${hook.status}${hook.gateId ? ` | ${hook.gateId}` : ''}`;
      hooksWrap.appendChild(row);
    }
  } else {
    const none = document.createElement('div');
    none.className = 'bv-muted-label';
    none.textContent = 'No gate hook runs recorded.';
    hooksWrap.appendChild(none);
  }
  gatesSection.body.appendChild(hooksWrap);
  sidecarPanel.appendChild(gatesSection.details);

  const workflowsSection = createCollapsible('Workflow Runs');
  const workflowsWrap = document.createElement('div');
  workflowsWrap.className = 'bv-sidecar-subsection';
  workflowsWrap.setAttribute('data-testid', 'bv-workflow-runs');
  const workflowRuns = sidecarState?.workflowRuns ?? [];
  if (workflowRuns.length > 0) {
    for (const run of workflowRuns.slice(-5)) {
      const row = document.createElement('div');
      row.className = 'bv-compact-item';
      row.textContent = `Workflow ${run.beadId} | ${run.trigger} | ${run.runtime} | ${run.status}`;
      workflowsWrap.appendChild(row);
    }
  } else {
    const none = document.createElement('div');
    none.className = 'bv-muted-label';
    none.textContent = 'No workflow dispatches recorded.';
    workflowsWrap.appendChild(none);
  }
  workflowsSection.body.appendChild(workflowsWrap);
  sidecarPanel.appendChild(workflowsSection.details);

  const autonomousSection = createCollapsible('Autonomous Control Plane');
  autonomousSection.details.setAttribute('data-testid', 'bv-autonomous-panel');
  const autonomousState = sidecarState?.autonomous;

  if (autonomousState && autonomousState.epicBudgets.length > 0) {
    for (const budget of autonomousState.epicBudgets) {
      const row = document.createElement('div');
      row.className = 'bv-compact-item bv-auto-row';
      const summary = document.createElement('div');
      summary.textContent = `${budget.epicId} | $${budget.spentUsd.toFixed(2)} / $${budget.maxCostUsd.toFixed(2)} | retries ${budget.totalRetries}/${budget.maxEpicRetries}${budget.pausedHumanNeeded ? ' | PAUSED' : ''}`;
      row.appendChild(summary);
      if (onAutonomousControl) {
        const actions = document.createElement('div');
        actions.className = 'bv-auto-actions';
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'bv-btn bv-btn-sm';
        if (budget.pausedHumanNeeded) {
          toggleBtn.textContent = 'Resume';
          toggleBtn.setAttribute('data-testid', `bv-resume-epic-${budget.epicId}`);
          toggleBtn.addEventListener('click', () => {
            onAutonomousControl('resume', budget.epicId, `Resume epic ${budget.epicId} from visualizer UI.`);
          });
        } else {
          toggleBtn.textContent = 'Pause';
          toggleBtn.setAttribute('data-testid', `bv-pause-epic-${budget.epicId}`);
          toggleBtn.addEventListener('click', () => {
            onAutonomousControl('pause', budget.epicId, `Pause epic ${budget.epicId} from visualizer UI.`);
          });
        }
        actions.appendChild(toggleBtn);
        row.appendChild(actions);
      }
      autonomousSection.body.appendChild(row);
    }
  }

  if (autonomousState && autonomousState.beads.length > 0) {
    for (const bead of autonomousState.beads) {
      const row = document.createElement('div');
      row.className = 'bv-compact-item bv-auto-row';
      const summary = document.createElement('div');
      summary.textContent = `${bead.beadId} | ${bead.state}${bead.role ? ` | ${bead.role}` : ''}${bead.prNumber ? ` | PR #${bead.prNumber}` : ''}`;
      row.appendChild(summary);
      if (onAutonomousControl) {
        const actions = document.createElement('div');
        actions.className = 'bv-auto-actions';
        const takeoverBtn = document.createElement('button');
        takeoverBtn.type = 'button';
        takeoverBtn.className = 'bv-btn bv-btn-sm';
        takeoverBtn.textContent = 'Takeover';
        takeoverBtn.setAttribute('data-testid', `bv-takeover-bead-${bead.beadId}`);
        takeoverBtn.addEventListener('click', () => {
          onAutonomousControl('takeover', bead.beadId, `Take over ${bead.beadId} from visualizer UI.`);
        });

        const disputeBtn = document.createElement('button');
        disputeBtn.type = 'button';
        disputeBtn.className = 'bv-btn bv-btn-sm';
        disputeBtn.textContent = 'Dispute';
        disputeBtn.setAttribute('data-testid', `bv-dispute-bead-${bead.beadId}`);
        disputeBtn.addEventListener('click', () => {
          onAutonomousControl('dispute', bead.beadId, `Dispute ${bead.beadId} from visualizer UI.`);
        });
        actions.append(takeoverBtn, disputeBtn);
        row.appendChild(actions);
      }
      autonomousSection.body.appendChild(row);
    }
  }

  for (const barrier of autonomousState?.metaBarriers ?? []) {
    const row = document.createElement('div');
    row.className = 'bv-compact-item';
    row.textContent = `Meta barrier ${barrier.barrierId} | ${barrier.epicId} | ${barrier.status}`;
    autonomousSection.body.appendChild(row);
  }

  for (const run of autonomousState?.gateScriptRuns ?? []) {
    const row = document.createElement('div');
    row.className = 'bv-compact-item';
    row.textContent = `Gate script ${run.runId} | ${run.gateId} | ${run.status}`;
    autonomousSection.body.appendChild(row);
  }

  if (
    !autonomousState ||
    (autonomousState.epicBudgets.length === 0 &&
      autonomousState.beads.length === 0 &&
      (autonomousState.metaBarriers?.length ?? 0) === 0 &&
      (autonomousState.gateScriptRuns?.length ?? 0) === 0)
  ) {
    const none = document.createElement('div');
    none.className = 'bv-muted-label';
    none.textContent = 'No autonomous sidecar records reported.';
    autonomousSection.body.appendChild(none);
  }
  sidecarPanel.appendChild(autonomousSection.details);

  if (onSpawnAgent) {
    const dispatchSection = createCollapsible('Quick Dispatch');
    const form = document.createElement('form');
    form.className = 'bv-spawn-form';
    const defaultBeadId =
      selectedId ?? snapshot.issues.find((item) => item.issue_type === 'task')?.id ?? 'bv-task-inspector';

    const topRow = document.createElement('div');
    topRow.className = 'bv-form-row-2';

    const beadInput = document.createElement('input');
    beadInput.type = 'text';
    beadInput.className = 'bv-input';
    beadInput.value = defaultBeadId;
    beadInput.setAttribute('aria-label', 'Bead ID');
    beadInput.setAttribute('data-testid', 'sidecar-spawn-bead');

    const runtimeSelect = document.createElement('select');
    runtimeSelect.id = 'sidecar-spawn-runtime';
    runtimeSelect.className = 'bv-select';
    runtimeSelect.setAttribute('aria-label', 'Worker Runtime');
    runtimeSelect.setAttribute('data-testid', 'sidecar-spawn-runtime');
    for (const rt of ['desktop', 'agy', 'opencode'] as const) {
      const opt = document.createElement('option');
      opt.value = rt;
      opt.textContent = rt;
      runtimeSelect.appendChild(opt);
    }
    topRow.append(beadInput, runtimeSelect);

    const promptInput = document.createElement('input');
    promptInput.type = 'text';
    promptInput.className = 'bv-input';
    promptInput.value = 'Run task verification for assigned bead.';
    promptInput.setAttribute('aria-label', 'Worker Prompt');
    promptInput.setAttribute('data-testid', 'sidecar-spawn-prompt');

    const actionsRow = document.createElement('div');
    actionsRow.className = 'bv-form-actions';

    const spawnBtn = document.createElement('button');
    spawnBtn.type = 'submit';
    spawnBtn.className = 'bv-btn bv-btn-sm bv-btn-primary';
    spawnBtn.textContent = 'Spawn Worker';
    spawnBtn.setAttribute('data-testid', 'sidecar-spawn-btn');

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const beadId = beadInput.value.trim();
      const runtime = parseRuntimeValue(runtimeSelect.value);
      const prompt = promptInput.value.trim();
      if (beadId && prompt) {
        onSpawnAgent(beadId, runtime, prompt);
      }
    });

    actionsRow.appendChild(spawnBtn);
    if (onDriveEpic) {
      const driveBtn = document.createElement('button');
      driveBtn.type = 'button';
      driveBtn.className = 'bv-btn bv-btn-sm';
      driveBtn.textContent = 'Drive Epic';
      driveBtn.setAttribute('data-testid', 'sidecar-drive-epic-btn');
      driveBtn.addEventListener('click', () => {
        const epicId = beadInput.value.trim();
        const runtime = parseRuntimeValue(runtimeSelect.value);
        const prompt = promptInput.value.trim();
        if (epicId) {
          onDriveEpic(epicId, runtime, prompt);
        }
      });
      actionsRow.appendChild(driveBtn);
    }
    form.append(topRow, promptInput, actionsRow);
    dispatchSection.body.appendChild(form);
    sidecarPanel.appendChild(dispatchSection.details);
  }

  if (onCreateGate) {
    const createGateSection = createCollapsible('Add Gate');
    createGateSection.details.open = false;
    createGateSection.details.setAttribute('data-testid', 'bv-create-gate-panel');

    const gateForm = document.createElement('form');
    gateForm.className = 'bv-spawn-form';

    const gateTopRow = document.createElement('div');
    gateTopRow.className = 'bv-form-row-2';

    const gateTypeSelect = document.createElement('select');
    gateTypeSelect.className = 'bv-select';
    gateTypeSelect.setAttribute('aria-label', 'Gate Type');
    gateTypeSelect.setAttribute('data-testid', 'create-gate-type');
    for (const gt of ['human', 'timer', 'gh:run', 'gh:pr'] as const) {
      const opt = document.createElement('option');
      opt.value = gt;
      opt.textContent = gt;
      gateTypeSelect.appendChild(opt);
    }

    const blocksSelect = document.createElement('select');
    blocksSelect.className = 'bv-select';
    blocksSelect.setAttribute('aria-label', 'Blocked Issue');
    blocksSelect.setAttribute('data-testid', 'create-gate-blocks');
    const blockCandidates = snapshot.issues.filter((item) => item.status !== 'closed');
    for (const item of blockCandidates) {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = `${item.id}: ${item.title.slice(0, 28)}`;
      if (selectedId === item.id) {
        opt.selected = true;
      }
      blocksSelect.appendChild(opt);
    }
    gateTopRow.append(gateTypeSelect, blocksSelect);

    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'bv-input';
    titleInput.placeholder = 'Optional title (e.g. Gate: Design Sign-Off)';
    titleInput.setAttribute('aria-label', 'Gate Title');
    titleInput.setAttribute('data-testid', 'create-gate-title');

    const metaRow = document.createElement('div');
    metaRow.className = 'bv-form-row-2';

    const awaitInput = document.createElement('input');
    awaitInput.type = 'text';
    awaitInput.className = 'bv-input';
    awaitInput.placeholder = 'Await ID (run or PR #)';
    awaitInput.setAttribute('aria-label', 'Gate Await ID');
    awaitInput.setAttribute('data-testid', 'create-gate-await-id');

    const timeoutInput = document.createElement('input');
    timeoutInput.type = 'text';
    timeoutInput.className = 'bv-input';
    timeoutInput.placeholder = 'Timeout (e.g. 30m, 2h)';
    timeoutInput.setAttribute('aria-label', 'Gate Timeout');
    timeoutInput.setAttribute('data-testid', 'create-gate-timeout');
    metaRow.append(awaitInput, timeoutInput);

    const reasonInput = document.createElement('input');
    reasonInput.type = 'text';
    reasonInput.className = 'bv-input';
    reasonInput.placeholder = 'Reason for gate...';
    reasonInput.setAttribute('aria-label', 'Gate Reason');
    reasonInput.setAttribute('data-testid', 'create-gate-reason');

    const submitGateBtn = document.createElement('button');
    submitGateBtn.type = 'submit';
    submitGateBtn.className = 'bv-btn bv-btn-sm bv-btn-primary';
    submitGateBtn.textContent = 'Create Gate';
    submitGateBtn.setAttribute('data-testid', 'create-gate-submit');

    gateForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const blocksId = blocksSelect.value.trim();
      if (!blocksId) return;
      const gateType = (
        gateTypeSelect.value === 'timer' ||
        gateTypeSelect.value === 'gh:run' ||
        gateTypeSelect.value === 'gh:pr'
          ? gateTypeSelect.value
          : 'human'
      ) as GateCreateType;
      onCreateGate({
        gateType,
        blocksId,
        title: titleInput.value.trim() || undefined,
        awaitId: awaitInput.value.trim() || undefined,
        timeout: timeoutInput.value.trim() || undefined,
        reason: reasonInput.value.trim() || undefined,
      });
    });

    gateForm.append(gateTopRow, titleInput, metaRow, reasonInput, submitGateBtn);
    createGateSection.body.appendChild(gateForm);
    sidecarPanel.appendChild(createGateSection.details);
  }

  container.appendChild(sidecarPanel);

  const activeGateState = sidecarState?.gateStates?.[0];
  const watchActive = activeGateState?.watchActive ?? true;
  const pollSec = Math.round((activeGateState?.pollIntervalMs ?? 10000) / 1000);

  const watchBar = document.createElement('div');
  watchBar.className = 'bv-gate-watch-bar';
  watchBar.setAttribute('data-testid', 'bv-gate-watch-bar');

  const watchSummary = document.createElement('div');
  watchSummary.className = 'bv-gate-watch-summary';
  watchSummary.textContent = `${watchActive ? 'Watching' : 'Paused'} | ${pollSec}s${activeGateState?.lastRunAt ? ` | Last ${activeGateState.lastRunAt}` : ''}`;

  const watchActions = document.createElement('div');
  watchActions.className = 'bv-auto-actions';

  if (onGateWatch) {
    const checkNowBtn = document.createElement('button');
    checkNowBtn.type = 'button';
    checkNowBtn.className = 'bv-btn bv-btn-sm bv-btn-primary';
    checkNowBtn.textContent = 'Check Now';
    checkNowBtn.setAttribute('data-testid', 'bv-gate-check-now-btn');
    checkNowBtn.addEventListener('click', () => onGateWatch('check_now'));

    const toggleWatchBtn = document.createElement('button');
    toggleWatchBtn.type = 'button';
    toggleWatchBtn.className = 'bv-btn bv-btn-sm';
    toggleWatchBtn.textContent = watchActive ? 'Pause Watch' : 'Start Watch';
    toggleWatchBtn.setAttribute('data-testid', 'bv-gate-watch-toggle-btn');
    toggleWatchBtn.addEventListener('click', () => onGateWatch(watchActive ? 'stop' : 'start'));

    watchActions.append(checkNowBtn, toggleWatchBtn);
  }
  watchBar.append(watchSummary, watchActions);
  container.appendChild(watchBar);

  if (gatesFilters && onGatesFilterChange) {
    const filterBar = document.createElement('div');
    filterBar.className = 'bv-gates-toolbar';
    filterBar.setAttribute('data-testid', 'bv-gates-toolbar');

    const typeSelect = document.createElement('select');
    typeSelect.className = 'bv-select';
    typeSelect.setAttribute('data-testid', 'gates-type-filter');
    typeSelect.setAttribute('aria-label', 'Gate await type filter');
    for (const [val, label] of [
      ['all', 'All Gate Types'],
      ['human', 'human'],
      ['gh:run', 'gh:run'],
      ['gh:pr', 'gh:pr'],
      ['timer', 'timer'],
      ['bead', 'bead'],
    ] as const) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      opt.selected = gatesFilters.awaitType === val;
      typeSelect.appendChild(opt);
    }
    typeSelect.addEventListener('change', () => {
      gatesFilters.awaitType = typeSelect.value;
      onGatesFilterChange();
    });

    const monitorSelect = document.createElement('select');
    monitorSelect.className = 'bv-select';
    monitorSelect.setAttribute('data-testid', 'gates-monitor-filter');
    monitorSelect.setAttribute('aria-label', 'Gate monitor state filter');
    for (const [val, label] of [
      ['all', 'All Monitor States'],
      ['monitoring', 'monitoring'],
      ['resolved', 'resolved'],
      ['escalated', 'escalated'],
    ] as const) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      opt.selected = gatesFilters.monitorStatus === val;
      monitorSelect.appendChild(opt);
    }
    monitorSelect.addEventListener('change', () => {
      gatesFilters.monitorStatus = monitorSelect.value;
      onGatesFilterChange();
    });

    filterBar.append(typeSelect, monitorSelect);
    container.appendChild(filterBar);
  }

  const monitoredByGateId = new Map<string, MonitoredGateRecord>(
    (sidecarState?.monitoredGates ?? []).map((rec) => [rec.gateId, rec])
  );

  const allGates = snapshot.issues.filter((issue) => issue.issue_type === 'gate');
  const gates = allGates.filter((gate) => {
    if (issueFilters && !matchesIssueFilter(gate, issueFilters)) {
      return false;
    }
    const monitored = monitoredByGateId.get(gate.id);
    const awaitType = gate.await_type || monitored?.awaitType || 'human';
    const monitorStatus = monitored?.status || (gate.status === 'closed' ? 'resolved' : 'monitoring');
    if (gatesFilters && gatesFilters.awaitType !== 'all' && awaitType !== gatesFilters.awaitType) {
      return false;
    }
    if (gatesFilters && gatesFilters.monitorStatus !== 'all' && monitorStatus !== gatesFilters.monitorStatus) {
      return false;
    }
    return true;
  });

  if (gates.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'bv-empty-state';
    empty.textContent = allGates.length === 0
      ? 'No gate issues found in this workspace.'
      : 'No gates match the active filters.';
    container.appendChild(empty);
    return;
  }

  const issueById = new Map(snapshot.issues.map((issue) => [issue.id, issue]));
  const list = document.createElement('div');
  list.className = 'bv-gates-list';

  for (const gate of gates) {
    const monitored = monitoredByGateId.get(gate.id);
    const awaitType = gate.await_type || monitored?.awaitType || 'human';
    const awaitId = gate.await_id || monitored?.awaitId;
    const monitorStatus = monitored?.status || (gate.status === 'closed' ? 'resolved' : 'monitoring');

    const card = document.createElement('article');
    card.className = 'bv-gate-card';
    if (selectedId === gate.id) card.classList.add('is-selected');
    card.setAttribute('data-testid', `gate-card-${gate.id}`);

    const topRow = document.createElement('div');
    topRow.className = 'bv-gate-top';

    const titleBtn = document.createElement('button');
    titleBtn.type = 'button';
    titleBtn.className = 'bv-gate-title-btn';
    titleBtn.textContent = `${gate.id}: ${gate.title}`;
    titleBtn.addEventListener('click', () => onSelect(gate));

    const statusBadge = document.createElement('span');
    statusBadge.className = 'bv-badge';
    statusBadge.textContent = `${gate.status || 'open'} (${monitorStatus})`;

    topRow.append(titleBtn, statusBadge);
    card.appendChild(topRow);

    const watchMeta = document.createElement('div');
    watchMeta.className = 'bv-muted-label';
    watchMeta.textContent = `Type: ${awaitType}${awaitId ? ` | Await: ${awaitId}` : ''}${monitored?.waiters?.length ? ` | Waiters: ${monitored.waiters.length}` : ''}`;
    card.appendChild(watchMeta);

    if (gate.description) {
      const desc = document.createElement('p');
      desc.className = 'bv-gate-desc';
      desc.textContent = gate.description;
      card.appendChild(desc);
    }

    const blockers = (gate.dependencies || [])
      .filter((dep) => dep.type === 'blocks' && dep.depends_on_id)
      .map((dep) => dep.depends_on_id as string);

    if (blockers.length > 0) {
      const chipsWrap = document.createElement('div');
      chipsWrap.className = 'bv-blocker-chips';
      const label = document.createElement('span');
      label.className = 'bv-muted-label';
      label.textContent = 'Blocked by: ';
      chipsWrap.appendChild(label);

      for (const blockerId of blockers) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'bv-chip';
        chip.textContent = blockerId;
        const targetIssue = issueById.get(blockerId);
        if (targetIssue) {
          chip.addEventListener('click', () => onSelect(targetIssue));
        }
        chipsWrap.appendChild(chip);
      }
      card.appendChild(chipsWrap);
    }

    const actions = document.createElement('div');
    actions.className = 'bv-gate-actions';

    const decideBtn = document.createElement('button');
    decideBtn.type = 'button';
    decideBtn.className = 'bv-btn bv-btn-sm bv-btn-primary';
    decideBtn.textContent = 'Send Gate Decision';
    decideBtn.setAttribute('data-testid', `gate-decision-${gate.id}`);
    decideBtn.addEventListener('click', () => onSendDecision(gate));

    actions.append(decideBtn);

    if (onResolveGate && gate.status !== 'closed') {
      const resolveBtn = document.createElement('button');
      resolveBtn.type = 'button';
      resolveBtn.className = 'bv-btn bv-btn-sm';
      resolveBtn.textContent = 'Resolve Gate';
      resolveBtn.setAttribute('data-testid', `gate-resolve-${gate.id}`);
      resolveBtn.addEventListener('click', () => onResolveGate(gate));
      actions.appendChild(resolveBtn);
    }

    card.appendChild(actions);
    list.appendChild(card);
  }

  container.appendChild(list);
}
