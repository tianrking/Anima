import { isComposerEffectivelyEmpty } from '../../../shared/batchExecutor.ts';
import { resolveInlineMountTarget } from '../../ui/InlineChip.ts';
import {
  attachFileToDom,
  isButtonEnabled,
  isElementVisible,
  pollUntil,
  readEditor,
  readTextExcludingThoughts,
  writeEditor,
} from '../domUtils.ts';
import type { AssistantReply, SiteAdapter } from '../types.ts';
import { isVirtualTailMounted, isCompletedTurn, stableChatGptReplyKey } from '../chatgptTurnGate.ts';
import { prioritizeChatGptFileInputs } from '../fileInputSelection.ts';
import { decideChatGptSend } from '../chatgptSendGate.ts';

const CHATGPT_INPUT_SELECTORS = [
  'form[data-chatgpt-composer] [data-composer-markdown][contenteditable="true"]',
  'form[data-chatgpt-composer] .ProseMirror[contenteditable="true"]',
  'div#prompt-textarea.ProseMirror[contenteditable="true"]',
  'div#prompt-textarea[contenteditable="true"]',
  '.ProseMirror[contenteditable="true"]',
  'div[contenteditable="true"][data-id*="prompt"]',
  'div[contenteditable="true"][role="textbox"]',
  'form div[contenteditable="true"]',
  'textarea#mobile-composer-prompt',
  'textarea#prompt-textarea',
  'textarea[name="prompt-textarea"]',
];

const CHATGPT_SEND_SELECTORS = [
  'button[data-testid="send-button"]',
  'button#composer-submit-button',
  'button[aria-label*="Send" i]',
  'button[aria-label*="发送"]',
  'button[aria-label*="發送"]',
  'button[aria-label*="傳送"]',
  'button[aria-label*="提交"]',
];

const CHATGPT_STOP_SELECTORS = [
  'button[data-testid="stop-button"]',
  'button[aria-label*="Stop" i]',
  'button[aria-label*="停止"]',
];

const CHATGPT_PLUS_BUTTON_SELECTORS = [
  'button#composer-plus-btn',
  'button[data-testid="composer-plus-btn"]',
  'button[aria-label^="Add files" i]',
  'button[aria-label*="Add photos" i]',
  'button[aria-label*="Attach" i]',
  'button[aria-label*="添加"]',
  'button[aria-label*="新增"]',
  'button[aria-label*="上传"]',
  'button[aria-label*="附件"]',
];

const CHATGPT_INLINE_CONTAINER_SELECTORS = [
  '[class*="grid-area:leading"]',
  '[grid-area="leading"]',
  '.composer-leading-actions',
  '[data-testid="composer-footer-actions"]',
  '.composer-footer-actions',
  '[data-testid="composer-trailing-actions"]',
];

const CHATGPT_ASSISTANT_SELECTORS = [
  '[data-content-search-unit-key$=":assistant"]',
  'article[data-turn="assistant"]',
  '[data-message-author-role="assistant"]',
];
const CHATGPT_ASSISTANT_COMBINED_SELECTOR = CHATGPT_ASSISTANT_SELECTORS.join(', ');

function normalizePath(pathname: string): string {
  const stripped = pathname.replace(/\/+$/, '');
  return stripped || '/';
}

/**
 * ChatGPT migrates `/` -> `/c/<id>` (or `/g/<gptId>` -> `/g/<gptId>/c/<id>`) on the
 * first turn; preserve active turn and approval state across that transition.
 */
export function isSameChatGptConversation(prevUrl: string, nextUrl: string): boolean {
  if (prevUrl === nextUrl) return true;
  try {
    const a = new URL(prevUrl);
    const b = new URL(nextUrl);
    if (a.origin !== b.origin) return false;
    const pa = normalizePath(a.pathname);
    const pb = normalizePath(b.pathname);
    if (pa === pb) return true;
    if (pa === '/' && pb.startsWith('/c/')) return true;
    const gptMatch = /^\/g\/([^/]+)(?:\/project)?$/.exec(pa);
    if (gptMatch && pb.startsWith(`/g/${gptMatch[1]}/c/`)) return true;
    return false;
  } catch {
    return false;
  }
}

function isVisibleComposerInput(el: Element): boolean {
  if (!isElementVisible(el)) return false;
  if (typeof el.getBoundingClientRect === 'function') {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 && rect.height <= 1) return false;
  }
  return true;
}

function findChatGptInput(): Element | null {
  for (const sel of CHATGPT_INPUT_SELECTORS) {
    for (const el of document.querySelectorAll(sel)) {
      if (isVisibleComposerInput(el)) return el;
    }
  }
  return null;
}

