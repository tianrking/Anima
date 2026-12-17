import { ANIMA_THEME_CSS } from './designTokens.ts';
import { inlineActivityLabel, resolveInlineActivity } from './inlineStatus.ts';
import type { ConnectionStatus } from '../../shared/types.ts';

export interface InlineChipRenderState {
  enabled: boolean;
  anchor: Element | null;
  status: ConnectionStatus;
  enabledCount: number;
  totalCount: number;
  pendingAuthCount: number;
  activeCallCount?: number;
  deliveringResults?: boolean;
  uploadingFile?: boolean;
  theme?: 'light' | 'dark';
  onOpenSidebar: () => void;
}

const HOST_ID = 'anima-inline-chip-host';

/**
 * Resolves the safe container for mounting the inline chip, never inside a `<button>`.
 */
export function resolveInlineMountTarget(anchor: Element | null): Element | null {
  if (!anchor) return null;
  if (anchor.tagName?.toUpperCase() === 'BUTTON') {
    return anchor.parentElement;
  }
  if (typeof anchor.closest === 'function') {
    const btn = anchor.closest('button');
    if (btn) return btn.parentElement;
  }
  return anchor;
}

/**
 * Isolated Shadow DOM chip mounted inside the web AI composer toolbar (`getInlineAnchor`).
 * Never leaks CSS into host pages and cleans up / re-mounts seamlessly across SPA rerenders.
 */
export class InlineChipController {
  private host: HTMLDivElement | null = null;
  private root: ShadowRoot | null = null;
  private drawerBtn: HTMLButtonElement | null = null;
  private dotEl: HTMLSpanElement | null = null;
  private labelEl: HTMLSpanElement | null = null;
  private authBadgeEl: HTMLSpanElement | null = null;
  private countdownEl: HTMLSpanElement | null = null;
  private latestState: InlineChipRenderState | null = null;
  private countdownSeconds: number | null = null;
  private activeCallCount = 0;
  private deliveringResults = false;
  private uploadingFile = false;

