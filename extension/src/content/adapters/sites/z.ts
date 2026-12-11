import { createSiteAdapter } from '../base.ts';

export const zAdapter = createSiteAdapter({
  id: 'z',
  label: 'Z.ai',
  matches: hostname => /(^|\.)(chat\.)?z\.ai$/i.test(hostname),
  inputSelectors: ['#chat-input', 'textarea', 'div[contenteditable="true"]'],
  sendSelectors: ['#send-message-button', 'button[type="submit"]', 'button[aria-label*="Send"]'],
  fileInputSelectors: ['input[type="file"][multiple]', 'input[type="file"]'],
  dropZoneSelectors: ['#chat-input', 'form'],
  inlineAnchorSelectors: ['form .flex.items-center'],
  messageSelectors: ['.prose', '.markdown-body', '[class*="assistant"]'],
  stopSelectors: ['button[aria-label*="Stop"]'],
});
