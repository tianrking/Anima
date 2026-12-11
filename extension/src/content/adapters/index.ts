import { aiStudioAdapter } from './aistudio.ts';
import {
  isButtonEnabled,
  pollUntil,
  readEditor,
  readTextExcludingThoughts,
  writeEditor,
} from './domUtils.ts';
import { geminiAdapter } from './gemini.ts';
import type { SiteAdapter } from './types.ts';

export { aiStudioAdapter, isAiStudioAppsRoute, isSameAiStudioConversation } from './aistudio.ts';
export {
  classifyGeminiButtonIconOrLabel,
  geminiAdapter,
  isSameGeminiConversation,
} from './gemini.ts';

export function getConversationKey(): string {
  return `${window.location.origin}${window.location.pathname}${window.location.search}`;
}

export function createDomAdapter(cfg: {
  id: SiteAdapter['id'];
  label: string;
  hostRegex: RegExp;
  inputSelectors: string[];
  sendSelectors: string[];
  messageSelectors: string[];
  stopSelectors: string[];
}): SiteAdapter {
  const findFirst = (selectors: string[]): Element | null => {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  };

  const clickSendOnce = (): boolean => {
    const btn = findFirst(cfg.sendSelectors) as HTMLButtonElement | null;
    if (!isButtonEnabled(btn)) return false;
    btn!.click();
    return true;
  };

  return {
    id: cfg.id,
    label: cfg.label,
    matches: hostname => cfg.hostRegex.test(hostname),
    isSameConversation: (prevUrl, nextUrl) => prevUrl === nextUrl,
    getInputText: () => readEditor(findFirst(cfg.inputSelectors)),
    insertText: text => writeEditor(findFirst(cfg.inputSelectors), text),
    clickSend: clickSendOnce,
    clickSendAsync: timeoutMs =>
      pollUntil(() => !findFirst(cfg.stopSelectors) && clickSendOnce(), timeoutMs),
    getLatestAssistantTexts: () => {
      const results: string[] = [];
      for (const sel of cfg.messageSelectors) {
        const nodes = document.querySelectorAll(sel);
        if (nodes.length > 0) {
          nodes.forEach(n => {
            const txt = readTextExcludingThoughts(n);
            if (txt.includes('<anima_call')) {
              results.push(txt);
            }
          });
          if (results.length > 0) break;
        }
      }
      return results;
    },
    isGenerating: () => Boolean(findFirst(cfg.stopSelectors)),
  };
}

export const chatGptAdapter = createDomAdapter({
  id: 'chatgpt',
  label: 'ChatGPT',
  hostRegex: /(^|\.)(chatgpt\.com|chat\.openai\.com)$/i,
  inputSelectors: ['#prompt-textarea', 'div[contenteditable="true"][id="prompt-textarea"]', 'textarea'],
  sendSelectors: ['button[data-testid="send-button"]', 'button[aria-label*="Send"]'],
  messageSelectors: ['[data-message-author-role="assistant"] .markdown', '[data-message-author-role="assistant"]'],
  stopSelectors: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop"]'],
});

export const claudeAdapter = createDomAdapter({
  id: 'claude',
  label: 'Claude',
  hostRegex: /(^|\.)claude\.ai$/i,
  inputSelectors: ['div.ProseMirror[contenteditable="true"]', 'div[contenteditable="true"]'],
  sendSelectors: ['button[aria-label="Send Message"]', 'button[aria-label*="Send"]'],
  messageSelectors: ['[data-is-streaming="false"] .font-claude-message', '.font-claude-response', 'div[data-test-render-count]'],
  stopSelectors: ['button[aria-label*="Stop"]', '[data-is-streaming="true"]'],
});

const ALL_ADAPTERS: SiteAdapter[] = [
  geminiAdapter,
  aiStudioAdapter,
  chatGptAdapter,
  claudeAdapter,
];

export function resolveSiteAdapter(hostname = window.location.hostname): SiteAdapter {
  for (const adapter of ALL_ADAPTERS) {
    if (adapter.matches(hostname)) {
      return adapter;
    }
  }
  return createDomAdapter({
    id: 'generic',
    label: 'Web AI',
    hostRegex: /.*/,
    inputSelectors: ['textarea', 'div[contenteditable="true"]'],
    sendSelectors: ['button[type="submit"]', 'button[aria-label*="Send"]'],
    messageSelectors: ['article', 'main'],
    stopSelectors: ['button[aria-label*="Stop"]'],
  });
}
