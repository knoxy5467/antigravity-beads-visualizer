// @scry.entry
// id: sidecars.concurrency-pool~4be09220
// kind: code
// summary: >-
//   Enforce API concurrency limits, per-provider token buckets, and per-epic cost and retry caps.
//   Also: semaphore, rate-limiter, token-bucket, epic-budget, paused-human-needed, sidecar
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "concurrency", "budget"]
// rationale: >-
//   Prevents 429 provider bursts and runaway epic loops without LLM polling.
// applies: acquiring worker API slots, throttling provider bursts, enforcing epic budgets
// seeded_questions:
//   - "How does ApiConcurrencyPool enforce global concurrency, provider rate limits, and epic budget caps?"
//   - "sidecars/beads-gatekeeper/concurrency-pool.ts ApiConcurrencyPool"
// extras:
//   code_hash: 9f6060d81b16ac64
// @scry.entry.end

import type { EpicBudgetConfig, EpicBudgetState, ProviderRateLimitConfig } from './types.js';

export type ReleaseSlotFn = () => void;

/**
 * Limit concurrent asynchronous operations with FIFO queue fairness.
 */
export class AsyncSemaphore {
  readonly capacity: number;
  #active = 0;
  readonly #waiters: Array<() => void> = [];

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new Error(`AsyncSemaphore capacity must be a positive integer, got ${capacity}.`);
    }
    this.capacity = capacity;
  }

  /**
   * Acquire one execution slot and return an idempotent release callback.
   */
  async acquire(): Promise<ReleaseSlotFn> {
    if (this.#active < this.capacity) {
      this.#active += 1;
      return this.createReleaser();
    }
    await new Promise<void>((resolve) => {
      this.#waiters.push(resolve);
    });
    this.#active += 1;
    return this.createReleaser();
  }

  /**
   * Return the current active slot count.
   */
  getActiveCount(): number {
    return this.#active;
  }

  private createReleaser(): ReleaseSlotFn {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.#active = Math.max(0, this.#active - 1);
      const next = this.#waiters.shift();
      if (next) {
        next();
      }
    };
  }
}

export interface RateLimiterDeps {
  nowFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
}

/**
 * Throttle API bursts per provider with a deterministic token bucket.
 */
export class TokenBucketRateLimiter {
  readonly provider: string;
  readonly capacity: number;
  readonly refillPerSecond: number;
  #tokens: number;
  #lastRefillMs: number;
  readonly #nowFn: () => number;
  readonly #sleepFn: (ms: number) => Promise<void>;

  constructor(config: ProviderRateLimitConfig, deps: RateLimiterDeps = {}) {
    if (config.capacity <= 0 || config.refillPerSecond <= 0) {
      throw new Error(`Invalid rate limit config for provider ${config.provider}.`);
    }
    this.provider = config.provider;
    this.capacity = config.capacity;
    this.refillPerSecond = config.refillPerSecond;
    this.#tokens = config.capacity;
    this.#nowFn = deps.nowFn ?? Date.now;
    this.#sleepFn =
      deps.sleepFn ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.#lastRefillMs = this.#nowFn();
  }

  /**
   * Consume tokens and wait until enough capacity refills.
   */
  async consume(tokens = 1): Promise<void> {
    if (tokens <= 0) {
      return;
    }
    this.refill();
    if (this.#tokens < tokens) {
      const deficit = tokens - this.#tokens;
      const waitMs = Math.ceil((deficit / this.refillPerSecond) * 1000);
      await this.#sleepFn(waitMs);
      this.refill();
    }
    this.#tokens = Math.max(0, this.#tokens - tokens);
  }

