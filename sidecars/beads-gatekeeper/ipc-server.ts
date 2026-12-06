// @scry.entry
// id: sidecars.ipc-server~db7fdcd8
// kind: code
// summary: >-
//   Serve serialized JSON-RPC mutations over a local Windows named pipe or Unix socket for Antigravity and OpenCode.
//   Also: ipc-server, unix-socket, named-pipe, json-rpc, mutation-queue, bd-ctl, sidecar
// status: active
// weight: 0.95
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "ipc", "socket"]
// rationale: >-
//   Gives Antigravity and external OpenCode clients one serialized control plane without Dolt lock races.
// applies: handling bd-ctl requests, serializing sidecar state mutations, serving local socket IPC
// seeded_questions:
//   - "How does SidecarIpcServer serialize bd-ctl mutations over the local socket?"
//   - "sidecars/beads-gatekeeper/ipc-server.ts SidecarIpcServer"
// extras:
//   code_hash: 09541ca0a48ed98e
// @scry.entry.end

import { existsSync, unlinkSync } from 'node:fs';
import net from 'node:net';
import { isValidBeadId } from '../../src/standalone/server.js';
import { BeadStateMachine, validateExpansionDag } from './bead-state-machine.js';
import { EpicBudgetTracker } from './concurrency-pool.js';
import type {
  AutonomousSidecarState,
  BdCtlRequest,
  BdCtlResponse,
  PlanDagPayload,
} from './types.js';
import { PathLockRegistry } from './worktree-manager.js';

/**
 * Resolve the platform local socket path for bd-ctl IPC.
 */
export function resolveDefaultSocketPath(): string {
  const override = process.env.BEADS_SIDECAR_SOCKET;
  if (override && override.trim()) {
    return override.trim();
  }
  if (process.platform === 'win32') {
    return '\\\\.\\pipe\\beads-sidecar';
  }
  return '/tmp/beads-sidecar.sock';
}

/**
 * Serialize asynchronous mutations in strict FIFO order.
 */
export class SerializedMutationQueue {
  #tail: Promise<unknown> = Promise.resolve();

  /**
   * Enqueue one mutation callback and resolve or reject with its result.
   */
  enqueue<T>(task: () => Promise<T> | T): Promise<T> {
    const run = this.#tail.then(() => task());
    this.#tail = run.catch(() => undefined);
    return run;
  }
}

export interface SidecarIpcServerOptions {
  socketPath?: string;
  stateMachine: BeadStateMachine;
  budgetTracker: EpicBudgetTracker;
  pathLocks: PathLockRegistry;
  queue?: SerializedMutationQueue;
  onMutated?: (snapshot: AutonomousSidecarState) => Promise<void> | void;
}

/**
 * Serve newline-delimited JSON-RPC commands for bd-ctl over a local socket or named pipe.
 */
export class SidecarIpcServer {
  readonly socketPath: string;
  readonly #stateMachine: BeadStateMachine;
  readonly #budgetTracker: EpicBudgetTracker;
  readonly #pathLocks: PathLockRegistry;
  readonly #queue: SerializedMutationQueue;
  readonly #onMutated?: (snapshot: AutonomousSidecarState) => Promise<void> | void;
  #server?: net.Server;

  constructor(options: SidecarIpcServerOptions) {
    this.socketPath = options.socketPath ?? resolveDefaultSocketPath();
    this.#stateMachine = options.stateMachine;
    this.#budgetTracker = options.budgetTracker;
    this.#pathLocks = options.pathLocks;
    this.#queue = options.queue ?? new SerializedMutationQueue();
    this.#onMutated = options.onMutated;
  }

