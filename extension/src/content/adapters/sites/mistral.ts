import { createSiteAdapter } from '../base.ts';

export const mistralAdapter = createSiteAdapter({
  id: 'mistral',
  label: 'Le Chat (Mistral)',
  matches: hostname => /(^|\.)chat\.mistral\.ai$/i.test(hostname),
  inputSelectors: [
    'textarea[name="message.text"]',
    'textarea[placeholder*="Ask Le Chat"]',
    'div.ProseMirror[contenteditable="true"]',
    'textarea',
  ],
  sendSelectors: [
    'button[type="submit"][aria-label="Send"]',
    'button.bg-state-primary[type="submit"]',
    'button[type="submit"]',
  ],
  fileInputSelectors: ['input[name="file-upload"]', 'input[type="file"][multiple]', 'input[type="file"]'],
  dropZoneSelectors: ['div.ProseMirror[contenteditable="true"]', 'textarea[name="message.text"]'],
  inlineAnchorSelectors: ['.flex.w-full.max-w-full.items-center.justify-start.gap-3', '.flex.gap-2.ms-auto'],
  messageSelectors: ['.prose', '[data-message-author-role="assistant"]'],
  stopSelectors: ['button[aria-label*="Stop"]'],
});