function findFirstVisibleInScope(scope: ParentNode, selectors: string[]): Element | null {
  for (const sel of selectors) {
    for (const el of scope.querySelectorAll(sel)) {
      if (isElementVisible(el)) return el;
    }
  }
  return null;
}

function findChatGptSendButton(): HTMLButtonElement | null {
  // Never select an unrelated Send action from the rest of the page.
  const form = findChatGptInput()?.closest('form');
  if (!form) return null;
  const el = findFirstVisibleInScope(form, [
    'button[type="submit"][aria-label="Send" i]',
    ...CHATGPT_SEND_SELECTORS,
    'button[type="submit"]',
  ]);
  return el instanceof HTMLButtonElement ? el : null;
}

// Diagnostic codes contain no composer text or other potentially sensitive data.
let lastChatGptSendIssue: string | null = null;

function isChatGptGeneratingNow(): boolean {
  const form = findChatGptInput()?.closest('form');
  if (form && findFirstVisibleInScope(form, CHATGPT_STOP_SELECTORS)) {
    return true;
  }
  return Boolean(findFirstVisibleInScope(document, ['button[data-testid="stop-button"]']));
}

function normalizeCheckText(text: string): string {
  return text.replace(/[\u200B\u200C\u200D\uFEFF]/g, '').replace(/\u00A0/g, ' ').trim();
}

/**
 * Inserts text into ChatGPT's composer. ProseMirror ignores synthetic `InputEvent` or raw DOM
 * writes during submission, so we drive ProseMirror's native `paste` handler after letting it
 * adopt the end-of-document selection, falling back to `writeEditor` only if needed.
 */
async function insertChatGptText(text: string): Promise<boolean> {
  const input = findChatGptInput();
  if (!input) return false;
  if (input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement) {
    return writeEditor(input, text);
  }

  const htmlEl = input as HTMLElement;
  const beforeNorm = normalizeCheckText(readEditor(htmlEl));
  const payload = beforeNorm.length > 0 ? `\n\n${text}` : text;

  htmlEl.focus();
  const sel = window.getSelection();
  if (sel) {
    const range = document.createRange();
    range.selectNodeContents(htmlEl);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    await new Promise(resolve => setTimeout(resolve, 40));
  }

  if (!htmlEl.isConnected) return false;

  try {
    const dt = new DataTransfer();
    dt.setData('text/plain', payload);
    htmlEl.dispatchEvent(
      new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      }),
    );
  } catch {
    return writeEditor(htmlEl, text);
  }

  await new Promise(resolve => setTimeout(resolve, 50));

  const afterNorm = normalizeCheckText(readEditor(htmlEl));
  const probe = normalizeCheckText(text).slice(0, 24);
  if (afterNorm.length > beforeNorm.length && (!probe || afterNorm.includes(probe))) {
    return true;
  }

  return writeEditor(htmlEl, text);
}

function findChatGptInlineAnchor(): Element | null {
  const input = findChatGptInput();
  const form = input?.closest('form') ?? null;
  const scope: ParentNode = form ?? document;

  if (form?.matches('[data-logged-out]')) {
    const loggedOutAnchor = findFirstVisibleInScope(form, [
      'button[aria-label*="dictation" i]',
      'button[aria-label*="听写"]',
      '[data-testid="composer-trailing-actions"]',
    ]);
    const target = resolveInlineMountTarget(loggedOutAnchor);
    if (target && target.isConnected) return target;
  }

  const plusBtn =
    findFirstVisibleInScope(scope, CHATGPT_PLUS_BUTTON_SELECTORS) ??
    (scope !== document ? findFirstVisibleInScope(document, CHATGPT_PLUS_BUTTON_SELECTORS) : null);
  if (plusBtn) {
    const plusContainer =
      plusBtn.closest(
        '[class*="grid-area:leading"], [data-testid="composer-footer-actions"], .composer-leading-actions',
      ) ?? plusBtn.parentElement;
    const plusTarget = resolveInlineMountTarget(plusContainer);
    if (plusTarget && plusTarget.isConnected) {
      return plusTarget;
    }
  }

  const explicitContainer =
    findFirstVisibleInScope(scope, CHATGPT_INLINE_CONTAINER_SELECTORS) ??
    (scope !== document
      ? findFirstVisibleInScope(document, CHATGPT_INLINE_CONTAINER_SELECTORS)
      : null);
  const explicitTarget = resolveInlineMountTarget(explicitContainer);
  if (explicitTarget && explicitTarget.isConnected) {
    return explicitTarget;
  }

  if (form) {
    const formActionBtn = findFirstVisibleInScope(form, [
      ...CHATGPT_SEND_SELECTORS,
      'button[aria-label*="Voice" i]',
      'button[aria-label*="语音"]',
      'button[aria-label*="dictation" i]',
      'button[aria-label*="听写"]',
    ]);
    if (formActionBtn?.parentElement && formActionBtn.parentElement.isConnected) {
      return formActionBtn.parentElement;
    }
    if (isElementVisible(form)) return form;
  }

  return null;
}

