/* Site-independent Anima semantic theme, inspired by ChatGPT neutrals. */
function themeCss(root: string, darkRoot: string, reset: string): string {
  return `
${root} {
  ${reset}
  color-scheme: light;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;

  /* Light (soft & airy default) */
  --anima-bg: #ffffff;
  --anima-surface: #f7f7f8;
  --anima-card-bg: #ffffff;
  --anima-subbox-bg: #f9f9f9;
  --anima-border: rgba(13,13,13,.10);
  --anima-border-strong: rgba(13,13,13,.18);
  --anima-text: #212121;
  --anima-text-strong: #0d0d0d;
  --anima-text-secondary: #595959;
  --anima-text-muted: #777777;
  --anima-input-bg: #ffffff;
  --anima-btn-bg: #f3f3f3;
  --anima-btn-hover: #e9e9e9;
  --anima-btn-primary: #171717;
  --anima-pre-bg: #f7f7f8;
  --anima-pre-text: #333333;
  --anima-pre-border: rgba(13,13,13,.10);
  --anima-header-bg: #ffffff;
  --anima-fab-bg: #ffffff;
  --anima-fab-border: rgba(13,13,13,.12);
  --anima-fab-shadow: 0 4px 20px rgba(0,0,0,.10);
  --anima-drawer-shadow: 0 14px 56px rgba(0,0,0,.16);
  --anima-site-pill-bg: #f1f1f1;
  --anima-tab-active-bg: #ffffff;
  --anima-tab-active-text: #171717;

  --anima-badge-forged-bg: rgba(139, 92, 246, 0.12);
  --anima-badge-forged-text: #6d28d9;
  --anima-badge-upstream-bg: rgba(6, 182, 212, 0.12);
  --anima-badge-upstream-text: #0e7490;
  --anima-badge-builtin-bg: #f1f1f1;
  --anima-badge-builtin-text: #595959;
  --anima-badge-danger-bg: rgba(244, 63, 94, 0.12);
  --anima-badge-danger-text: #be123c;
  --anima-badge-warn-bg: rgba(245, 158, 11, 0.16);
  --anima-badge-warn-text: #b45309;

  --anima-toast-bg: #f5f3ff;
  --anima-toast-border: rgba(139, 92, 246, 0.32);
  --anima-toast-text: #4c1d95;

  --anima-countdown-bg: #fffbeb;
  --anima-countdown-border: rgba(245, 158, 11, 0.45);
  --anima-countdown-text: #92400e;
  --anima-countdown-clock: #d97706;
  --anima-countdown-risk-bg: #fff1f2;
  --anima-countdown-risk-border: rgba(244, 63, 94, 0.45);
  --anima-countdown-risk-text: #9f1239;
  --anima-countdown-risk-clock: #e11d48;

  --anima-grant-bg: linear-gradient(180deg, rgba(139, 92, 246, 0.08), rgba(255, 255, 255, 0.98));
  --anima-grant-border: rgba(139, 92, 246, 0.35);
  --anima-grant-title: #6d28d9;

  --anima-warn-bg: rgba(245, 158, 11, 0.09);
  --anima-warn-border: rgba(245, 158, 11, 0.38);
  --anima-warn-text: #92400e;

  --anima-error-bg: rgba(244, 63, 94, 0.08);
  --anima-error-border: rgba(244, 63, 94, 0.35);
  --anima-error-text: #be123c;

  --anima-auto-bg: rgba(139, 92, 246, 0.07);
  --anima-auto-border: rgba(139, 92, 246, 0.25);
  --anima-auto-title: #6d28d9;
  --anima-auto-active-bg: rgba(14, 165, 233, 0.08);
  --anima-auto-active-border: rgba(14, 165, 233, 0.36);
  --anima-auto-active-title: #0369a1;

  --anima-btn-danger-border: rgba(244, 63, 94, 0.35);
  --anima-btn-danger-text: #e11d48;

  color: var(--anima-text);

  --anima-focus: #0285ff;
  --anima-primary-contrast: #ffffff;
  --anima-chip-bg: #ffffff;
  --anima-chip-border: rgba(13,13,13,.14);
  --anima-chip-hover: #f3f3f3;
  --anima-chip-shadow: 0 1px 3px rgba(0,0,0,.055);
  --anima-switch-bg: #d1d1d1;
  --anima-switch-on: #171717;
}


${darkRoot} {
  color-scheme: dark;
  --anima-bg: #212121;
  --anima-surface: #171717;
  --anima-card-bg: #2b2b2b;
  --anima-subbox-bg: #292929;
  --anima-border: rgba(255,255,255,.10);
  --anima-border-strong: rgba(255,255,255,.20);
  --anima-text: #ededed;
  --anima-text-strong: #f5f5f5;
  --anima-text-secondary: #cdcdcd;
  --anima-text-muted: #a5a5a5;
  --anima-input-bg: #303030;
  --anima-btn-bg: #303030;
  --anima-btn-hover: #383838;
  --anima-btn-primary: #ededed;
  --anima-pre-bg: #171717;
  --anima-pre-text: #dedede;
  --anima-pre-border: rgba(255,255,255,.10);
  --anima-header-bg: #212121;
  --anima-fab-bg: #303030;
  --anima-fab-border: rgba(255,255,255,.16);
  --anima-fab-shadow: 0 6px 28px rgba(0,0,0,.28);
  --anima-drawer-shadow: 0 16px 60px rgba(0,0,0,.52);
  --anima-site-pill-bg: #303030;
  --anima-tab-active-bg: #303030;
  --anima-tab-active-text: #ededed;

  --anima-badge-forged-bg: rgba(139, 92, 246, 0.22);
  --anima-badge-forged-text: #c4b5fd;
  --anima-badge-upstream-bg: rgba(6, 182, 212, 0.2);
  --anima-badge-upstream-text: #67e8f9;
  --anima-badge-builtin-bg: #383838;
  --anima-badge-builtin-text: #cdcdcd;
  --anima-badge-danger-bg: rgba(244, 63, 94, 0.2);
  --anima-badge-danger-text: #fda4af;
  --anima-badge-warn-bg: rgba(251, 191, 36, 0.2);
  --anima-badge-warn-text: #fde68a;

  --anima-toast-bg: #211938;
  --anima-toast-border: rgba(167, 139, 250, 0.4);
  --anima-toast-text: #ede9fe;

  --anima-countdown-bg: #221a0b;
  --anima-countdown-border: rgba(251, 191, 36, 0.55);
  --anima-countdown-text: #fde68a;
  --anima-countdown-clock: #fbbf24;
  --anima-countdown-risk-bg: #2a1118;
  --anima-countdown-risk-border: rgba(244, 63, 94, 0.6);
  --anima-countdown-risk-text: #fecdd3;
  --anima-countdown-risk-clock: #fb7185;

  --anima-grant-bg: linear-gradient(180deg, rgba(124, 58, 237, 0.14), rgba(15, 23, 42, 0.95));
  --anima-grant-border: rgba(167, 139, 250, 0.65);
  --anima-grant-title: #ddd6fe;

  --anima-warn-bg: rgba(251, 191, 36, 0.1);
  --anima-warn-border: rgba(251, 191, 36, 0.45);
  --anima-warn-text: #fde68a;

  --anima-error-bg: rgba(244, 63, 94, 0.1);
  --anima-error-border: rgba(244, 63, 94, 0.45);
  --anima-error-text: #fda4af;

  --anima-auto-bg: rgba(124, 58, 237, 0.1);
  --anima-auto-border: rgba(167, 139, 250, 0.35);
  --anima-auto-title: #ddd6fe;
  --anima-auto-active-bg: rgba(6, 182, 212, 0.12);
  --anima-auto-active-border: rgba(34, 211, 238, 0.45);
  --anima-auto-active-title: #67e8f9;

  --anima-btn-danger-border: rgba(244, 63, 94, 0.4);
  --anima-btn-danger-text: #fda4af;

  color: var(--anima-text);

  --anima-focus: #339cff;
  --anima-primary-contrast: #171717;
  --anima-chip-bg: #303030;
  --anima-chip-border: rgba(255,255,255,.16);
  --anima-chip-hover: #404040;
  --anima-chip-shadow: 0 1px 4px rgba(0,0,0,.22);
  --anima-switch-bg: #555555;
  --anima-switch-on: #ededed;
}

`;
}

/** Shared tokens with valid selectors for each rendering context. */
export const ANIMA_THEME_CSS = themeCss(':host', ':host([data-theme="dark"])', 'all: initial;');
export const ANIMA_DOCUMENT_THEME_CSS = themeCss(':root', ':root[data-theme="dark"]', '');
