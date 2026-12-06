// @scry.entry
// id: src.ui-host-bridge~142678fa
// kind: code
// summary: >-
//   Provide the host bridge abstraction for standalone HTTP and embedded MCP App modes.
//   Also: ui, host-bridge, standalone, mcp-app, quote-pill, send-message
// status: active
// weight: 0.85
// tags: ["topic:ui", "ui", "scope:src", "src", "bridge", "typescript"]
// rationale: >-
//   Keeps all UI views independent of transport details between standalone HTTP and MCP App hosts.
// applies: fetching beads snapshots, quoting beads, sending agent messages
// seeded_questions:
//   - "How does host-bridge.ts switch between standalone HTTP and MCP App host calls?"
//   - "src/ui/host-bridge.ts createHostBridge"
// extras:
//   code_hash: 3b6e4b8af85f5610
// @scry.entry.end

import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  formatQuotePayload,
  type BeadComment,
  type BeadIssue,
  type BeadSnapshot,
} from '../core/graph.js';
import type {
  AutonomousControlAction,
  CreateGateParams,
  ManagedAgentRuntime,
  SidecarStateSnapshot,
} from '../../sidecars/beads-gatekeeper/types.js';

export interface SnapshotResponse extends BeadSnapshot {
  unchanged?: boolean;
}

export interface InlineQuoteItem {
  id: string;
  label?: string;
  excerpt: string;
  comment: string;
}

export interface HostBridge {
  isEmbedded(): boolean;
  fetchWorkspaces(): Promise<string[]>;
  fetchSnapshot(etag?: string, workspace?: string): Promise<SnapshotResponse>;
  fetchIssueComments(id: string, workspace?: string): Promise<BeadComment[]>;
  fetchIssueDetails(id: string, workspace?: string): Promise<BeadIssue | null>;
  fetchSidecarStatus(): Promise<SidecarStateSnapshot>;
  resolveGate(gateId: string, reason: string, workspace?: string): Promise<string>;
  createGate(params: CreateGateParams & { workspace?: string }): Promise<string>;
  gateWatch(
    action: 'check_now' | 'start' | 'stop',
    workspace?: string,
    intervalMs?: number
  ): Promise<string>;
  spawnAgent(
    beadId: string,
    runtime: ManagedAgentRuntime,
    prompt: string,
    workspace?: string
  ): Promise<string>;
  driveEpic(
    epicId: string,
    runtime: ManagedAgentRuntime,
    prompt?: string,
    workspace?: string
  ): Promise<string>;
  autonomousControl(
    action: AutonomousControlAction,
    targetId: string,
    reason?: string,
    workspace?: string
  ): Promise<string>;
  quoteBead(issue: BeadIssue): Promise<string>;
  quoteText(text: string, label?: string): Promise<string>;
  syncQuotes(items: InlineQuoteItem[]): Promise<string>;
  clearQuote(): Promise<void>;
  sendAgentMessage(text: string, target?: 'current' | 'new'): Promise<string>;
}

/**
 * Format an arbitrary UI text excerpt into a clean quote block.
 */
export function formatExcerptQuote(text: string, label?: string): string {
  const clean = text.trim().replace(/\s+/g, ' ').slice(0, 600);
  return label ? `[Quote: ${label}]\n> ${clean}` : `> ${clean}`;
}

/**
 * Format stacked quote excerpts and their inlined user comments into one chat payload.
 */
export function formatInlineQuotesPayload(items: InlineQuoteItem[]): string {
  if (!items || items.length === 0) {
    return '';
  }
  return items
    .map((item) => {
      const header = formatExcerptQuote(item.excerpt, item.label);
      const note = item.comment.trim();
      return note ? `${header}\nComment: ${note}` : header;
    })
    .join('\n\n');
}

/**
 * Format each stacked quote item into its own MCP text content block.
 * updateModelContext receives one content block per active quote item.
 */
export function formatInlineQuoteBlocks(
  items: InlineQuoteItem[]
): Array<{ type: 'text'; text: string }> {
  if (!items || items.length === 0) {
    return [];
  }
  return items.map((item) => ({
    type: 'text',
    text: formatInlineQuotesPayload([item]),
  }));
}

function isEmbeddedFrame(): boolean {
  try {
    return typeof window !== 'undefined' && window.parent !== window;
  } catch {
    return false;
  }
}

/**
 * Parse a structured or JSON text MCP tool response and throw on tool errors.
 */
