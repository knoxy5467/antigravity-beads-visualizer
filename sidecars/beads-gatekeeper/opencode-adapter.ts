// @scry.entry
// id: sidecars.opencode-adapter~4bbfbfdf
// kind: code
// summary: >-
//   Spawn headless opencode run workers inside Bead worktrees with JSON event parsing and PID cancellation.
//   Also: opencode, worker-adapter, headless, stream-json, cancellation, sidecar
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "opencode", "agents"]
// rationale: >-
//   Executes isolated API-driven OpenCode workers inside .worktrees/<id> without coupling to Desktop RPC.
// applies: spawning opencode workers, cancelling worker processes, detecting 429 quota limits
// seeded_questions:
//   - "How does OpenCodeCliAgentAdapter run opencode run --standalone and handle timeouts or 429 errors?"
//   - "sidecars/beads-gatekeeper/opencode-adapter.ts OpenCodeCliAgentAdapter"
// extras:
//   code_hash: 6d9d55af0d686a6e
// @scry.entry.end

import { spawn, type ChildProcess } from 'node:child_process';
import type { ManagedAgentStatus } from './types.js';

const QUOTA_PATTERNS = [
  /RESOURCE_EXHAUSTED/i,
  /quota_exhausted/i,
  /rate_limit_exceeded/i,
  /quota exceeded/i,
  /insufficient_quota/i,
  /\bHTTP\s*429\b/i,
  /"status"\s*:\s*429/,
];

export interface OpenCodeSpawnInput {
  workspacePath: string;
  worktreePath?: string;
  beadId: string;
  prompt: string;
  agentProfile?: string;
  transport?: 'cli' | 'acp';
  modelId?: string;
}

export interface OpenCodeCliAgentAdapterOptions {
  opencodeExecutable?: string;
  timeoutMs?: number;
  spawnFn?: typeof spawn;
}

export interface OpenCodeWorkerHandle {
  pid: number;
  done: Promise<{ status: ManagedAgentStatus; lastError?: string; stdout: string; stderr: string }>;
}

/**
 * Manage headless opencode run worker processes with worktree isolation and PID cancellation.
 */
export class OpenCodeCliAgentAdapter {
  readonly #executable: string;
  readonly #timeoutMs?: number;
  readonly #spawnFn: typeof spawn;
  readonly #children = new Map<number, ChildProcess>();
  readonly #cancelledPids = new Set<number>();

  constructor(options: OpenCodeCliAgentAdapterOptions = {}) {
    this.#executable = options.opencodeExecutable ?? 'opencode';
    this.#timeoutMs = options.timeoutMs;
    this.#spawnFn = options.spawnFn ?? spawn;
  }

  /**
   * Spawn an isolated opencode run or opencode acp worker inside the target worktree or workspace.
   */
  spawn(input: OpenCodeSpawnInput): OpenCodeWorkerHandle {
    const useAcp = input.transport === 'acp';
    const args = useAcp ? ['acp'] : ['run', '--standalone', '--format', 'json'];
    if (!useAcp) {
      if (input.agentProfile) {
        args.push('--agent', input.agentProfile);
      }
      args.push(input.prompt);
    }

    const cwd = input.worktreePath ?? input.workspacePath;
    const child = this.#spawnFn(this.#executable, args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const pid = child.pid ?? 0;
    if (pid > 0) {
      this.#children.set(pid, child);
    }

    let timedOut = false;
    let lastStatus: ManagedAgentStatus | undefined;
    let stdoutText = '';
    let stderrText = '';
    let stdoutBuffer = '';
    let acpSessionId = '';
    let nextReqId = 1;
    let acpStage: 'init' | 'new' | 'model' | 'mode' | 'prompt' | 'done' = 'init';

    const sendRpc = (method: string, params: Record<string, unknown>): void => {
      if (!child.stdin || child.stdin.destroyed) return;
      const req = { jsonrpc: '2.0', id: nextReqId++, method, params };
      child.stdin.write(`${JSON.stringify(req)}\n`);
    };

    const timeoutHandle =
      this.#timeoutMs && this.#timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            child.kill('SIGTERM');
          }, this.#timeoutMs)
        : undefined;

