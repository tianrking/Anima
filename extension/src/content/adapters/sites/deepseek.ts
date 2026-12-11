import { createSiteAdapter } from '../base.ts';

export const deepSeekAdapter = createSiteAdapter({
  id: 'deepseek',
  label: 'DeepSeek',
  matches: hostname => /(^|\.)(chat\.)?deepseek\.com$/i.test(hostname),
  inputSelectors: [
    'textarea[placeholder*="Message DeepSeek"]',
    'textarea[placeholder*="Ask"]',
    'div[contenteditable="true"]',
    'textarea',
  ],
  sendSelectors: [
    '.ds-button--primary',
    'button[aria-label*="Send"]',
    'button[data-testid="send-button"]',
    'button.send-button',
  ],
  fileInputSelectors: ['input[type="file"]'],
  dropZoneSelectors: ['.chat-input-container', '.input-area', '.message-input', '.chat-input', '.file-drop-area'],
  inlineAnchorSelectors: ['.ec4f5d61', '.chat-input-actions', '.input-actions', '.actions-wrapper'],
  messageSelectors: ['.ds-markdown', '.markdown-body', '[class*="assistant"]'],
  stopSelectors: ['button[aria-label*="Stop"]', '.ds-button[aria-label*="Stop"]'],
});
