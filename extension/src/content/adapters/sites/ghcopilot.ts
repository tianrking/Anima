import { createSiteAdapter } from '../base.ts';

export const ghCopilotAdapter = createSiteAdapter({
  id: 'ghcopilot',
  label: 'GitHub Copilot',
  matches: (hostname, pathname = '') =>
    /(^|\.)github\.com$/i.test(hostname) && pathname.startsWith('/copilot'),
  inputSelectors: [
    'textarea[data-testid="chat-composer-input"]',
    '#copilot-chat-textarea',
    'textarea[placeholder*="How can I help"]',
    'textarea',
  ],
  sendSelectors: [
    'button[data-testid="chat-composer-submit"]',
    'button[aria-labelledby*="Send"]',
    'button[aria-label*="Send"]',
    'button[type="submit"]',
  ],
  fileInputSelectors: ['#image-uploader', 'input[type="file"][multiple]', 'input[type="file"]'],
  dropZoneSelectors: ['#copilot-chat-textarea', 'form'],
  inlineAnchorSelectors: ['[class*="toolbarLeft"]', '[class*="toolbar"]'],
  messageSelectors: ['.markdown-body', '[data-testid="chat-message"]'],
  stopSelectors: ['button[aria-label*="Stop"]'],
});
