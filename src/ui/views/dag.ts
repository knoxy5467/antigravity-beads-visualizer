// @scry.entry
// id: src.ui-dag~981afd17
// kind: code
// summary: >-
//   Render the interactive SVG Dependency DAG with pan/zoom, non-row layouts, typed shapes, and text clipping.
//   Also: ui, dag, svg, dependency-graph, zoom, pan, shapes, clip-path
// status: active
// weight: 0.85
// tags: ["topic:ui", "ui", "scope:src", "src", "dag", "typescript"]
// rationale: >-
//   Visualizes dependency graphs with pointer panning, typed shapes, clipped labels, and instant selection feedback.
// applies: rendering svg dependency graph, panning and zooming graph canvas, filtering nodes
// seeded_questions:
//   - "How does dag.ts render typed shapes, clip node text, and pan/zoom the camera?"
//   - "src/ui/views/dag.ts renderDagView"
// extras:
//   code_hash: 07882db98bdbd4b5
// @scry.entry.end

import {
  DAG_NODE_HEIGHT,
  DAG_NODE_WIDTH,
  buildDagLayout,
  filterDagIssues,
  getNeighborHighlight,
  listDagScopeOptions,
  type DagLayoutMode,
} from '../../core/dag.js';
import type { BeadIssue, BeadSnapshot, IssueFilterState } from '../../core/graph.js';

export interface DagViewState {
  visibleTypes: Set<string>;
  zoom: number;
  panX: number;
  panY: number;
  layoutMode: DagLayoutMode;
  scopeId: string;
  includeExternal: boolean;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const EDGE_TYPES = ['blocks', 'parent-child', 'discovered-from', 'relates-to'] as const;

type NodeShapeKind = 'hexagon' | 'diamond' | 'octagon' | 'pill' | 'dashed-rect' | 'rect';

function shapeForType(issueType: string): NodeShapeKind {
  const normalized = issueType.toLowerCase();
  if (normalized === 'epic') return 'hexagon';
  if (normalized === 'gate') return 'diamond';
  if (normalized === 'bug') return 'octagon';
  if (normalized === 'feature') return 'pill';
  if (normalized === 'chore') return 'dashed-rect';
  return 'rect';
}

function createShapeElement(shape: NodeShapeKind): SVGElement {
  const w = DAG_NODE_WIDTH;
  const h = DAG_NODE_HEIGHT;
  if (shape === 'hexagon') {
    const poly = document.createElementNS(SVG_NS, 'polygon');
    poly.setAttribute('points', `14,0 ${w - 14},0 ${w},${h / 2} ${w - 14},${h} 14,${h} 0,${h / 2}`);
    return poly;
  }
  if (shape === 'diamond') {
    const poly = document.createElementNS(SVG_NS, 'polygon');
    poly.setAttribute('points', `20,0 ${w - 20},0 ${w},${h / 2} ${w - 20},${h} 20,${h} 0,${h / 2}`);
    return poly;
  }
  if (shape === 'octagon') {
    const poly = document.createElementNS(SVG_NS, 'polygon');
    poly.setAttribute('points', `12,0 ${w - 12},0 ${w},12 ${w},${h - 12} ${w - 12},${h} 12,${h} 0,${h - 12} 0,12`);
    return poly;
  }
  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('width', String(w));
  rect.setAttribute('height', String(h));
  if (shape === 'pill') {
    rect.setAttribute('rx', '28');
    rect.setAttribute('ry', '28');
  } else if (shape === 'dashed-rect') {
    rect.setAttribute('rx', '4');
    rect.setAttribute('stroke-dasharray', '5 3');
  } else {
    rect.setAttribute('rx', '8');
  }
  return rect;
}

interface DagLegendEntry {
  kind: NodeShapeKind;
  label: string;
  typeKey: string;
}

const DAG_LEGEND_ENTRIES: DagLegendEntry[] = [
  { kind: 'hexagon', label: 'Epic', typeKey: 'epic' },
  { kind: 'rect', label: 'Task', typeKey: 'task' },
  { kind: 'diamond', label: 'Gate', typeKey: 'gate' },
  { kind: 'octagon', label: 'Bug', typeKey: 'bug' },
  { kind: 'pill', label: 'Feature', typeKey: 'feature' },
  { kind: 'dashed-rect', label: 'Chore', typeKey: 'chore' },
];

function createLegendIconSvg(kind: NodeShapeKind): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 22 14');
  svg.setAttribute('width', '22');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('bv-dag-legend-svg');

