// @scry.entry
// id: sidecars.gate-script-runner~a2c7fbba
// kind: code
// summary: >-
//   Run probe and detached exit-code gate scripts with atomic status files and sidecar restart recovery.
//   Also: gate-script, exit-code, detached-process, restart-recovery, sidecar
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "gates", "process"]
// rationale: >-
//   Lets gates monitor arbitrary scripts by exit code and survive sidecar restarts without duplicate runs.
// applies: running probe gate scripts, spawning detached gate scripts, reconciling gate runs on restart
// seeded_questions:
//   - "How does GateScriptRunner resume detached exit-code gate scripts after a sidecar restart?"
//   - "sidecars/beads-gatekeeper/gate-script-runner.ts GateScriptRunner"
// extras:
//   code_hash: 88230d48a94708ee
// @scry.entry.end

import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { GateScriptRunRecord } from './types.js';

export interface ProbeGateInput {
  gateId: string;
  command: string;
  args?: string[];
  cwd: string;
  expectedExitCodes: number[];
  failExitCodes?: number[];
  timeoutMs?: number;
}

export interface DetachedGateInput {
  gateId: string;
  command: string;
  args?: string[];
  cwd: string;
  expectedExitCodes: number[];
  failExitCodes?: number[];
  restartPolicy?: 'rerun' | 'fail';
}

export interface GateScriptRunnerOptions {
  dataDir: string;
  now?: () => string;
  isPidAlive?: (pid: number) => boolean;
  spawnDetached?: (spec: GateScriptRunRecord, statusFilePath: string) => number;
}

function defaultIsPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function classifyExitCode(
  exitCode: number,
  expectedExitCodes: number[],
  failExitCodes: number[]
): 'resolved' | 'escalated' | 'monitoring' {
  if (expectedExitCodes.includes(exitCode)) {
    return 'resolved';
  }
  if (failExitCodes.includes(exitCode)) {
    return 'escalated';
  }
  return 'monitoring';
}

/**
 * Execute probe and detached exit-code gate scripts with durable restart reconciliation.
 */
export class GateScriptRunner {
  readonly #runsDir: string;
  readonly #now: () => string;
  readonly #isPidAlive: (pid: number) => boolean;
  readonly #spawnDetached: (spec: GateScriptRunRecord, statusFilePath: string) => number;
  readonly #runs = new Map<string, GateScriptRunRecord>();

  constructor(options: GateScriptRunnerOptions) {
    this.#runsDir = join(resolve(options.dataDir), 'gate-runs');
    this.#now = options.now ?? (() => new Date().toISOString());
    this.#isPidAlive = options.isPidAlive ?? defaultIsPidAlive;
    this.#spawnDetached = options.spawnDetached ?? this.defaultSpawnDetached.bind(this);
  }

  /**
   * Run a short probe script synchronously and classify its exit code.
   */
  async runProbe(input: ProbeGateInput): Promise<{ status: 'resolved' | 'escalated' | 'monitoring'; exitCode: number }> {
    const args = input.args ?? [];
    const failCodes = input.failExitCodes ?? [];
    const exitCode = await new Promise<number>((resolveCode) => {
      execFile(
        input.command,
        args,
        {
          cwd: input.cwd,
          timeout: input.timeoutMs ?? 30_000,
          windowsHide: true,
        },
        (err) => {
          if (!err) {
            resolveCode(0);
            return;
          }
          const code = (err as NodeJS.ErrnoException & { code?: number | string }).code;
          resolveCode(typeof code === 'number' ? code : 1);
        }
      );
    });
    return {
      status: classifyExitCode(exitCode, input.expectedExitCodes, failCodes),
      exitCode,
    };
  }

