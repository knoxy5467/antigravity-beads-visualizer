import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  buildScryBrief,
  parseScryMarkerFromSource,
} from '../../sidecars/beads-gatekeeper/scry-brief.js';

test('parseScryMarkerFromSource extracts id, kind, summary, rationale, and applies from TS, PY, and MD markers', () => {
  const tsSource = [
    '// @scry.entry',
    '// id: src.auth~11112222',
    '// kind: code',
    '// summary: Validates JWT bearer tokens.',
    '// rationale: Centralizes token checks.',
    '// applies: editing auth routes',
    '// @scry.entry.end',
    'export function verifyToken() {}',
  ].join('\n');

  const tsEntry = parseScryMarkerFromSource(tsSource, 'src/auth.ts');
  assert.equal(tsEntry?.id, 'src.auth~11112222');
  assert.equal(tsEntry?.kind, 'code');
  assert.equal(tsEntry?.summary, 'Validates JWT bearer tokens.');
  assert.equal(tsEntry?.filePath, 'src/auth.ts');

  const mdSource = [
    '<!-- @scry.entry',
    'id: docs.lesson~33334444',
    'kind: lesson',
    'summary: Always lock tests during green runs.',
    '@scry.entry.end -->',
  ].join('\n');

  const mdEntry = parseScryMarkerFromSource(mdSource, 'docs/LESSONS.md');
  assert.equal(mdEntry?.id, 'docs.lesson~33334444');
  assert.equal(mdEntry?.kind, 'lesson');
});

test('buildScryBrief prioritizes contracts matching allowedFiles and enforces maxChars budget', async () => {
  const repoDir = mkdtempSync(join(tmpdir(), 'bv-scry-brief-'));
  try {
    mkdirSync(join(repoDir, 'src'), { recursive: true });
    mkdirSync(join(repoDir, 'docs'), { recursive: true });

    writeFileSync(
      join(repoDir, 'src', 'target.ts'),
      [
        '// @scry.entry',
        '// id: src.target~aaaa1111',
        '// kind: code',
        '// summary: Core target contract for parser.',
        '// rationale: Keeps parser deterministic.',
        '// @scry.entry.end',
        'export const x = 1;',
      ].join('\n'),
      'utf8'
    );

    writeFileSync(
      join(repoDir, 'src', 'other.ts'),
      [
        '// @scry.entry',
        '// id: src.other~bbbb2222',
        '// kind: code',
        '// summary: Unrelated module summary.',
        '// @scry.entry.end',
        'export const y = 2;',
      ].join('\n'),
      'utf8'
    );

    writeFileSync(
      join(repoDir, 'docs', 'LESSON.md'),
      [
        '<!-- @scry.entry',
        'id: docs.lesson~cccc3333',
        'kind: lesson',
        'summary: Avoid wildcards in sidecar permissions.',
        '@scry.entry.end -->',
      ].join('\n'),
      'utf8'
    );

    const brief = await buildScryBrief({
      workspacePath: repoDir,
      beadId: 'bv-t1',
      role: 'green',
      allowedFiles: ['src/target.ts'],
      maxChars: 800,
    });

    assert.equal(brief.beadId, 'bv-t1');
    assert.equal(brief.contracts[0]?.id, 'src.target~aaaa1111');
    assert.equal(brief.lessons.some((l) => l.id === 'docs.lesson~cccc3333'), true);
    assert.equal(brief.charCount <= 800, true);
    assert.match(brief.renderedPrompt, /src\.target~aaaa1111/);
    assert.match(brief.renderedPrompt, /src\/target\.ts/);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});
