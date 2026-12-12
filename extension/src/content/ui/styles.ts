export const ANIMA_SHADOW_CSS = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
  color: #e2e8f0;
}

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
  gap: 8px;
  padding: 9px 14px;
  border-radius: 999px;
  border: 1px solid rgba(6, 182, 212, 0.45);
  background: linear-gradient(135deg, #0b1120 0%, #131c31 100%);
  color: #f8fafc;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45), 0 0 18px rgba(6, 182, 212, 0.22);
  transition: transform 0.15s ease, border-color 0.15s ease;
}

.anima-fab:hover {
  transform: translateY(-1px);
  border-color: #22d3ee;
}

.anima-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #64748b;
}
.anima-dot.connected {
  background: #22d3ee;
  box-shadow: 0 0 8px #22d3ee;
}
.anima-dot.connecting {
  background: #a855f7;
}
.anima-dot.error {
  background: #f43f5e;
}

.anima-drawer {
  position: fixed;
  top: 12px;
  right: 12px;
  bottom: 12px;
  width: 390px;
  max-width: calc(100vw - 24px);
  z-index: 2147483646;
  display: flex;
  flex-direction: column;
  background: #0b1120;
  border: 1px solid rgba(148, 163, 184, 0.22);
  border-radius: 14px;
  box-shadow: 0 22px 54px rgba(0, 0, 0, 0.65);
  overflow: hidden;
  font-size: 13px;
  line-height: 1.45;
}

.anima-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  background: linear-gradient(90deg, rgba(6, 182, 212, 0.12), rgba(139, 92, 246, 0.12));
  border-bottom: 1px solid rgba(148, 163, 184, 0.16);
}

.anima-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  font-size: 14px;
  letter-spacing: 0.02em;
  color: #f8fafc;
}

.anima-site-pill {
  font-size: 11px;
  font-weight: 500;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.14);
  color: #cbd5e1;
}

.anima-version-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  font-size: 11px;
  color: #94a3b8;
  background: #0f172a;
  border-bottom: 1px solid rgba(148, 163, 184, 0.12);
}

.anima-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 8px 10px;
  background: #0f172a;
  border-bottom: 1px solid rgba(148, 163, 184, 0.12);
}

.anima-tab {
  border: none;
  background: transparent;
  color: #94a3b8;
  padding: 6px 8px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.anima-tab.active {
  background: rgba(6, 182, 212, 0.16);
  color: #22d3ee;
}

.anima-body {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.anima-toolbar {
  display: flex;
  gap: 6px;
  align-items: center;
}

.anima-input {
  width: 100%;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: #0f172a;
  color: #f1f5f9;
  font-size: 12px;
  outline: none;
}

.anima-input:focus {
  border-color: #22d3ee;
}

.anima-btn {
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: #1e293b;
  color: #f1f5f9;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.anima-btn:hover:not(:disabled) {
  border-color: #22d3ee;
}

.anima-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.anima-btn.primary {
  background: linear-gradient(135deg, #0891b2 0%, #7c3aed 100%);
  border-color: transparent;
  color: #ffffff;
}

.anima-btn.danger {
  border-color: rgba(244, 63, 94, 0.4);
  color: #fda4af;
}

.anima-card {
  border: 1px solid rgba(148, 163, 184, 0.16);
  background: #0f172a;
  border-radius: 10px;
  padding: 9px 10px;
}

.anima-group-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #94a3b8;
  margin-bottom: 6px;
}

.anima-tool-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 0;
  border-top: 1px solid rgba(148, 163, 184, 0.1);
}

.anima-tool-row:first-of-type {
  border-top: none;
}

.anima-badge {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
}

.anima-badge.forged {
  background: rgba(139, 92, 246, 0.22);
  color: #c4b5fd;
}

.anima-badge.upstream {
  background: rgba(6, 182, 212, 0.2);
  color: #67e8f9;
}

.anima-badge.builtin {
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}

.anima-pre {
  margin: 6px 0 0;
  padding: 8px;
  border-radius: 6px;
  background: #020617;
  color: #cbd5e1;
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
  background: rgba(139, 92, 246, 0.18);
  border: 1px solid rgba(167, 139, 250, 0.4);
  color: #ede9fe;
  font-size: 12px;
}

.anima-toast-floating {
  position: fixed;
  right: 18px;
  bottom: 68px;
  z-index: 2147483645;
  max-width: min(320px, calc(100vw - 36px));
  background: #211938;
}

.anima-countdown {
  position: fixed;
  right: 18px;
  bottom: 68px;
  z-index: 2147483646;
  width: min(340px, calc(100vw - 36px));
  padding: 10px 12px;
  border-radius: 10px;
  background: #221a0b;
  border: 1px solid rgba(251, 191, 36, 0.55);
  box-shadow: 0 10px 28px rgba(2, 6, 23, 0.5);
  font-size: 12px;
  color: #fde68a;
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
  background: #2a1118;
  border-color: rgba(244, 63, 94, 0.6);
  color: #fecdd3;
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
  color: #fbbf24;
  min-width: 44px;
}

.anima-countdown.high-risk .anima-countdown-clock {
  color: #fb7185;
}

.anima-countdown-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #f8fafc;
  font-weight: 600;
}

.anima-countdown-track {
  margin-top: 8px;
  height: 3px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.25);
  overflow: hidden;
}

.anima-countdown-fill {
  height: 100%;
  border-radius: 999px;
  background: #fbbf24;
  transition: width 200ms linear;
}

.anima-countdown.high-risk .anima-countdown-fill {
  background: #fb7185;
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
  color: #cbd5e1;
}

.anima-footer {
  padding: 10px 12px;
  background: #0f172a;
  border-top: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  gap: 8px;
}

.anima-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 5px 0;
  font-size: 12px;
}
`;
