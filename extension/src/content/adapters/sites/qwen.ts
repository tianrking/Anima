import { createSiteAdapter } from '../base.ts';

export const qwenAdapter = createSiteAdapter({
  id: 'qwen',
  label: 'Qwen',
  matches: hostname => /(^|\.)(chat\.)?qwen\.ai$/i.test(hostname),
  inputSelectors: [
    'textarea.message-input-textarea',
    '#chat-input',
    'textarea.chat-input',
    'textarea',
  ],
  sendSelectors: [
    'button.omni-button-content-btn',
    'div.message-input-right-button-send button',
    'button.send-button',
    '#send-message-button',
  ],
  fileInputSelectors: ['input#filesUpload', 'input[type="file"][multiple]', 'input[type="file"]'],
  dropZoneSelectors: ['textarea.message-input-textarea', 'textarea#chat-input', 'textarea.chat-input'],
  inlineAnchorSelectors: ['div.message-input-right-button', 'div.action-bar-left-btns', 'div.action-bar-left'],
  messageSelectors: ['.markdown-body', '.qwen-markdown', '[class*="assistant"]'],
  stopSelectors: ['button[aria-label*="Stop"]', '.stop-button'],
});
