import { ANIMA_THEME_CSS } from './designTokens.ts';

export const ANIMA_SHADOW_CSS = `
${ANIMA_THEME_CSS}

* {
  box-sizing: border-box;
}

.anima-fab {
  position: fixed;
  right: 18px;
  bottom: 22px;
  z-index: 2147483645;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid var(--anima-fab-border);
  background: var(--anima-fab-bg);
  backdrop-filter: blur(12px);
  color: var(--anima-text-strong);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: var(--anima-fab-shadow);
  transition: transform 0.15s ease, border-color 0.15s ease;
}

.anima-fab:hover {
  transform: translateY(-1px);
  border-color: #0ea5e9;
}

.anima-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #94a3b8;
  flex-shrink: 0;
}
.anima-dot.connected {
  background: #10b981;
  box-shadow: 0 0 7px rgba(16, 185, 129, 0.55);
}
.anima-dot.connecting {
  background: #a855f7;
}
.anima-dot.error {
  background: #f43f5e;
}

.anima-drawer {
  position:fixed;top:12px;right:12px;bottom:12px;width:408px;max-width:calc(100vw - 24px);z-index:2147483646;display:flex;flex-direction:column;background:var(--anima-bg);color:var(--anima-text);border:1px solid var(--anima-border-strong);border-radius:16px;box-shadow:var(--anima-drawer-shadow);overflow:hidden;font-size:13px;line-height:1.5;
}

.anima-header {
  display:flex;align-items:center;justify-content:space-between;gap:8px;padding:14px 16px;background:var(--anima-header-bg);border-bottom:1px solid var(--anima-border);
}

.anima-brand {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 700;
  font-size: 14px;
  letter-spacing: 0.01em;
  color: var(--anima-text-strong);
}

.anima-site-pill {
  font-size: 11px;
  font-weight: 500;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--anima-site-pill-bg);
  color: var(--anima-text-secondary);
}

.anima-header-version {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0;
  color: var(--anima-text-secondary);
  border: 1px solid var(--anima-border);
  border-radius: 6px;
  padding: 1px 5px;
  white-space: nowrap;
}

.anima-tabs {
  display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;padding:5px;margin:12px 14px 2px;background:var(--anima-surface);border:1px solid var(--anima-border);border-radius:12px;
}

.anima-tab {
  border:1px solid transparent;background:transparent;color:var(--anima-text-secondary);padding:9px 6px;border-radius:9px;font-size:12px;font-weight:600;cursor:pointer;transition:background 140ms ease,color 140ms ease,box-shadow 140ms ease;
}

.anima-tab.active {
  background:var(--anima-tab-active-bg);color:var(--anima-tab-active-text);border-color:var(--anima-border);box-shadow:0 1px 3px rgba(0,0,0,.07);
}

.anima-body {
  flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:12px;scrollbar-color:var(--anima-border-strong) transparent;scrollbar-width:thin;
}

.anima-toolbar {
  display: flex;
  gap: 6px;
  align-items: center;
}

/* Action labels remain reachable when the drawer is compressed to ~260px. */
.anima-activity-toolbar { flex-wrap: wrap; }
.anima-activity-toolbar .anima-btn { min-width: 0; max-width: 100%; }

.anima-input {
  width:100%;min-height:36px;padding:8px 11px;border-radius:10px;border:1px solid var(--anima-border-strong);background:var(--anima-input-bg);color:var(--anima-text-strong);font:inherit;font-size:12px;outline:none;transition:border-color 140ms ease,box-shadow 140ms ease;
}

.anima-input:focus {
  border-color:var(--anima-focus);box-shadow:0 0 0 2px color-mix(in srgb,var(--anima-focus) 18%,transparent);
}

.anima-btn {
  padding:8px 12px;min-height:33px;border-radius:10px;border:1px solid var(--anima-border);background:var(--anima-btn-bg);color:var(--anima-text-strong);font:inherit;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;transition:background 140ms ease,border-color 140ms ease;
}

.anima-btn:hover:not(:disabled) {
  background:var(--anima-btn-hover);border-color:var(--anima-border-strong);
}

.anima-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.anima-btn.primary {
  background:var(--anima-btn-primary);border-color:transparent;color:var(--anima-primary-contrast);
}

.anima-btn.primary:hover:not(:disabled) {
  background:var(--anima-btn-primary);filter:brightness(.92);
}

.anima-btn.danger {
  border-color: var(--anima-btn-danger-border);
  color: var(--anima-btn-danger-text);
}

.anima-card {
  border:1px solid var(--anima-border);background:var(--anima-card-bg);border-radius:12px;padding:12px;box-shadow:0 1px 2px rgba(0,0,0,.025);
}

.anima-card-grant {
  border-color: var(--anima-grant-border);
  background: var(--anima-grant-bg);
}

.anima-card-warn {
  border-color: var(--anima-warn-border);
  background: var(--anima-warn-bg);
}

.anima-card-error {
  border-color: var(--anima-error-border);
  background: var(--anima-error-bg);
  color: var(--anima-error-text);
}

.anima-card-auto {
  padding: 9px 10px;
  border-radius: 8px;
  background: var(--anima-auto-bg);
  border: 1px solid var(--anima-auto-border);
}

.anima-card-auto.active {
  background: var(--anima-auto-active-bg);
  border-color: var(--anima-auto-active-border);
}

.anima-subbox {
  padding:10px 12px;border-radius:10px;background:var(--anima-subbox-bg);border:1px solid var(--anima-border);
}

.anima-subbox.mismatch {
  border-color: var(--anima-warn-border);
}

.anima-hint-warn {
  padding: 8px;
  border-radius: 8px;
  background: var(--anima-warn-bg);
  border: 1px solid var(--anima-warn-border);
  font-size: 11px;
  color: var(--anima-warn-text);
}

.anima-strong {
  color: var(--anima-text-strong);
}

.anima-secondary {
  color: var(--anima-text-secondary);
}

.anima-muted {
  color: var(--anima-text-secondary);
}

.anima-warn-text {
  color: var(--anima-warn-text);
}

.anima-grant-title {
  color: var(--anima-grant-title);
}

.anima-auto-title {
  color: var(--anima-auto-title);
}

.anima-card-auto.active .anima-auto-title {
  color: var(--anima-auto-active-title);
}

.anima-row-divider {
  padding: 6px 0;
  border-top: 1px solid var(--anima-border);
}

.anima-group-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--anima-text-secondary);
  margin-bottom: 6px;
}

.anima-tool-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 0;
  border-top: 1px solid var(--anima-border);
}

.anima-tool-row:first-of-type {
  border-top: none;
}

.anima-tool-row > div { overflow-wrap: anywhere; }
.anima-tool-expand { appearance:none;min-width:0;max-width:100%;padding:0;margin:0;border:0;background:transparent;color:var(--anima-text-strong);font:inherit;font-weight:600;text-align:left;overflow-wrap:anywhere;cursor:pointer; }
.anima-tool-expand:focus-visible { outline:2px solid var(--anima-focus);outline-offset:3px;border-radius:2px; }

.anima-badge {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
}

.anima-badge.forged {
  background: var(--anima-badge-forged-bg);
  color: var(--anima-badge-forged-text);
}

.anima-badge.upstream {
  background: var(--anima-badge-upstream-bg);
  color: var(--anima-badge-upstream-text);
}

.anima-badge.builtin {
  background: var(--anima-badge-builtin-bg);
  color: var(--anima-badge-builtin-text);
}

.anima-badge.danger {
  background: var(--anima-badge-danger-bg);
  color: var(--anima-badge-danger-text);
}

.anima-badge.warn {
  background: var(--anima-badge-warn-bg);
  color: var(--anima-badge-warn-text);
}

.anima-pre {
  margin: 6px 0 0;
  padding: 8px;
  border-radius: 6px;
  background: var(--anima-pre-bg);
  border: 1px solid var(--anima-pre-border);
  color: var(--anima-pre-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  max-height: 150px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.anima-toast {
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--anima-toast-bg);
  border: 1px solid var(--anima-toast-border);
  color: var(--anima-toast-text);
  font-size: 12px;
}

.anima-toast-floating {
  position: fixed;
  right: 18px;
  bottom: 68px;
  z-index: 2147483645;
  max-width: min(320px, calc(100vw - 36px));
  box-shadow: var(--anima-fab-shadow);
}

.anima-countdown {
  position: fixed;
  right: 18px;
  bottom: 68px;
  z-index: 2147483646;
  width: min(340px, calc(100vw - 36px));
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--anima-countdown-bg);
  border: 1px solid var(--anima-countdown-border);
  box-shadow: var(--anima-fab-shadow);
  font-size: 12px;
  color: var(--anima-countdown-text);
}

/* Inside the open drawer the banner flows with the body so the fixed drawer
   panel can never occlude it. */
.anima-countdown.inline {
  position: static;
  width: auto;
  margin-bottom: 10px;
  box-shadow: none;
}

.anima-countdown.high-risk {
  background: var(--anima-countdown-risk-bg);
  border-color: var(--anima-countdown-risk-border);
  color: var(--anima-countdown-risk-text);
}

.anima-countdown-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.anima-countdown-clock {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  font-size: 15px;
  color: var(--anima-countdown-clock);
  min-width: 44px;
}

.anima-countdown.high-risk .anima-countdown-clock {
  color: var(--anima-countdown-risk-clock);
}

.anima-countdown-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--anima-text-strong);
  font-weight: 600;
}

.anima-countdown-track {
  margin-top: 8px;
  height: 3px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.3);
  overflow: hidden;
}

.anima-countdown-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--anima-countdown-clock);
  transition: width 200ms linear;
}

.anima-countdown.high-risk .anima-countdown-fill {
  background: var(--anima-countdown-risk-clock);
}

.anima-countdown-detail {
  margin-top: 6px;
  font-size: 11px;
  opacity: 0.85;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.anima-countdown-paused {
  margin-top: 6px;
  font-size: 11px;
  color: var(--anima-text-secondary);
}

.anima-toggle {
  display:flex;align-items:center;justify-content:space-between;gap:14px;min-height:42px;padding:9px 1px;font-size:12px;line-height:1.5;color:var(--anima-text);
}

.anima-toggle input[type="checkbox"] { appearance:none;width:36px;height:22px;min-width:36px;border:0;border-radius:999px;background:var(--anima-switch-bg);cursor:pointer;position:relative;margin:0;transition:background 160ms ease; }
.anima-toggle input[type="checkbox"]::before { content:"";position:absolute;left:3px;top:3px;width:16px;height:16px;background:#fff;border-radius:50%;box-shadow:0 1px 3px rgba(0,0,0,.16);transition:transform 160ms ease; }
.anima-toggle input[type="checkbox"]:checked { background:var(--anima-switch-on); }
.anima-toggle input[type="checkbox"]:checked::before { transform:translateX(14px);background:var(--anima-primary-contrast); }
.anima-toggle input[type="checkbox"]:focus-visible,.anima-btn:focus-visible,.anima-tab:focus-visible,.anima-fab:focus-visible { outline:2px solid var(--anima-focus);outline-offset:2px; }
.anima-tab:hover:not(.active),.anima-toggle:hover { background:var(--anima-chip-hover); }
.anima-group-title { color:var(--anima-text-strong);font-weight:700;letter-spacing:0; }

/* Kimi-style information architecture, styled exclusively with Anima's existing
   ChatGPT-neutral semantic tokens. Section labels sit outside compact row cards. */
.anima-settings-layout { display:flex;flex-direction:column;gap:19px;min-width:0;width:100%;padding-bottom:14px; }
.anima-settings-section { display:flex;flex-direction:column;gap:9px;min-width:0;max-width:100%;padding:0;border:0;background:transparent; }
.anima-settings-heading { margin:0 2px 1px;color:var(--anima-text-secondary);font-size:12px;font-weight:600;line-height:1.45; }
.anima-settings-panel { min-width:0;max-width:100%;padding:0 13px;display:flex;flex-direction:column;border:1px solid var(--anima-border);background:var(--anima-card-bg);border-radius:13px;overflow:hidden; }
.anima-settings-panel > * { min-width:0;max-width:100%; }
.anima-settings-panel > * + * { border-top:1px solid var(--anima-border); }
.anima-settings-line { display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:52px;padding:9px 2px;font-size:12px;color:var(--anima-text); }
.anima-settings-label { display:flex;align-items:center;gap:10px;min-width:0;font-weight:500; }
.anima-settings-label svg { flex:none;color:var(--anima-text-secondary); }
.anima-settings-label span { overflow-wrap:anywhere; }
.anima-settings-select { flex:0 1 48%;min-width:0;max-width:56%;min-height:34px;padding:6px 2px;color:var(--anima-text-secondary);border:0;background:transparent;font:inherit;font-size:12px;text-align:right;cursor:pointer; }
.anima-settings-select:focus-visible { outline:2px solid var(--anima-focus);outline-offset:1px;border-radius:4px; }
.anima-settings-panel > label.anima-toggle { min-height:49px;padding:11px 2px;gap:10px; }
.anima-settings-panel > label.anima-toggle > span:first-child { min-width:0;overflow-wrap:anywhere; }
.anima-settings-panel > label.anima-toggle + label.anima-toggle { margin-top:0; }
.anima-settings-panel > label:not(.anima-toggle):not(.anima-settings-line) { display:block;padding:12px 2px;color:var(--anima-text-secondary);font-weight:500;line-height:1.55;overflow-wrap:anywhere; }
.anima-settings-panel > .anima-hint-warn { margin:8px 0; }
.anima-settings-panel .anima-subbox { border-radius:10px; }
.anima-settings-connection-summary { padding:13px 2px; }
.anima-settings-connection-main { display:flex;align-items:center;gap:9px;min-width:0;font-size:12px;font-weight:600; }
.anima-settings-connection-name { min-width:0;flex:1; }
.anima-settings-connection-status { flex:none;font-size:11px;font-weight:500;text-transform:capitalize; }
.anima-connection-dot { flex:none;display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--anima-text-muted); }
.anima-connection-dot.connected { background:#10b981; }
.anima-connection-dot.connecting { background:var(--anima-focus); }
.anima-connection-dot.error { background:var(--anima-error-text); }
.anima-settings-details { min-width:0; }
.anima-settings-details > summary { min-height:48px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 2px;list-style:none;cursor:pointer;font-size:12px;font-weight:500;color:var(--anima-text); }
.anima-settings-details > summary::-webkit-details-marker { display:none; }
.anima-settings-details > summary > span { font-size:22px;line-height:1;color:var(--anima-text-secondary);transform:rotate(0deg);transition:transform 150ms ease; }
.anima-settings-details[open] > summary > span { transform:rotate(90deg); }
.anima-settings-details > summary:focus-visible { outline:2px solid var(--anima-focus);outline-offset:-2px;border-radius:4px; }
.anima-settings-detail-body { display:flex;flex-direction:column;gap:13px;min-width:0;padding:12px 1px 15px;border-top:1px solid var(--anima-border); }
.anima-settings-detail-body > label { min-width:0;display:block;color:var(--anima-text-secondary);font-size:12px; }
.anima-settings-actions { display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;padding-top:11px;border-top:1px solid var(--anima-border); }
.anima-settings-actions .anima-btn { min-width:0;flex-shrink:1; }
.anima-settings-full-auto { align-items:flex-start; }
.anima-settings-full-auto input[type="checkbox"] { margin-top:2px; }
.anima-settings-full-auto-copy { display:flex;flex-direction:column;gap:4px;min-width:0; }
.anima-settings-full-auto-copy strong { font-size:12px;line-height:1.4;font-weight:700;color:var(--anima-text-strong); }
.anima-settings-full-auto-copy small { font-size:11px;line-height:1.55;font-weight:400;color:var(--anima-text-secondary); }
.anima-insert-tools-action { align-self:stretch;min-height:36px;margin:12px 0; }
.anima-close-button { width:34px;min-width:34px;height:34px;min-height:34px;padding:0;display:grid;place-items:center;flex:none; }
.anima-brand { min-width:0; }
.anima-site-pill { overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:135px; }
.anima-settings-section select.anima-input { cursor:pointer; }

/* Low-noise activity timeline. Result payloads remain available on expansion. */
.anima-activity-list { overflow:hidden;border-radius:12px;border:1px solid var(--anima-border);background:var(--anima-card-bg); }
.anima-activity-entry + .anima-activity-entry { border-top:1px solid var(--anima-border); }
.anima-activity-summary { display:flex;align-items:center;gap:9px;min-height:43px;padding:9px 11px;list-style:none;cursor:pointer;color:var(--anima-text); }
.anima-activity-summary::-webkit-details-marker { display:none; }
.anima-activity-summary:hover { background:var(--anima-chip-hover); }
.anima-activity-summary:focus-visible { outline:2px solid var(--anima-focus);outline-offset:-2px; }
.anima-activity-indicator { width:8px;height:8px;flex:none;border-radius:50%;background:#10b981; }
.anima-activity-entry[data-status="error"] .anima-activity-indicator,.anima-activity-entry[data-status="failed"] .anima-activity-indicator { background:#ef4444; }
.anima-activity-entry[data-status="running"] .anima-activity-indicator { background:#3b82f6; }
.anima-activity-name { font-size:12px;font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
.anima-activity-meta { flex:none;font-size:11px;font-variant-numeric:tabular-nums;color:var(--anima-text-secondary);white-space:nowrap; }
.anima-activity-chevron { flex:none;color:var(--anima-text-secondary);transition:transform 140ms ease; }
.anima-activity-entry[open] .anima-activity-chevron { transform:rotate(90deg); }
.anima-activity-result { margin:0 10px 10px;max-height:260px; }

.anima-activity-arguments { margin:6px 0; }
.anima-activity-arguments summary { cursor:pointer;color:var(--anima-text-secondary);font-size:11px; }
.anima-activity-arguments .anima-pre { max-height:220px; }

@media (prefers-reduced-motion: reduce) { *,*::before,*::after { animation-duration:0.01ms !important;animation-iteration-count:1 !important;transition-duration:0.01ms !important;scroll-behavior:auto !important; } }

/* Shared inset rows: hover backgrounds are rounded and never clipped by card edges. */
.anima-settings-panel,.anima-list-panel { display:flex;flex-direction:column;gap:2px;min-width:0;max-width:100%;padding:5px;border-radius:13px;overflow:hidden;background:var(--anima-card-bg);border:1px solid var(--anima-border); }
.anima-settings-panel > * + * { border-top:0; }
.anima-settings-panel > label.anima-toggle,.anima-settings-panel > label:not(.anima-toggle):not(.anima-settings-line),.anima-settings-line,.anima-settings-details > summary,.anima-settings-connection-summary { border-radius:8px;padding-left:9px;padding-right:9px; }
.anima-settings-details > summary:hover { background:var(--anima-chip-hover); }
.anima-settings-detail-body { padding:9px; }
.anima-settings-panel > .anima-hint-warn { margin:4px; }
.anima-settings-panel > .anima-settings-actions { padding:8px 4px 4px; }
.anima-settings-panel > .anima-insert-tools-action { margin:5px 4px; }
.anima-select-trigger { display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-width:0;background:transparent;border:0;color:var(--anima-text);font:inherit;font-size:12px;text-align:left;cursor:pointer; }
.anima-select-trigger:hover,.anima-select-trigger[aria-expanded="true"] { background:var(--anima-chip-hover); }
.anima-select-trigger:focus-visible { outline:2px solid var(--anima-focus);outline-offset:-2px; }
.anima-select-value { display:flex;align-items:center;gap:5px;min-width:0;max-width:none;flex:0 1 auto;font-size:12px;color:var(--anima-text-secondary); }
.anima-select-value > span { min-width:0;text-align:right;overflow-wrap:break-word;word-break:normal; }
.anima-select-value svg { flex:none; }
.anima-select-menu { position:fixed;z-index:2147483647;overflow:auto;overscroll-behavior:contain;padding:5px;border-radius:12px;background:var(--anima-card-bg);border:1px solid var(--anima-border-strong);box-shadow:var(--anima-fab-shadow);color:var(--anima-text);font-size:12px;outline:none;scrollbar-width:thin; }
.anima-select-option { min-height:36px;padding:8px 10px;border-radius:7px;display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer;overflow-wrap:anywhere; }
.anima-select-option.focused,.anima-select-option:hover { background:var(--anima-chip-hover); }
.anima-select-option[aria-selected="true"] { font-weight:600;color:var(--anima-text-strong); }
.anima-select-option svg { flex:none; }
.anima-list-heading { display:flex;align-items:center;justify-content:space-between;gap:8px; }
.anima-tools-summary { flex-wrap:wrap; }
.anima-tool-row { display:block;min-width:0;margin:0;padding:0;border:0;border-radius:8px; }
.anima-tool-header { display:flex;align-items:center;gap:8px;padding:0 9px 0 3px;border-radius:8px;min-height:51px; }
.anima-tool-header:hover { background:var(--anima-chip-hover); }
.anima-tool-expand { display:flex;align-items:center;gap:7px;flex:1;min-width:0;padding:8px 4px;line-height:1.4; }
.anima-tool-chevron { flex:none;color:var(--anima-text-secondary); }
.anima-tool-row.expanded .anima-tool-chevron { transform:rotate(90deg); }
.anima-tool-copy { display:flex;flex-direction:column;gap:3px;min-width:0;flex:1; }
.anima-tool-title { display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:12px;font-weight:600;overflow-wrap:anywhere; }
.anima-tool-description { min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:11px;font-weight:400;color:var(--anima-text-secondary); }
.anima-tool-row.expanded .anima-tool-description { white-space:normal;overflow-wrap:anywhere; }
.anima-tool-switch { flex:none;min-height:0;padding:4px 0;border-radius:6px; }
.anima-tool-switch:hover { background:transparent; }
.anima-tool-details { padding:0 9px 9px;min-width:0; }
.anima-tool-details .anima-pre { max-height:240px;margin:4px 0 8px; }
.anima-activity-entry { min-width:0;border-radius:8px; }
.anima-activity-entry + .anima-activity-entry { border-top:0; }
.anima-activity-summary { min-height:46px;padding:10px 9px;border-radius:8px; }
.anima-activity-arguments summary { padding:6px;border-radius:7px; }
.anima-activity-arguments summary:hover { background:var(--anima-chip-hover); }
.anima-empty-state { padding:15px; }

/* The extension's standalone settings document shares the drawer's components, not its fixed positioning. */
.anima-drawer.anima-standalone { position:relative;top:auto;bottom:auto;right:auto;width:min(620px,calc(100vw - 24px));max-width:none;margin:20px auto;height:auto;min-height:0;max-height:none;overflow:visible;box-shadow:none; }
.anima-standalone .anima-body { overflow:visible; }
.anima-standalone .anima-header { border-radius:15px 15px 0 0; }
`;
