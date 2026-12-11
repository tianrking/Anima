import { createSiteAdapter } from '../base.ts';

export const perplexityAdapter = createSiteAdapter({
  id: 'perplexity',
  label: 'Perplexity',
  matches: hostname => /(^|\.)perplexity\.ai$/i.test(hostname),
  inputSelectors: [
    '#ask-input[contenteditable="true"]',
    '#ask-input[role="textbox"]',
    'div[role="textbox"][contenteditable="true"]',
    'div[contenteditable="true"][data-lexical-editor="true"]',
    'textarea',
  ],
  sendSelectors: [
    'button[aria-label="Submit"]',
    'button[aria-label="Send"]',
    'button[type="submit"]',
  ],
  fileInputSelectors: ['input[type="file"][multiple]', 'input[type="file"]'],
  dropZoneSelectors: ['#ask-input', 'div[data-lexical-editor="true"]', '.input-area', '.chat-input-container'],
  inlineAnchorSelectors: ['div.flex.items-end.gap-sm', 'div.flex.items-center.gap-2'],
  messageSelectors: ['.prose', '[class*="answer"]', 'main'],
  stopSelectors: ['button[aria-label*="Stop"]', 'button[aria-label*="Cancel"]'],
});