  let shape: SVGElement;
  if (kind === 'hexagon') {
    shape = document.createElementNS(SVG_NS, 'polygon');
    shape.setAttribute('points', '5,1 17,1 21,7 17,13 5,13 1,7');
  } else if (kind === 'diamond') {
    shape = document.createElementNS(SVG_NS, 'polygon');
    shape.setAttribute('points', '11,0 21,7 11,14 1,7');
  } else if (kind === 'octagon') {
    shape = document.createElementNS(SVG_NS, 'polygon');
    shape.setAttribute('points', '4,1 18,1 21,4 21,10 18,13 4,13 1,10 1,4');
  } else {
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', '1');
    rect.setAttribute('y', '1');
    rect.setAttribute('width', '20');
    rect.setAttribute('height', '12');
    if (kind === 'pill') {
      rect.setAttribute('rx', '6');
    } else {
      rect.setAttribute('rx', '2');
      if (kind === 'dashed-rect') {
        rect.setAttribute('stroke-dasharray', '3 2');
      }
    }
    shape = rect;
  }
  shape.classList.add('bv-dag-legend-shape');
  svg.appendChild(shape);
  return svg;
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(4, maxChars - 3))}...`;
}

/**
 * Render the Dependency DAG view with pan/zoom camera, typed SVG shapes, and clipped labels.
 */
export function renderDagView(
  container: HTMLElement,
  snapshot: BeadSnapshot,
  selectedId: string | null,
  state: DagViewState,
  onSelect: (issue: BeadIssue) => void,
  onStateChange: () => void,
  filters?: IssueFilterState,
  onJumpToInspector?: () => void
): void {
  container.replaceChildren();

  const scopeOptions = listDagScopeOptions(snapshot.issues);
  if (state.scopeId !== 'all' && !scopeOptions.some((opt) => opt.id === state.scopeId)) {
    state.scopeId = 'all';
    state.includeExternal = false;
  }

  const toolbar = document.createElement('div');
  toolbar.className = 'bv-subtoolbar bv-dag-toolbar';

  const scopeGroup = document.createElement('div');
  scopeGroup.className = 'bv-scope-group';

  const scopeLabel = document.createElement('label');
  scopeLabel.className = 'bv-select-label';
  scopeLabel.textContent = 'Scope: ';

  const scopeSelect = document.createElement('select');
  scopeSelect.className = 'bv-select';
  scopeSelect.setAttribute('data-testid', 'dag-scope-select');
  scopeSelect.setAttribute('aria-label', 'DAG scope');

  const allOpt = document.createElement('option');
  allOpt.value = 'all';
  allOpt.textContent = `All Issues (${snapshot.issues.length})`;
  allOpt.selected = state.scopeId === 'all';
  scopeSelect.appendChild(allOpt);

  for (const opt of scopeOptions) {
    const el = document.createElement('option');
    el.value = opt.id;
    el.textContent = opt.label;
    el.selected = state.scopeId === opt.id;
    scopeSelect.appendChild(el);
  }

  scopeSelect.addEventListener('change', () => {
    state.scopeId = scopeSelect.value;
    if (state.scopeId === 'all') {
      state.includeExternal = false;
    }
    onStateChange();
  });
  scopeLabel.appendChild(scopeSelect);

  const layoutSelect = document.createElement('select');
  layoutSelect.className = 'bv-select';
  layoutSelect.setAttribute('data-testid', 'dag-layout-select');
  layoutSelect.setAttribute('aria-label', 'DAG layout mode');
  for (const [val, label] of [
    ['hierarchical', 'Layered (Top-Down)'],
    ['radial', 'Radial Cluster'],
    ['flow', 'Flow (Left-Right)'],
  ] as const) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    opt.selected = state.layoutMode === val;
    layoutSelect.appendChild(opt);
  }
  layoutSelect.addEventListener('change', () => {
    const next = layoutSelect.value;
    state.layoutMode =
      next === 'radial' || next === 'flow' ? next : 'hierarchical';
    onStateChange();
  });

  scopeGroup.append(scopeLabel, layoutSelect);

  if (state.scopeId !== 'all') {
    const extLabel = document.createElement('label');
    extLabel.className = 'bv-checkbox-label';
    const extCheck = document.createElement('input');
    extCheck.type = 'checkbox';
    extCheck.checked = state.includeExternal;
    extCheck.setAttribute('data-testid', 'dag-include-external');
    extCheck.addEventListener('change', () => {
      state.includeExternal = extCheck.checked;
      onStateChange();
    });
    const extText = document.createElement('span');
    extText.textContent = 'External links';
    extLabel.append(extCheck, extText);
    scopeGroup.appendChild(extLabel);
  }

  const filterGroup = document.createElement('div');
  filterGroup.className = 'bv-filter-group';
  for (const edgeType of EDGE_TYPES) {
    const label = document.createElement('label');
    label.className = 'bv-checkbox-label';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = state.visibleTypes.has(edgeType);
    checkbox.setAttribute('data-testid', `dag-filter-${edgeType}`);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) state.visibleTypes.add(edgeType);
      else state.visibleTypes.delete(edgeType);
      onStateChange();
    });

    const text = document.createElement('span');
    text.textContent = edgeType;
    label.append(checkbox, text);
    filterGroup.appendChild(label);
  }

  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'bv-btn bv-btn-sm';
  zoomOutBtn.textContent = '-';
  zoomOutBtn.setAttribute('data-testid', 'dag-zoom-out');
  zoomOutBtn.addEventListener('click', () => {
    state.zoom = Math.max(0.35, Number((state.zoom - 0.15).toFixed(2)));
    onStateChange();
  });

  const zoomLabel = document.createElement('span');
  zoomLabel.className = 'bv-zoom-label';
  zoomLabel.setAttribute('data-testid', 'dag-zoom-label');
  zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;

  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'bv-btn bv-btn-sm';
  zoomInBtn.textContent = '+';
  zoomInBtn.setAttribute('data-testid', 'dag-zoom-in');
  zoomInBtn.addEventListener('click', () => {
    state.zoom = Math.min(2.2, Number((state.zoom + 0.15).toFixed(2)));
    onStateChange();
  });

  const zoomResetBtn = document.createElement('button');
  zoomResetBtn.type = 'button';
  zoomResetBtn.className = 'bv-btn bv-btn-sm';
  zoomResetBtn.textContent = 'Reset';
  zoomResetBtn.setAttribute('data-testid', 'dag-zoom-reset');
  zoomResetBtn.addEventListener('click', () => {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    onStateChange();
  });

  const zoomFitBtn = document.createElement('button');
  zoomFitBtn.type = 'button';
  zoomFitBtn.className = 'bv-btn bv-btn-sm';
  zoomFitBtn.textContent = 'Fit';
  zoomFitBtn.setAttribute('data-testid', 'dag-zoom-fit');

  const scopedIssues = filterDagIssues(
    snapshot.issues,
    state.scopeId,
    state.includeExternal,
    state.visibleTypes,
    filters
  );

  const countBadge = document.createElement('span');
  countBadge.className = 'bv-badge';
  countBadge.setAttribute('data-testid', 'dag-match-count');
  countBadge.textContent = `Showing ${scopedIssues.length} / ${snapshot.issues.length}`;

  const controlsOverlay = document.createElement('div');
  controlsOverlay.className = 'bv-dag-controls-overlay';
  controlsOverlay.setAttribute('aria-label', 'DAG zoom controls');
  controlsOverlay.append(zoomOutBtn, zoomLabel, zoomInBtn, zoomFitBtn, zoomResetBtn);
  controlsOverlay.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
  });

  const legendOverlay = document.createElement('div');
  legendOverlay.className = 'bv-dag-legend-overlay';
  legendOverlay.setAttribute('data-testid', 'dag-legend');
  legendOverlay.setAttribute('aria-label', 'DAG shape legend');
  for (const entry of DAG_LEGEND_ENTRIES) {
    const chip = document.createElement('span');
    chip.className = `bv-dag-legend-chip bv-dag-legend-${entry.typeKey}`;
    const label = document.createElement('span');
    label.className = 'bv-dag-legend-label';
    label.textContent = entry.label;
    chip.append(createLegendIconSvg(entry.kind), label);
    legendOverlay.appendChild(chip);
  }
  legendOverlay.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
  });

  toolbar.append(scopeGroup, filterGroup, countBadge);
  container.appendChild(toolbar);

  const layout = buildDagLayout(scopedIssues, state.layoutMode);
  if (layout.nodes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'bv-empty-state';
    empty.textContent = 'No nodes available for the Dependency DAG.';
    container.appendChild(empty);
    return;
  }

  const issueById = new Map(snapshot.issues.map((issue) => [issue.id, issue]));
  const posById = new Map<string, { x: number; y: number }>();
  for (const node of layout.nodes) {
    posById.set(node.id, { x: node.x, y: node.y });
  }

  const baseWidth = layout.width;
  const baseHeight = layout.height;
  const highlight = selectedId
    ? getNeighborHighlight(selectedId, layout.edges)
    : { upstream: new Set<string>(), downstream: new Set<string>() };

  if (selectedId) {
    const selectedIssue = issueById.get(selectedId);
    if (selectedIssue) {
      const banner = document.createElement('div');
      banner.className = 'bv-dag-selected-banner';
      banner.setAttribute('data-testid', 'dag-selected-banner');

      const info = document.createElement('div');
      info.className = 'bv-dag-selected-info';
      const typeKey = (selectedIssue.issue_type || 'task').toLowerCase();
      const badge = document.createElement('span');
      badge.className = `bv-type-badge bv-type-${typeKey}`;
      badge.textContent = typeKey.toUpperCase();
      const text = document.createElement('span');
      text.textContent = `${selectedIssue.id} (${selectedIssue.status || 'open'}) - ${selectedIssue.title} | ${highlight.upstream.size} in, ${highlight.downstream.size} out`;
      info.append(badge, text);

      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'bv-btn bv-btn-sm bv-btn-primary';
      jumpBtn.textContent = 'Jump to Inspector';
      jumpBtn.setAttribute('data-testid', 'dag-jump-inspector');
      jumpBtn.addEventListener('click', () => onJumpToInspector?.());

      banner.append(info, jumpBtn);
      container.appendChild(banner);
    }
  }

  const scrollWrap = document.createElement('div');
  scrollWrap.className = 'bv-dag-scroll';
  scrollWrap.setAttribute('data-testid', 'bv-dag-viewport');

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('data-testid', 'bv-dag-svg');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.classList.add('bv-dag-svg');

  const defs = document.createElementNS(SVG_NS, 'defs');
  const marker = document.createElementNS(SVG_NS, 'marker');
  marker.setAttribute('id', 'bv-arrow');
  marker.setAttribute('markerWidth', '8');
  marker.setAttribute('markerHeight', '8');
  marker.setAttribute('refX', '7');
  marker.setAttribute('refY', '3');
  marker.setAttribute('orient', 'auto');
  const arrowPath = document.createElementNS(SVG_NS, 'path');
  arrowPath.setAttribute('d', 'M0,0 L0,6 L7,3 z');
  arrowPath.setAttribute('fill', 'currentColor');
  marker.appendChild(arrowPath);
  defs.appendChild(marker);
  svg.appendChild(defs);

  const camera = document.createElementNS(SVG_NS, 'g');
  camera.setAttribute('data-testid', 'bv-dag-camera');
  const applyCameraTransform = () => {
    camera.setAttribute('transform', `translate(${state.panX}, ${state.panY}) scale(${state.zoom})`);
    zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
  };
  applyCameraTransform();
  svg.appendChild(camera);

  for (const edge of layout.edges) {
    if (!state.visibleTypes.has(edge.type)) continue;
    const fromPos = posById.get(edge.from);
    const toPos = posById.get(edge.to);
    if (!fromPos || !toPos) continue;

    let d: string;
    if (state.layoutMode === 'flow') {
      const x1 = fromPos.x + DAG_NODE_WIDTH;
      const y1 = fromPos.y + DAG_NODE_HEIGHT / 2;
      const x2 = toPos.x;
      const y2 = toPos.y + DAG_NODE_HEIGHT / 2;
      const midX = (x1 + x2) / 2;
      d = `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`;
    } else if (state.layoutMode === 'radial') {
      const x1 = fromPos.x + DAG_NODE_WIDTH / 2;
      const y1 = fromPos.y + DAG_NODE_HEIGHT / 2;
      const x2 = toPos.x + DAG_NODE_WIDTH / 2;
      const y2 = toPos.y + DAG_NODE_HEIGHT / 2;
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2 - 20;
      d = `M ${x1} ${y1} Q ${cx} ${cy}, ${x2} ${y2}`;
    } else {
      const x1 = fromPos.x + DAG_NODE_WIDTH / 2;
      const y1 = fromPos.y + DAG_NODE_HEIGHT;
      const x2 = toPos.x + DAG_NODE_WIDTH / 2;
      const y2 = toPos.y;
      const midY = (y1 + y2) / 2;
      d = `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
    }

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('data-testid', `dag-edge-${edge.type}`);
    path.setAttribute('class', `bv-dag-edge bv-edge-${edge.type}`);
    path.setAttribute('marker-end', 'url(#bv-arrow)');
    if (selectedId && (edge.from === selectedId || edge.to === selectedId)) {
      path.classList.add('is-highlighted');
    }
    camera.appendChild(path);
  }

  let suppressNextClick = false;

  for (const node of layout.nodes) {
    const pos = posById.get(node.id);
    const issue = issueById.get(node.id);
    if (!pos || !issue) continue;

    const typeKey = (node.issueType || 'task').toLowerCase();
    const shapeKind = shapeForType(typeKey);
    const isPolygon = shapeKind === 'hexagon' || shapeKind === 'diamond' || shapeKind === 'octagon';
    const clipX = isPolygon ? 20 : 10;
    const clipW = isPolygon ? DAG_NODE_WIDTH - 40 : DAG_NODE_WIDTH - 20;
    const safeClipId = `bv-clip-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

    const clipPath = document.createElementNS(SVG_NS, 'clipPath');
    clipPath.setAttribute('id', safeClipId);
    const clipRect = document.createElementNS(SVG_NS, 'rect');
    clipRect.setAttribute('x', String(clipX));
    clipRect.setAttribute('y', '4');
    clipRect.setAttribute('width', String(clipW));
    clipRect.setAttribute('height', String(DAG_NODE_HEIGHT - 8));
    clipPath.appendChild(clipRect);
    defs.appendChild(clipPath);

    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('data-testid', `dag-node-${node.id}`);
    group.setAttribute('data-node-shape', shapeKind);
    group.setAttribute('data-issue-type', typeKey);
    group.setAttribute('data-status', node.status);
    group.setAttribute('data-priority', String(node.priority));
    group.setAttribute('transform', `translate(${pos.x}, ${pos.y})`);
    group.classList.add('bv-dag-node');
    if (node.status === 'in_progress') {
      group.classList.add('is-in-progress');
    }
    if (selectedId === node.id) {
      group.classList.add('is-selected');
    } else if (highlight.upstream.has(node.id) || highlight.downstream.has(node.id)) {
      group.classList.add('is-neighbor');
    }

    const shapeEl = createShapeElement(shapeKind);
    shapeEl.classList.add('bv-dag-rect');

    const contentGroup = document.createElementNS(SVG_NS, 'g');
    contentGroup.setAttribute('clip-path', `url(#${safeClipId})`);

    const pillRect = document.createElementNS(SVG_NS, 'rect');
    pillRect.setAttribute('x', String(clipX));
    pillRect.setAttribute('y', '8');
    pillRect.setAttribute('width', '54');
    pillRect.setAttribute('height', '16');
    pillRect.setAttribute('rx', '4');
    pillRect.classList.add('bv-dag-type-pill', `bv-type-${typeKey}`);

    const typeText = document.createElementNS(SVG_NS, 'text');
    typeText.setAttribute('x', String(clipX + 27));
    typeText.setAttribute('y', '19');
    typeText.setAttribute('text-anchor', 'middle');
    typeText.setAttribute('data-testid', `dag-type-badge-${node.id}`);
    typeText.classList.add('bv-dag-type-text');
    typeText.textContent = typeKey.toUpperCase().slice(0, 7);

    const statusText = document.createElementNS(SVG_NS, 'text');
    statusText.setAttribute('x', String(clipX + 60));
    statusText.setAttribute('y', '19');
    statusText.classList.add('bv-dag-status');
    statusText.textContent = truncateText(node.status, 13);

    const idText = document.createElementNS(SVG_NS, 'text');
    idText.setAttribute('x', String(clipX));
    idText.setAttribute('y', '38');
    idText.classList.add('bv-dag-id');
    idText.textContent = truncateText(node.id, 22);

    const subText = document.createElementNS(SVG_NS, 'text');
    subText.setAttribute('x', String(clipX));
    subText.setAttribute('y', '55');
    subText.classList.add('bv-dag-title');
    subText.textContent = truncateText(node.title, isPolygon ? 21 : 25);

    contentGroup.append(pillRect, typeText, statusText, idText, subText);
    group.append(shapeEl, contentGroup);
    group.addEventListener('click', () => {
      if (suppressNextClick) {
        suppressNextClick = false;
        return;
      }
      onSelect(issue);
    });
    camera.appendChild(group);
  }

  scrollWrap.addEventListener('pointerdown', (downEvent) => {
    if (downEvent.button !== 0) return;
    const startX = downEvent.clientX;
    const startY = downEvent.clientY;
    const originPanX = state.panX;
    const originPanY = state.panY;
    let moved = false;
    scrollWrap.classList.add('is-panning');

    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (Math.hypot(dx, dy) > 4) {
        moved = true;
      }
      state.panX = Math.round(originPanX + dx);
      state.panY = Math.round(originPanY + dy);
      applyCameraTransform();
    };

    const handleUp = () => {
      scrollWrap.classList.remove('is-panning');
      if (moved) {
        suppressNextClick = true;
      }
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  });

  scrollWrap.addEventListener(
    'wheel',
    (wheelEvent) => {
      wheelEvent.preventDefault();
      if (wheelEvent.ctrlKey || wheelEvent.metaKey) {
        const delta = wheelEvent.deltaY < 0 ? 0.1 : -0.1;
        state.zoom = Math.min(2.2, Math.max(0.35, Number((state.zoom + delta).toFixed(2))));
      } else {
        state.panX = Math.round(state.panX - wheelEvent.deltaX);
        state.panY = Math.round(state.panY - wheelEvent.deltaY);
      }
      applyCameraTransform();
    },
    { passive: false }
  );

  zoomFitBtn.addEventListener('click', () => {
    const viewW = Math.max(240, scrollWrap.clientWidth || 640);
    const viewH = Math.max(240, scrollWrap.clientHeight || 420);
    const scaleX = viewW / Math.max(1, baseWidth);
    const scaleY = viewH / Math.max(1, baseHeight);
    state.zoom = Math.min(1, Math.max(0.4, Number(Math.min(scaleX, scaleY).toFixed(2))));
    state.panX = Math.round((viewW - baseWidth * state.zoom) / 2);
    state.panY = Math.round((viewH - baseHeight * state.zoom) / 2);
    applyCameraTransform();
  });

  scrollWrap.appendChild(svg);
  scrollWrap.append(controlsOverlay, legendOverlay);
  container.appendChild(scrollWrap);
}
