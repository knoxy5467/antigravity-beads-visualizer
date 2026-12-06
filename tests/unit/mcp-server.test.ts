import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { APP_RESOURCE_URI, createBeadsMcpServer } from '../../src/mcp/server.js';

test('createBeadsMcpServer exposes MCP App resource, entrypoints, and app-only tools', async () => {
  const server = createBeadsMcpServer({
    fixturePath: 'tests/fixtures/synthetic-beads.json',
    testEnv: 'synthetic',
  });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const resources = await client.listResources();
    const appResource = resources.resources.find((r) => r.uri === APP_RESOURCE_URI);
    assert.ok(appResource);
    assert.equal(appResource.mimeType, 'text/html;profile=mcp-app');

    const tools = await client.listTools();
    const byName = new Map(tools.tools.map((t) => [t.name, t]));

    const openTool = byName.get('beads_open_visualizer');
    assert.ok(openTool);
    const openMeta = openTool._meta as Record<string, unknown> | undefined;
    assert.deepEqual((openMeta?.ui as Record<string, unknown> | undefined)?.resourceUri, APP_RESOURCE_URI);
    const agyUi = openMeta?.['com.google.antigravity/ui'] as { entrypoints?: Array<{ type: string }> } | undefined;
    assert.deepEqual(
      agyUi?.entrypoints?.map((e) => e.type),
      ['aux_pane', 'global']
    );

    for (const appToolName of ['beads_list_workspaces', 'beads_get_snapshot', 'beads_get_issue_comments']) {
      const tool = byName.get(appToolName);
      assert.ok(tool, `Missing tool ${appToolName}`);
      const meta = tool._meta as { ui?: { visibility?: string[] } } | undefined;
      assert.deepEqual(meta?.ui?.visibility, ['app']);
    }

    const openResult = await client.callTool({ name: 'beads_open_visualizer', arguments: {} });
    assert.equal(openResult.isError, undefined);
    const openStructured = openResult.structuredContent as { workspace?: string; stats?: { total_issues?: number } };
    assert.equal(openStructured.workspace, '/synthetic/workspace/beads-demo');
    assert.equal(openStructured.stats?.total_issues, 8);

    const snapResult = await client.callTool({ name: 'beads_get_snapshot', arguments: {} });
    const snapStructured = snapResult.structuredContent as { issues?: unknown[] };
    assert.equal(snapStructured.issues?.length, 8);

    const commentsResult = await client.callTool({
      name: 'beads_get_issue_comments',
      arguments: { id: 'bv-meta-demo' },
    });
    const commentsStructured = commentsResult.structuredContent as { comments?: unknown[] };
    assert.equal(commentsStructured.comments?.length, 1);

    const invalidComments = await client.callTool({
      name: 'beads_get_issue_comments',
      arguments: { id: 'add' },
    });
    assert.equal(invalidComments.isError, true);
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
});

test('bundled MCP stdio binary emits only valid JSON-RPC on stdout during initialize', async () => {
  const bundlePath = resolve(process.cwd(), 'dist', 'plugin', 'bin', 'beads-visualizer-mcp.mjs');
  assert.equal(existsSync(bundlePath), true, 'Expected built MCP bundle at dist/plugin/bin/beads-visualizer-mcp.mjs');

  const child = spawn(process.execPath, [bundlePath], {
    cwd: tmpdir(),
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf-8');
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf-8');
  });

  const initMsg = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'stdio-regression', version: '1.0.0' },
    },
  });
  child.stdin.write(`${initMsg}\n`);

  const responseLine = await new Promise<string>((resolveLine, rejectLine) => {
    const timer = setTimeout(() => {
      rejectLine(new Error(`Timed out waiting for initialize response. stdout=${stdout} stderr=${stderr}`));
    }, 10000);
    const onData = () => {
      const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length > 0) {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        resolveLine(lines[0] || '');
      }
    };
    child.stdout.on('data', onData);
  });

  child.stdin.end();
  child.kill();

  const nonEmptyLines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  assert.ok(nonEmptyLines.length >= 1);
  for (const line of nonEmptyLines) {
    assert.doesNotThrow(() => JSON.parse(line), `Non-JSON stdout line detected: ${line}`);
  }
  const parsed = JSON.parse(responseLine) as { result?: { serverInfo?: { name?: string } } };
  assert.equal(parsed.result?.serverInfo?.name, 'beads-visualizer');
});