/** The current ChatGPT transcript mounts a moving subset of complete turns. */
function findVirtualTail() {
  const scroll = document.querySelector<HTMLElement>('[data-app-action-timeline-scroll]');
  if (!scroll) return null;
  const last = Array.from(scroll.querySelectorAll<HTMLElement>('[data-virtualized-turn]')).at(-1);
  if (!last) return null;
  const strip = last.parentElement;
  const rail = strip?.parentElement;
  // Require the observed virtualizer shape; do not infer from viewport visibility.
  if (!strip || !rail || !rail.style.height) return null;
  return { scroll, last, mounted: isVirtualTailMounted(rail.getBoundingClientRect().bottom, last.getBoundingClientRect().bottom) };
}

function getLatestChatGptAssistantMessage(): AssistantReply | null {
  const tail = findVirtualTail();
  if (tail && !tail.mounted) return null;
  const scope: ParentNode = tail?.last ?? document;
  const turn = tail?.last.querySelector('[data-talvt-turn-state]');
  if (turn && !isCompletedTurn(turn.getAttribute('data-talvt-turn-state'))) return null;
  // Prefer the final answer, never activity/thought wrappers.
  const finalNodes = tail ? Array.from(scope.querySelectorAll('[data-chatgpt-assistant-response][data-final-response]')) : [];
  const nodes = finalNodes.length ? finalNodes : Array.from(scope.querySelectorAll(CHATGPT_ASSISTANT_COMBINED_SELECTOR));
  for (let i = nodes.length - 1; i >= 0; i--) {
    const source = nodes[i]!;
    const state = source.closest('[data-talvt-turn-state]')?.getAttribute('data-talvt-turn-state') ?? null;
    if (!isCompletedTurn(state)) return null;
    const text = readTextExcludingThoughts(source);
    if (text.trim()) {
      const unit = source.getAttribute('data-content-search-unit-key') ?? source.getAttribute('data-chatgpt-search-unit-key');
      const ids = source.getAttribute('data-chatgpt-search-message-ids') ?? source.getAttribute('data-message-id') ?? source.closest('[data-message-id]')?.getAttribute('data-message-id') ?? null;
      return { source, text, key: stableChatGptReplyKey(unit, ids) };
    }
  }
  return null;
}

/** Only used after a live generation ends and the newest turn is unmounted.
 * Restore the original position even on failure; never fight a user's input.
 */
async function recoverLatestChatGptAssistantMessage(canContinue: () => boolean): Promise<AssistantReply | null> {
  const current = getLatestChatGptAssistantMessage();
  if (current) return current;
  const tail = findVirtualTail();
  if (!tail || tail.mounted || document.hidden || !canContinue()) return null;
  const scroll = tail.scroll;
  const oldTop = scroll.scrollTop;
  const oldBehavior = scroll.style.scrollBehavior;
  const url = location.href;
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
  for (const event of events) document.addEventListener(event, interrupt, { capture: true, passive: true });
  try {
    scroll.style.scrollBehavior = 'auto';
    scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight;
    let result: AssistantReply | null = null;
    await pollUntil(() => {
      if (interrupted || !canContinue() || location.href !== url || isChatGptGeneratingNow()) return true;
      result = getLatestChatGptAssistantMessage();
      // The estimated rail height can increase as the virtualizer measures its last turn.
      if (!result && findVirtualTail()?.mounted === false) {
        const bottom = scroll.scrollHeight - scroll.clientHeight;
        if (Math.abs(scroll.scrollTop - bottom) > 2) scroll.scrollTop = bottom;
      }
      return result !== null;
    }, 1200, 80);
    return interrupted || !canContinue() || location.href !== url ? null : result;
  } finally {
    if (!interrupted && scroll.isConnected && location.href === url) scroll.scrollTop = oldTop;
    scroll.style.scrollBehavior = oldBehavior;
    for (const event of events) document.removeEventListener(event, interrupt, true);
  }
}

