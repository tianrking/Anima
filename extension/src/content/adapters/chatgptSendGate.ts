/** Pure, testable send-state gate. Never retry a click whose outcome is unknown. */
export type ChatGptSendReason =
  | 'site-busy'
  | 'composer-changed-or-auto-send-disabled'
  | 'send-button-not-found'
  | 'send-button-disabled'
  | 'click-unconfirmed';

export type ChatGptSendDecision =
  | { action: 'wait'; reason: ChatGptSendReason | null }
  | { action: 'click'; reason: null }
  | { action: 'confirmed'; reason: null };

export function decideChatGptSend(input: {
  elapsedMs: number;
  clicked: boolean;
  generating: boolean;
  composerEmpty: boolean;
  canSend: boolean;
  buttonFound: boolean;
  buttonEnabled: boolean;
}): ChatGptSendDecision {
  if (input.clicked) {
    return input.generating || input.composerEmpty
      ? { action: 'confirmed', reason: null }
      : { action: 'wait', reason: 'click-unconfirmed' };
  }
  if (input.elapsedMs < 350) return { action: 'wait', reason: null };
  if (input.generating) return { action: 'wait', reason: 'site-busy' };
  if (!input.canSend) return { action: 'wait', reason: 'composer-changed-or-auto-send-disabled' };
  if (!input.buttonFound) return { action: 'wait', reason: 'send-button-not-found' };
  if (!input.buttonEnabled) return { action: 'wait', reason: 'send-button-disabled' };
  return { action: 'click', reason: null };
}