export function parseToolPayload<T>(result: {
  isError?: boolean;
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): T {
  const firstText = result.content?.find((item) => item.type === 'text')?.text?.trim();
  if (result.isError) {
    throw new Error(firstText || 'MCP tool returned an error.');
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent as T;
  }
  if (firstText) {
    try {
      return JSON.parse(firstText) as T;
    } catch {
      throw new Error(firstText);
    }
  }
  throw new Error('MCP tool returned an empty response.');
}

/**
 * Extract an error message from a failed HTTP response body.
 */
export async function readHttpError(res: Response): Promise<string> {
  const raw = (await res.text()).trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      return raw;
    }
    return raw;
  }
  return `HTTP ${res.status}`;
}

function createEmbeddedMcpBridge(): HostBridge {
  let appPromise: Promise<App> | null = null;

  function getApp(): Promise<App> {
    if (!appPromise) {
      const app = new App({ name: 'Beads Visualizer', version: '0.1.0' }, {});
      app.onhostcontextchanged = (ctx) => {
        if (ctx.theme) applyDocumentTheme(ctx.theme);
        if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      };
      appPromise = app
        .connect()
        .then(() => {
          const ctx = app.getHostContext();
          if (ctx?.theme) applyDocumentTheme(ctx.theme);
          if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
          return app;
        })
        .catch((err: unknown) => {
          appPromise = null;
          throw err;
        });
    }
    return appPromise;
  }

  return {
    isEmbedded(): boolean {
      return true;
    },

    async fetchWorkspaces(): Promise<string[]> {
      const app = await getApp();
      const result = await app.callServerTool({
        name: 'beads_list_workspaces',
        arguments: {},
      });
      const data = parseToolPayload<{ workspaces?: string[] }>(result);
      return Array.isArray(data.workspaces) ? data.workspaces : [];
    },

    async fetchSnapshot(etag?: string, workspace?: string): Promise<SnapshotResponse> {
      const app = await getApp();
      const args: Record<string, unknown> = {};
      if (etag) args.etag = etag;
      if (workspace) args.workspace = workspace;
      const result = await app.callServerTool({
        name: 'beads_get_snapshot',
        arguments: args,
      });
      return parseToolPayload<SnapshotResponse>(result);
    },

    async fetchIssueComments(id: string, workspace?: string): Promise<BeadComment[]> {
      const app = await getApp();
      const args: Record<string, unknown> = { id };
      if (workspace) args.workspace = workspace;
      const result = await app.callServerTool({
        name: 'beads_get_issue_comments',
        arguments: args,
      });
      const data = parseToolPayload<{ comments?: BeadComment[] }>(result);
      return Array.isArray(data.comments) ? data.comments : [];
    },

    async fetchIssueDetails(id: string, workspace?: string): Promise<BeadIssue | null> {
      const app = await getApp();
      const args: Record<string, unknown> = { id };
      if (workspace) args.workspace = workspace;
      const result = await app.callServerTool({
        name: 'beads_get_issue_details',
        arguments: args,
      });
      const data = parseToolPayload<{ issue?: BeadIssue | null }>(result);
      return data.issue ?? null;
    },

    async fetchSidecarStatus(): Promise<SidecarStateSnapshot> {
      const app = await getApp();
      const result = await app.callServerTool({
        name: 'beads_gate_monitor_status',
        arguments: {},
      });
      return parseToolPayload<SidecarStateSnapshot>(result);
    },

    async resolveGate(gateId: string, reason: string, workspace?: string): Promise<string> {
      const app = await getApp();
      const args: Record<string, unknown> = { gateId, reason };
      if (workspace) args.workspace = workspace;
      const result = await app.callServerTool({
        name: 'beads_resolve_gate',
        arguments: args,
      });
      parseToolPayload<{ ok?: boolean }>(result);
      return `Queued gate resolution for ${gateId}.`;
    },

    async createGate(params: CreateGateParams & { workspace?: string }): Promise<string> {
      const app = await getApp();
      const args: Record<string, unknown> = {
        gateType: params.gateType,
        blocksId: params.blocksId,
      };
      if (params.title) args.title = params.title;
      if (params.reason) args.reason = params.reason;
      if (params.awaitId) args.awaitId = params.awaitId;
      if (params.timeout) args.timeout = params.timeout;
      if (params.workspace) args.workspace = params.workspace;
      const result = await app.callServerTool({
        name: 'beads_create_gate',
        arguments: args,
      });
      parseToolPayload<{ ok?: boolean }>(result);
      return `Created ${params.gateType} gate blocking ${params.blocksId}.`;
    },

    async gateWatch(
      action: 'check_now' | 'start' | 'stop',
      workspace?: string,
      intervalMs?: number
    ): Promise<string> {
      const app = await getApp();
      const args: Record<string, unknown> = { action };
      if (workspace) args.workspace = workspace;
      if (intervalMs) args.intervalMs = intervalMs;
      const result = await app.callServerTool({
        name: 'beads_gate_watch',
        arguments: args,
      });
      parseToolPayload<{ ok?: boolean }>(result);
      return action === 'check_now'
        ? 'Triggered live gate check.'
        : action === 'start'
          ? 'Started continuous gate watch.'
          : 'Paused continuous gate watch.';
    },

    async spawnAgent(
      beadId: string,
      runtime: ManagedAgentRuntime,
      prompt: string,
      workspace?: string
    ): Promise<string> {
      const app = await getApp();
      const args: Record<string, unknown> = { beadId, runtime, prompt };
      if (workspace) args.workspace = workspace;
      const result = await app.callServerTool({
        name: 'beads_spawn_agent',
        arguments: args,
      });
      parseToolPayload<{ ok?: boolean }>(result);
      return `Queued ${runtime} worker for ${beadId}.`;
    },

    async driveEpic(
      epicId: string,
      runtime: ManagedAgentRuntime,
      prompt?: string,
      workspace?: string
    ): Promise<string> {
      const app = await getApp();
      const args: Record<string, unknown> = { epicId, runtime };
      if (prompt) args.prompt = prompt;
      if (workspace) args.workspace = workspace;
      const result = await app.callServerTool({
        name: 'beads_drive_epic',
        arguments: args,
      });
      parseToolPayload<{ ok?: boolean }>(result);
      return `Queued epic workflow conversation for ${epicId}.`;
    },

    async autonomousControl(
      action: AutonomousControlAction,
      targetId: string,
      reason?: string,
      workspace?: string
    ): Promise<string> {
      const app = await getApp();
      const args: Record<string, unknown> = { action, targetId };
      if (reason) args.reason = reason;
      if (workspace) args.workspace = workspace;
      const result = await app.callServerTool({
        name: 'beads_autonomous_control',
        arguments: args,
      });
      parseToolPayload<{ ok?: boolean }>(result);
      return `Queued ${action} for ${targetId}.`;
    },

    async quoteBead(issue: BeadIssue): Promise<string> {
      const payload = formatQuotePayload(issue);
      const app = await getApp();
      const caps = app.getHostCapabilities();
      if (caps?.updateModelContext) {
        await app.updateModelContext({
          content: [{ type: 'text', text: payload }],
        });
      }
      return payload;
    },

    async quoteText(text: string, label?: string): Promise<string> {
      const payload = formatExcerptQuote(text, label);
      const app = await getApp();
      const caps = app.getHostCapabilities();
      if (caps?.updateModelContext) {
        await app.updateModelContext({
          content: [{ type: 'text', text: payload }],
        });
      }
      return payload;
    },

    async syncQuotes(items: InlineQuoteItem[]): Promise<string> {
      const blocks = formatInlineQuoteBlocks(items);
      const payload = formatInlineQuotesPayload(items);
      const app = await getApp();
      const caps = app.getHostCapabilities();
      if (caps?.updateModelContext) {
        await app.updateModelContext({ content: blocks });
      }
      return payload;
    },

    async clearQuote(): Promise<void> {
      const app = await getApp();
      const caps = app.getHostCapabilities();
      if (caps?.updateModelContext) {
        await app.updateModelContext({ content: [] });
      }
    },

    async sendAgentMessage(text: string, target: 'current' | 'new' = 'current'): Promise<string> {
      const app = await getApp();
      const caps = app.getHostCapabilities();
      if (!caps?.message) {
        return 'Host surface does not support conversation messages.';
      }
      await app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text }],
        ...(target === 'new'
          ? { _meta: { 'com.google.antigravity/message': { target: 'new' } } }
          : {}),
      });
      return target === 'new'
        ? `Started new conversation with message: ${text}`
        : `Sent message to conversation: ${text}`;
    },
  };
}

