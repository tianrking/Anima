import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canAutoRun,
  initialAutoRoundState,
  isBrakeEnabled,
  registerAutoRound,
  resetAutoRounds,
  roundsRemaining,
} from '../src/shared/autoRounds.ts';

test('a fresh budget allows automatic runs', () => {
  const state = initialAutoRoundState();
  assert.equal(state.used, 0);
  assert.equal(state.paused, false);
  assert.equal(canAutoRun(state, 3), true);
  assert.equal(roundsRemaining(state, 3), 3);
});

test('spending the budget pauses automation exactly once', () => {
  let state = initialAutoRoundState();
  const limit = 3;

  let justPaused = false;
  for (let i = 0; i < limit; i += 1) {
    ({ state, justPaused } = registerAutoRound(state, limit));
    // Only the final round of the budget flips the brake.
    assert.equal(justPaused, i === limit - 1, `round ${i + 1}`);
  }

  assert.equal(state.paused, true);
  assert.equal(state.used, limit);
  assert.equal(canAutoRun(state, limit), false);
  assert.equal(roundsRemaining(state, limit), 0);

  // Staying paused must not re-announce itself on every later call.
  ({ state, justPaused } = registerAutoRound(state, limit));
  assert.equal(justPaused, false);
});

test('limit 0 disables the brake entirely', () => {
  assert.equal(isBrakeEnabled(0), false);
  let state = initialAutoRoundState();
  for (let i = 0; i < 500; i += 1) {
    ({ state } = registerAutoRound(state, 0));
  }
  assert.equal(state.paused, false);
  assert.equal(canAutoRun(state, 0), true);
  assert.equal(roundsRemaining(state, 0), null);
  // The counter still advances so the UI can show activity.
  assert.equal(state.used, 500);
});

test('a negative or non-finite limit is treated as no brake', () => {
  assert.equal(isBrakeEnabled(-5), false);
  assert.equal(isBrakeEnabled(Number.NaN), false);
  assert.equal(isBrakeEnabled(Number.POSITIVE_INFINITY), false);
  assert.equal(canAutoRun({ used: 99, paused: true }, -1), true);
});

test('resetting hands the budget back', () => {
  let state = initialAutoRoundState();
  ({ state } = registerAutoRound(state, 1));
  assert.equal(state.paused, true);

  const fresh = resetAutoRounds();
  assert.equal(fresh.used, 0);
  assert.equal(fresh.paused, false);
  assert.equal(canAutoRun(fresh, 1), true);
});

test('a limit of 1 pauses after a single automatic round', () => {
  const { state, justPaused } = registerAutoRound(initialAutoRoundState(), 1);
  assert.equal(justPaused, true);
  assert.equal(state.paused, true);
  assert.equal(canAutoRun(state, 1), false);
});
