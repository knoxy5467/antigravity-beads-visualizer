// @scry.entry
// id: src.core-dag~28da5370
// kind: code
// summary: >-
//   Compute cycle-safe topological DAG node coordinates and neighbor highlight sets.
//   Also: dag, graph, layout, topological-sort, blockers, neighbor-highlight
// status: active
// weight: 0.8
// tags: ["topic:graph", "graph", "scope:src", "src", "dag", "beads"]
// rationale: >-
//   Provides deterministic SVG layout coordinates and upstream/downstream highlighting for dependency graphs.
// applies: rendering dependency DAG, highlighting blockers and dependents
// seeded_questions:
//   - "How does buildDagLayout assign topological columns without hanging on cycles?"
//   - "src/core/dag.ts buildDagLayout"
// extras:
//   code_hash: 00ec3b3a7b6add2f
// @scry.entry.end

import {
  collectSubtreeIssueIds,
  listHierarchyScopeOptions,
  matchesIssueFilter,
  type BeadEdge,
  type BeadIssue,
  type IssueFilterState,
  type ScopeOption,
} from './graph.js';

export interface DagNode {
  id: string;
  title: string;
  status: string;
  priority: number;
  issueType: string;
  col: number;
  row: number;
  x: number;
  y: number;
}

export interface DagLayout {
  nodes: DagNode[];
  edges: BeadEdge[];
  width: number;
  height: number;
}

export interface NeighborHighlight {
  upstream: Set<string>;
  downstream: Set<string>;
}

export type DagLayoutMode = 'hierarchical' | 'radial' | 'flow';

export const DAG_NODE_WIDTH = 210;
export const DAG_NODE_HEIGHT = 68;

const LAYER_GAP_X = 248;
const LAYER_GAP_Y = 128;
const FLOW_COL_WIDTH = 256;
const FLOW_ROW_HEIGHT = 96;
const CLUSTER_GAP = 64;
const PAD_X = 32;
const PAD_Y = 32;

function statusRank(status: string): number {
  if (status === 'in_progress') return 0;
  if (status === 'blocked') return 1;
  if (status === 'open') return 2;
  return 3;
}

/**
 * Compute cycle-safe topological coordinates for Beads issues in hierarchical, radial, or flow mode.
 */