/**
 * Create a standalone HTTP host bridge or embedded MCP App host bridge.
 */
export function createHostBridge(): HostBridge {
  if (isEmbeddedFrame()) {
    return createEmbeddedMcpBridge();
  }

  return {
    isEmbedded(): boolean {
      return false;
    },

    async fetchWorkspaces(): Promise<string[]> {
      const res = await fetch('/api/workspaces');
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      const data = (await res.json()) as { workspaces?: string[] };
      return Array.isArray(data.workspaces) ? data.workspaces : [];
    },

    async fetchSnapshot(etag?: string, workspace?: string): Promise<SnapshotResponse> {
      const params = new URLSearchParams();
      if (etag) params.set('etag', etag);
      if (workspace) params.set('workspace', workspace);
      const query = params.toString();
      const res = await fetch(query ? `/api/snapshot?${query}` : '/api/snapshot');
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      return (await res.json()) as SnapshotResponse;
    },

    async fetchIssueComments(id: string, workspace?: string): Promise<BeadComment[]> {
      const params = new URLSearchParams({ id });
      if (workspace) params.set('workspace', workspace);
      const res = await fetch(`/api/issue?${params.toString()}`);
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      const data = (await res.json()) as { comments?: BeadComment[] };
      return Array.isArray(data.comments) ? data.comments : [];
    },

    async fetchIssueDetails(id: string, workspace?: string): Promise<BeadIssue | null> {
      const params = new URLSearchParams();
      if (workspace) params.set('workspace', workspace);
      const query = params.toString();
      const res = await fetch(
        `/api/issues/${encodeURIComponent(id)}/details${query ? `?${query}` : ''}`
      );
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      const data = (await res.json()) as { issue?: BeadIssue | null };
      return data.issue ?? null;
    },

    async fetchSidecarStatus(): Promise<SidecarStateSnapshot> {
      const res = await fetch('/api/sidecar/status');
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      return (await res.json()) as SidecarStateSnapshot;
    },

    async resolveGate(gateId: string, reason: string, workspace?: string): Promise<string> {
      const res = await fetch('/api/sidecar/resolve-gate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gateId, reason, workspace }),
      });
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      return `Queued gate resolution for ${gateId}.`;
    },

    async createGate(params: CreateGateParams & { workspace?: string }): Promise<string> {
      const res = await fetch('/api/sidecar/create-gate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      return `Created ${params.gateType} gate blocking ${params.blocksId}.`;
    },

    async gateWatch(
      action: 'check_now' | 'start' | 'stop',
      workspace?: string,
      intervalMs?: number
    ): Promise<string> {
      const res = await fetch('/api/sidecar/gate-watch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, workspace, intervalMs }),
      });
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      return action === 'check_now'
        ? 'Triggered live gate check.'
        : action === 'start'
          ? 'Started continuous gate watch.'
          : 'Paused continuous gate watch.';
    },

    async spawnAgent(
      beadId: string,
      runtime: ManagedAgentRuntime,
      prompt: string,
      workspace?: string
    ): Promise<string> {
      const res = await fetch('/api/sidecar/spawn-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ beadId, runtime, prompt, workspace }),
      });
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      return `Queued ${runtime} worker for ${beadId}.`;
    },

    async driveEpic(
      epicId: string,
      runtime: ManagedAgentRuntime,
      prompt?: string,
      workspace?: string
    ): Promise<string> {
      const res = await fetch('/api/sidecar/drive-epic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ epicId, runtime, prompt, workspace }),
      });
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      return `Queued epic workflow conversation for ${epicId}.`;
    },

    async autonomousControl(
      action: AutonomousControlAction,
      targetId: string,
      reason?: string,
      workspace?: string
    ): Promise<string> {
      const res = await fetch('/api/sidecar/autonomous-control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, targetId, reason, workspace }),
      });
      if (!res.ok) {
        throw new Error(await readHttpError(res));
      }
      return `Queued ${action} for ${targetId}.`;
    },

    async quoteBead(issue: BeadIssue): Promise<string> {
      const payload = formatQuotePayload(issue);
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(payload);
        } catch {
          // Ignore clipboard permission errors in headless browsers.
        }
      }
      return payload;
    },

    async quoteText(text: string, label?: string): Promise<string> {
      const payload = formatExcerptQuote(text, label);
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(payload);
        } catch {
          // Ignore clipboard permission errors in headless browsers.
        }
      }
      return payload;
    },

    async syncQuotes(items: InlineQuoteItem[]): Promise<string> {
      const payload = formatInlineQuotesPayload(items);
      if (payload && typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(payload);
        } catch {
          // Ignore clipboard permission errors in headless browsers.
        }
      }
      return payload;
    },

    async clearQuote(): Promise<void> {
      return undefined;
    },

    async sendAgentMessage(text: string, target: 'current' | 'new' = 'current'): Promise<string> {
      if (target === 'new') {
        return `Prepared new conversation message: ${text}`;
      }
      return `Prepared message for current conversation: ${text}`;
    },
  };
}
