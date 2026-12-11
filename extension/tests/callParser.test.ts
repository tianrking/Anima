import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatToolResultBlock, parseAnimaCalls } from '../src/shared/callParser.ts';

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
