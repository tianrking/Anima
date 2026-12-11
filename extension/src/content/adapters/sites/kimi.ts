import { createSiteAdapter } from '../base.ts';

export const kimiAdapter = createSiteAdapter({
  id: 'kimi',
  label: 'Kimi',
  matches: hostname => /(^|\.)(kimi\.com|kimi\.ai|kimi\.moonshot\.cn)$/i.test(hostname),
  inputSelectors: [
    '.chat-input-editor[contenteditable="true"]',
    'div[contenteditable="true"][data-lexical-editor="true"]',
    '.chat-input-editor',
    'textarea[placeholder*="Ask"]',
    'textarea',
  ],
  sendSelectors: [
    '.send-button-container:not(.disabled)',
    '.send-button-container',
    '.send-button',
    'button[aria-label*="Send"]',
  ],
  fileInputSelectors: ['input[type="file"]'],
  dropZoneSelectors: ['.chat-editor', '.chat-input-editor-container', '.chat-input', '.file-drop-area'],
  inlineAnchorSelectors: ['.chat-editor-action .right-area', '.chat-editor-action', '.actions-wrapper'],
  messageSelectors: ['.markdown-body', '.segment-content-box', '[class*="assistant"]'],
  stopSelectors: ['button[aria-label*="Stop"]', '.stop-button'],
});
