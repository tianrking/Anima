import type { SiteAdapter } from './types.ts';

function readEditor(el: Element | null): string {
  if (!el) return '';
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    return el.value;
  }
  return (el as HTMLElement).innerText ?? el.textContent ?? '';
}

function placeCaretAtEnd(el: HTMLElement): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function writeEditor(el: Element | null, text: string): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    const prev = el.value;
    const next = prev.trim() ? `${prev.trimEnd()}\n\n${text}` : text;
    el.focus();
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter?.call(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  const htmlEl = el as HTMLElement;
  htmlEl.focus();
  placeCaretAtEnd(htmlEl);
  const hasExisting = htmlEl.innerText.trim().length > 0;
  const payload = hasExisting ? `\n\n${text}` : text;

  // Prefer execCommand('insertText') which preserves newlines in Quill / ProseMirror
  let inserted = false;
  try {
    inserted = document.execCommand('insertText', false, payload);
  } catch {
    inserted = false;
  }

  if (!inserted || !htmlEl.innerText.includes(text.slice(0, Math.min(text.length, 24)))) {
    const lines = payload.split('\n');
    for (const line of lines) {
      const p = document.createElement('p');
      if (line.length === 0) {
        p.appendChild(document.createElement('br'));
      } else {
        p.textContent = line;
      }
      htmlEl.appendChild(p);
    }
    htmlEl.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: payload }),
    );
  }
  return true;
}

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

  return {
    id: cfg.id,
    label: cfg.label,
    matches: hostname => cfg.hostRegex.test(hostname),
    getInputText: () => readEditor(findFirst(cfg.inputSelectors)),
    insertText: text => writeEditor(findFirst(cfg.inputSelectors), text),
    clickSend: () => {
      const btn = findFirst(cfg.sendSelectors) as HTMLButtonElement | null;
      if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') {
        return false;
      }
      btn.click();
      return true;
    },
    getLatestAssistantTexts: () => {
      const results: string[] = [];
      for (const sel of cfg.messageSelectors) {
        const nodes = document.querySelectorAll(sel);
        if (nodes.length > 0) {
          nodes.forEach(n => {
            const txt = (n as HTMLElement).innerText || n.textContent || '';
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

export const geminiAdapter = createDomAdapter({
  id: 'gemini',
  label: 'Gemini',
  hostRegex: /(^|\.)gemini\.google\.com$/i,
  inputSelectors: ['rich-textarea .ql-editor', 'div[contenteditable="true"][role="textbox"]'],
  sendSelectors: ['button[aria-label*="Send"]', 'button.send-button', 'button[mattooltip*="Send"]'],
  messageSelectors: ['model-response message-content', '.model-response-text', 'model-response'],
  stopSelectors: ['button[aria-label*="Stop"]', '.stop-button'],
});

export const aiStudioAdapter = createDomAdapter({
  id: 'aistudio',
  label: 'AI Studio',
  hostRegex: /(^|\.)aistudio\.google\.com$/i,
  inputSelectors: ['textarea[aria-label*="prompt"]', 'ms-autosize-textarea textarea', 'textarea'],
  sendSelectors: ['button[aria-label="Run"]', 'run-button button', 'button[type="submit"]'],
  messageSelectors: ['ms-chat-turn[data-turn-role="Model"]', '.model-prompt-container', 'ms-text-chunk'],
  stopSelectors: ['button[aria-label*="Stop"]', 'run-button button.stoppable'],
});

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
