import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inlineActivityLabel, resolveInlineActivity } from '../src/content/ui/inlineStatus.ts';

test('file transfer overrides execution and generic result delivery', () => {
  assert.equal(resolveInlineActivity({ status: 'connected', activeCallCount: 1, deliveringResults: true, uploadingFile: true }), 'uploading');
  assert.equal(resolveInlineActivity({ status: 'connected', activeCallCount: 1, deliveringResults: true, uploadingFile: false }), 'executing');
  assert.equal(resolveInlineActivity({ status: 'connected', activeCallCount: 0, deliveringResults: true, uploadingFile: false }), 'delivering');
});

test('an idle chip reflects actual daemon connection state', () => {
  for (const status of ['connected', 'connecting', 'disconnected', 'error'] as const) {
    assert.equal(resolveInlineActivity({ status, activeCallCount: 0, deliveringResults: false, uploadingFile: false }), status);
  }
});

test('visible chip state describes uploading and insertion rather than an opaque count', () => {
  assert.equal(inlineActivityLabel('uploading', 14), 'Uploading');
  assert.equal(inlineActivityLabel('delivering', 14), 'Inserting');
  assert.equal(inlineActivityLabel('executing', 14), 'Running');
  assert.equal(inlineActivityLabel('connected', 14), '14');
});
