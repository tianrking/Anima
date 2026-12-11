import { createSiteAdapter } from '../base.ts';

export const grokAdapter = createSiteAdapter({
  id: 'grok',
  label: 'Grok',
  matches: (hostname, pathname = '') =>
    /(^|\.)grok\.com$/i.test(hostname) ||
    (/(^|\.)x\.com$/i.test(hostname) && pathname.startsWith('/i/grok')),
  inputSelectors: [
    'div.tiptap.ProseMirror[contenteditable="true"]',
    'textarea[aria-label="Ask Grok anything"]',
    'textarea[placeholder="Ask anything"]',
    'div[contenteditable="true"]',
    'textarea',
  ],
  sendSelectors: [
    'button[aria-label="Submit"]',
    'button[data-testid="chat-submit"]',
    'button[aria-label="Send message"]',
    'button[data-testid="send-button"]',
    'button[type="submit"]',
  ],
  fileInputSelectors: ['input[type="file"]'],
  dropZoneSelectors: ['.chat-input-container', '.input-area', 'div.tiptap.ProseMirror', 'textarea'],
  inlineAnchorSelectors: ['.grow.flex.items-center.gap-1\\.5', '.chat-input-actions', '.input-actions', '.chat-controls'],
  messageSelectors: ['.message-bubble', '.prose', '[data-testid="message-text"]'],
  stopSelectors: ['button[aria-label*="Stop"]', 'button[data-testid="stop-button"]'],
});