  /**
   * Start listening on the configured Unix socket or Windows named pipe.
   */
  async start(): Promise<void> {
    if (this.#server) {
      return;
    }
    if (
      process.platform !== 'win32' &&
      !this.socketPath.startsWith('\\\\.\\pipe\\') &&
      existsSync(this.socketPath)
    ) {
      unlinkSync(this.socketPath);
    }

    const server = net.createServer((socket) => {
      let buffer = '';
      socket.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8');
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          void this.handleRawLine(trimmed).then((response) => {
            if (!socket.destroyed) {
              socket.write(`${JSON.stringify(response)}\n`);
            }
          });
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.socketPath, () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.#server = server;
  }

  /**
   * Stop the IPC server and remove any POSIX socket file.
   */
  async stop(): Promise<void> {
    const server = this.#server;
    if (!server) {
      return;
    }
    this.#server = undefined;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    if (
      process.platform !== 'win32' &&
      !this.socketPath.startsWith('\\\\.\\pipe\\') &&
      existsSync(this.socketPath)
    ) {
      try {
        unlinkSync(this.socketPath);
      } catch {
        // Ignore cleanup errors on already-removed sockets.
      }
    }
  }

  /**
   * Return a point-in-time snapshot of autonomous sidecar state.
   */
  getAutonomousSnapshot(): AutonomousSidecarState {
    return {
      beads: this.#stateMachine.getBeads(),
      epicBudgets: this.#budgetTracker.getAllStates(),
      activeLocks: this.#pathLocks.getLocks(),
    };
  }

  private async handleRawLine(line: string): Promise<BdCtlResponse> {
    let request: BdCtlRequest;
    try {
      request = JSON.parse(line) as BdCtlRequest;
    } catch {
      return { id: 'unknown', ok: false, error: 'Malformed JSON request.' };
    }

    const reqId = typeof request.id === 'string' ? request.id : 'unknown';
    try {
      const result = await this.dispatchRequest(request);
      return { id: reqId, ok: true, result };
    } catch (err) {
      return {
        id: reqId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async dispatchRequest(request: BdCtlRequest): Promise<unknown> {
    const params = request.params ?? {};

    if (request.method === 'status') {
      return this.getAutonomousSnapshot();
    }

    if (request.method === 'context') {
      const beadId = this.requireBeadIdParam(params.beadId);
      const bead = this.#stateMachine.getBead(beadId);
      if (!bead) {
        throw new Error(`Unknown bead: ${beadId}`);
      }
      return {
        bead,
        epicBudget: this.#budgetTracker.getEpicState(bead.epicId),
      };
    }

    return this.#queue.enqueue(async () => {
      let result: unknown;

      switch (request.method) {
        case 'plan_apply': {
          const payload = params as unknown as PlanDagPayload;
          const validation = validateExpansionDag(payload);
          if (!validation.valid) {
            throw new Error(`Invalid plan DAG: ${validation.errors.join(' ')}`);
          }
          const created = [];
          for (const node of payload.nodes) {
            created.push(
              this.#stateMachine.registerBead({
                beadId: node.id,
                epicId: node.epicId || payload.epicId,
                role: node.role,
                allowedFiles: node.allowedFiles,
                verifyCmd: node.verifyCmd,
                maxRetries: 3,
                maxReviewRejects: 2,
              })
            );
          }
          result = { appliedCount: created.length, beads: created };
          break;
        }

        case 'takeover': {
          const beadId = this.requireBeadIdParam(params.beadId);
          const bead = this.#stateMachine.takeoverBead(beadId);
          this.#pathLocks.release(beadId);
          result = bead;
          break;
        }

        case 'pause': {
          const epicId = this.requireBeadIdParam(params.epicId);
          const budget = this.#budgetTracker.pauseEpic(
            epicId,
            typeof params.reason === 'string' && params.reason.trim()
              ? params.reason.trim()
              : 'Paused via bd-ctl.'
          );
          const pausedBeads = this.#stateMachine.pauseEpic(epicId);
          result = { budget, pausedBeads };
          break;
        }

        case 'resume': {
          const epicId = this.requireBeadIdParam(params.epicId);
          const budget = this.#budgetTracker.resumeEpic(epicId);
          const resumedBeads = this.#stateMachine.resumeEpic(epicId);
          result = { budget, resumedBeads };
          break;
        }

        case 'dispute': {
          const beadId = this.requireBeadIdParam(params.beadId);
          const reason =
            typeof params.reason === 'string' && params.reason.trim()
              ? params.reason.trim()
              : '';
          if (!reason) {
            throw new Error('Dispute reason cannot be empty.');
          }
          const bead = this.#stateMachine.disputeBead(beadId, reason);
          this.#pathLocks.release(beadId);
          result = bead;
          break;
        }

        case 'complete': {
          const beadId = this.requireBeadIdParam(params.beadId);
          const bead = this.#stateMachine.completeBead(beadId);
          this.#pathLocks.release(beadId);
          result = bead;
          break;
        }

        default:
          throw new Error(`Unknown bd-ctl method: ${String(request.method)}`);
      }

      if (this.#onMutated) {
        await this.#onMutated(this.getAutonomousSnapshot());
      }
      return result;
    });
  }

  private requireBeadIdParam(raw: unknown): string {
    if (typeof raw !== 'string' || !isValidBeadId(raw.trim())) {
      throw new Error(`Invalid or missing bead/epic identifier: ${String(raw ?? '')}`);
    }
    return raw.trim();
  }
}

/**
 * Send one newline-delimited JSON-RPC request to the sidecar IPC socket.
 */
export async function sendIpcRequest(
  socketPath: string,
  request: BdCtlRequest,
  timeoutMs = 5000
): Promise<BdCtlResponse> {
  return new Promise<BdCtlResponse>((resolve, reject) => {
    const client = net.createConnection(socketPath);
    let buffer = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        client.destroy();
        reject(new Error(`IPC request ${request.method} timed out after ${timeoutMs} ms.`));
      }
    }, timeoutMs);

    client.once('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    client.once('connect', () => {
      client.write(`${JSON.stringify(request)}\n`);
    });

    client.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const idx = buffer.indexOf('\n');
      if (idx === -1) {
        return;
      }
      const line = buffer.slice(0, idx).trim();
      settled = true;
      clearTimeout(timer);
      client.end();
      try {
        resolve(JSON.parse(line) as BdCtlResponse);
      } catch (err) {
        reject(err);
      }
    });
  });
}
