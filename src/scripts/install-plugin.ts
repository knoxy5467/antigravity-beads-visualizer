// @scry.entry
// id: src.install-plugin~4b8d19e0
// kind: code
// summary: >-
//   Install the built Beads Visualizer plugin bundle cleanly into the local Antigravity plugin directory.
//   Also: install, plugin, sync, post-merge, alpha, build-meta
// status: active
// weight: 0.8
// tags: ["topic:build", "build", "scope:src", "src", "plugin", "typescript"]
// rationale: >-
//   Keeps the installed Antigravity plugin synchronized with dist/plugin and removes stale files.
// applies: installing built plugin bundle, syncing plugin directory, writing build metadata
// seeded_questions:
//   - "How does install-plugin.ts sync dist/plugin into ~/.gemini/config/plugins/beads-visualizer?"
//   - "src/scripts/install-plugin.ts installPluginBundle"
// extras:
//   code_hash: 7d7d7a9cdf7e539d
// @scry.entry.end

import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildPluginArtifacts } from './build-plugin.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = __dirname.includes(join('dist', 'src'))
  ? resolve(__dirname, '..', '..', '..')
  : resolve(__dirname, '..', '..');

export interface InstallPluginOptions {
  repoRoot?: string;
  targetDir?: string;
}

export interface InstallPluginResult {
  version: string;
  sourceDir: string;
  targetDir: string;
}

/**
 * Resolve the default Antigravity plugin installation directory.
 */
export function resolveDefaultPluginInstallDir(): string {
  const override = process.env.BEADS_PLUGIN_INSTALL_DIR;
  if (override && override.trim()) {
    return resolve(override.trim());
  }
  return join(homedir(), '.gemini', 'config', 'plugins', 'beads-visualizer');
}

async function pruneStaleEntries(sourceDir: string, targetDir: string): Promise<void> {
  if (!existsSync(targetDir)) return;
  const targetEntries = await readdir(targetDir, { withFileTypes: true });
  for (const entry of targetEntries) {
    if (entry.name === '.build-meta.json') continue;
    const targetPath = join(targetDir, entry.name);
    const sourcePath = join(sourceDir, entry.name);
    if (!existsSync(sourcePath)) {
      try {
        await rm(targetPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch {
        // Ignore locked entries held by an active plugin host process.
      }
      continue;
    }
    if (entry.isDirectory()) {
      await pruneStaleEntries(sourcePath, targetPath);
    }
  }
}

/**
 * Install dist/plugin into the target Antigravity plugin directory and write build metadata.
 */
export async function installPluginBundle(
  options: InstallPluginOptions = {}
): Promise<InstallPluginResult> {
  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT);
  const targetDir = resolve(options.targetDir ?? resolveDefaultPluginInstallDir());
  const sourceDir = join(repoRoot, 'dist', 'plugin');

  if (!existsSync(join(sourceDir, 'plugin.json'))) {
    await buildPluginArtifacts(repoRoot);
  }

  const pluginJson = JSON.parse(
    await readFile(join(sourceDir, 'plugin.json'), 'utf-8')
  ) as { version?: string };
  const version = typeof pluginJson.version === 'string' && pluginJson.version.trim()
    ? pluginJson.version.trim()
    : '0.1.0-alpha.1';

  await mkdir(targetDir, { recursive: true });
  await pruneStaleEntries(sourceDir, targetDir);
  await cp(sourceDir, targetDir, { recursive: true, force: true });

  const buildMeta = {
    version,
    installedAt: new Date().toISOString(),
    sourceDir,
  };
  await writeFile(
    join(targetDir, '.build-meta.json'),
    `${JSON.stringify(buildMeta, null, 2)}\n`,
    'utf-8'
  );

  return { version, sourceDir, targetDir };
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  let targetDir: string | undefined;
  const targetIdx = args.indexOf('--target');
  if (targetIdx >= 0 && args[targetIdx + 1]) {
    targetDir = args[targetIdx + 1];
  }
  const result = await installPluginBundle({ targetDir });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void runCli();
}
