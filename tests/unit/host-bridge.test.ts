import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatInlineQuoteBlocks,
  formatInlineQuotesPayload,
  parseToolPayload,
  readHttpError,
} from '../../src/ui/host-bridge.js';

test('parseToolPayload throws tool error text when isError is true', () => {
  assert.throws(
    () =>
      parseToolPayload({
        isError: true,
        content: [{ type: 'text', text: 'Command failed: bd list --readonly --json' }],
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, 'Command failed: bd list --readonly --json');
      return true;
    }
  );
});

test('parseToolPayload throws readable text error instead of SyntaxError for plain-text responses', () => {
  assert.throws(
    () =>
      parseToolPayload({
        content: [{ type: 'text', text: 'Dolt server is not reachable at 127.0.0.1:3307.' }],
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.doesNotMatch(err.message, /Unexpected token/);
      assert.match(err.message, /Dolt server is not reachable/);
      return true;
    }
  );
});

test('parseToolPayload returns structuredContent or parses valid JSON text', () => {
  const fromStructured = parseToolPayload<{ workspaces: string[] }>({
    structuredContent: { workspaces: ['/synthetic/ws'] },
    content: [{ type: 'text', text: 'not-json' }],
  });
  assert.deepEqual(fromStructured, { workspaces: ['/synthetic/ws'] });

  const fromJsonText = parseToolPayload<{ unchanged: boolean }>({
    content: [{ type: 'text', text: '{"unchanged":true}' }],
  });
  assert.deepEqual(fromJsonText, { unchanged: true });

  const nullStructuredFallback = parseToolPayload<{ workspaces: string[] }>({
    structuredContent: null,
    content: [{ type: 'text', text: '{"workspaces":["/synthetic/ws"]}' }],
  });
  assert.deepEqual(nullStructuredFallback, { workspaces: ['/synthetic/ws'] });
});

test('parseToolPayload throws a clear error when tool returns an empty payload', () => {
  assert.throws(
    () => parseToolPayload({ content: [] }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /empty response/i);
      return true;
    }
  );
});

test('readHttpError extracts JSON error fields and falls back cleanly', async () => {
  const jsonRes = new Response(JSON.stringify({ error: 'Dolt server is not reachable.' }), {
    status: 500,
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(await readHttpError(jsonRes), 'Dolt server is not reachable.');

  const textRes = new Response('Service unavailable', { status: 503 });
  assert.equal(await readHttpError(textRes), 'Service unavailable');

  const emptyRes = new Response('', { status: 502 });
  assert.equal(await readHttpError(emptyRes), 'HTTP 502');
});

test('formatInlineQuotesPayload stacks multiple quotes with inlined comments in order', () => {
  assert.equal(formatInlineQuotesPayload([]), '');

  const formatted = formatInlineQuotesPayload([
    {
      id: 'q-1',
      label: 'bv-task-1',
      excerpt: 'First excerpt text.',
      comment: 'Fix the timeout.',
    },
    {
      id: 'q-2',
      label: 'bv-task-2',
      excerpt: 'Second excerpt text.',
      comment: '',
    },
  ]);

  assert.match(formatted, /\[Quote: bv-task-1\]/);
  assert.match(formatted, /> First excerpt text\./);
  assert.match(formatted, /Comment: Fix the timeout\./);
  assert.match(formatted, /\[Quote: bv-task-2\]/);
  assert.match(formatted, /> Second excerpt text\./);
});

test('formatInlineQuoteBlocks returns one text content block per active quote item', () => {
  assert.deepEqual(formatInlineQuoteBlocks([]), []);

  const blocks = formatInlineQuoteBlocks([
    {
      id: 'q-1',
      label: 'bv-task-1',
      excerpt: 'First excerpt text.',
      comment: 'Fix the timeout.',
    },
    {
      id: 'q-2',
      label: 'bv-task-2',
      excerpt: 'Second excerpt text.',
      comment: '',
    },
  ]);

  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]?.type, 'text');
  assert.match(blocks[0]?.text ?? '', /\[Quote: bv-task-1\]/);
  assert.match(blocks[0]?.text ?? '', /Comment: Fix the timeout\./);
  assert.equal(blocks[1]?.type, 'text');
  assert.match(blocks[1]?.text ?? '', /\[Quote: bv-task-2\]/);
  assert.doesNotMatch(blocks[1]?.text ?? '', /First excerpt text\./);
});
