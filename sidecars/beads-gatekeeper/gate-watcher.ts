// @scry.entry
// id: sidecars.gate-watcher~71d4e8a2
// kind: code
// summary: >-
//   Coordinate continuous bd gate watch polling, immediate checks, and automatic gate triggers.
//   Also: gate-watcher, bd-gate-watch, poll, interval, triggers
// status: active
// weight: 0.85
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "gates", "watch"]
// rationale: >-
//   Provides continuous bd gate watch monitoring inside the sidecar and live server fallback.
// applies: starting gate watch loops, running immediate gate checks, stopping watch timers
// seeded_questions:
//   - "How does GateWatchCoordinator run continuous bd gate watch checks?"
//   - "sidecars/beads-gatekeeper/gate-watcher.ts GateWatchCoordinator"
// extras:
//   code_hash: d27ae3c2ade34b32
// @scry.entry.end

import { resolve } from 'node:path';
import { GatekeeperEngine } from './gatekeeper.js';
import type { DoltHealthState, GateMonitorState, OptInWorkspaceConfig } from './types.js';

export interface GateWatchCoordinatorOptions {
  gatekeeper?: GatekeeperEngine;
  defaultIntervalMs?: number;
}

const DEFAULT_WATCH_INTERVAL_MS = 10_000;

/**
 * Manage continuous bd gate watch polling and on-demand gate checks per workspace.
 */
export class GateWatchCoordinator {
  readonly #gatekeeper: GatekeeperEngine;
  readonly #defaultIntervalMs: number;
  readonly #timers = new Map<string, NodeJS.Timeout>();
  readonly #intervals = new Map<string, number>();
  readonly #latest = new Map<string, GateMonitorState>();

  constructor(options: GateWatchCoordinatorOptions = {}) {
    this.#gatekeeper = options.gatekeeper ?? new GatekeeperEngine();
    this.#defaultIntervalMs = options.defaultIntervalMs ?? DEFAULT_WATCH_INTERVAL_MS;
  }

  private keyFor(workspacePath: string): string {
    const abs = resolve(workspacePath);
    return process.platform === 'win32' ? abs.toLowerCase() : abs;
  }

  private async runOne(
    workspacePath: string,
    watchActive: boolean,
    intervalMs: number
  ): Promise<GateMonitorState> {
    const config: OptInWorkspaceConfig = {
      workspacePath,
      autoStartDolt: false,
      autoCheckGates: true,
      autoDriveWorkflows: false,
      defaultWorkflowRuntime: 'desktop',
      maxConcurrentWorkers: 1,
      pollIntervalMs: intervalMs,
    };
    const doltHealth: DoltHealthState = {
      workspacePath,
      port: 3307,
      database: 'bv',
      status: 'running',
    };
    const state = await this.#gatekeeper.runCycleForWorkspace(config, doltHealth, {
      watchActive,
      pollIntervalMs: intervalMs,
      nextCheckAt: watchActive ? new Date(Date.now() + intervalMs).toISOString() : undefined,
    });
    this.#latest.set(this.keyFor(workspacePath), state);
    return state;
  }

  /**
   * Run one immediate gate check without starting a background watch timer.
   */
  async checkNow(
    workspacePath: string,
    intervalMs: number = this.#defaultIntervalMs
  ): Promise<GateMonitorState> {
    const key = this.keyFor(workspacePath);
    const active = this.#timers.has(key);
    const effectiveInterval = this.#intervals.get(key) ?? intervalMs;
    return this.runOne(workspacePath, active, effectiveInterval);
  }

  /**
   * Start continuous bd gate watch polling for workspacePath and run an immediate check.
   */
  async start(
    workspacePath: string,
    intervalMs: number = this.#defaultIntervalMs
  ): Promise<GateMonitorState> {
    const key = this.keyFor(workspacePath);
    const safeInterval = Math.max(1000, intervalMs);
    this.stop(workspacePath);
    this.#intervals.set(key, safeInterval);

    const timer = setInterval(() => {
      void this.runOne(workspacePath, true, safeInterval);
    }, safeInterval);
    timer.unref?.();
    this.#timers.set(key, timer);

    return this.runOne(workspacePath, true, safeInterval);
  }

  /**
   * Stop continuous gate watching for workspacePath.
   */
  stop(workspacePath: string): void {
    const key = this.keyFor(workspacePath);
    const existing = this.#timers.get(key);
    if (existing) {
      clearInterval(existing);
      this.#timers.delete(key);
    }
    const prev = this.#latest.get(key);
    if (prev) {
      prev.watchActive = false;
      prev.nextCheckAt = undefined;
    }
  }

  /**
   * Return true when workspacePath has an active continuous watch timer.
   */
  isWatching(workspacePath: string): boolean {
    return this.#timers.has(this.keyFor(workspacePath));
  }

  /**
   * Return the latest recorded GateMonitorState for workspacePath.
   */
  getLatestState(workspacePath: string): GateMonitorState | undefined {
    return this.#latest.get(this.keyFor(workspacePath));
  }

  /**
   * Stop all active gate watch timers.
   */
  stopAll(): void {
    for (const timer of this.#timers.values()) {
      clearInterval(timer);
    }
    this.#timers.clear();
  }
}
