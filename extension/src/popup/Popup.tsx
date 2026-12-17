import type React from 'react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DEFAULT_BRIDGE_SETTINGS, type BridgeSettings, type DaemonSnapshot, type RuntimeBroadcast } from '../shared/types.ts';
import { createTranslator, effectiveLocale } from '../shared/i18n.ts';
import { migrateBridgeSettings, resolveEffectiveTheme } from '../shared/settings.ts';
import { bridgeVersion, isVersionMismatch } from '../shared/version.ts';
import { ANIMA_DOCUMENT_THEME_CSS } from '../content/ui/designTokens.ts';

// Set a system-aware initial theme before React renders, then apply the stored preference.
document.documentElement.dataset.theme = resolveEffectiveTheme('auto', window.matchMedia('(prefers-color-scheme: dark)').matches);
const style = document.createElement('style');
style.textContent = ANIMA_DOCUMENT_THEME_CSS + `
  *,*::before,*::after { box-sizing:border-box; }
  html,body { margin:0;width:320px;background:var(--anima-bg);color:var(--anima-text);font-size:13px; }
  .popup { padding:14px;display:flex;flex-direction:column;gap:14px; }
  .popup-header,.popup-brand { display:flex;align-items:center;gap:8px;min-width:0; }
  .popup-header { justify-content:space-between; }
  .popup-brand { color:var(--anima-text-strong);font-size:14px; }
  .popup-version,.popup-muted { color:var(--anima-text-secondary);font-size:11px; }
  .popup-card { border:1px solid var(--anima-border);border-radius:13px;background:var(--anima-card-bg);padding:5px; }
  .popup-row { min-height:42px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px;border-radius:8px; }
  .popup-row + .popup-row { border-top:1px solid var(--anima-border); }
  .popup-clickable { cursor:pointer; }
  .popup-clickable:hover { background:var(--anima-chip-hover); }
  .popup-endpoint { flex:1;min-width:0;overflow-wrap:anywhere;font-size:11px;color:var(--anima-text-secondary); }
  .popup-dot { display:inline-block;width:8px;height:8px;border-radius:50%;flex:none;background:var(--anima-text-muted); }
  .popup-dot.connected { background:#10b981; }
  .popup-dot.connecting { background:var(--anima-focus); }
  .popup-dot.error { background:var(--anima-error-text); }
  .popup-status { display:flex;align-items:center;gap:6px;font-size:11px;text-transform:capitalize; }
  .popup-switch { appearance:none;flex:none;width:36px;height:22px;border:0;border-radius:999px;background:var(--anima-switch-bg);position:relative;margin:0;cursor:pointer; }
  .popup-switch::before { content:'';position:absolute;left:3px;top:3px;width:16px;height:16px;background:#fff;border-radius:50%;box-shadow:0 1px 3px rgba(0,0,0,.16);transition:transform 150ms; }
  .popup-switch:checked { background:var(--anima-switch-on); }
  .popup-switch:checked::before { transform:translateX(14px);background:var(--anima-primary-contrast); }
  .popup-button { display:flex;align-items:center;gap:9px;width:100%;color:var(--anima-text);background:transparent;border:0;text-align:left;font:inherit; }
  .popup-button span { flex:1; }
  .popup-button svg { flex:none;color:var(--anima-text-secondary); }
  .popup-button:disabled,.popup-switch:disabled { opacity:.55;cursor:default; }
  .popup-button:focus-visible,.popup-switch:focus-visible { outline:2px solid var(--anima-focus);outline-offset:2px; }
  .popup-error { color:var(--anima-error-text);font-size:12px;overflow-wrap:anywhere; }
  .popup-error-inline { padding:2px 9px 6px;font-size:10px;letter-spacing:-.1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis; }
  .popup-warning { color:var(--anima-warn-text);font-size:11px; }
  @media(prefers-reduced-motion:reduce) { .popup-switch::before { transition:none; } }
`;
document.head.append(style);

