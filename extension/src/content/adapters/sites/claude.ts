import { createSiteAdapter } from '../base.ts';

export const claudeAdapter = createSiteAdapter({
  id: 'claude',
  label: 'Claude',
  matches: hostname => /(^|\.)claude\.ai$/i.test(hostname),
  inputSelectors: [
    'div[data-testid="chat-input"][contenteditable="true"]',
    'div.ProseMirror[contenteditable="true"][role="textbox"]',
    'div.ProseMirror[contenteditable="true"]',
    'div[contenteditable="true"]',
  ],
  sendSelectors: [
    'button[aria-label="Send message"]',
    'button[aria-label="Send Message"]',
    'fieldset button[type="submit"]',
    'button[aria-label*="Send"]',
  ],
  fileInputSelectors: ['input[data-testid="file-upload"]', 'input[type="file"]'],
  dropZoneSelectors: ['fieldset', 'div.ProseMirror[contenteditable="true"]', '.chat-input-container'],
  inlineAnchorSelectors: ['fieldset .flex.items-center.gap-2', 'fieldset .flex.items-center'],
  messageSelectors: ['[data-is-streaming="false"] .font-claude-message', '.font-claude-response', 'div[data-test-render-count]'],
  stopSelectors: ['button[aria-label*="Stop"]', '[data-is-streaming="true"]'],
});
