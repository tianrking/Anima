import { createSiteAdapter } from '../base.ts';

export const chatGptAdapter = createSiteAdapter({
  id: 'chatgpt',
  label: 'ChatGPT',
  matches: hostname => /(^|\.)(chatgpt\.com|chat\.openai\.com)$/i.test(hostname),
  inputSelectors: [
    '#prompt-textarea',
    '.ProseMirror[contenteditable="true"]',
    'div[contenteditable="true"][id="prompt-textarea"]',
    'textarea#mobile-composer-prompt',
    'textarea',
  ],
  sendSelectors: [
    'button[data-testid="send-button"]',
    'button#composer-submit-button',
    'button[aria-label*="Send"]',
  ],
  fileInputSelectors: ['input[type="file"][multiple]', 'input[type="file"]'],
  dropZoneSelectors: ['#prompt-textarea', '.ProseMirror', '[data-composer-body]', '.composer-parent'],
  inlineAnchorSelectors: ['[grid-area="leading"]', '.composer-leading-actions', '[data-testid="composer-plus-btn"]'],
  messageSelectors: ['[data-message-author-role="assistant"] .markdown', '[data-message-author-role="assistant"]'],
  stopSelectors: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop"]'],
});
