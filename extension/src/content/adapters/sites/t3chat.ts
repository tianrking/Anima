import { createSiteAdapter } from '../base.ts';

export const t3ChatAdapter = createSiteAdapter({
  id: 't3chat',
  label: 'T3 Chat',
  matches: hostname => /(^|\.)t3\.chat$/i.test(hostname),
  inputSelectors: [
    'textarea#chat-input',
    'textarea[placeholder*="Type your message"]',
    'textarea.resize-none',
    'div[contenteditable="true"]',
  ],
  sendSelectors: [
    'button[type="submit"]',
    'button[aria-label*="Submit"]',
    'button[aria-label*="Send"]',
    'button.send-button',
  ],
  fileInputSelectors: ['input[type="file"]'],
  dropZoneSelectors: ['.chat-input-container', '.text-input-field', '.input-area', 'textarea#chat-input'],
  inlineAnchorSelectors: ['div[aria-label="Message actions"]', '.message-actions', '.chat-input-actions'],
  messageSelectors: ['.prose', '.markdown', 'article'],
  stopSelectors: ['button[aria-label*="Stop"]'],
});
