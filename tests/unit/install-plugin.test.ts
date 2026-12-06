import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { installPluginBundle } from '../../src/scripts/install-plugin.js';

test('installPluginBundle copies built plugin files, embeds version, and removes stale files', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bv-install-plugin-'));
  const targetDir = join(tempRoot, 'installed-plugin');
  mkdirSync(targetDir, { recursive: true });
  writeFileSync(join(targetDir, 'stale-old-file.txt'), 'obsolete', 'utf-8');

  try {
    const result = await installPluginBundle({
      repoRoot: process.cwd(),
      targetDir,
    });

    assert.equal(result.version, '0.1.0-alpha.1');
    assert.equal(existsSync(join(targetDir, 'stale-old-file.txt')), false);

    for (const relPath of [
      'plugin.json',
      'mcp_config.json',
      'assets/app.html',
      'assets/logo.svg',
      'bin/beads-visualizer-mcp.mjs',
      'bin/bd-ctl.mjs',
      'sidecars/beads-gatekeeper/main.mjs',
      'sidecars/beads-gatekeeper/sidecar.json',
      'skills/beads-visualizer/SKILL.md',
      '.build-meta.json',
    ]) {
      assert.equal(existsSync(join(targetDir, relPath)), true, `Missing ${relPath}`);
    }

    const pluginManifest = JSON.parse(readFileSync(join(targetDir, 'plugin.json'), 'utf-8')) as {
      version?: string;
    };
    assert.equal(pluginManifest.version, '0.1.0-alpha.1');

    const buildMeta = JSON.parse(readFileSync(join(targetDir, '.build-meta.json'), 'utf-8')) as {
      version?: string;
    };
    assert.equal(buildMeta.version, '0.1.0-alpha.1');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
});
