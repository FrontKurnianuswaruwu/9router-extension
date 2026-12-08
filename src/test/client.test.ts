import test from 'node:test';
import assert from 'node:assert/strict';
import { SseStreamAccumulator } from '../client/nineRouterClient';
import { filterMentionCandidates } from '../context/mentionMatcher';
import { buildSessionTitle, sanitizeLlmHistory, upsertStoredSession } from '../storage/sessionStore';
import { parseFileLinkTarget } from '../utils/fileLinkParser';

test('SseStreamAccumulator assembles streamed text tokens and finish reason', () => {
  const acc = new SseStreamAccumulator();
  assert.equal(acc.pushPayload(JSON.stringify({ choices: [{ delta: { content: 'Halo ' } }] })), 'Halo ');
  assert.equal(acc.pushPayload(JSON.stringify({ choices: [{ delta: { content: '9Router!' }, finish_reason: 'stop' }] })), '9Router!');

  const result = acc.getResult();
  assert.equal(result.content, 'Halo 9Router!');
  assert.equal(result.finishReason, 'stop');
  assert.equal(result.toolCalls.length, 0);
});

test('SseStreamAccumulator assembles chunked tool_calls deltas by index', () => {
  const acc = new SseStreamAccumulator();
  acc.pushPayload(
    JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              { index: 0, id: 'call_1', type: 'function', function: { name: 'read_', arguments: '{"path":' } },
            ],
          },
        },
      ],
    })
  );
  acc.pushPayload(
    JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [{ index: 0, function: { name: 'file', arguments: '"package.json"}' } }],
          },
          finish_reason: 'tool_calls',
        },
      ],
    })
  );

  const result = acc.getResult();
  assert.equal(result.finishReason, 'tool_calls');
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].id, 'call_1');
  assert.equal(result.toolCalls[0].function.name, 'read_file');
  assert.equal(result.toolCalls[0].function.arguments, '{"path":"package.json"}');
});

test('filterMentionCandidates matches folders, files, and builtins', () => {
  const folders = ['ai-trading-bot', 'ai-trading-bot/src', 'ai-trading-bot/src/lib', 'docs'];
  const files = ['docker-compose.yml', 'ai-trading-bot/src/lib/storage.ts', 'docs/readme.md'];

  const all = filterMentionCandidates('', folders, files);
  assert.ok(all.some((i) => i.kind === 'builtin' && i.id === 'file'));
  assert.ok(all.some((i) => i.kind === 'folder' && i.relPath === 'ai-trading-bot'));
  assert.ok(all.some((i) => i.kind === 'file' && i.relPath === 'docker-compose.yml'));

  const libMatches = filterMentionCandidates('lib', folders, files);
  assert.equal(libMatches[0].kind, 'folder');
  assert.equal(libMatches[0].relPath, 'ai-trading-bot/src/lib');
  assert.ok(libMatches.some((i) => i.kind === 'file' && i.relPath === 'ai-trading-bot/src/lib/storage.ts'));
});

test('sessionStore builds titles, strips base64 images, and sorts newest first', () => {
  assert.equal(buildSessionTitle('  cek   is_rework_location  '), 'cek is_rework_location');
  const sanitized = sanitizeLlmHistory([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'check screenshot' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      ],
    },
  ]);
  assert.equal(sanitized[0].content, 'check screenshot');

  const list = upsertStoredSession(
    [{ id: 's1', title: 'Old', mode: 'ask', model: 'm', updatedAt: 100, llmHistory: [], uiTurns: [] }],
    { id: 's2', title: 'New', mode: 'agent', model: 'm', updatedAt: 200, llmHistory: [], uiTurns: [] }
  );
  assert.equal(list[0].id, 's2');
  assert.equal(list[1].id, 's1');
});

test('parseFileLinkTarget extracts path and line numbers from common formats', () => {
  assert.deepEqual(parseFileLinkTarget('src/app.ts:42'), { filePath: 'src/app.ts', line: 42 });
  assert.deepEqual(parseFileLinkTarget('src/app.ts:42:7'), { filePath: 'src/app.ts', line: 42 });
  assert.deepEqual(parseFileLinkTarget('hema18/models/stock.py#L14-L20'), {
    filePath: 'hema18/models/stock.py',
    line: 14,
  });
  assert.deepEqual(parseFileLinkTarget('file:///home/user/a.ts#L9'), {
    filePath: '/home/user/a.ts',
    line: 9,
  });
  assert.deepEqual(parseFileLinkTarget('docker-compose.yml'), {
    filePath: 'docker-compose.yml',
    line: null,
  });
});