export function buildDagLayout(
  issues: BeadIssue[],
  mode: DagLayoutMode = 'hierarchical'
): DagLayout {
  const byId = new Map<string, BeadIssue>();
  for (const issue of issues) {
    byId.set(issue.id, issue);
  }

  const edges: BeadEdge[] = [];
  const parentsByNode = new Map<string, string[]>();
  const childrenByNode = new Map<string, string[]>();
  const undirected = new Map<string, Set<string>>();
  for (const issue of issues) {
    parentsByNode.set(issue.id, []);
    childrenByNode.set(issue.id, []);
    undirected.set(issue.id, new Set());
  }

  for (const issue of issues) {
    const parents = parentsByNode.get(issue.id)!;
    for (const dep of issue.dependencies || []) {
      const target = dep.depends_on_id || dep.target || '';
      const depType = dep.type || 'blocks';
      if (!target || !byId.has(target)) continue;
      edges.push({ from: target, to: issue.id, type: depType });
      parents.push(target);
      childrenByNode.get(target)?.push(issue.id);
      if (target !== issue.id) {
        undirected.get(issue.id)?.add(target);
        undirected.get(target)?.add(issue.id);
      }
    }
  }

  const memoCol = new Map<string, number>();
  const visiting = new Set<string>();

  function computeCol(id: string): number {
    const cached = memoCol.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let maxParent = -1;
    for (const parentId of parentsByNode.get(id) || []) {
      maxParent = Math.max(maxParent, computeCol(parentId));
    }
    visiting.delete(id);
    const col = maxParent + 1;
    memoCol.set(id, col);
    return col;
  }

  for (const issue of issues) {
    computeCol(issue.id);
  }

  // Group into connected components, prioritizing active/in_progress clusters first.
  const visitedComp = new Set<string>();
  const components: BeadIssue[][] = [];
  for (const issue of issues) {
    if (visitedComp.has(issue.id)) continue;
    const queue = [issue.id];
    const ids = new Set<string>();
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current || visitedComp.has(current)) continue;
      visitedComp.add(current);
      ids.add(current);
      for (const next of undirected.get(current) || []) {
        if (!visitedComp.has(next)) queue.push(next);
      }
    }
    components.push(issues.filter((item) => ids.has(item.id)));
  }

  components.sort((a, b) => {
    const minRankA = Math.min(...a.map((i) => statusRank(i.status || 'open')));
    const minRankB = Math.min(...b.map((i) => statusRank(i.status || 'open')));
    if (minRankA !== minRankB) return minRankA - minRankB;
    return b.length - a.length;
  });

  const nodes: DagNode[] = [];
  let cursorX = PAD_X;
  let maxRight = PAD_X + DAG_NODE_WIDTH;
  let maxBottom = PAD_Y + DAG_NODE_HEIGHT;

  for (const comp of components) {
    const layerMap = new Map<number, BeadIssue[]>();
    let maxLayer = 0;
    for (const item of comp) {
      const layer = memoCol.get(item.id) ?? 0;
      maxLayer = Math.max(maxLayer, layer);
      const list = layerMap.get(layer) ?? [];
      list.push(item);
      layerMap.set(layer, list);
    }

    for (const list of layerMap.values()) {
      list.sort((a, b) => {
        const sr = statusRank(a.status || 'open') - statusRank(b.status || 'open');
        if (sr !== 0) return sr;
        const pr = (a.priority ?? 2) - (b.priority ?? 2);
        if (pr !== 0) return pr;
        return a.id.localeCompare(b.id);
      });
    }

    // Two barycenter passes to reduce edge crossings across layers.
    const orderIndex = new Map<string, number>();
    const refreshIndices = () => {
      for (const list of layerMap.values()) {
        list.forEach((item, idx) => orderIndex.set(item.id, idx));
      }
    };
    refreshIndices();

    for (let pass = 0; pass < 2; pass += 1) {
      for (let layer = 1; layer <= maxLayer; layer += 1) {
        const list = layerMap.get(layer);
        if (!list || list.length <= 1) continue;
        list.sort((a, b) => {
          const pa = parentsByNode.get(a.id) || [];
          const pb = parentsByNode.get(b.id) || [];
          const avgA = pa.length
            ? pa.reduce((sum, id) => sum + (orderIndex.get(id) ?? 0), 0) / pa.length
            : orderIndex.get(a.id) ?? 0;
          const avgB = pb.length
            ? pb.reduce((sum, id) => sum + (orderIndex.get(id) ?? 0), 0) / pb.length
            : orderIndex.get(b.id) ?? 0;
          return avgA - avgB;
        });
        refreshIndices();
      }
      for (let layer = maxLayer - 1; layer >= 0; layer -= 1) {
        const list = layerMap.get(layer);
        if (!list || list.length <= 1) continue;
        list.sort((a, b) => {
          const ca = childrenByNode.get(a.id) || [];
          const cb = childrenByNode.get(b.id) || [];
          const avgA = ca.length
            ? ca.reduce((sum, id) => sum + (orderIndex.get(id) ?? 0), 0) / ca.length
            : orderIndex.get(a.id) ?? 0;
          const avgB = cb.length
            ? cb.reduce((sum, id) => sum + (orderIndex.get(id) ?? 0), 0) / cb.length
            : orderIndex.get(b.id) ?? 0;
          return avgA - avgB;
        });
        refreshIndices();
      }
    }

    const maxLayerCount = Math.max(1, ...Array.from(layerMap.values()).map((l) => l.length));

    if (mode === 'radial') {
      const ringStep = 175;
      const clusterRadius = Math.max(140, maxLayer * ringStep + DAG_NODE_WIDTH / 2);
      const centerX = cursorX + clusterRadius;
      const centerY = PAD_Y + clusterRadius;

      for (let layer = 0; layer <= maxLayer; layer += 1) {
        const list = layerMap.get(layer) ?? [];
        const radius = layer === 0 && list.length === 1 ? 0 : Math.max(120, layer * ringStep);
        list.forEach((item, idx) => {
          const angle = list.length <= 1 ? 0 : (idx / list.length) * Math.PI * 2 - Math.PI / 2;
          const x = Math.round(centerX + Math.cos(angle) * radius - DAG_NODE_WIDTH / 2);
          const y = Math.round(centerY + Math.sin(angle) * radius - DAG_NODE_HEIGHT / 2);
          nodes.push({
            id: item.id,
            title: item.title,
            status: item.status || 'open',
            priority: item.priority ?? 2,
            issueType: item.issue_type || 'task',
            col: layer,
            row: idx,
            x,
            y,
          });
          maxRight = Math.max(maxRight, x + DAG_NODE_WIDTH + PAD_X);
          maxBottom = Math.max(maxBottom, y + DAG_NODE_HEIGHT + PAD_Y);
        });
      }
      cursorX += clusterRadius * 2 + CLUSTER_GAP;
    } else if (mode === 'flow') {
      const clusterSpanY = (maxLayerCount - 1) * FLOW_ROW_HEIGHT + DAG_NODE_HEIGHT;
      for (let layer = 0; layer <= maxLayer; layer += 1) {
        const list = layerMap.get(layer) ?? [];
        const layerSpanY = (list.length - 1) * FLOW_ROW_HEIGHT + DAG_NODE_HEIGHT;
        const offsetY = PAD_Y + Math.max(0, (clusterSpanY - layerSpanY) / 2);
        list.forEach((item, idx) => {
          const x = Math.round(cursorX + layer * FLOW_COL_WIDTH);
          const y = Math.round(offsetY + idx * FLOW_ROW_HEIGHT);
          nodes.push({
            id: item.id,
            title: item.title,
            status: item.status || 'open',
            priority: item.priority ?? 2,
            issueType: item.issue_type || 'task',
            col: layer,
            row: idx,
            x,
            y,
          });
          maxRight = Math.max(maxRight, x + DAG_NODE_WIDTH + PAD_X);
          maxBottom = Math.max(maxBottom, y + DAG_NODE_HEIGHT + PAD_Y);
        });
      }
      cursorX += (maxLayer + 1) * FLOW_COL_WIDTH + CLUSTER_GAP;
    } else {
      // Top-down hierarchical pyramid with centered layers and subtle wide-layer stagger.
      const clusterSpanX = (maxLayerCount - 1) * LAYER_GAP_X + DAG_NODE_WIDTH;
      for (let layer = 0; layer <= maxLayer; layer += 1) {
        const list = layerMap.get(layer) ?? [];
        const layerSpanX = (list.length - 1) * LAYER_GAP_X + DAG_NODE_WIDTH;
        const offsetX = cursorX + Math.max(0, (clusterSpanX - layerSpanX) / 2);
        list.forEach((item, idx) => {
          const staggerY = list.length > 3 && idx % 2 === 1 ? 22 : 0;
          const x = Math.round(offsetX + idx * LAYER_GAP_X);
          const y = Math.round(PAD_Y + layer * LAYER_GAP_Y + staggerY);
          nodes.push({
            id: item.id,
            title: item.title,
            status: item.status || 'open',
            priority: item.priority ?? 2,
            issueType: item.issue_type || 'task',
            col: layer,
            row: idx,
            x,
            y,
          });
          maxRight = Math.max(maxRight, x + DAG_NODE_WIDTH + PAD_X);
          maxBottom = Math.max(maxBottom, y + DAG_NODE_HEIGHT + PAD_Y);
        });
      }
      cursorX += clusterSpanX + CLUSTER_GAP;
    }
  }

  return {
    nodes,
    edges,
    width: Math.max(320, maxRight),
    height: Math.max(240, maxBottom),
  };
}