test('createBeadsMcpServer catches bd failures and returns clean isError messages without Command failed', async () => {
  const emptyWs = mkdtempSync(join(tmpdir(), 'bv-mcp-empty-'));
  mkdirSync(join(emptyWs, '.beads'), { recursive: true });
  const prevWorkspaces = process.env.BEADS_WORKSPACES;
  const prevFixture = process.env.BEADS_FIXTURE_PATH;
  const prevBeadsDir = process.env.BEADS_DIR;
  delete process.env.BEADS_FIXTURE_PATH;
  process.env.BEADS_WORKSPACES = emptyWs;
  process.env.BEADS_DIR = join(emptyWs, '.beads');

  const server = createBeadsMcpServer({ cwd: emptyWs });
  const client = new Client({ name: 'test-error-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const snapResult = await client.callTool({
      name: 'beads_get_snapshot',
      arguments: { workspace: emptyWs },
    });
    assert.equal(snapResult.isError, true);
    const content = snapResult.content as Array<{ type: string; text?: string }>;
    const msg = content.find((item) => item.type === 'text')?.text ?? '';
    assert.ok(msg.length > 0);
    assert.doesNotMatch(msg, /Command failed:/);

    const openResult = await client.callTool({
      name: 'beads_open_visualizer',
      arguments: { workspace: emptyWs },
    });
    assert.equal(openResult.isError, true);
    const openContent = openResult.content as Array<{ type: string; text?: string }>;
    const openMsg = openContent.find((item) => item.type === 'text')?.text ?? '';
    assert.ok(openMsg.length > 0);
    assert.doesNotMatch(openMsg, /Command failed:/);
  } finally {
    await Promise.all([client.close(), server.close()]);
    if (prevWorkspaces === undefined) delete process.env.BEADS_WORKSPACES;
    else process.env.BEADS_WORKSPACES = prevWorkspaces;
    if (prevFixture !== undefined) process.env.BEADS_FIXTURE_PATH = prevFixture;
    if (prevBeadsDir === undefined) delete process.env.BEADS_DIR;
    else process.env.BEADS_DIR = prevBeadsDir;
    rmSync(emptyWs, { recursive: true, force: true });
  }
});

test('createBeadsMcpServer catches errors in beads_list_workspaces and returns isError', async () => {
  const server = createBeadsMcpServer({
    fixturePath: 'tests/fixtures/does-not-exist-synthetic.json',
  });
  const client = new Client({ name: 'test-ws-error-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const res = await client.callTool({
      name: 'beads_list_workspaces',
      arguments: {},
    });
    assert.equal(res.isError, true);
    const content = res.content as Array<{ type: string; text?: string }>;
    const msg = content.find((item) => item.type === 'text')?.text ?? '';
    assert.ok(msg.length > 0);
    assert.doesNotMatch(msg, /BD_PATH/i);
    assert.match(msg, /ENOENT|no such file/i);
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
});

