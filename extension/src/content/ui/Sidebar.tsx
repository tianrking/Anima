import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatToolResultBlock, parseAnimaCalls } from '../../shared/callParser.ts';
import { buildAnimaInstructions } from '../../shared/promptBuilder.ts';
import { resolveToolEnablement } from '../../shared/toolEnablement.ts';
import {
  DEFAULT_BRIDGE_SETTINGS,
  HIGH_RISK_TOOLS,
  type AnimaTool,
  type BridgeSettings,
  type CallExecutionRecord,
  type DaemonSnapshot,
  type ParsedToolCall,
  type RuntimeBroadcast,
  type RuntimeRequest,
} from '../../shared/types.ts';
import type { SiteAdapter } from '../adapters/types.ts';

const ENABLED_STORAGE_KEY = 'anima.bridge.enabledTools';
const KNOWN_STORAGE_KEY = 'anima.bridge.knownTools';

type ActiveTab = 'tools' | 'activity' | 'settings';

function sendRuntime(req: RuntimeRequest): Promise<any> {
  return chrome.runtime.sendMessage(req);
}

interface SidebarProps {
  adapter: SiteAdapter;
}

export const Sidebar: React.FC<SidebarProps> = ({ adapter }) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ActiveTab>('tools');
  const [snapshot, setSnapshot] = useState<DaemonSnapshot>({
    status: 'disconnected',
    serverUrl: DEFAULT_BRIDGE_SETTINGS.serverUrl,
    transport: DEFAULT_BRIDGE_SETTINGS.transport,
    tools: [],
    counts: { total: 0, builtin: 0, forged: 0, upstream: 0 },
    hotLoadedNames: [],
  });
  const [settings, setSettings] = useState<BridgeSettings>(DEFAULT_BRIDGE_SETTINGS);
  const [enabledTools, setEnabledTools] = useState<Set<string>>(new Set());
  const [knownTools, setKnownTools] = useState<Set<string> | null>(null);
  const [search, setSearch] = useState('');
  const [expandedTool, setExpandedTool] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [records, setRecords] = useState<CallExecutionRecord[]>([]);
  const [pendingCalls, setPendingCalls] = useState<ParsedToolCall[]>([]);
  const processedSignaturesRef = useRef<Set<string>>(new Set());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const enabledRef = useRef(enabledTools);
  enabledRef.current = enabledTools;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast(curr => (curr === msg ? null : curr));
    }, 3600);
  }, []);

  const syncEnablementFromTools = useCallback(
    async (tools: AnimaTool[], isLiveUpdate: boolean) => {
      const names = tools.map(t => t.name);
      if (names.length === 0) return;

      const stored = await chrome.storage.local.get([ENABLED_STORAGE_KEY, KNOWN_STORAGE_KEY]);
      const storedEnabled = new Set<string>(
        Array.isArray(stored[ENABLED_STORAGE_KEY])
          ? (stored[ENABLED_STORAGE_KEY] as string[])
          : [],
      );
      const storedKnown = Array.isArray(stored[KNOWN_STORAGE_KEY])
        ? new Set<string>(stored[KNOWN_STORAGE_KEY] as string[])
        : knownTools;

      const { enabled, known, newlyAdded } = resolveToolEnablement(
        storedEnabled.size > 0 || storedKnown !== null ? storedEnabled : enabledRef.current,
        storedKnown,
        names,
      );

      setEnabledTools(enabled);
      setKnownTools(known);

      await chrome.storage.local.set({
        [ENABLED_STORAGE_KEY]: [...enabled],
        [KNOWN_STORAGE_KEY]: [...known],
      });

      if (isLiveUpdate && newlyAdded.length > 0) {
        showToast(`Hot-loaded: ${newlyAdded.join(', ')}`);
      }
    },
    [knownTools, showToast],
  );

  // Initial load & broadcast listener
  useEffect(() => {
    let mounted = true;

    void (async () => {
      try {
        const [stateRes, cfgRes] = await Promise.all([
          sendRuntime({ type: 'ANIMA_GET_STATE' }),
          sendRuntime({ type: 'ANIMA_GET_SETTINGS' }),
        ]);
        if (!mounted) return;
        if (cfgRes?.ok && cfgRes.settings) {
          setSettings(cfgRes.settings);
        }
        if (stateRes?.ok && stateRes.snapshot) {
          setSnapshot(stateRes.snapshot);
          await syncEnablementFromTools(stateRes.snapshot.tools, false);
        }
      } catch {
        // Extension context reload
      }
    })();

    const listener = (msg: RuntimeBroadcast) => {
      if (msg?.type === 'ANIMA_STATE_UPDATED' && msg.snapshot) {
        setSnapshot(msg.snapshot);
        void syncEnablementFromTools(msg.snapshot.tools, true);
      }
    };
    chrome.runtime.onMessage.addListener(listener);

    return () => {
      mounted = false;
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [syncEnablementFromTools]);

  const executeSingleCall = useCallback(
    async (call: ParsedToolCall, insertResult = true) => {
      const started = performance.now();
      setRecords(prev => [
        {
          id: call.id,
          name: call.name,
          arguments: call.arguments,
          status: 'running',
          timestamp: Date.now(),
        },
        ...prev.filter(r => r.id !== call.id),
      ]);

      try {
        const res = await sendRuntime({
          type: 'ANIMA_CALL_TOOL',
          name: call.name,
          arguments: call.arguments,
        });
        const durationMs = Math.round(performance.now() - started);
        const text = res?.ok ? String(res.text ?? '') : String(res?.error ?? 'Execution failed');
        const isError = !res?.ok || Boolean(res?.isError);

        setRecords(prev =>
          prev.map(r =>
            r.id === call.id
              ? {
                  ...r,
                  status: isError ? 'error' : 'success',
                  resultText: text,
                  isError,
                  durationMs,
                }
              : r,
          ),
        );

        if (insertResult) {
          const block = formatToolResultBlock(call.id, call.name, text, isError);
          if (settingsRef.current.autoInsert) {
            adapter.insertText(block);
            if (settingsRef.current.autoSend) {
              setTimeout(() => adapter.clickSend(), 180);
            }
          }
        }
      } catch (err) {
        const durationMs = Math.round(performance.now() - started);
        const errText = err instanceof Error ? err.message : String(err);
        setRecords(prev =>
          prev.map(r =>
            r.id === call.id
              ? { ...r, status: 'error', resultText: errText, isError: true, durationMs }
              : r,
          ),
        );
      }
    },
    [adapter],
  );

  // Observe assistant messages for <anima_call> blocks
  useEffect(() => {
    const scanDom = () => {
      if (adapter.isGenerating()) return;
      const blocks = adapter.getLatestAssistantTexts();
      const newlyDetected: ParsedToolCall[] = [];

      for (const txt of blocks) {
        const parsed = parseAnimaCalls(txt);
        for (const call of parsed) {
          if (call.parseError) continue;
          const sig = `${call.id}::${call.name}::${JSON.stringify(call.arguments)}`;
          if (processedSignaturesRef.current.has(sig)) continue;
          processedSignaturesRef.current.add(sig);
          newlyDetected.push(call);
        }
      }

      if (newlyDetected.length === 0) return;

      for (const call of newlyDetected) {
        const isHighRisk = HIGH_RISK_TOOLS.has(call.name) && settingsRef.current.confirmHighRisk;
        if (settingsRef.current.autoExecute && !isHighRisk) {
          void executeSingleCall(call, true);
        } else {
          setPendingCalls(prev => [...prev, call]);
          setRecords(prev => [
            {
              id: call.id,
              name: call.name,
              arguments: call.arguments,
              status: 'awaiting_approval',
              timestamp: Date.now(),
            },
            ...prev,
          ]);
        }
      }
    };

    const observer = new MutationObserver(() => {
      scanDom();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const interval = setInterval(scanDom, 1500);
    return () => {
      observer.disconnect();
      clearInterval(interval);
    };
  }, [adapter, executeSingleCall]);

  const toggleTool = (name: string) => {
    setEnabledTools(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      void chrome.storage.local.set({ [ENABLED_STORAGE_KEY]: [...next] });
      return next;
    });
  };

  const handleEnableAll = () => {
    const next = new Set(snapshot.tools.map(t => t.name));
    setEnabledTools(next);
    void chrome.storage.local.set({ [ENABLED_STORAGE_KEY]: [...next] });
  };

  const handleDisableAll = () => {
    const next = new Set<string>();
    setEnabledTools(next);
    void chrome.storage.local.set({ [ENABLED_STORAGE_KEY]: [] });
  };

  const handleUnforge = async (name: string) => {
    const res = await sendRuntime({
      type: 'ANIMA_CALL_TOOL',
      name: 'unforge_tool',
      arguments: { name },
    });
    if (res?.ok) {
      showToast(`Unforged: ${name}`);
      await sendRuntime({ type: 'ANIMA_REFRESH_TOOLS' });
    } else {
      showToast(`Failed to unforge ${name}: ${res?.error ?? res?.text}`);
    }
  };

  const handleInsertInstructions = async () => {
    let targetTools = snapshot.tools.filter(t => enabledTools.has(t.name));
    let routedQuery: string | undefined;

    if (settings.bm25Routing && targetTools.length > 0) {
      const draft = adapter.getInputText().trim();
      if (draft) {
        try {
          const res = await sendRuntime({
            type: 'ANIMA_ROUTE_TOOLS',
            query: draft,
            topK: settings.bm25TopK,
            alwaysInclude: ['read_file', 'edit_file', 'forge_tool'],
          });
          if (res?.ok && Array.isArray(res.tools)) {
            const routedList = (res.tools as AnimaTool[]).filter(t => enabledTools.has(t.name));
            if (routedList.length > 0) {
              targetTools = routedList;
              routedQuery = draft;
            }
          }
        } catch {
          // Fallback to full enabled list
        }
      }
    }

    const instructions = buildAnimaInstructions(targetTools, routedQuery);
    const ok = adapter.insertText(instructions);
    showToast(
      ok
        ? `Inserted ${targetTools.length} tool specs${routedQuery ? ' (BM25 routed)' : ''}`
        : 'Could not locate chat input box',
    );
  };

  const handleApproveCall = (call: ParsedToolCall) => {
    setPendingCalls(prev => prev.filter(c => c.id !== call.id));
    void executeSingleCall(call, true);
  };

  const handleDenyCall = (call: ParsedToolCall) => {
    setPendingCalls(prev => prev.filter(c => c.id !== call.id));
    setRecords(prev =>
      prev.map(r =>
        r.id === call.id
          ? { ...r, status: 'denied', resultText: 'Denied by user in Anima Bridge', isError: true }
          : r,
      ),
    );
    const block = formatToolResultBlock(
      call.id,
      call.name,
      'Tool execution denied by user approval gate.',
      true,
    );
    adapter.insertText(block);
  };

  const filteredTools = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.tools.filter(
      t =>
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q),
    );
  }, [snapshot.tools, search]);

  const grouped = useMemo(() => {
    return {
      forged: filteredTools.filter(t => t.origin === 'forged'),
      upstream: filteredTools.filter(t => t.origin === 'upstream'),
      builtin: filteredTools.filter(t => t.origin === 'builtin'),
    };
  }, [filteredTools]);

  const renderToolGroup = (title: string, items: AnimaTool[], badgeClass: string) => {
    if (items.length === 0) return null;
    return (
      <div className="anima-card" key={title}>
        <div className="anima-group-title">
          <span>{title}</span>
          <span>{items.length}</span>
        </div>
        {items.map(tool => {
          const isExpanded = expandedTool === tool.name;
          return (
            <div key={tool.name} className="anima-tool-row">
              <input
                type="checkbox"
                checked={enabledTools.has(tool.name)}
                onChange={() => toggleTool(tool.name)}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span
                    style={{ fontWeight: 600, color: '#f8fafc', cursor: 'pointer' }}
                    onClick={() => setExpandedTool(isExpanded ? null : tool.name)}
                  >
                    {tool.name}
                  </span>
                  <span className={`anima-badge ${badgeClass}`}>
                    {tool.origin === 'forged'
                      ? tool.runtime ?? 'forged'
                      : tool.origin === 'upstream'
                        ? tool.upstream_name ?? 'upstream'
                        : 'builtin'}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                  {tool.description}
                </div>
                {isExpanded && (
                  <div>
                    <pre className="anima-pre">
                      {JSON.stringify(tool.inputSchema, null, 2)}
                    </pre>
                    {tool.origin === 'forged' && tool.code && (
                      <pre className="anima-pre">{tool.code}</pre>
                    )}
                    {tool.origin === 'forged' && (
                      <div style={{ marginTop: 6 }}>
                        <button
                          className="anima-btn danger"
                          onClick={() => void handleUnforge(tool.name)}
                        >
                          Unforge Tool
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  if (!open) {
    return (
      <button className="anima-fab" onClick={() => setOpen(true)}>
        <span className={`anima-dot ${snapshot.status}`} />
        <span>Anima</span>
        <span style={{ opacity: 0.72, fontWeight: 500 }}>
          ({enabledTools.size}/{snapshot.counts.total})
        </span>
      </button>
    );
  }

  return (
    <div className="anima-drawer">
      <div className="anima-header">
        <div className="anima-brand">
          <span className={`anima-dot ${snapshot.status}`} />
          <span>Anima Bridge</span>
          <span className="anima-site-pill">{adapter.label}</span>
        </div>
        <button className="anima-btn" onClick={() => setOpen(false)}>
          Hide
        </button>
      </div>

      <div className="anima-tabs">
        <button
          className={`anima-tab ${tab === 'tools' ? 'active' : ''}`}
          onClick={() => setTab('tools')}
        >
          Tools ({snapshot.counts.total})
        </button>
        <button
          className={`anima-tab ${tab === 'activity' ? 'active' : ''}`}
          onClick={() => setTab('activity')}
        >
          Activity {pendingCalls.length > 0 ? `(${pendingCalls.length})` : ''}
        </button>
        <button
          className={`anima-tab ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => setTab('settings')}
        >
          Settings
        </button>
      </div>

      <div className="anima-body">
        {toast && <div className="anima-toast">{toast}</div>}
        {snapshot.error && (
          <div className="anima-card" style={{ borderColor: 'rgba(244, 63, 94, 0.45)', color: '#fda4af' }}>
            {snapshot.error}
          </div>
        )}

        {tab === 'tools' && (
          <>
            <div className="anima-toolbar">
              <input
                className="anima-input"
                placeholder="Search tools..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <button
                className="anima-btn"
                onClick={() => void sendRuntime({ type: 'ANIMA_REFRESH_TOOLS' })}
              >
                Refresh
              </button>
            </div>
            <div className="anima-toolbar" style={{ justifyContent: 'space-between', fontSize: 11, color: '#94a3b8' }}>
              <span>
                Enabled: {enabledTools.size}/{snapshot.counts.total} &bull; Forged: {snapshot.counts.forged} &bull; Upstream: {snapshot.counts.upstream}
              </span>
              <span style={{ display: 'flex', gap: 6 }}>
                <button className="anima-btn" onClick={handleEnableAll}>All</button>
                <button className="anima-btn" onClick={handleDisableAll}>None</button>
              </span>
            </div>

            {renderToolGroup('Forged Tools', grouped.forged, 'forged')}
            {renderToolGroup('Upstream MCP', grouped.upstream, 'upstream')}
            {renderToolGroup('Built-in P0', grouped.builtin, 'builtin')}
          </>
        )}

        {tab === 'activity' && (
          <>
            {pendingCalls.length > 0 && (
              <div className="anima-card" style={{ borderColor: 'rgba(251, 191, 36, 0.45)' }}>
                <div className="anima-group-title" style={{ color: '#fde68a' }}>
                  <span>Awaiting Approval</span>
                  <span>{pendingCalls.length}</span>
                </div>
                {pendingCalls.map(call => (
                  <div key={call.id} style={{ padding: '6px 0', borderTop: '1px solid rgba(148,163,184,0.12)' }}>
                    <div style={{ fontWeight: 600 }}>
                      {call.name}{' '}
                      {HIGH_RISK_TOOLS.has(call.name) && (
                        <span className="anima-badge" style={{ background: 'rgba(244,63,94,0.2)', color: '#fda4af' }}>
                          high-risk
                        </span>
                      )}
                    </div>
                    <pre className="anima-pre">{JSON.stringify(call.arguments, null, 2)}</pre>
                    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                      <button className="anima-btn primary" onClick={() => handleApproveCall(call)}>
                        Approve &amp; Run
                      </button>
                      <button className="anima-btn danger" onClick={() => handleDenyCall(call)}>
                        Deny
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {records.length === 0 ? (
              <div className="anima-card" style={{ color: '#94a3b8' }}>
                No tool calls recorded in this tab yet. Insert instructions below to let the model call Anima tools.
              </div>
            ) : (
              records.map(rec => (
                <div key={rec.id} className="anima-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{rec.name}</strong>
                    <span className="anima-badge builtin">
                      {rec.status}
                      {rec.durationMs !== undefined ? ` · ${rec.durationMs}ms` : ''}
                    </span>
                  </div>
                  {rec.resultText && <pre className="anima-pre">{rec.resultText}</pre>}
                </div>
              ))
            )}
          </>
        )}

        {tab === 'settings' && (
          <div className="anima-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ fontSize: 12 }}>
              Transport
              <select
                className="anima-input"
                style={{ marginTop: 4 }}
                value={settings.transport}
                onChange={e => {
                  const transport = e.target.value as 'websocket' | 'sse';
                  const serverUrl =
                    transport === 'websocket'
                      ? 'ws://127.0.0.1:3006/ws'
                      : 'http://127.0.0.1:3006/sse';
                  setSettings(s => ({ ...s, transport, serverUrl }));
                }}
              >
                <option value="websocket">WebSocket (ws://127.0.0.1:3006/ws)</option>
                <option value="sse">SSE (http://127.0.0.1:3006/sse)</option>
              </select>
            </label>

            <label style={{ fontSize: 12 }}>
              Daemon Endpoint URI
              <input
                className="anima-input"
                style={{ marginTop: 4 }}
                value={settings.serverUrl}
                onChange={e => setSettings(s => ({ ...s, serverUrl: e.target.value }))}
              />
            </label>

            <label style={{ fontSize: 12 }}>
              Auth Token (optional)
              <input
                className="anima-input"
                type="password"
                style={{ marginTop: 4 }}
                placeholder="Matches server.auth_token"
                value={settings.authToken}
                onChange={e => setSettings(s => ({ ...s, authToken: e.target.value }))}
              />
            </label>

            <label className="anima-toggle">
              <span>Auto-execute safe tool calls</span>
              <input
                type="checkbox"
                checked={settings.autoExecute}
                onChange={e => setSettings(s => ({ ...s, autoExecute: e.target.checked }))}
              />
            </label>

            <label className="anima-toggle">
              <span>Require approval for exec_command / delete_file</span>
              <input
                type="checkbox"
                checked={settings.confirmHighRisk}
                onChange={e => setSettings(s => ({ ...s, confirmHighRisk: e.target.checked }))}
              />
            </label>

            <label className="anima-toggle">
              <span>Auto-insert &lt;anima_result&gt; into chat</span>
              <input
                type="checkbox"
                checked={settings.autoInsert}
                onChange={e => setSettings(s => ({ ...s, autoInsert: e.target.checked }))}
              />
            </label>

            <label className="anima-toggle">
              <span>Auto-send after result insertion</span>
              <input
                type="checkbox"
                checked={settings.autoSend}
                onChange={e => setSettings(s => ({ ...s, autoSend: e.target.checked }))}
              />
            </label>

            <label className="anima-toggle">
              <span>BM25 intent routing before instruction insert</span>
              <input
                type="checkbox"
                checked={settings.bm25Routing}
                onChange={e => setSettings(s => ({ ...s, bm25Routing: e.target.checked }))}
              />
            </label>

            {settings.bm25Routing && (
              <label style={{ fontSize: 12 }}>
                BM25 Top-K tools
                <input
                  className="anima-input"
                  type="number"
                  min={3}
                  max={50}
                  style={{ marginTop: 4 }}
                  value={settings.bm25TopK}
                  onChange={e =>
                    setSettings(s => ({ ...s, bm25TopK: Math.max(3, Number(e.target.value) || 15) }))
                  }
                />
              </label>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <button
                className="anima-btn primary"
                style={{ flex: 1 }}
                onClick={async () => {
                  await sendRuntime({ type: 'ANIMA_RECONNECT', settings });
                  showToast('Saved & reconnecting...');
                }}
              >
                Save &amp; Reconnect
              </button>
              <button
                className="anima-btn"
                onClick={() => void sendRuntime({ type: 'ANIMA_DISCONNECT' })}
              >
                Disconnect
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="anima-footer">
        <button className="anima-btn primary" style={{ flex: 1 }} onClick={() => void handleInsertInstructions()}>
          Insert Tools ({enabledTools.size})
        </button>
        <button
          className="anima-btn"
          onClick={() => void sendRuntime({ type: 'ANIMA_RECONNECT' })}
        >
          Reconnect
        </button>
      </div>
    </div>
  );
};
