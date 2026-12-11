import { createSiteAdapter } from '../base.ts';

export const openRouterAdapter = createSiteAdapter({
  id: 'openrouter',
  label: 'OpenRouter',
  matches: hostname => /(^|\.)openrouter\.ai$/i.test(hostname),
  inputSelectors: [
    'textarea[data-testid="composer-input"]',
    'textarea[placeholder*="Ask anything"]',
    'textarea[placeholder*="Start a new message"]',
    'textarea',
  ],
  sendSelectors: [
    'button[data-testid="send-button"]',
    'button[aria-label="Send message"]',
    'button[aria-label="Send prompt"]',
    'button[type="submit"]',
  ],
  fileInputSelectors: ['input[type="file"]'],
  dropZoneSelectors: ['textarea[data-testid="composer-input"]', '.chat-container'],
  inlineAnchorSelectors: ['.flex.shrink-0.items-center.gap-1', '.flex.items-center.gap-1\\.5'],
  messageSelectors: ['.prose', '.markdown-body', 'main'],
  stopSelectors: ['button[aria-label*="Stop"]', 'button[data-testid="stop-button"]'],
});
