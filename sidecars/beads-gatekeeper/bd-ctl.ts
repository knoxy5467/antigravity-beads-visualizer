// @scry.entry
// id: sidecars.bd-ctl~129c0302
// kind: code
// summary: >-
//   Provide the shared bd-ctl CLI bridge for Antigravity and OpenCode clients to query and mutate the sidecar.
//   Also: bd-ctl, cli, ipc-client, antigravity, opencode, sidecar
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "cli", "bd-ctl"]
// rationale: >-
//   Decouples Antigravity and OpenCode harnesses behind one deterministic CLI over the sidecar IPC socket.
// applies: running bd-ctl commands, applying DAG plans, pausing or resuming epics
// seeded_questions:
//   - "How does bd-ctl connect Antigravity and OpenCode to the sidecar socket?"
//   - "sidecars/beads-gatekeeper/bd-ctl.ts runBdCtlCli"
// extras:
//   code_hash: b6fd1251005ba14b
// @scry.entry.end

import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveDefaultSocketPath, sendIpcRequest } from './ipc-server.js';
import type { BdCtlMethod, BdCtlResponse } from './types.js';

export interface ParsedBdCtlCommand {
  socketPath: string;
  method: BdCtlMethod;
  params: Record<string, unknown>;
  planFilePath?: string;
}

/**
 * Parse CLI arguments for bd-ctl into a typed IPC request descriptor.
 */
export function parseBdCtlArgs(argv: string[]): ParsedBdCtlCommand {
  let socketPath = resolveDefaultSocketPath();
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--socket' && i + 1 < argv.length) {
      socketPath = argv[i + 1];
      i += 1;
      continue;
    }
    positional.push(token);
  }

  const subcommand = positional[0] ?? 'status';

  switch (subcommand) {
    case 'status':
      return { socketPath, method: 'status', params: {} };
    case 'context':
      return { socketPath, method: 'context', params: { beadId: positional[1] ?? '' } };
    case 'plan-apply':
      return {
        socketPath,
        method: 'plan_apply',
        params: {},
        planFilePath: positional[1] ?? '',
      };
    case 'takeover':
      return { socketPath, method: 'takeover', params: { beadId: positional[1] ?? '' } };
    case 'pause':
      return {
        socketPath,
        method: 'pause',
        params: {
          epicId: positional[1] ?? '',
          reason: positional.slice(2).join(' ') || undefined,
        },
      };
    case 'resume':
      return { socketPath, method: 'resume', params: { epicId: positional[1] ?? '' } };
    case 'dispute':
      return {
        socketPath,
        method: 'dispute',
        params: {
          beadId: positional[1] ?? '',
          reason: positional.slice(2).join(' '),
        },
      };
    case 'complete':
      return { socketPath, method: 'complete', params: { beadId: positional[1] ?? '' } };
    default:
      throw new Error(`Unknown bd-ctl subcommand: ${subcommand}`);
  }
}

/**
 * Execute one bd-ctl CLI command against the sidecar IPC socket.
 */
export async function runBdCtlCli(argv: string[]): Promise<BdCtlResponse> {
  const parsed = parseBdCtlArgs(argv);
  let params = parsed.params;

  if (parsed.method === 'plan_apply') {
    if (!parsed.planFilePath) {
      throw new Error('plan-apply requires a path to a JSON DAG file.');
    }
    const raw = await readFile(resolve(parsed.planFilePath), 'utf8');
    params = JSON.parse(raw) as Record<string, unknown>;
  }

  return sendIpcRequest(parsed.socketPath, {
    id: `bdctl-${crypto.randomUUID().slice(0, 8)}`,
    method: parsed.method,
    params,
  });
}

const isEntrypoint =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  void runBdCtlCli(process.argv.slice(2))
    .then((response) => {
      process.stdout.write(`${JSON.stringify(response, null, 2)}\n`);
      process.exit(response.ok ? 0 : 1);
    })
    .catch((err) => {
      process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
      process.exit(1);
    });
}
