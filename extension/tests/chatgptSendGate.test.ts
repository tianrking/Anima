import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideChatGptSend } from '../src/content/adapters/chatgptSendGate.ts';

const base = { elapsedMs: 900, clicked: false, generating: false, composerEmpty: false,
  canSend: true, buttonFound: true, buttonEnabled: true };

test('ChatGPT send waits for asynchronous editor commit and an enabled Send button', () => {
  assert.deepEqual(decideChatGptSend({ ...base, elapsedMs: 100 }), { action: 'wait', reason: null });
  assert.equal(decideChatGptSend({ ...base, buttonFound: false }).reason, 'send-button-not-found');
  assert.equal(decideChatGptSend({ ...base, buttonEnabled: false }).reason, 'send-button-disabled');
  assert.equal(decideChatGptSend({ ...base }).action, 'click');
});

test('ChatGPT send refuses changed drafts, disabled automation and a busy composer', () => {
  assert.equal(decideChatGptSend({ ...base, canSend: false }).reason, 'composer-changed-or-auto-send-disabled');
  assert.equal(decideChatGptSend({ ...base, generating: true }).reason, 'site-busy');
});

test('ChatGPT send never retries a click with an unknown outcome', () => {
  assert.deepEqual(decideChatGptSend({ ...base, clicked: true }), { action: 'wait', reason: 'click-unconfirmed' });
  assert.deepEqual(decideChatGptSend({ ...base, clicked: true, composerEmpty: true }), { action: 'confirmed', reason: null });
  assert.deepEqual(decideChatGptSend({ ...base, clicked: true, generating: true }), { action: 'confirmed', reason: null });
});