test('createBeadsMcpServer keeps beads_open_visualizer as the only model-visible tool and exposes app-only sidecar controls', async () => {
  const server = createBeadsMcpServer({
    fixturePath: 'tests/fixtures/synthetic-beads.json',
    testEnv: 'synthetic',
  });
  const client = new Client({ name: 'test-sidecar-tools-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const tools = await client.listTools();
    const modelVisible = tools.tools
      .filter((t) => {
        const meta = t._meta as { ui?: { visibility?: string[] } } | undefined;
        return !meta?.ui?.visibility || meta.ui.visibility.includes('model');
      })
      .map((t) => t.name);
    assert.deepEqual(modelVisible, ['beads_open_visualizer']);

    const byName = new Map(tools.tools.map((t) => [t.name, t]));
    for (const appToolName of [
      'beads_gate_monitor_status',
      'beads_get_issue_details',
      'beads_resolve_gate',
      'beads_create_gate',
      'beads_gate_watch',
      'beads_spawn_agent',
      'beads_drive_epic',
      'beads_autonomous_control',
    ]) {
      const tool = byName.get(appToolName);
      assert.ok(tool, `Missing tool ${appToolName}`);
      const meta = tool._meta as { ui?: { visibility?: string[] } } | undefined;
      assert.deepEqual(meta?.ui?.visibility, ['app']);
    }

    const statusRes = await client.callTool({ name: 'beads_gate_monitor_status', arguments: {} });
    assert.equal(statusRes.isError, undefined);
    const statusData = statusRes.structuredContent as { doltStates?: unknown[]; agents?: unknown[] };
    assert.equal(statusData.doltStates?.length, 1);
    assert.equal(statusData.agents?.length, 2);

    const resolveOk = await client.callTool({
      name: 'beads_resolve_gate',
      arguments: { gateId: 'bv-task-gate-check', reason: 'Approved in synthetic test.' },
    });
    assert.equal(resolveOk.isError, undefined);
    const resolveInvalid = await client.callTool({
      name: 'beads_resolve_gate',
      arguments: { gateId: '--bad-flag', reason: 'Invalid id' },
    });
    assert.equal(resolveInvalid.isError, true);

    const spawnDesktop = await client.callTool({
      name: 'beads_spawn_agent',
      arguments: { beadId: 'bv-task-inspector', runtime: 'desktop', prompt: 'Inspect bead.' },
    });
    assert.equal(spawnDesktop.isError, undefined);

    const spawnAgy = await client.callTool({
      name: 'beads_spawn_agent',
      arguments: { beadId: 'bv-task-ready-polish', runtime: 'agy', prompt: 'Run polish task.' },
    });
    assert.equal(spawnAgy.isError, undefined);

    const spawnOpenCode = await client.callTool({
      name: 'beads_spawn_agent',
      arguments: { beadId: 'bv-task-ready-polish', runtime: 'opencode', prompt: 'Run polish task with opencode.' },
    });
    assert.equal(spawnOpenCode.isError, undefined);

    const spawnInvalid = await client.callTool({
      name: 'beads_spawn_agent',
      arguments: { beadId: 'list', runtime: 'agy', prompt: 'Invalid id.' },
    });
    assert.equal(spawnInvalid.isError, true);

    const driveEpicOk = await client.callTool({
      name: 'beads_drive_epic',
      arguments: { epicId: 'bv-meta-demo', runtime: 'desktop', prompt: 'Drive synthetic epic.' },
    });
    assert.equal(driveEpicOk.isError, undefined);

    const driveEpicInvalid = await client.callTool({
      name: 'beads_drive_epic',
      arguments: { epicId: '--bad-epic', runtime: 'desktop' },
    });
    assert.equal(driveEpicInvalid.isError, true);

    const pauseOk = await client.callTool({
      name: 'beads_autonomous_control',
      arguments: { action: 'pause', targetId: 'bv-meta-demo', reason: 'Pause in synthetic test.' },
    });
    assert.equal(pauseOk.isError, undefined);

    const takeoverOk = await client.callTool({
      name: 'beads_autonomous_control',
      arguments: { action: 'takeover', targetId: 'bv-task-inspector', reason: 'Take over in synthetic test.' },
    });
    assert.equal(takeoverOk.isError, undefined);

    const controlInvalid = await client.callTool({
      name: 'beads_autonomous_control',
      arguments: { action: 'dispute', targetId: '--bad-id', reason: 'Invalid id' },
    });
    assert.equal(controlInvalid.isError, true);

    const watchNow = await client.callTool({
      name: 'beads_gate_watch',
      arguments: { action: 'check_now' },
    });
    assert.equal(watchNow.isError, undefined);

    const createGateOk = await client.callTool({
      name: 'beads_create_gate',
      arguments: {
        gateType: 'human',
        blocksId: 'bv-task-inspector',
        title: 'Gate: Design Sign-Off',
        reason: 'Need human approval.',
      },
    });
    assert.equal(createGateOk.isError, undefined);

    const createGateInvalid = await client.callTool({
      name: 'beads_create_gate',
      arguments: {
        gateType: 'human',
        blocksId: '--bad-id',
      },
    });
    assert.equal(createGateInvalid.isError, true);
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
});

test('built plugin includes bundled sidecar daemon, bd-ctl CLI, and scoped sidecar.json without wildcards', () => {
  const sidecarMain = resolve(process.cwd(), 'dist', 'plugin', 'sidecars', 'beads-gatekeeper', 'main.mjs');
  const sidecarManifest = resolve(process.cwd(), 'dist', 'plugin', 'sidecars', 'beads-gatekeeper', 'sidecar.json');
  const bdCtlBin = resolve(process.cwd(), 'dist', 'plugin', 'bin', 'bd-ctl.mjs');
  assert.equal(existsSync(sidecarMain), true, 'Missing bundled sidecar main.mjs');
  assert.equal(existsSync(sidecarManifest), true, 'Missing sidecar.json');
  assert.equal(existsSync(bdCtlBin), true, 'Missing bundled bd-ctl.mjs');

  const manifest = JSON.parse(readFileSync(sidecarManifest, 'utf8')) as {
    restart_policy?: string;
    has_web_ui?: boolean;
    agent_permissions?: string[];
  };
  assert.equal(manifest.restart_policy, 'on-failure');
  assert.equal(manifest.has_web_ui, false);
  assert.ok(Array.isArray(manifest.agent_permissions) && manifest.agent_permissions.length > 0);
  for (const requiredPerm of ['command(opencode)', 'command(git)', 'command(gh)', 'command(scry)']) {
    assert.equal(
      manifest.agent_permissions.includes(requiredPerm),
      true,
      `Missing required permission: ${requiredPerm}`
    );
  }
  for (const perm of manifest.agent_permissions) {
    assert.equal(perm.includes('*'), false, `Unexpected wildcard permission: ${perm}`);
  }
});

test('createBeadsMcpServer exposes beads_get_issue_details returning full issue metadata', async () => {
  const server = createBeadsMcpServer({
    fixturePath: 'tests/fixtures/synthetic-beads.json',
    testEnv: 'synthetic',
  });
  const client = new Client({ name: 'test-details-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const res = await client.callTool({
      name: 'beads_get_issue_details',
      arguments: { id: 'bv-task-inspector' },
    });
    assert.equal(res.isError, undefined);
    const structured = res.structuredContent as { issue?: { id?: string; acceptance_criteria?: string; notes?: string } };
    assert.equal(structured.issue?.id, 'bv-task-inspector');
    assert.ok((structured.issue?.acceptance_criteria ?? '').length > 0);
    assert.ok((structured.issue?.notes ?? '').length > 0);
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
});