/**
 * Find direct upstream blockers and downstream dependents for a selected node.
 */
export function getNeighborHighlight(selectedId: string, edges: BeadEdge[]): NeighborHighlight {
  const upstream = new Set<string>();
  const downstream = new Set<string>();
  for (const edge of edges) {
    if (edge.to === selectedId) upstream.add(edge.from);
    if (edge.from === selectedId) downstream.add(edge.to);
  }
  return { upstream, downstream };
}

function findStandaloneComponents(issues: BeadIssue[], hierarchyOptions: ScopeOption[]): BeadIssue[][] {
  const coveredIds = new Set<string>();
  for (const opt of hierarchyOptions) {
    if (opt.depth === 0) {
      for (const id of collectSubtreeIssueIds(issues, opt.id)) {
        coveredIds.add(id);
      }
    }
  }

  const uncovered = issues.filter((issue) => !coveredIds.has(issue.id));
  const uncoveredById = new Map(uncovered.map((issue) => [issue.id, issue]));
  const adj = new Map<string, Set<string>>();
  for (const issue of uncovered) {
    adj.set(issue.id, new Set());
  }

  for (const issue of uncovered) {
    for (const dep of issue.dependencies || []) {
      const target = dep.depends_on_id || dep.target || '';
      if (!target || !uncoveredById.has(target) || target === issue.id) continue;
      adj.get(issue.id)?.add(target);
      adj.get(target)?.add(issue.id);
    }
  }

  const visited = new Set<string>();
  const components: BeadIssue[][] = [];
  for (const issue of uncovered) {
    if (visited.has(issue.id)) continue;
    const queue = [issue.id];
    const compIds = new Set<string>();
    while (queue.length > 0) {
      const current = queue.shift();
      if (!current || visited.has(current)) continue;
      visited.add(current);
      compIds.add(current);
      for (const next of adj.get(current) || []) {
        if (!visited.has(next)) queue.push(next);
      }
    }
    if (compIds.size >= 2) {
      components.push(uncovered.filter((item) => compIds.has(item.id)));
    }
  }
  return components;
}

