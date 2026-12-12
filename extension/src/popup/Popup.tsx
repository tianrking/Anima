import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DEFAULT_BRIDGE_SETTINGS,
  type BridgeSettings,
  type DaemonSnapshot,
  type RuntimeBroadcast,
} from '../shared/types.ts';
import { createTranslator, effectiveLocale } from '../shared/i18n.ts';
import { migrateBridgeSettings, resolveEffectiveTheme } from '../shared/settings.ts';
import { bridgeVersion, isVersionMismatch } from '../shared/version.ts';

const SETTINGS_STORAGE_KEY = 'anima.bridge.settings';

const Popup: React.FC = () => {
  const [snapshot, setSnapshot] = useState<DaemonSnapshot>({
    status: 'disconnected',
    serverUrl: DEFAULT_BRIDGE_SETTINGS.serverUrl,
    transport: DEFAULT_BRIDGE_SETTINGS.transport,
    tools: [],
    counts: { total: 0, builtin: 0, forged: 0, upstream: 0 },
    hotLoadedNames: [],
    pendingGrants: [],
  });
  const [settings, setSettings] = useState<BridgeSettings>(DEFAULT_BRIDGE_SETTINGS);
  const [prefersDark, setPrefersDark] = useState<boolean>(
    () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches),
  );

  useEffect(() => {
    void chrome.runtime.sendMessage({ type: 'ANIMA_GET_STATE' }).then(res => {
      if (res?.ok && res.snapshot) setSnapshot(res.snapshot);
    });
    // The popup renders in the user's chosen language and theme too.
    void chrome.storage.local.get(SETTINGS_STORAGE_KEY).then(stored => {
      setSettings(migrateBridgeSettings(stored?.[SETTINGS_STORAGE_KEY]));
    });
    const listener = (msg: RuntimeBroadcast) => {
      if (msg?.type === 'ANIMA_STATE_UPDATED') setSnapshot(msg.snapshot);
      else if (msg?.type === 'ANIMA_SETTINGS_UPDATED') setSettings(msg.settings);
    };
    chrome.runtime.onMessage.addListener(listener);

    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onMqChange = (evt: MediaQueryListEvent) => setPrefersDark(evt.matches);
    mq?.addEventListener?.('change', onMqChange);

    return () => {
      chrome.runtime.onMessage.removeListener(listener);
      mq?.removeEventListener?.('change', onMqChange);
    };
  }, []);

  const effectiveTheme = useMemo(
    () => resolveEffectiveTheme(settings.theme, prefersDark),
    [settings.theme, prefersDark],
  );
  const isDark = effectiveTheme === 'dark';

  useEffect(() => {
    document.body.style.background = isDark ? '#0b1120' : '#f8fafc';
    document.body.style.color = isDark ? '#f1f5f9' : '#1e293b';
  }, [isDark]);

  const t = createTranslator(effectiveLocale(settings.language, navigator.language));
  const extVersion = bridgeVersion();
  const mismatch = isVersionMismatch(extVersion, snapshot.daemonVersion);

  const statusColor =
    snapshot.status === 'connected'
      ? isDark
        ? '#22d3ee'
        : '#059669'
      : snapshot.status === 'connecting'
        ? '#9333ea'
        : '#e11d48';

  const palette = isDark
    ? {
        cardBg: '#0f172a',
        cardBorder: 'rgba(148,163,184,0.18)',
        muted: '#94a3b8',
        secondary: '#cbd5e1',
        warn: '#fde68a',
        error: '#fda4af',
        primaryBtn: 'linear-gradient(135deg, #0891b2, #7c3aed)',
        secondaryBtnBg: '#1e293b',
        secondaryBtnText: '#f1f5f9',
        secondaryBtnBorder: 'rgba(148,163,184,0.28)',
      }
    : {
        cardBg: '#ffffff',
        cardBorder: 'rgba(15,23,42,0.1)',
        muted: '#64748b',
        secondary: '#334155',
        warn: '#b45309',
        error: '#be123c',
        primaryBtn: 'linear-gradient(135deg, #0ea5e9, #6366f1)',
        secondaryBtnBg: '#f1f5f9',
        secondaryBtnText: '#0f172a',
        secondaryBtnBorder: 'rgba(15,23,42,0.14)',
      };

  return (
    <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <img
            src="../icons/icon-48.png"
            alt=""
            width={20}
            height={20}
            style={{ display: 'block' }}
          />
          <strong style={{ fontSize: 15 }}>{t('brand')}</strong>
        </div>
        <span style={{ fontSize: 12, color: statusColor, fontWeight: 600 }}>
          {snapshot.status}
        </span>
      </div>

      <div
        style={{
          padding: 10,
          borderRadius: 10,
          background: palette.cardBg,
          border: `1px solid ${palette.cardBorder}`,
          fontSize: 12,
          boxShadow: isDark ? 'none' : '0 1px 3px rgba(15,23,42,0.04)',
        }}
      >
        <div style={{ color: palette.muted }}>Endpoint ({snapshot.transport})</div>
        <div style={{ marginTop: 2, wordBreak: 'break-all' }}>{snapshot.serverUrl}</div>
        <div style={{ marginTop: 8, color: palette.secondary }}>
          Tools: <strong>{snapshot.counts.total}</strong> ({snapshot.counts.builtin} built-in ·{' '}
          {snapshot.counts.forged} forged · {snapshot.counts.upstream} upstream)
        </div>
        <div
          style={{
            marginTop: 8,
            paddingTop: 8,
            borderTop: `1px solid ${palette.cardBorder}`,
            color: palette.muted,
            display: 'flex',
            gap: 6,
          }}
        >
          <span>
            {t('versionBridge')} <strong>v{extVersion}</strong>
          </span>
          <span>·</span>
          <span>
            {t('versionDaemon')}{' '}
            <strong>
              {snapshot.daemonVersion ? `v${snapshot.daemonVersion}` : t('versionUnknown')}
            </strong>
          </span>
        </div>
      </div>

      {mismatch && (
        <div style={{ fontSize: 11, color: palette.warn }}>
          {t('versionMismatch', { bridge: extVersion, daemon: snapshot.daemonVersion ?? '?' })}
        </div>
      )}

      {snapshot.error && (
        <div style={{ fontSize: 11, color: palette.error }}>{snapshot.error}</div>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        <button
          style={{
            flex: 1,
            padding: '7px 10px',
            borderRadius: 8,
            border: 'none',
            background: palette.primaryBtn,
            color: '#fff',
            fontWeight: 600,
            cursor: 'pointer',
          }}
          onClick={() => void chrome.runtime.sendMessage({ type: 'ANIMA_RECONNECT' })}
        >
          {t('reconnect')}
        </button>
        <button
          style={{
            padding: '7px 10px',
            borderRadius: 8,
            border: `1px solid ${palette.secondaryBtnBorder}`,
            background: palette.secondaryBtnBg,
            color: palette.secondaryBtnText,
            fontWeight: 600,
            cursor: 'pointer',
          }}
          onClick={() => void chrome.runtime.sendMessage({ type: 'ANIMA_REFRESH_TOOLS' })}
        >
          {t('refresh')}
        </button>
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(<Popup />);