    if (useAcp) {
      sendRpc('initialize', {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'beads-gatekeeper-acp', version: '0.1.0' },
      });
    } else if (child.stdin) {
      child.stdin.end();
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdoutText += text;
      stdoutBuffer += text;
      const parts = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = parts.pop() ?? '';
      for (const line of parts) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as {
            id?: number;
            method?: string;
            result?: { sessionId?: string; stopReason?: string };
            error?: { message?: string };
            status?: string;
            message?: string;
          };
          if (useAcp) {
            if (parsed.error) {
              const errMsg = parsed.error.message ?? JSON.stringify(parsed.error);
              lastStatus = QUOTA_PATTERNS.some((p) => p.test(errMsg)) ? 'quota_exhausted' : 'failed';
              stderrText += errMsg;
              child.stdin?.end();
              continue;
            }
            if (typeof parsed.id === 'number' && parsed.result) {
              if (acpStage === 'init') {
                acpStage = 'new';
                sendRpc('session/new', { cwd, mcpServers: [] });
              } else if (acpStage === 'new') {
                acpSessionId = String(parsed.result.sessionId ?? '');
                acpStage = 'model';
                sendRpc('session/set_config_option', {
                  sessionId: acpSessionId,
                  configId: 'model',
                  value: input.modelId ?? 'opencode/deepseek-v4.1-flash-free',
                });
              } else if (acpStage === 'model') {
                acpStage = 'mode';
                sendRpc('session/set_config_option', {
                  sessionId: acpSessionId,
                  configId: 'mode',
                  value: 'worker',
                });
              } else if (acpStage === 'mode') {
                acpStage = 'prompt';
                sendRpc('session/prompt', {
                  sessionId: acpSessionId,
                  prompt: [{ type: 'text', text: input.prompt }],
                });
              } else if (acpStage === 'prompt') {
                acpStage = 'done';
                lastStatus = 'idle';
                child.stdin?.end();
              }
            }
            continue;
          }
          if (
            parsed.status === 'idle' ||
            parsed.status === 'failed' ||
            parsed.status === 'quota_exhausted'
          ) {
            lastStatus = parsed.status;
          }
          if (parsed.message && QUOTA_PATTERNS.some((p) => p.test(parsed.message ?? ''))) {
            lastStatus = 'quota_exhausted';
          }
        } catch {
          // Ignore non-JSON stdout lines.
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrText += chunk.toString('utf8');
    });

    const done = new Promise<{
      status: ManagedAgentStatus;
      lastError?: string;
      stdout: string;
      stderr: string;
    }>((resolve) => {
      child.once('error', (err) => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        if (pid > 0) this.#children.delete(pid);
        resolve({
          status: 'failed',
          lastError: err.message,
          stdout: stdoutText,
          stderr: stderrText,
        });
      });

      child.once('exit', (code) => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        if (pid > 0) this.#children.delete(pid);

        if (pid > 0 && this.#cancelledPids.has(pid)) {
          this.#cancelledPids.delete(pid);
          resolve({ status: 'stopped', stdout: stdoutText, stderr: stderrText });
          return;
        }
        if (timedOut) {
          resolve({
            status: 'failed',
            lastError: `OpenCode worker timeout after ${this.#timeoutMs} ms.`,
            stdout: stdoutText,
            stderr: stderrText,
          });
          return;
        }
        if (
          lastStatus === 'quota_exhausted' ||
          QUOTA_PATTERNS.some((p) => p.test(stderrText))
        ) {
          resolve({
            status: 'quota_exhausted',
            lastError: stderrText.trim() || 'Quota limit reached.',
            stdout: stdoutText,
            stderr: stderrText,
          });
          return;
        }
        if (lastStatus) {
          resolve({
            status: lastStatus,
            lastError: lastStatus === 'failed' ? stderrText.trim() || 'Worker failed.' : undefined,
            stdout: stdoutText,
            stderr: stderrText,
          });
          return;
        }
        if (code === 0) {
          resolve({ status: 'idle', stdout: stdoutText, stderr: stderrText });
          return;
        }
        resolve({
          status: 'failed',
          lastError: stderrText.trim() || `OpenCode exited with code ${code ?? 'unknown'}.`,
          stdout: stdoutText,
          stderr: stderrText,
        });
      });
    });

    return { pid, done };
  }

  /**
   * Cancel a running OpenCode worker process by OS PID.
   */
  cancel(pid: number): boolean {
    const child = this.#children.get(pid);
    if (!child) {
      return false;
    }
    this.#cancelledPids.add(pid);
    return child.kill('SIGTERM');
  }

  /**
   * Cancel all running OpenCode worker processes.
   */
  stopAll(): void {
    for (const pid of this.#children.keys()) {
      this.cancel(pid);
    }
  }
}