const Popup: React.FC = () => {
  const [snapshot,setSnapshot] = useState<DaemonSnapshot>({ status:'disconnected',serverUrl:DEFAULT_BRIDGE_SETTINGS.serverUrl,transport:DEFAULT_BRIDGE_SETTINGS.transport,tools:[],counts:{total:0,builtin:0,forged:0,upstream:0},hotLoadedNames:[],pendingGrants:[] });
  const [settings,setSettings] = useState<BridgeSettings>(DEFAULT_BRIDGE_SETTINGS);
  const [loaded,setLoaded] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState<'open'|'save'|null>(null);
  const [prefersDark,setPrefersDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    let active = true;
    let settingsUpdated = false;
    const listener = (msg:RuntimeBroadcast) => {
      if (!active) return;
      if (msg?.type === 'ANIMA_STATE_UPDATED') setSnapshot(msg.snapshot);
      else if (msg?.type === 'ANIMA_SETTINGS_UPDATED') { settingsUpdated = true;setSettings(migrateBridgeSettings(msg.settings));setLoaded(true); }
    };
    chrome.runtime.onMessage.addListener(listener);
    void chrome.runtime.sendMessage({type:'ANIMA_GET_STATE'}).then(res => {if(active && res?.ok && res.snapshot)setSnapshot(res.snapshot);}).catch(()=>{});
    void chrome.runtime.sendMessage({type:'ANIMA_GET_SETTINGS'}).then(res => {if(!res?.ok || !res.settings) throw new Error('Settings unavailable');if(active && !settingsUpdated){setSettings(migrateBridgeSettings(res.settings));setLoaded(true);}}).catch(()=>{if(active && !settingsUpdated)setError('save');});
    const mq=window.matchMedia('(prefers-color-scheme: dark)');
    const change=(e:MediaQueryListEvent)=>setPrefersDark(e.matches);
    mq.addEventListener('change',change);
    setPrefersDark(mq.matches);
    return ()=>{active=false;chrome.runtime.onMessage.removeListener(listener);mq.removeEventListener('change',change);};
  },[]);
  const theme=resolveEffectiveTheme(settings.theme,prefersDark);
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const t=createTranslator(effectiveLocale(settings.language,navigator.language));
  const version=bridgeVersion();
  const daemonVersion=snapshot.status==='connected'?snapshot.daemonVersion:undefined;
  const toggleChip=async(checked:boolean)=>{
    setBusy(true);setError(null);
    try {const res=await chrome.runtime.sendMessage({type:'ANIMA_SAVE_SETTINGS',settings:{showInlineChip:checked}});if(!res?.ok||!res.settings)throw new Error('Save failed');setSettings(migrateBridgeSettings(res.settings));}
    catch{setError('save');}finally{setBusy(false);}
  };
  const openSettings = async () => {
    setBusy(true); setError(null);
    try {
      // Prefer the existing chat sidebar, but never require a supported website.
      // A missing or invalidated content script must not block settings access.
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id !== undefined) {
        try {
          const res = await chrome.tabs.sendMessage(tab.id, { type: 'ANIMA_OPEN_SETTINGS' }, { frameId: 0 });
          if (res?.ok) { window.close(); return; }
        } catch { /* Fall back to the extension's native settings page. */ }
      }
    } catch { /* Restricted browser pages can still open extension options. */ }
    try { await chrome.runtime.openOptionsPage(); window.close(); }
    catch { setError('open'); }
    finally { setBusy(false); }
  };
  return <main className="popup">
    <header className="popup-header"><div className="popup-brand"><img src="../icons/icon-48.png" alt="" width={20} height={20}/><strong>{t('brand')}</strong></div><span className="popup-version" title={t('versionBridge')}>v{version}</span></header>
    <section className="popup-card" aria-label={t('settingsConnection')}>
      <div className="popup-row"><strong>{t('settingsConnection')}</strong><span className="popup-status"><span className={`popup-dot ${snapshot.status}`} aria-hidden="true"/>{snapshot.status}</span></div>
      <div className="popup-row"><span className="popup-endpoint">{snapshot.serverUrl}</span></div>
      {snapshot.error&&<div className="popup-error popup-error-inline" role="status" title={snapshot.error}>{snapshot.error}</div>}
    </section>
    {isVersionMismatch(version,daemonVersion)&&<div className="popup-warning">{t('versionMismatch',{bridge:version,daemon:daemonVersion??'?'})}</div>}
    <section className="popup-card" aria-label={t('tabSettings')}>
      <label className="popup-row popup-clickable"><span>{t('showInlineChip')}</span><input className="popup-switch" type="checkbox" checked={settings.showInlineChip} disabled={!loaded||busy} onChange={e=>void toggleChip(e.target.checked)}/></label>
      <div className="popup-row"><span>{t('tabTools')}</span><strong>{snapshot.counts.total}</strong></div>
      <button type="button" className="popup-row popup-button popup-clickable" disabled={busy} onClick={()=>void openSettings()}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg><span>{t('popupOpenSettings')}</span><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>
    </section>
    {error&&<div role="alert" className="popup-error">{t(error==='open'?'popupUnavailable':'popupSaveFailed')}</div>}
  </main>;
};
createRoot(document.getElementById('root')!).render(<Popup/>);
