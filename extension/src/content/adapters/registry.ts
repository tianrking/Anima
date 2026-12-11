import { aiStudioAdapter } from './aistudio.ts';
import { createSiteAdapter } from './base.ts';
import { geminiAdapter } from './gemini.ts';
import { chatGptAdapter } from './sites/chatgpt.ts';
import { claudeAdapter } from './sites/claude.ts';
import { deepSeekAdapter } from './sites/deepseek.ts';
import { ghCopilotAdapter } from './sites/ghcopilot.ts';
import { grokAdapter } from './sites/grok.ts';
import { kimiAdapter } from './sites/kimi.ts';
import { mistralAdapter } from './sites/mistral.ts';
import { openRouterAdapter } from './sites/openrouter.ts';
import { perplexityAdapter } from './sites/perplexity.ts';
import { qwenAdapter } from './sites/qwen.ts';
import { t3ChatAdapter } from './sites/t3chat.ts';
import { zAdapter } from './sites/z.ts';
import type { SiteAdapter } from './types.ts';

export const genericAdapter: SiteAdapter = createSiteAdapter({
  id: 'generic',
  label: 'Web AI',
  tier: 'generic',
  matches: () => true,
  inputSelectors: ['textarea', 'div[contenteditable="true"]'],
  sendSelectors: ['button[type="submit"]', 'button[aria-label*="Send"]'],
  messageSelectors: ['article', 'main'],
  stopSelectors: ['button[aria-label*="Stop"]'],
});

export class AdapterRegistry {
  private readonly adapters: SiteAdapter[] = [];

  register(adapter: SiteAdapter): this {
    const idx = this.adapters.findIndex(a => a.id === adapter.id);
    if (idx >= 0) {
      this.adapters[idx] = adapter;
    } else {
      this.adapters.push(adapter);
    }
    return this;
  }

  list(): SiteAdapter[] {
    return [...this.adapters];
  }

  resolve(hostname: string, pathname = ''): SiteAdapter {
    for (const adapter of this.adapters) {
      if (adapter.matches(hostname, pathname)) {
        return adapter;
      }
    }
    return genericAdapter;
  }
}

/**
 * Decoupled registry: primary Google platforms first, followed by 12 independent
 * Web AI modules, falling back cleanly to `genericAdapter`.
 */
export const defaultRegistry = new AdapterRegistry()
  .register(geminiAdapter)
  .register(aiStudioAdapter)
  .register(chatGptAdapter)
  .register(claudeAdapter)
  .register(deepSeekAdapter)
  .register(grokAdapter)
  .register(kimiAdapter)
  .register(qwenAdapter)
  .register(perplexityAdapter)
  .register(mistralAdapter)
  .register(openRouterAdapter)
  .register(t3ChatAdapter)
  .register(ghCopilotAdapter)
  .register(zAdapter);