/** A new composer preview, not a synthetic input event, confirms attachment staging. */
function composerAttachmentState(fileName: string): { hasName: boolean; fingerprints: string[] } {
  const editor = findChatGptInput();
  const scope = editor?.closest('.composer-parent') ?? editor?.closest('form') ?? document;
  const matching = [
    '[data-testid*="attachment" i]',
    '[data-testid*="upload" i]',
    '[data-testid*="preview" i]',
    '[aria-label*="Remove attachment" i]',
    '[aria-label*="Remove file" i]',
    '[aria-label*="移除附件"]',
    'img[src^="blob:"]',
    'img[alt]',
    '[title]',
  ];
  const nodes = Array.from(scope.querySelectorAll(matching.join(', '))).filter(
    el => !(el instanceof HTMLInputElement),
  );
  // Detect a newly rendered attachment thumbnail/card. Include outer HTML because
  // React may reuse one wrapper node and replace its children.
  const fingerprints = nodes.map(el => el.outerHTML.slice(0, 1400)).sort();
  const name = fileName.toLocaleLowerCase();
  const hasName = Array.from(scope.querySelectorAll('*')).some(el =>
    el.children.length === 0 &&
    [el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('alt')]
      .some(v => (v ?? '').toLocaleLowerCase().includes(name)),
  );
  return { hasName, fingerprints };
}

async function attachChatGptFile(file: File): Promise<boolean> {
  const before = composerAttachmentState(file.name);
  const staged = await attachFileToDom(file, {
    fileInputSelectors: prioritizeChatGptFileInputs(file),
    dropZoneSelectors: ['#prompt-textarea', '.ProseMirror', '[data-composer-body]', '.composer-parent'],
    editor: findChatGptInput(),
  });
  if (!staged) return false;
  // The input now owns a File, but only a new preview/card means ChatGPT
  // actually processed it. Do not silently accept a dropped file.
  return pollUntil(() => {
    const after = composerAttachmentState(file.name);
    if (after.hasName && !before.hasName) return true;
    return after.fingerprints.some(value => !before.fingerprints.includes(value));
  }, 12000);
}

export const chatGptAdapter: SiteAdapter = {
  id: 'chatgpt',
  label: 'ChatGPT',
  tier: 'standard',
  matches: hostname => /(^|\.)(chatgpt\.com|chat\.openai\.com)$/i.test(hostname),
  isSameConversation: isSameChatGptConversation,
  getInputText: () => readEditor(findChatGptInput()),
  insertText: text => insertChatGptText(text),
  attachFile: file => attachChatGptFile(file),
  getInlineAnchor: findChatGptInlineAnchor,
  clickSend: () => {
    const btn = findChatGptSendButton();
    if (!isButtonEnabled(btn)) return false;
    btn!.click();
    return true;
  },
  clickSendAsync: async (timeoutMs = 5000, canSend = () => true) => {
    const started = Date.now();
    let clickedAt = 0;
    lastChatGptSendIssue = null;
    const confirmed = await pollUntil(() => {
      const editor = findChatGptInput();
      const elapsedMs = Date.now() - started;
      const generating = isChatGptGeneratingNow();
      // Read the current composer only, and never invoke canSend after a click:
      // the button may have reacted while the DOM still displays the old text.
      const eligible = !clickedAt && elapsedMs >= 350 && !generating;
      const canSubmit = eligible ? canSend() : false;
      const button = eligible && canSubmit ? findChatGptSendButton() : null;
      const decision = decideChatGptSend({
        elapsedMs,
        clicked: clickedAt > 0,
        generating,
        composerEmpty: Boolean(editor && isComposerEffectivelyEmpty(readEditor(editor))),
        canSend: canSubmit,
        buttonFound: Boolean(button),
        buttonEnabled: isButtonEnabled(button),
      });
      lastChatGptSendIssue = decision.reason;
      if (decision.action === 'confirmed') return true;
      if (decision.action !== 'click' || !button) return false;
      clickedAt = Date.now();
      lastChatGptSendIssue = 'click-unconfirmed';
      try {
        button.click();
      } catch {
        lastChatGptSendIssue = 'send-click-threw';
      }
      return false;
    }, timeoutMs);
    if (!confirmed) {
      console.warn('[Anima] ChatGPT auto-send not confirmed', {
        reason: lastChatGptSendIssue,
        attemptedClick: clickedAt > 0,
        durationMs: Date.now() - started,
      });
    }
    return confirmed;
  },
  getSendFailureReason: () => lastChatGptSendIssue,
  getLatestAssistantMessage: getLatestChatGptAssistantMessage,
  hasUnrenderedLatestTurn: () => findVirtualTail()?.mounted === false,
  recoverLatestAssistantMessage: recoverLatestChatGptAssistantMessage,
  getLatestAssistantTexts: () => {
    const results: string[] = [];
    for (const node of document.querySelectorAll(CHATGPT_ASSISTANT_COMBINED_SELECTOR)) {
      const txt = readTextExcludingThoughts(node);
      if (txt.includes('<anima_call')) {
        results.push(txt);
      }
    }
    return results;
  },
  isGenerating: isChatGptGeneratingNow,
};