/**
 * List epics and standalone dependency structures for the DAG scope selector.
 */
export function listDagScopeOptions(issues: BeadIssue[]): ScopeOption[] {
  const hierarchyOptions = listHierarchyScopeOptions(issues);
  const components = findStandaloneComponents(issues, hierarchyOptions);
  const structureOptions: ScopeOption[] = components.map((comp) => {
    const first = comp[0];
    return {
      id: `structure:${first.id}`,
      label: `Structure: ${first.id} - ${first.title} (${comp.length})`,
      depth: 0,
      count: comp.length,
      kind: 'structure',
    };
  });
  return [...hierarchyOptions, ...structureOptions];
}

/**
 * Filter issues to the selected epic subtree or standalone dependency structure.
 */
export function filterIssuesByDagScope(
  issues: BeadIssue[],
  scopeId: string,
  includeExternal = false,
  visibleTypes?: Set<string>
): BeadIssue[] {
  if (!scopeId || scopeId === 'all') {
    return issues;
  }

  let coreIds: Set<string>;
  if (scopeId.startsWith('structure:')) {
    const rootId = scopeId.slice('structure:'.length);
    const hierarchyOptions = listHierarchyScopeOptions(issues);
    const components = findStandaloneComponents(issues, hierarchyOptions);
    const match = components.find((comp) => comp[0]?.id === rootId);
    coreIds = match ? new Set(match.map((item) => item.id)) : new Set();
  } else {
    coreIds = collectSubtreeIssueIds(issues, scopeId);
  }

  if (coreIds.size === 0) {
    return issues;
  }

  const includedIds = new Set(coreIds);
  if (includeExternal) {
    for (const issue of issues) {
      for (const dep of issue.dependencies || []) {
        const target = dep.depends_on_id || dep.target || '';
        const depType = dep.type || 'blocks';
        if (!target || depType === 'parent-child') continue;
        if (visibleTypes && !visibleTypes.has(depType)) continue;
        if (coreIds.has(issue.id)) {
          includedIds.add(target);
        }
        if (coreIds.has(target)) {
          includedIds.add(issue.id);
        }
      }
    }
  }

  return issues.filter((issue) => includedIds.has(issue.id));
}

/**
 * Apply both DAG scope selection and shared issue search/status/priority filters.
 */
export function filterDagIssues(
  issues: BeadIssue[],
  scopeId: string,
  includeExternal = false,
  visibleTypes?: Set<string>,
  filters?: IssueFilterState
): BeadIssue[] {
  const scoped = filterIssuesByDagScope(issues, scopeId, includeExternal, visibleTypes);
  if (!filters) {
    return scoped;
  }
  return scoped.filter((issue) => matchesIssueFilter(issue, filters));
}
