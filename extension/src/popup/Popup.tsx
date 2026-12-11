import type React from 'react';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DEFAULT_BRIDGE_SETTINGS,
  type DaemonSnapshot,
  type RuntimeBroadcast,
} from '../shared/types.ts';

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

  useEffect(() => {
    void chrome.runtime.sendMessage({ type: 'ANIMA_GET_STATE' }).then(res => {
      if (res?.ok && res.snapshot) setSnapshot(res.snapshot);
    });
    const listener = (msg: RuntimeBroadcast) => {
      if (msg?.type === 'ANIMA_STATE_UPDATED') setSnapshot(msg.snapshot);
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  const statusColor =
    snapshot.status === 'connected'
      ? '#22d3ee'
      : snapshot.status === 'connecting'
        ? '#a855f7'
        : '#f43f5e';

  return (
    <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <strong style={{ fontSize: 15 }}>Anima Bridge</strong>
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
      </div>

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
          Reconnect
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
          Refresh
        </button>
      </div>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(<Popup />);
