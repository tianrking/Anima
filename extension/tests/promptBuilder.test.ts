import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAnimaInstructions } from '../src/shared/promptBuilder.ts';
import type { AnimaTool } from '../src/shared/types.ts';

test('builds compact instructions with origin tags and optional markers', () => {
  const tools: AnimaTool[] = [
    {
      name: 'read_file',
      description: 'Read UTF-8 file',
      origin: 'builtin',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' }, start_line: { type: 'integer' } },
        required: ['path'],
      },
    },
    {
      name: 'word_count',
      description: 'Count words',
      origin: 'forged',
      runtime: 'python3',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
    },
    {
      name: 'github.get_issue',
      description: 'Fetch issue',
      origin: 'upstream',
      upstream_name: 'github',
      inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    },
  ];

  const text = buildAnimaInstructions(tools, 'count words in file');
  assert.match(text, /```xml\n<anima_call id="c1" name="tool_name">/);
  assert.match(text, /<\/anima_call>\n```/);
  assert.match(text, /Showing top 3 BM25-routed tools/);
  assert.match(text, /read_file\(path:string, start_line\?:integer\)/);
  assert.match(text, /word_count\(text:string\) \[forged\]/);
  assert.match(text, /github\.get_issue\(id:integer\) \[github\]/);
});