  private ensureDom(): void {
    if (this.host && this.root) return;
    const host = document.createElement('div');
    host.id = HOST_ID;
    host.setAttribute('data-anima-ui', 'true');
    host.style.cssText = 'display:inline-flex;align-items:center;margin:0 2px;vertical-align:middle;';

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      ${ANIMA_THEME_CSS}
      .chip-wrap { display:inline-flex;align-items:center;min-height:30px;border:1px solid var(--anima-chip-border);border-radius:999px;background:var(--anima-chip-bg);box-shadow:var(--anima-chip-shadow);color:var(--anima-text-strong);font:600 12px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;white-space:nowrap;user-select:none;overflow:hidden; }
      .status-btn { appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:29px;padding:4px 9px;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;transition:background 140ms ease; }
      .status-btn:hover { background:var(--anima-chip-hover); }
      .status-btn:focus-visible { outline:2px solid var(--anima-focus);outline-offset:-2px; }
      .status-btn svg { display:block;width:15px;height:15px; }
      .status-btn .label { min-width:14px;text-align:center;font-variant-numeric:tabular-nums; }
      .status-btn .settingsIcon { color:var(--anima-text-secondary);margin-left:2px; }
      .dot { display:inline-grid;place-items:center;width:16px;height:16px;flex:none;color:var(--anima-text-secondary); }
      .dot svg { width:16px;height:16px;overflow:visible; }
      .dot.connected { color:#10b981; }
      .dot.connecting,.dot.executing,.dot.uploading { color:var(--anima-focus); }
      .dot.error { color:var(--anima-error-text); }
      .dot.delivering { color:var(--anima-text-secondary); }
      .anima-spinner { transform-origin:center;animation:anima-rotate 1.15s linear infinite; }
      .anima-transfer { transform-origin:center;animation:anima-transfer 1.25s ease-in-out infinite; }
      @keyframes anima-rotate { to { transform:rotate(360deg); } }
      @keyframes anima-transfer { 0%,100% { opacity:.5;transform:translateY(1px); }50% { opacity:1;transform:translateY(-2px); } }
      @media (prefers-reduced-motion:reduce) { .anima-spinner,.anima-transfer {animation:none;} .status-btn {transition:none;} }
      .auth {
        background: var(--anima-badge-forged-bg);
        color: var(--anima-badge-forged-text);
        border: 1px solid var(--anima-grant-border);
        padding: 2px 6px;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 700;
      }
      .countdown {
        background: var(--anima-countdown-bg);
        color: var(--anima-countdown-text);
        border: 1px solid var(--anima-countdown-border);
        padding: 2px 6px;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        cursor: pointer;
      }
      .countdown:hover {
        background: var(--anima-countdown-bg);
      }
    `;

    const wrap = document.createElement('div');
    wrap.className = 'chip-wrap';

    const drawerBtn = document.createElement('button');
    drawerBtn.type = 'button';
    drawerBtn.className = 'status-btn';
    drawerBtn.title = 'Open Anima Bridge';
    drawerBtn.setAttribute('aria-label', 'Open Anima Bridge');

    const dotEl = document.createElement('span');
    dotEl.className = 'dot';
    const labelEl = document.createElement('span');
    labelEl.className = 'label';
    labelEl.textContent = '0';
    const settingsIcon = document.createElement('span');
    settingsIcon.className = 'settingsIcon';
    settingsIcon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>';

    const authBadgeEl = document.createElement('span');
    authBadgeEl.className = 'auth';
    authBadgeEl.style.display = 'none';

    const countdownEl = document.createElement('span');
    countdownEl.className = 'countdown';
    countdownEl.style.display = 'none';

    drawerBtn.append(dotEl, labelEl, authBadgeEl, countdownEl, settingsIcon);
    wrap.append(drawerBtn);
    shadow.append(style, wrap);

    drawerBtn.addEventListener('click', evt => {
      evt.preventDefault();
      evt.stopPropagation();
      this.latestState?.onOpenSidebar();
    });

    this.host = host;
    this.root = shadow;
    this.drawerBtn = drawerBtn;
    this.dotEl = dotEl;
    this.labelEl = labelEl;
    this.authBadgeEl = authBadgeEl;
    this.countdownEl = countdownEl;
    this.renderCountdown();
  }

  private renderCountdown(): void {
    if (!this.countdownEl) return;
    if (this.countdownSeconds === null) {
      this.countdownEl.style.display = 'none';
      this.countdownEl.textContent = '';
      return;
    }
    this.countdownEl.style.display = 'inline-block';
    const label = `⏱ ${this.countdownSeconds.toFixed(1)}s`;
    if (this.countdownEl.textContent !== label) this.countdownEl.textContent = label;
  }

  /**
   * Imperative fast path for the auto-run countdown. Called on every tick, so
   * it deliberately bypasses `sync()` to keep the ticker off React's render
   * path (and out of the MutationObserver effect's dependency list).
   */
  setCountdown(seconds: number | null): void {
    this.countdownSeconds = seconds;
    this.renderCountdown();
  }

  setActivity(activeCallCount: number, deliveringResults = false, uploadingFile = false): void {
    this.activeCallCount = Math.max(0, activeCallCount);
    this.deliveringResults = deliveringResults;
    this.uploadingFile = uploadingFile;
    this.renderActivity();
  }

  private renderActivity(): void {
    if (!this.dotEl || !this.labelEl || !this.latestState) return;
    const state = this.latestState;
    const activity = resolveInlineActivity({
      status: state.status,
      activeCallCount: this.activeCallCount,
      deliveringResults: this.deliveringResults,
      uploadingFile: this.uploadingFile,
    });
    const paths: Record<string, string> = {
      connected: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m8 12 3 3 5-6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
      connecting: '<g class="anima-spinner"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="2"/><path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></g>',
      disconnected: '<path d="M9 5H6a3 3 0 0 0 0 6h3m6 2h3a3 3 0 0 0 0-6h-3M8 16l8-8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
      executing: '<g class="anima-spinner"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-opacity=".22" stroke-width="2"/><path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></g><path d="m9 9-3 3 3 3m6-6 3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
      delivering: '<rect x="4" y="5" width="16" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8 9h8M8 12h5M12 16h5m-2-2 2 2-2 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
      uploading: '<path d="M7 3.5h7l4 4V20a1 1 0 0 1-1 1H7a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M14 3.5V8h4" fill="none" stroke="currentColor" stroke-width="1.5"/><g class="anima-transfer"><path d="M11.5 17v-6m-2.5 2.5 2.5-2.5 2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></g>',
      error: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7v6m0 4v.1" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>',
    };
    this.dotEl.className = `dot ${activity}`;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = paths[activity] ?? paths.connecting;
    if (this.dotEl.dataset.activity !== activity) {
      this.dotEl.replaceChildren(svg);
      this.dotEl.dataset.activity = activity;
    }
    // A short text state makes uploads and tool execution distinguishable at a glance.
    const nextLabel = inlineActivityLabel(activity, state.enabledCount);
    if (this.labelEl.textContent !== nextLabel) this.labelEl.textContent = nextLabel;
    if (this.drawerBtn) {
      const meaning: Record<string, string> = {
        uploading: 'Uploading local file into this conversation',
        executing: `${this.activeCallCount} local tool call(s) executing`,
        delivering: 'Inserting local tool results into this conversation',
        connected: `Connected · ${state.enabledCount} of ${state.totalCount} tools enabled`,
        connecting: 'Connecting to the local daemon',
        disconnected: 'Disconnected from the local daemon',
        error: 'Local daemon connection error',
      };
      const text = `${meaning[activity] ?? 'Anima Bridge'} · Open Anima Bridge`;
      this.drawerBtn.title = text;
      this.drawerBtn.setAttribute('aria-label', text);
      this.drawerBtn.dataset.activity = activity;
    }
  }

  sync(state: InlineChipRenderState): void {
    this.latestState = state;
    const target = resolveInlineMountTarget(state.anchor);
    if (!state.enabled || !target || !target.isConnected) {
      this.unmount();
      return;
    }

    this.ensureDom();
    if (!this.host) return;
    this.host.setAttribute('data-theme', state.theme ?? 'light');

    if (this.host.parentElement !== target) {
      target.appendChild(this.host);
    }

    this.activeCallCount = state.activeCallCount ?? this.activeCallCount;
    this.deliveringResults = state.deliveringResults ?? this.deliveringResults;
    this.uploadingFile = state.uploadingFile ?? this.uploadingFile;
    this.renderActivity();
    if (this.authBadgeEl) {
      if (state.pendingAuthCount > 0) {
        this.authBadgeEl.style.display = 'inline-block';
        this.authBadgeEl.textContent = `${state.pendingAuthCount} Auth`;
      } else {
        this.authBadgeEl.style.display = 'none';
      }
    }
    // A remount (SPA rerender) must not drop an in-flight countdown badge.
    this.renderCountdown();
    if (this.drawerBtn) this.drawerBtn.disabled = false;
  }

  isMounted(): boolean {
    return Boolean(this.host?.isConnected);
  }

  unmount(): void {
    if (this.host?.parentElement) {
      this.host.parentElement.removeChild(this.host);
    }
  }
}
