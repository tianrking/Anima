import type { ConnectionStatus } from '../../shared/types.ts';

export interface InlineChipRenderState {
  enabled: boolean;
  anchor: Element | null;
  status: ConnectionStatus;
  enabledCount: number;
  totalCount: number;
  pendingAuthCount: number;
  onInsertTools: () => void;
  onOpenSidebar: () => void;
}

const HOST_ID = 'anima-inline-chip-host';

/**
 * Isolated Shadow DOM chip mounted inside the web AI composer toolbar (`getInlineAnchor`).
 * Never leaks CSS into host pages and cleans up / re-mounts seamlessly across SPA rerenders.
 */
export class InlineChipController {
  private host: HTMLDivElement | null = null;
  private root: ShadowRoot | null = null;
  private insertBtn: HTMLButtonElement | null = null;
  private drawerBtn: HTMLButtonElement | null = null;
  private dotEl: HTMLSpanElement | null = null;
  private labelEl: HTMLSpanElement | null = null;
  private authBadgeEl: HTMLSpanElement | null = null;
  private countdownEl: HTMLSpanElement | null = null;
  private latestState: InlineChipRenderState | null = null;
  private countdownSeconds: number | null = null;

  private ensureDom(): void {
    if (this.host && this.root) return;
    const host = document.createElement('div');
    host.id = HOST_ID;
    host.setAttribute('data-anima-ui', 'true');
    host.style.cssText = 'display:inline-flex;align-items:center;margin:0 4px;vertical-align:middle;';

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        .chip-wrap {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          padding: 2px 4px;
          border-radius: 999px;
          background: rgba(15, 23, 42, 0.9);
          border: 1px solid rgba(56, 189, 248, 0.35);
          box-shadow: 0 2px 8px rgba(2, 6, 23, 0.25);
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 11px;
          line-height: 1;
          color: #e2e8f0;
          user-select: none;
        }
        button {
          appearance: none;
          border: none;
          background: transparent;
          color: inherit;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 4px 6px;
          border-radius: 999px;
          font: inherit;
          font-weight: 600;
          transition: background 120ms ease;
        }
        button:hover {
          background: rgba(56, 189, 248, 0.16);
        }
        .dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #64748b;
          flex-shrink: 0;
        }
        .dot.connected { background: #10b981; box-shadow: 0 0 6px #10b981; }
        .dot.connecting { background: #f59e0b; }
        .dot.error { background: #ef4444; }
        .auth {
          background: rgba(167, 139, 250, 0.25);
          color: #e9d5ff;
          border: 1px solid rgba(167, 139, 250, 0.55);
          padding: 2px 6px;
          border-radius: 999px;
          font-size: 10px;
          font-weight: 700;
        }
        .countdown {
          background: rgba(251, 191, 36, 0.22);
          color: #fde68a;
          border: 1px solid rgba(251, 191, 36, 0.6);
          padding: 2px 6px;
          border-radius: 999px;
          font-size: 10px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
          cursor: pointer;
        }
        .countdown:hover {
          background: rgba(251, 191, 36, 0.38);
        }
      </style>
      <div class="chip-wrap">
        <button type="button" class="insert-btn" title="Insert Anima MCP Tools into Composer">
          <span class="dot"></span>
          <span class="label">MCP</span>
        </button>
        <button type="button" class="drawer-btn" title="Open Anima Bridge Sidebar">
          <span>⚙</span>
          <span class="auth" style="display:none"></span>
          <span class="countdown" style="display:none"></span>
        </button>
      </div>
    `;

    const insertBtn = shadow.querySelector<HTMLButtonElement>('.insert-btn')!;
    const drawerBtn = shadow.querySelector<HTMLButtonElement>('.drawer-btn')!;

    insertBtn.addEventListener('click', evt => {
      evt.preventDefault();
      evt.stopPropagation();
      this.latestState?.onInsertTools();
    });
    drawerBtn.addEventListener('click', evt => {
      evt.preventDefault();
      evt.stopPropagation();
      this.latestState?.onOpenSidebar();
    });

    this.host = host;
    this.root = shadow;
    this.insertBtn = insertBtn;
    this.drawerBtn = drawerBtn;
    this.dotEl = shadow.querySelector('.dot');
    this.labelEl = shadow.querySelector('.label');
    this.authBadgeEl = shadow.querySelector('.auth');
    this.countdownEl = shadow.querySelector('.countdown');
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
    this.countdownEl.textContent = `⏱ ${this.countdownSeconds.toFixed(1)}s`;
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

  sync(state: InlineChipRenderState): void {
    this.latestState = state;
    if (!state.enabled || !state.anchor || !state.anchor.isConnected) {
      this.unmount();
      return;
    }

    this.ensureDom();
    if (!this.host) return;

    if (this.host.parentElement !== state.anchor) {
      state.anchor.appendChild(this.host);
    }

    if (this.dotEl) {
      this.dotEl.className = `dot ${state.status}`;
    }
    if (this.labelEl) {
      this.labelEl.textContent = `MCP ${state.enabledCount}/${state.totalCount}`;
    }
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
    if (this.insertBtn && this.drawerBtn) {
      this.insertBtn.disabled = false;
      this.drawerBtn.disabled = false;
    }
  }

  unmount(): void {
    if (this.host?.parentElement) {
      this.host.parentElement.removeChild(this.host);
    }
  }
}