  private refill(): void {
    const now = this.#nowFn();
    const elapsedSec = Math.max(0, (now - this.#lastRefillMs) / 1000);
    if (elapsedSec > 0) {
      this.#tokens = Math.min(this.capacity, this.#tokens + elapsedSec * this.refillPerSecond);
      this.#lastRefillMs = now;
    }
  }
}

export interface EpicBudgetTrackerOptions {
  defaultMaxCostUsd?: number;
  defaultMaxEpicRetries?: number;
  now?: () => string;
}

/**
 * Track per-epic spend and retry totals and trip paused:human-needed on cap overflow.
 */
export class EpicBudgetTracker {
  readonly #defaultMaxCostUsd: number;
  readonly #defaultMaxEpicRetries: number;
  readonly #now: () => string;
  readonly #epics = new Map<string, EpicBudgetState>();

  constructor(options: EpicBudgetTrackerOptions = {}) {
    this.#defaultMaxCostUsd = options.defaultMaxCostUsd ?? 10;
    this.#defaultMaxEpicRetries = options.defaultMaxEpicRetries ?? 12;
    this.#now = options.now ?? (() => new Date().toISOString());
  }

  /**
   * Restore persisted epic budget states after a daemon restart.
   */
  hydrate(states: EpicBudgetState[]): void {
    this.#epics.clear();
    for (const state of states) {
      if (state?.epicId) {
        this.#epics.set(state.epicId, { ...state });
      }
    }
  }

  /**
   * Set or update cost and retry limits for one epic.
   */
  configureEpic(config: EpicBudgetConfig): EpicBudgetState {
    const existing = this.ensureEpic(config.epicId);
    existing.maxCostUsd = config.maxCostUsd;
    existing.maxEpicRetries = config.maxEpicRetries;
    existing.updatedAt = this.#now();
    return { ...existing };
  }

  /**
   * Record cost and retries for an epic and pause it when a limit is reached.
   */
  recordUsage(epicId: string, costDeltaUsd: number, retryDelta = 0): EpicBudgetState {
    const state = this.ensureEpic(epicId);
    state.spentUsd = Math.round((state.spentUsd + Math.max(0, costDeltaUsd)) * 10000) / 10000;
    state.totalRetries += Math.max(0, retryDelta);
    state.updatedAt = this.#now();

    if (state.spentUsd >= state.maxCostUsd) {
      state.pausedHumanNeeded = true;
      state.pauseReason = `Epic cost cap reached (${state.spentUsd} >= ${state.maxCostUsd} USD).`;
    } else if (state.totalRetries >= state.maxEpicRetries) {
      state.pausedHumanNeeded = true;
      state.pauseReason = `Epic retry cap reached (${state.totalRetries} >= ${state.maxEpicRetries}).`;
    }

    return { ...state };
  }

  /**
   * Throw an error if the epic is paused for human intervention.
   */
  assertWithinBudget(epicId: string): void {
    const state = this.ensureEpic(epicId);
    if (state.pausedHumanNeeded) {
      throw new Error(`Epic ${epicId} is paused:human-needed (${state.pauseReason ?? 'budget cap'}).`);
    }
  }

  /**
   * Pause an epic manually for human review.
   */
  pauseEpic(epicId: string, reason = 'Paused by operator.'): EpicBudgetState {
    const state = this.ensureEpic(epicId);
    state.pausedHumanNeeded = true;
    state.pauseReason = reason;
    state.updatedAt = this.#now();
    return { ...state };
  }

  /**
   * Resume a paused epic and optionally raise its budget caps.
   */
  resumeEpic(
    epicId: string,
    overrides?: { maxCostUsd?: number; maxEpicRetries?: number }
  ): EpicBudgetState {
    const state = this.ensureEpic(epicId);
    if (overrides?.maxCostUsd !== undefined) {
      state.maxCostUsd = overrides.maxCostUsd;
    }
    if (overrides?.maxEpicRetries !== undefined) {
      state.maxEpicRetries = overrides.maxEpicRetries;
    }
    state.pausedHumanNeeded = false;
    state.pauseReason = undefined;
    state.updatedAt = this.#now();
    return { ...state };
  }

  /**
   * Return the current budget state for one epic.
   */
  getEpicState(epicId: string): EpicBudgetState {
    return { ...this.ensureEpic(epicId) };
  }

  /**
   * Return all tracked epic budget states.
   */
  getAllStates(): EpicBudgetState[] {
    return Array.from(this.#epics.values()).map((s) => ({ ...s }));
  }

  private ensureEpic(epicId: string): EpicBudgetState {
    let state = this.#epics.get(epicId);
    if (!state) {
      state = {
        epicId,
        maxCostUsd: this.#defaultMaxCostUsd,
        maxEpicRetries: this.#defaultMaxEpicRetries,
        spentUsd: 0,
        totalRetries: 0,
        pausedHumanNeeded: false,
        updatedAt: this.#now(),
      };
      this.#epics.set(epicId, state);
    }
    return state;
  }
}

export interface ApiConcurrencyPoolOptions extends RateLimiterDeps {
  maxConcurrent?: number;
  providerLimits?: ProviderRateLimitConfig[];
  budgetTracker?: EpicBudgetTracker;
}

/**
 * Coordinate global API concurrency, per-provider rate limits, and epic budget checks.
 */
export class ApiConcurrencyPool {
  readonly #semaphore: AsyncSemaphore;
  readonly #buckets = new Map<string, TokenBucketRateLimiter>();
  readonly budgetTracker: EpicBudgetTracker;

  constructor(options: ApiConcurrencyPoolOptions = {}) {
    this.#semaphore = new AsyncSemaphore(options.maxConcurrent ?? 4);
    this.budgetTracker = options.budgetTracker ?? new EpicBudgetTracker();
    for (const cfg of options.providerLimits ?? []) {
      this.#buckets.set(
        cfg.provider.toLowerCase(),
        new TokenBucketRateLimiter(cfg, {
          nowFn: options.nowFn,
          sleepFn: options.sleepFn,
        })
      );
    }
  }

  /**
   * Acquire an API execution slot after checking epic budget and provider rate limits.
   */
  async acquire(provider: string, epicId?: string): Promise<ReleaseSlotFn> {
    if (epicId) {
      this.budgetTracker.assertWithinBudget(epicId);
    }
    const bucket = this.#buckets.get(provider.toLowerCase());
    if (bucket) {
      await bucket.consume(1);
    }
    return this.#semaphore.acquire();
  }

  /**
   * Return the count of currently active API worker slots.
   */
  getActiveCount(): number {
    return this.#semaphore.getActiveCount();
  }
}
