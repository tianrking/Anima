import type React from 'react';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DEFAULT_BRIDGE_SETTINGS,
  type BridgeSettings,
  type DaemonSnapshot,
  type RuntimeBroadcast,
} from '../shared/types.ts';
import { createTranslator, effectiveLocale } from '../shared/i18n.ts';
import { migrateBridgeSettings } from '../shared/settings.ts';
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

  useEffect(() => {
    void chrome.runtime.sendMessage({ type: 'ANIMA_GET_STATE' }).then(res => {
      if (res?.ok && res.snapshot) setSnapshot(res.snapshot);
    });
    // The popup renders in the user's chosen language too, so read the same
    // stored settings the sidebar writes.
    void chrome.storage.local.get(SETTINGS_STORAGE_KEY).then(stored => {
      setSettings(migrateBridgeSettings(stored?.[SETTINGS_STORAGE_KEY]));
    });
    const listener = (msg: RuntimeBroadcast) => {
      if (msg?.type === 'ANIMA_STATE_UPDATED') setSnapshot(msg.snapshot);
      else if (msg?.type === 'ANIMA_SETTINGS_UPDATED') setSettings(msg.settings);
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  const t = createTranslator(effectiveLocale(settings.language, navigator.language));
  const extVersion = bridgeVersion();
  const mismatch = isVersionMismatch(extVersion, snapshot.daemonVersion);

  const statusColor =
    snapshot.status === 'connected'
      ? '#22d3ee'
      : snapshot.status === 'connecting'
        ? '#a855f7'
        : '#f43f5e';

  return (
    <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <strong style={{ fontSize: 15 }}>{t('brand')}</strong>
        <span style={{ fontSize: 12, color: statusColor, fontWeight: 600 }}>
          {snapshot.status}
        </span>
      </div>

      <div
        style={{
          padding: 10,
          borderRadius: 8,
          background: '#0f172a',
          border: '1px solid rgba(148,163,184,0.18)',
          fontSize: 12,
        }}
      >
        <div style={{ color: '#94a3b8' }}>Endpoint ({snapshot.transport})</div>
        <div style={{ marginTop: 2, wordBreak: 'break-all' }}>{snapshot.serverUrl}</div>
        <div style={{ marginTop: 8, color: '#cbd5e1' }}>
          Tools: <strong>{snapshot.counts.total}</strong> ({snapshot.counts.builtin} built-in ·{' '}
          {snapshot.counts.forged} forged · {snapshot.counts.upstream} upstream)
        </div>
        <div
          style={{
            marginTop: 8,
            paddingTop: 8,
            borderTop: '1px solid rgba(148,163,184,0.18)',
            color: '#94a3b8',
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
        <div style={{ fontSize: 11, color: '#fde68a' }}>
          {t('versionMismatch', { bridge: extVersion, daemon: snapshot.daemonVersion ?? '?' })}
        </div>
      )}

      {snapshot.error && (
        <div style={{ fontSize: 11, color: '#fda4af' }}>{snapshot.error}</div>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        <button
          style={{
            flex: 1,
            padding: '7px 10px',
            borderRadius: 8,
            border: 'none',
            background: 'linear-gradient(135deg, #0891b2, #7c3aed)',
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
            border: '1px solid rgba(148,163,184,0.28)',
            background: '#1e293b',
            color: '#f1f5f9',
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
