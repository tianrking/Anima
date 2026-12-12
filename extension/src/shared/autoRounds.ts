/**
 * The brake on the autonomous loop.
 *
 * With Instant mode, auto-send, and the high-risk gate off, nothing in the
 * Bridge stops a model that keeps emitting calls: it will keep executing tools
 * and sending results for as long as the tab is open. That is the point of
 * unattended operation, but a model stuck retrying the same failing call looks
 * identical to one making progress, and only the human can tell them apart.
 *
 * So automation is given a budget of consecutive rounds. Spending it pauses
 * automatic execution and hands the next call back to manual approval; any sign
 * of a human — approving, denying, or switching conversation — refills it.
 */

/** Counter state. Lives in a ref, not React state: it changes mid-batch. */
export interface AutoRoundState {
  /** Consecutive automatic rounds since a human last intervened. */
  used: number;
  /** True once the budget is spent and automation has stepped back. */
  paused: boolean;
}

export function initialAutoRoundState(): AutoRoundState {
  return { used: 0, paused: false };
}

/** Whether `limit` enables the brake at all. */
export function isBrakeEnabled(limit: number): boolean {
  return Number.isFinite(limit) && limit > 0;
}

/**
 * Whether a batch may run automatically right now.
 *
 * Disabled brake always allows; otherwise a paused counter blocks until it is
 * reset by human action.
 */
export function canAutoRun(state: AutoRoundState, limit: number): boolean {
  if (!isBrakeEnabled(limit)) return true;
  return !state.paused;
}

/**
 * Records one automatic round and reports whether that spent the budget.
 *
 * Returns the new state plus `justPaused`, which is true only on the round that
 * crosses the limit, so the caller can toast once rather than on every call.
 */
export function registerAutoRound(
  state: AutoRoundState,
  limit: number,
): { state: AutoRoundState; justPaused: boolean } {
  if (!isBrakeEnabled(limit)) {
    return { state: { used: state.used + 1, paused: false }, justPaused: false };
  }
  const used = state.used + 1;
  const paused = used >= limit;
  return {
    state: { used, paused },
    justPaused: paused && !state.paused,
  };
}

/**
 * Refills the budget.
 *
 * Called whenever a human touches the loop — approving or denying a call,
 * pressing resume, or moving to another conversation — because any of those
 * means someone is watching again.
 */
export function resetAutoRounds(): AutoRoundState {
  return initialAutoRoundState();
}

/** Rounds left before the brake engages; `null` when the brake is off. */
export function roundsRemaining(state: AutoRoundState, limit: number): number | null {
  if (!isBrakeEnabled(limit)) return null;
  return Math.max(0, limit - state.used);
}
