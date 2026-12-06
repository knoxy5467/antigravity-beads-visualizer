// @scry.entry
// id: src.ui-workflows~c71b50a8
// kind: code
// summary: >-
//   Render live Beads workflow execution, active in-progress work, workers, gates, and hook streams.
//   Also: ui, workflows, live-flows, active-work, workers, sidecar
// status: active
// weight: 0.85
// tags: ["topic:ui", "ui", "scope:src", "src", "workflows", "typescript"]
// rationale: >-
//   Gives operators one live view of in-progress beads, sidecar workflow runs, workers, and gate hooks.
// applies: rendering live workflow view, inspecting active beads, tracking worker and hook activity
// seeded_questions:
//   - "How does workflows.ts display live Beads workflows, workers, and gate events?"
//   - "src/ui/views/workflows.ts renderWorkflowsView"
// extras:
//   code_hash: e01273a85f60e633
// @scry.entry.end

import type { BeadIssue, BeadSnapshot } from '../../core/graph.js';
import { parseSixKeyNotes } from '../../core/notes.js';
import type { SidecarStateSnapshot } from '../../../sidecars/beads-gatekeeper/types.js';

function createSection(title: string, testId: string): {
  section: HTMLElement;
  body: HTMLDivElement;
} {
  const section = document.createElement('section');
  section.className = 'bv-workflows-section';
  section.setAttribute('data-testid', testId);

  const heading = document.createElement('h3');
  heading.className = 'bv-section-title';
  heading.textContent = title;

  const body = document.createElement('div');
  body.className = 'bv-workflows-list';
  section.append(heading, body);
  return { section, body };
}

/**
 * Render the live Beads Workflows view combining active issues, dispatches, workers, and hooks.
 */
export function renderWorkflowsView(
  container: HTMLElement,
  snapshot: BeadSnapshot,
  sidecarState: SidecarStateSnapshot | null,
  selectedId: string | null,
  onSelect: (issue: BeadIssue) => void
): void {
  container.replaceChildren();

  const issueById = new Map(snapshot.issues.map((item) => [item.id, item]));
  const autoById = new Map(
    (sidecarState?.autonomous?.beads ?? []).map((rec) => [rec.beadId, rec])
  );

  const activeSection = createSection('Active Work Now', 'bv-workflows-active');
  const activeIssues = snapshot.issues.filter((item) => item.status === 'in_progress');
  if (activeIssues.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'bv-muted-label';
    empty.textContent = 'No issues currently in progress.';
    activeSection.body.appendChild(empty);
  } else {
    for (const issue of activeIssues) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bv-lane-card is-in-progress';
      if (selectedId === issue.id) card.classList.add('is-selected');
      card.setAttribute('data-testid', `workflow-active-${issue.id}`);

      const typeKey = (issue.issue_type || 'task').toLowerCase();
      const auto = autoById.get(issue.id);
      const notes = parseSixKeyNotes(issue.notes);

      const top = document.createElement('div');
      top.className = 'bv-card-id';
      top.textContent = `[${typeKey.toUpperCase()}] ${issue.id} | P${issue.priority ?? 2}${auto ? ` | ${auto.state}` : ''}`;

      const title = document.createElement('div');
      title.className = 'bv-card-title';
      title.textContent = issue.title;

      const detail = document.createElement('div');
      detail.className = 'bv-card-meta';
      detail.textContent = notes.inProgress
        ? `Now: ${notes.inProgress}`
        : `Assignee: ${issue.assignee || 'unassigned'}`;

      card.append(top, title, detail);
      card.addEventListener('click', () => onSelect(issue));
      activeSection.body.appendChild(card);
    }
  }
  container.appendChild(activeSection.section);

  const dispatchSection = createSection('Workflow Dispatches & Workers', 'bv-workflows-dispatches');
  const runs = sidecarState?.workflowRuns ?? [];
  const agents = sidecarState?.agents ?? [];

  for (const run of runs.slice(-8).reverse()) {
    const row = document.createElement('div');
    row.className = 'bv-compact-item';
    row.textContent = `Flow ${run.beadId} | ${run.trigger} | ${run.runtime} | ${run.status}`;
    const target = issueById.get(run.beadId);
    if (target) {
      row.style.cursor = 'pointer';
      row.addEventListener('click', () => onSelect(target));
    }
    dispatchSection.body.appendChild(row);
  }

  for (const agent of agents) {
    const row = document.createElement('div');
    row.className = 'bv-compact-item';
    if (agent.status === 'running') row.classList.add('is-in-progress');
    row.textContent = `Worker ${agent.id} (${agent.runtime}) -> ${agent.beadId} [${agent.status}]`;
    const target = issueById.get(agent.beadId);
    if (target) {
      row.style.cursor = 'pointer';
      row.addEventListener('click', () => onSelect(target));
    }
    dispatchSection.body.appendChild(row);
  }

  if (runs.length === 0 && agents.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'bv-muted-label';
    empty.textContent = 'No live workflow dispatches or workers recorded.';
    dispatchSection.body.appendChild(empty);
  }
  container.appendChild(dispatchSection.section);

  const streamSection = createSection('Gate & Hook Stream', 'bv-workflows-stream');
  for (const gate of sidecarState?.monitoredGates ?? []) {
    const row = document.createElement('div');
    row.className = 'bv-compact-item';
    row.textContent = `Gate ${gate.gateId} (${gate.awaitType || 'human'}) -> ${gate.status}${gate.awaitId ? ` [${gate.awaitId}]` : ''}`;
    const target = issueById.get(gate.gateId);
    if (target) {
      row.style.cursor = 'pointer';
      row.addEventListener('click', () => onSelect(target));
    }
    streamSection.body.appendChild(row);
  }

  for (const hook of (sidecarState?.hookEvents ?? []).slice(-8).reverse()) {
    const row = document.createElement('div');
    row.className = 'bv-compact-item';
    row.textContent = `Hook ${hook.hookName} | ${hook.status}${hook.gateId ? ` | ${hook.gateId}` : ''}`;
    streamSection.body.appendChild(row);
  }

  if ((sidecarState?.monitoredGates?.length ?? 0) === 0 && (sidecarState?.hookEvents?.length ?? 0) === 0) {
    const empty = document.createElement('div');
    empty.className = 'bv-muted-label';
    empty.textContent = 'No gate or hook events recorded.';
    streamSection.body.appendChild(empty);
  }
  container.appendChild(streamSection.section);
}
