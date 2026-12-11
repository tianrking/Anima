import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveToolEnablement } from '../src/shared/toolEnablement.ts';

test('initial load enables all current tools', () => {
  const res = resolveToolEnablement(new Set(), null, ['read_file', 'write_file']);
  assert.deepEqual([...res.enabled].sort(), ['read_file', 'write_file']);
  assert.deepEqual([...res.known].sort(), ['read_file', 'write_file']);
});

test('auto-enables newly forged or upstream tools while keeping prior disabled choices off', () => {
  const storedEnabled = new Set(['read_file']);
  const storedKnown = new Set(['read_file', 'exec_command']);
  const current = ['read_file', 'exec_command', 'word_count', 'github.search_issues'];

  const res = resolveToolEnablement(storedEnabled, storedKnown, current);
  assert.deepEqual(res.newlyAdded, ['word_count', 'github.search_issues']);
  assert.deepEqual(
    [...res.enabled].sort(),
    ['github.search_issues', 'read_file', 'word_count'],
  );
  assert.equal(res.enabled.has('exec_command'), false);
});
