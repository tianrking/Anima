import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatParseErrorFeedback,
  formatToolResultBlock,
  parseAnimaCalls,
} from '../src/shared/callParser.ts';
import { buildAnimaInstructions } from '../src/shared/promptBuilder.ts';

test('parses single and multiple <anima_call> blocks cleanly', () => {
  const text = [
    'Let me inspect the workspace first.',
    '<anima_call id="c1" name="read_file">',
    '{"path": "README.md", "start_line": 1, "end_line": 20}',
    '</anima_call>',
    'And search for routes:',
    '<anima_call id=\'c2\' name=\'search_code\'>',
    '```json\n{"pattern": "route_tools"}\n```',
    '</anima_call>',
  ].join('\n');

  const calls = parseAnimaCalls(text);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].id, 'c1');
  assert.equal(calls[0].name, 'read_file');
  assert.deepEqual(calls[0].arguments, { path: 'README.md', start_line: 1, end_line: 20 });
  assert.equal(calls[0].parseError, undefined);

  assert.equal(calls[1].id, 'c2');
  assert.equal(calls[1].name, 'search_code');
  assert.deepEqual(calls[1].arguments, { pattern: 'route_tools' });
});

test('parses XML code blocks with whitespace between highlighted tags', () => {
  const text = '< anima_call id = "c1" name = "list_dir" >\n{"max_depth": 2}\n< / anima_call >';
  const [call] = parseAnimaCalls(text);
  assert.equal(call.id, 'c1');
  assert.equal(call.name, 'list_dir');
  assert.deepEqual(call.arguments, { max_depth: 2 });
  assert.equal(call.parseError, undefined);
});

test('flags invalid JSON arguments without crashing', () => {
  const calls = parseAnimaCalls('<anima_call id="bad" name="write_file">{broken json}</anima_call>');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].parseError?.includes('Invalid JSON'));
});

test('formats <anima_result> blocks clearly', () => {
  const out = formatToolResultBlock('c1', 'read_file', 'hello world', false);
  assert.match(out, /<anima_result id="c1" name="read_file" status="ok">/);
  assert.match(out, /hello world/);
  assert.match(out, /<\/anima_result>/);
});

test('ignores [Anima Local MCP Tools] instruction echoes and template placeholders', () => {
  const text = [
    '[Anima Local MCP Tools]',
    'To call any tool, emit an XML block:',
    '<anima_call id="call_1" name="tool_name">',
    '{"param": "value"}',
    '</anima_call>',
    '[/Anima Local MCP Tools]',
    '',
    'Real call:',
    '<anima_call id="real_1" name="list_dir">',
    '{"path": "."}',
    '</anima_call>',
  ].join('\n');

  const calls = parseAnimaCalls(text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, 'real_1');
  assert.equal(calls[0].name, 'list_dir');
  assert.deepEqual(calls[0].arguments, { path: '.' });
});

test('ignores echoed fenced buildAnimaInstructions output', () => {
  const echoed = buildAnimaInstructions([
    {
      name: 'read_file',
      description: 'Read file',
      origin: 'builtin',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  ]);
  assert.equal(parseAnimaCalls(echoed).length, 0);
});

test('parses fenced xml blocks, smart quotes, and NBSP/zero-width structural whitespace without altering string values', () => {
  const text = [
    '```xml',
    '<anima_call id=\u201cc1\u201d name=\u2018write_file\u2019>',
    '{\u00A0"path":\u200B"a.txt",\u00A0"content":\u00A0"keep\u00A0nbsp\u200Bhere"\uFEFF}',
    '</anima_call>',
    '```',
  ].join('\n');

  const calls = parseAnimaCalls(text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].parseError, undefined);
  assert.equal(calls[0].id, 'c1');
  assert.equal(calls[0].name, 'write_file');
  assert.deepEqual(calls[0].arguments, {
    path: 'a.txt',
    content: 'keep\u00A0nbsp\u200Bhere',
  });
});

test('formatParseErrorFeedback produces an actionable <anima_result> error block', () => {
  const [bad] = parseAnimaCalls('<anima_call id="c1" name="write_file">{broken}</anima_call>');
  const feedback = formatParseErrorFeedback(bad);
  assert.match(feedback, /<anima_result id="c1" name="write_file" status="error">/);
  assert.match(feedback, /Invalid JSON/);
  assert.match(feedback, /```xml/);
});
