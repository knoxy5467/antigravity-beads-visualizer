// @scry.entry
// id: sidecars.scry-brief~9cdce304
// kind: code
// summary: >-
//   Build token-budgeted Scry contract and lesson briefs for ephemeral worker prompts.
//   Also: scry-brief, contracts, invariants, lessons, prompt-builder, sidecar
// status: active
// weight: 0.9
// tags: ["topic:sidecar", "sidecar", "scope:sidecars", "sidecars", "scry", "prompts"]
// rationale: >-
//   Feeds workers only the Scry contracts and lessons relevant to their allowed_files without wasting tokens.
// applies: building worker briefs, parsing scry markers, enforcing prompt budgets
// seeded_questions:
//   - "How does buildScryBrief prioritize contracts and enforce maxChars?"
//   - "sidecars/beads-gatekeeper/scry-brief.ts buildScryBrief"
// extras:
//   code_hash: 104a3f2175dcf2c3
// @scry.entry.end

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import type { BeadRoleType } from './types.js';
import { matchesPathPattern, normalizeRepoPath } from './worktree-manager.js';

export interface ScryEntrySummary {
  id: string;
  kind: string;
  summary: string;
  rationale?: string;
  applies?: string;
  filePath: string;
}

export interface BuildScryBriefOptions {
  workspacePath: string;
  beadId: string;
  role: BeadRoleType;
  allowedFiles: string[];
  maxChars?: number;
  queryScry?: () => Promise<ScryEntrySummary[]>;
}

export interface ScryBrief {
  beadId: string;
  role: BeadRoleType;
  contracts: ScryEntrySummary[];
  lessons: ScryEntrySummary[];
  renderedPrompt: string;
  charCount: number;
}

const DEFAULT_MAX_CHARS = 3500;
const SCAN_EXTENSIONS = new Set(['.ts', '.md', '.py', '.js', '.mjs']);

/**
 * Extract @scry.entry metadata fields from a tracked source or markdown file.
 */
export function parseScryMarkerFromSource(
  source: string,
  filePath: string
): ScryEntrySummary | null {
  const lines = source.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => /@scry\.entry\b(?!\.end)/.test(l));
  if (startIdx === -1) {
    return null;
  }
  const endIdx = lines.findIndex((l, idx) => idx > startIdx && /@scry\.entry\.end\b/.test(l));
  if (endIdx === -1) {
    return null;
  }

  const block = lines
    .slice(startIdx + 1, endIdx)
    .map((l) => l.replace(/^\s*(?:\/\/|#)\s?/, '').trim());

  const fields: Record<string, string> = {};
  let activeKey: string | null = null;
  for (const line of block) {
    if (!line || line === '>-' || line === '|') continue;
    const match = line.match(/^([a-z_]+):\s*(.*)$/);
    if (match) {
      activeKey = match[1];
      const val = match[2].trim();
      if (val && val !== '>-' && val !== '|') {
        fields[activeKey] = val;
      }
      continue;
    }
    if (activeKey && !line.startsWith('- ')) {
      fields[activeKey] = fields[activeKey] ? `${fields[activeKey]} ${line}` : line;
    }
  }

  if (!fields.id || !fields.kind) {
    return null;
  }
  return {
    id: fields.id,
    kind: fields.kind,
    summary: fields.summary || '',
    rationale: fields.rationale,
    applies: fields.applies,
    filePath: normalizeRepoPath(filePath),
  };
}

async function collectScryEntries(workspacePath: string): Promise<ScryEntrySummary[]> {
  const root = resolve(workspacePath);
  const dirsToScan = ['src', 'sidecars', 'docs', 'specs', 'tools'];
  const entries: ScryEntrySummary[] = [];

  const walk = async (dirPath: string): Promise<void> => {
    const items = await readdir(dirPath, { withFileTypes: true });
    for (const item of items) {
      const fullPath = join(dirPath, item.name);
      if (item.isDirectory()) {
        if (item.name === 'node_modules' || item.name === 'dist' || item.name.startsWith('.')) {
          continue;
        }
        await walk(fullPath);
      } else if (item.isFile() && SCAN_EXTENSIONS.has(extname(item.name).toLowerCase())) {
        try {
          const content = await readFile(fullPath, 'utf8');
          const relPath = normalizeRepoPath(fullPath.slice(root.length + 1));
          const parsed = parseScryMarkerFromSource(content, relPath);
          if (parsed) {
            entries.push(parsed);
          }
        } catch {
          // Ignore unreadable files during brief scan.
        }
      }
    }
  };

  for (const dir of dirsToScan) {
    const target = join(root, dir);
    if (existsSync(target)) {
      await walk(target);
    }
  }
  return entries;
}

/**
 * Build a token-budgeted Scry contract and lesson brief for an isolated worker.
 */
export async function buildScryBrief(options: BuildScryBriefOptions): Promise<ScryBrief> {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const allEntries = options.queryScry
    ? await options.queryScry()
    : await collectScryEntries(options.workspacePath);

  const lessons = allEntries.filter((e) => e.kind === 'lesson');
  const nonLessons = allEntries.filter((e) => e.kind !== 'lesson');

  const matching = nonLessons.filter((entry) =>
    options.allowedFiles.some((pattern) => matchesPathPattern(entry.filePath, pattern))
  );
  const others = nonLessons.filter(
    (entry) => !options.allowedFiles.some((pattern) => matchesPathPattern(entry.filePath, pattern))
  );

  const orderedContracts = [...matching, ...others];
  const headerLines = [
    `Bead: ${options.beadId}`,
    `Role: ${options.role}`,
    `Allowed Files: ${options.allowedFiles.join(', ') || 'none'}`,
  ];

  const selectedContracts: ScryEntrySummary[] = [];
  const selectedLessons: ScryEntrySummary[] = [];
  const bodyLines: string[] = [...headerLines, ''];

  const tryAppend = (line: string): boolean => {
    const nextLength = bodyLines.join('\n').length + line.length + 1;
    if (nextLength > maxChars) {
      return false;
    }
    bodyLines.push(line);
    return true;
  };

  if (orderedContracts.length > 0 && tryAppend('Contracts:')) {
    for (const contract of orderedContracts) {
      const line = `- [${contract.id}] (${contract.filePath}): ${contract.summary}`;
      if (!tryAppend(line)) break;
      selectedContracts.push(contract);
    }
  }

  if (lessons.length > 0 && tryAppend('Lessons:')) {
    for (const lesson of lessons) {
      const line = `- [${lesson.id}] (${lesson.filePath}): ${lesson.summary}`;
      if (!tryAppend(line)) break;
      selectedLessons.push(lesson);
    }
  }

  const renderedPrompt = bodyLines.join('\n').slice(0, maxChars);
  return {
    beadId: options.beadId,
    role: options.role,
    contracts: selectedContracts,
    lessons: selectedLessons,
    renderedPrompt,
    charCount: renderedPrompt.length,
  };
}
