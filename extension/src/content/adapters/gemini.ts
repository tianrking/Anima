import {
  attachFileToDom,
  extractMaterialIconName,
  findFirstVisible,
  isButtonEnabled,
  isElementVisible,
  pollUntil,
  readEditor,
  readTextExcludingThoughts,
  writeEditor,
} from './domUtils.ts';
import type { SiteAdapter } from './types.ts';

const GEMINI_INPUT_SELECTORS = [
  'rich-textarea .ql-editor[contenteditable="true"]',
  'div.ql-editor.textarea[contenteditable="true"]',
  'div.ql-editor[contenteditable="true"]',
  'div[contenteditable="true"][role="textbox"]',
];

const GEMINI_COMPOSER_ROOT_SELECTOR =
  '.input-area-container, .chat-input-container, .input-area, .text-input-field, input-area-v2, form';

const GEMINI_MESSAGE_SELECTORS = [
  'model-response message-content',
  '.model-response-text',
  'model-response',
];

const SEND_ICON_NAMES = new Set(['send', 'arrow_upward', 'arrow_upward_alt', 'north', 'paper_plane']);
const STOP_ICON_NAMES = new Set(['stop', 'stop_circle', 'pause', 'pause_circle', 'square', 'crop_square']);
const NON_SEND_ICON_NAMES = new Set([
  ...STOP_ICON_NAMES,
  'mic',
  'mic_none',
  'mic_off',
  'keyboard_voice',
  'add',
  'add_circle',
  'attach_file',
  'attachment',
  'upload_file',
  'tune',
  'more_vert',
  'more_horiz',
]);

const SEND_LABEL_RE = /^(send|submit|发送|傳送|送信|enviar)/i;
const STOP_LABEL_RE = /(stop|cancel|停止|中止|detener)/i;

function normalizeGeminiPath(pathname: string): string {
  const stripped = pathname.replace(/^\/u\/\d+(?=\/)/, '').replace(/\/+$/, '');
  return stripped || '/';
}

function isGeminiLandingRoute(pathname: string): boolean {
  const norm = normalizeGeminiPath(pathname);
  return norm === '/' || norm === '/app';
}

/**
 * Gemini migrates the URL from `/app` (or `/u/N/app`) to `/app/<conversationId>` on the
 * very first message turn; keep active turn tracking intact across that migration.
 */
export function isSameGeminiConversation(prevUrl: string, nextUrl: string): boolean {
  if (prevUrl === nextUrl) return true;
  try {
    const a = new URL(prevUrl);
    const b = new URL(nextUrl);
    if (a.origin !== b.origin) return false;
    const pa = normalizeGeminiPath(a.pathname);
    const pb = normalizeGeminiPath(b.pathname);
    if (pa === pb) return true;
    if (isGeminiLandingRoute(pa) && pb.startsWith('/app/')) return true;
    return false;
  } catch {
    return false;
  }
}

export function classifyGeminiButtonIconOrLabel(
  iconName: string | null,
  ariaLabel: string,
  classListText: string,
): 'send' | 'stop' | 'other' {
  if (iconName) {
    if (STOP_ICON_NAMES.has(iconName)) return 'stop';
    if (NON_SEND_ICON_NAMES.has(iconName)) return 'other';
    if (SEND_ICON_NAMES.has(iconName)) return 'send';
  }
  const label = ariaLabel.trim();
  if (STOP_LABEL_RE.test(label) || classListText.includes('stop-button')) return 'stop';
  if (SEND_LABEL_RE.test(label) || classListText.includes('send-button')) return 'send';
  return 'other';
}

function findGeminiInput(): Element | null {
  for (const sel of GEMINI_INPUT_SELECTORS) {
    for (const el of document.querySelectorAll(sel)) {
      if (isElementVisible(el)) return el;
    }
  }
  return null;
}

function findGeminiComposerRoot(input: Element | null): ParentNode {
  if (input) {
    const root = input.closest(GEMINI_COMPOSER_ROOT_SELECTOR);
    if (root) return root;
  }
  return document.querySelector(GEMINI_COMPOSER_ROOT_SELECTOR) ?? document;
}

function findGeminiSendButton(): HTMLButtonElement | null {
  const root = findGeminiComposerRoot(findGeminiInput());
  for (const btn of root.querySelectorAll('button')) {
    if (!isElementVisible(btn)) continue;
    const role = classifyGeminiButtonIconOrLabel(
      extractMaterialIconName(btn),
      btn.getAttribute('aria-label') ?? btn.getAttribute('mattooltip') ?? '',
      btn.className,
    );
    if (role === 'send') return btn;
  }
  return null;
}

function isGeminiGeneratingNow(): boolean {
  const root = findGeminiComposerRoot(findGeminiInput());
  for (const btn of root.querySelectorAll('button')) {
    if (!isElementVisible(btn)) continue;
    const role = classifyGeminiButtonIconOrLabel(
      extractMaterialIconName(btn),
      btn.getAttribute('aria-label') ?? '',
      btn.className,
    );
    if (role === 'stop') return true;
  }
  return Boolean(document.querySelector('button.stop-button:not([hidden])'));
}

const GEMINI_INLINE_ANCHOR_SELECTORS = [
  '.leading-actions-wrapper',
  '.input-area .actions',
  '.chat-input-actions',
  '.input-area-container .actions-wrapper',
];

const GEMINI_DROP_ZONES = [
  'div[xapfileselectordropzone]',
  '.text-input-field',
  '.input-area',
  '.ql-editor',
  '.chat-input-container',
];

export const geminiAdapter: SiteAdapter = {
  id: 'gemini',
  label: 'Gemini',
  tier: 'primary',
  matches: hostname => /(^|\.)gemini\.google\.com$/i.test(hostname),
  subMode: () => 'Chat',
  isSameConversation: isSameGeminiConversation,
  getInputText: () => readEditor(findGeminiInput()),
  insertText: text => writeEditor(findGeminiInput(), text),
  attachFile: file =>
    attachFileToDom(file, {
      fileInputSelectors: ['input[type="file"]'],
      dropZoneSelectors: GEMINI_DROP_ZONES,
      editor: findGeminiInput(),
    }),
  getInlineAnchor: () => findFirstVisible(GEMINI_INLINE_ANCHOR_SELECTORS),
  clickSend: () => {
    const btn = findGeminiSendButton();
    if (!isButtonEnabled(btn)) return false;
    btn!.click();
    return true;
  },
  clickSendAsync: timeoutMs =>
    pollUntil(() => {
      if (isGeminiGeneratingNow()) return false;
      const btn = findGeminiSendButton();
      if (!isButtonEnabled(btn)) return false;
      btn!.click();
      return true;
    }, timeoutMs),
  getLatestAssistantTexts: () => {
    const results: string[] = [];
    for (const sel of GEMINI_MESSAGE_SELECTORS) {
      const nodes = document.querySelectorAll(sel);
      if (nodes.length > 0) {
        nodes.forEach(node => {
          const txt = readTextExcludingThoughts(node);
          if (txt.includes('<anima_call')) {
            results.push(txt);
          }
        });
        if (results.length > 0) break;
      }
    }
    return results;
  },
  isGenerating: isGeminiGeneratingNow,
};
