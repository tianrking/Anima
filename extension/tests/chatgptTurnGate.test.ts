import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isVirtualTailMounted, isCompletedTurn, stableChatGptReplyKey } from '../src/content/adapters/chatgptTurnGate.ts';
import { getReplySeenMap } from '../src/content/ui/replyIdentity.ts';

test('mounted virtual tail can be far outside viewport', () => {
  assert.equal(isVirtualTailMounted(1621, 1620), true);
  assert.equal(isVirtualTailMounted(12000, 12000), true);
});
test('a historical mounted turn is not the virtual rail tail', () => {
  assert.equal(isVirtualTailMounted(12000, 1500), false);
  assert.equal(isVirtualTailMounted(NaN, 1500), false);
});
test('explicitly incomplete turns cannot be executed', () => {
  assert.equal(isCompletedTurn('complete'), true);
  assert.equal(isCompletedTurn('streaming'), false);
  assert.equal(isCompletedTurn('cancelled'), false);
  assert.equal(isCompletedTurn(null), true);
});
test('virtualized remount retains processed signatures and distinct messages remain distinct', () => {
  const nodes = new WeakMap<object, Map<string, string>>();
  const keys = new Map<string, Map<string, string>>();
  const id = stableChatGptReplyKey('turn:2:assistant', 'a a');
  const first = getReplySeenMap(nodes, keys, {}, id); first.set('call-1', 'detected');
  assert.equal(getReplySeenMap(nodes, keys, {}, stableChatGptReplyKey('turn:2:assistant', 'a')).get('call-1'), 'detected');
  assert.equal(getReplySeenMap(nodes, keys, {}, stableChatGptReplyKey('turn:2:assistant', 'b')).size, 0);
});