  /**
   * Launch a long-running detached gate script that writes atomic status to gate-runs/<runId>.json.
   */
  async startDetached(input: DetachedGateInput): Promise<GateScriptRunRecord> {
    await mkdir(this.#runsDir, { recursive: true });
    const runId = `run-${crypto.randomUUID().slice(0, 8)}`;
    const statusPath = join(this.#runsDir, `${runId}.json`);
    const record: GateScriptRunRecord = {
      runId,
      gateId: input.gateId,
      status: 'running',
      expectedExitCodes: [...input.expectedExitCodes],
      failExitCodes: [...(input.failExitCodes ?? [])],
      restartPolicy: input.restartPolicy ?? 'rerun',
      attempt: 1,
      command: input.command,
      args: [...(input.args ?? [])],
      cwd: input.cwd,
      startedAt: this.#now(),
    };
    record.pid = this.#spawnDetached(record, statusPath);
    await this.writeStatusAtomic(statusPath, record);
    this.#runs.set(runId, record);
    return { ...record, args: [...record.args], expectedExitCodes: [...record.expectedExitCodes], failExitCodes: [...record.failExitCodes] };
  }

  /**
   * Load all persisted gate-runs/<runId>.json files from disk.
   */
  async hydrate(): Promise<void> {
    this.#runs.clear();
    if (!existsSync(this.#runsDir)) {
      return;
    }
    const files = await readdir(this.#runsDir);
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        const raw = await readFile(join(this.#runsDir, file), 'utf8');
        const parsed = JSON.parse(raw) as GateScriptRunRecord;
        if (parsed?.runId) {
          this.#runs.set(parsed.runId, parsed);
        }
      } catch {
        // Ignore malformed status files.
      }
    }
  }

  /**
   * Reconcile persisted detached runs on startup or poll: resolve offline exits, reattach live PIDs, or handle dead PIDs.
   */
  async reconcile(): Promise<GateScriptRunRecord[]> {
    await mkdir(this.#runsDir, { recursive: true });
    const files = existsSync(this.#runsDir) ? await readdir(this.#runsDir) : [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        const raw = await readFile(join(this.#runsDir, file), 'utf8');
        const disk = JSON.parse(raw) as GateScriptRunRecord;
        if (disk?.runId) {
          this.#runs.set(disk.runId, disk);
        }
      } catch {
        // Ignore transient read errors.
      }
    }

    for (const record of this.#runs.values()) {
      const statusPath = join(this.#runsDir, `${record.runId}.json`);
      if (record.status === 'exited' && typeof record.exitCode === 'number') {
        const nextStatus = classifyExitCode(
          record.exitCode,
          record.expectedExitCodes,
          record.failExitCodes
        );
        record.status = nextStatus === 'monitoring' ? 'escalated' : nextStatus;
        await this.writeStatusAtomic(statusPath, record);
        continue;
      }

      if (record.status !== 'running') {
        continue;
      }

      if (typeof record.pid === 'number' && this.#isPidAlive(record.pid)) {
        record.reattached = true;
        await this.writeStatusAtomic(statusPath, record);
        continue;
      }

      if (record.restartPolicy === 'fail') {
        record.status = 'escalated';
        record.completedAt = this.#now();
        await this.writeStatusAtomic(statusPath, record);
        continue;
      }

      record.attempt += 1;
      record.reattached = false;
      record.pid = this.#spawnDetached(record, statusPath);
      await this.writeStatusAtomic(statusPath, record);
    }

    return this.getRuns();
  }

  /**
   * Return all tracked gate script run records.
   */
  getRuns(): GateScriptRunRecord[] {
    return Array.from(this.#runs.values()).map((r) => ({
      ...r,
      args: [...r.args],
      expectedExitCodes: [...r.expectedExitCodes],
      failExitCodes: [...r.failExitCodes],
    }));
  }

  private defaultSpawnDetached(spec: GateScriptRunRecord, statusFilePath: string): number {
    const wrapperScript = [
      'const { spawn } = require("node:child_process");',
      'const fs = require("node:fs");',
      'const spec = JSON.parse(process.argv[1]);',
      'const statusPath = process.argv[2];',
      'const child = spawn(spec.command, spec.args, { cwd: spec.cwd, stdio: "ignore", windowsHide: true });',
      'child.once("exit", (code) => {',
      '  const current = JSON.parse(fs.readFileSync(statusPath, "utf8"));',
      '  current.status = "exited";',
      '  current.exitCode = typeof code === "number" ? code : 1;',
      '  current.completedAt = new Date().toISOString();',
      '  const tmp = statusPath + ".tmp";',
      '  fs.writeFileSync(tmp, JSON.stringify(current, null, 2));',
      '  fs.renameSync(tmp, statusPath);',
      '});',
    ].join('\n');

    const child = spawn(
      process.execPath,
      ['-e', wrapperScript, JSON.stringify(spec), statusFilePath],
      {
        cwd: spec.cwd,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }
    );
    child.unref();
    return child.pid ?? 0;
  }

  private async writeStatusAtomic(targetPath: string, record: GateScriptRunRecord): Promise<void> {
    const tmp = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
    await rename(tmp, targetPath);
  }
}
