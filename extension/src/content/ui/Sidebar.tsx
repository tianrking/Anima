import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  executeBatchCalls,
  formatAuthorizedCapabilityResult,
  prepareResultDelivery,
  shouldAutoSendAfterInsert,
} from '../../shared/batchExecutor.ts';
import { formatToolResultBlock, parseAnimaCalls } from '../../shared/callParser.ts';
import { buildAnimaInstructions } from '../../shared/promptBuilder.ts';
import { resolveToolEnablement } from '../../shared/toolEnablement.ts';
import {
  DEFAULT_BRIDGE_SETTINGS,
  HIGH_RISK_TOOLS,
  type AnimaTool,
  type AuditEntry,
  type BridgeSettings,
  type CallExecutionRecord,
  type DaemonSnapshot,
  type GrantApprovalResult,
  type ParsedToolCall,
  type PendingGrant,
  type RuntimeBroadcast,
  type RuntimeRequest,
} from '../../shared/types.ts';
import { getConversationKey } from '../adapters/index.ts';
import type { SiteAdapter } from '../adapters/types.ts';
import { InlineChipController } from './InlineChip.ts';

const ENABLED_STORAGE_KEY = 'anima.bridge.enabledTools';
const KNOWN_STORAGE_KEY = 'anima.bridge.knownTools';

type ActiveTab = 'tools' | 'activity' | 'settings';
type SeenCalls = Map<string, 'history' | 'detected'>;

function sendRuntime(req: RuntimeRequest): Promise<any> {
  return chrome.runtime.sendMessage(req);
}

function callSignature(call: ParsedToolCall): string {
  return `${call.id}::${call.name}::${JSON.stringify(call.arguments)}`;
}

interface SidebarProps {
  adapter: SiteAdapter;
  isActive: () => boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({ adapter, isActive }) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ActiveTab>('tools');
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
  const [enabledTools, setEnabledTools] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [expandedTool, setExpandedTool] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [records, setRecords] = useState<CallExecutionRecord[]>([]);
  const [pendingCalls, setPendingCalls] = useState<ParsedToolCall[]>([]);
  const [showAudit, setShowAudit] = useState(false);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [busyGrantId, setBusyGrantId] = useState<string | null>(null);

  const processedSignaturesRef = useRef<SeenCalls>(new Map());
  const processedRepliesRef = useRef(new WeakMap<Element, SeenCalls>());
  const knownToolsRef = useRef<Set<string> | null>(null);
  const settingsLoadedRef = useRef(false);
  const conversationKeyRef = useRef<string>(getConversationKey());
  const inlineChipRef = useRef<InlineChipController | null>(null);
  const insertInstructionsRef = useRef<() => void>(() => {});
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const enabledRef = useRef(enabledTools);
  enabledRef.current = enabledTools;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast(curr => (curr === msg ? null : curr));
    }, 3800);
  }, []);

  const getAssistantBlocks = useCallback((): { text: string; seen: SeenCalls }[] => {
    if (!adapter.getLatestAssistantMessage) {
      return adapter.getLatestAssistantTexts().map(text => ({ text, seen: processedSignaturesRef.current }));
    }
    const reply = adapter.getLatestAssistantMessage();
    if (!reply) return [];
    let seen = processedRepliesRef.current.get(reply.source);
    if (!seen) {
      seen = new Map();
      processedRepliesRef.current.set(reply.source, seen);
    }
    return [{ text: reply.text, seen }];
  }, [adapter]);

  const seedExistingHistoryCalls = useCallback(() => {
    for (const { text, seen } of getAssistantBlocks()) {
      for (const call of parseAnimaCalls(text)) {
        if (!call.parseError) seen.set(callSignature(call), 'history');
      }
    }
  }, [getAssistantBlocks]);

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
        : knownToolsRef.current;

      const { enabled, known, newlyAdded } = resolveToolEnablement(
        storedEnabled.size > 0 || storedKnown !== null ? storedEnabled : enabledRef.current,
        storedKnown,
        names,
      );

      setEnabledTools(enabled);
      knownToolsRef.current = known;

      await chrome.storage.local.set({
        [ENABLED_STORAGE_KEY]: [...enabled],
        [KNOWN_STORAGE_KEY]: [...known],
      });

      if (isLiveUpdate && newlyAdded.length > 0) {
        showToast(`Hot-loaded: ${newlyAdded.join(', ')}`);
      }
    },
    [showToast],
  );

  // Initial load & broadcast listener
  useEffect(() => {
    let mounted = true;
    seedExistingHistoryCalls();

    void (async () => {
      try {
        const [stateRes, cfgRes] = await Promise.all([
          sendRuntime({ type: 'ANIMA_GET_STATE' }),
          sendRuntime({ type: 'ANIMA_GET_SETTINGS' }),
        ]);
        if (!mounted || !isActive()) return;
        if (cfgRes?.ok && cfgRes.settings) {
          settingsRef.current = cfgRes.settings;
          settingsLoadedRef.current = true;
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
      if (isActive() && msg?.type === 'ANIMA_STATE_UPDATED' && msg.snapshot) {
        setSnapshot(msg.snapshot);
        void syncEnablementFromTools(msg.snapshot.tools, true).catch(() => { isActive(); });
      }
    };
    chrome.runtime.onMessage.addListener(listener);

    return () => {
      mounted = false;
      try {
        chrome.runtime.onMessage.removeListener(listener);
      } catch {
        // Chrome has already removed the listener when the context was invalidated.
      }
    };
  }, [isActive, seedExistingHistoryCalls, syncEnablementFromTools]);

  const insertAndMaybeSend = useCallback(
    async (payloadText: string, tag?: string, conversation = getConversationKey()) => {
      const canDeliver = () =>
        isActive() && adapter.isSameConversation(conversation, getConversationKey());
      if (!canDeliver() || !settingsRef.current.autoInsert) return;

      let textToInsert = payloadText;
      const plan = prepareResultDelivery(payloadText, {
        autoAttach: settingsRef.current.autoAttachLargeResults,
        threshold: settingsRef.current.largeResultThreshold,
        tag,
      });
      if (plan.mode === 'attachment') {
        const file = new File([plan.fileContent], plan.fileName, {
          type: 'text/plain;charset=utf-8',
        });
        const attached = await adapter.attachFile(file);
        if (!canDeliver()) return;
        if (attached) {
          textToInsert = plan.pointerText;
          showToast(
            `Attached ${plan.fileName} (${Math.max(1, Math.round(plan.fileContent.length / 1024))} KB)`,
          );
        }
      }

      const before = adapter.getInputText();
      if (!adapter.insertText(textToInsert)) {
        showToast('Could not insert tool result. Open Activity to see it.');
        return;
      }
      if (!settingsRef.current.autoSend) return;

      if (before.trim()) {
        showToast('Result left in the composer. Review it before sending.');
        return;
      }

      const canSend = () =>
        canDeliver() && settingsRef.current.autoSend &&
        shouldAutoSendAfterInsert(before, adapter.getInputText(), textToInsert);
      const sent = await adapter.clickSendAsync(2500, canSend);
      if (!sent && canDeliver()) {
        showToast('Auto-send skipped. The result was inserted into the composer.');
      }
    },
    [adapter, isActive, showToast],
  );

  const runBatchAndInsert = useCallback(
    async (calls: ParsedToolCall[]) => {
      if (!isActive() || calls.length === 0) return;

      const convKeyAtStart = getConversationKey();
      setRecords(prev => [
        ...calls.map(c => ({
          id: c.id,
          name: c.name,
          arguments: c.arguments,
          status: 'running' as const,
          timestamp: Date.now(),
        })),
        ...prev.filter(r => !calls.some(c => c.id === r.id)),
      ]);

      const { outcomes, combinedMessage } = await executeBatchCalls(calls, async call => {
        const res = await sendRuntime({
          type: 'ANIMA_CALL_TOOL',
          name: call.name,
          arguments: call.arguments,
        });
        return {
          text: res?.ok ? String(res.text ?? '') : String(res?.error ?? 'Execution failed'),
          isError: !res?.ok || Boolean(res?.isError),
        };
      });

      if (!isActive() || !adapter.isSameConversation(convKeyAtStart, getConversationKey())) {
        return;
      }

      setRecords(prev =>
        prev.map(r => {
          const hit = outcomes.find(o => o.call.id === r.id);
          if (!hit) return r;
          return {
            ...r,
            status: hit.isError ? 'error' : 'success',
            resultText: hit.text,
            isError: hit.isError,
            durationMs: hit.durationMs,
          };
        }),
      );

      await insertAndMaybeSend(combinedMessage, calls[0]?.name ?? 'batch', convKeyAtStart);
    },
    [adapter, insertAndMaybeSend, isActive],
  );

  const scanDomCalls = useCallback(
    (forceIncludeExisting = false) => {
      if (!isActive() || !settingsLoadedRef.current) return;
      const currentKey = getConversationKey();
      if (currentKey !== conversationKeyRef.current) {
        const isFirstTurnMigration = adapter.isSameConversation(conversationKeyRef.current, currentKey);
        conversationKeyRef.current = currentKey;
        if (!isFirstTurnMigration) {
          processedSignaturesRef.current.clear();
          processedRepliesRef.current = new WeakMap();
          setPendingCalls([]);
          setRecords([]);
          seedExistingHistoryCalls();
          return;
        }
      }

      if (adapter.isGenerating()) return;

      const newlyDetected: ParsedToolCall[] = [];
      for (const { text, seen } of getAssistantBlocks()) {
        for (const call of parseAnimaCalls(text)) {
          const sig = call.parseError ? call.rawBlock : callSignature(call);
          const previous = seen.get(sig);
          const recheckingHistory = forceIncludeExisting &&
            (!adapter.getLatestAssistantMessage || previous === 'history');
          if (previous && !recheckingHistory) continue;
          if (call.parseError) {
            seen.set(sig, 'detected');
            setRecords(prev => [{
              id: call.id,
              name: call.name,
              arguments: call.arguments,
              status: 'error',
              resultText: call.parseError,
              timestamp: Date.now(),
            }, ...prev.filter(record => record.id !== call.id)]);
            continue;
          }
          seen.set(sig, 'detected');
          newlyDetected.push(call);
        }
      }

      if (newlyDetected.length === 0) return;

      const autoBatch: ParsedToolCall[] = [];
      const needApproval: ParsedToolCall[] = [];

      for (const call of newlyDetected) {
        const isHighRisk = HIGH_RISK_TOOLS.has(call.name) && settingsRef.current.confirmHighRisk;
        if (settingsRef.current.autoExecute && !isHighRisk) {
          autoBatch.push(call);
        } else {
          needApproval.push(call);
        }
      }

      if (needApproval.length > 0) {
        setPendingCalls(prev => [...prev, ...needApproval]);
        setRecords(prev => [
          ...needApproval.map(call => ({
            id: call.id,
            name: call.name,
            arguments: call.arguments,
            status: 'awaiting_approval' as const,
            timestamp: Date.now(),
          })),
          ...prev,
        ]);
      }

      if (autoBatch.length > 0) {
        void runBatchAndInsert(autoBatch);
      }
    },
    [adapter, getAssistantBlocks, isActive, runBatchAndInsert, seedExistingHistoryCalls],
  );

  const syncInlineChip = useCallback(() => {
    if (!inlineChipRef.current) {
      inlineChipRef.current = new InlineChipController();
    }
    inlineChipRef.current.sync({
      enabled: settingsRef.current.showInlineChip,
      anchor: adapter.getInlineAnchor(),
      status: snapshot.status,
      enabledCount: enabledTools.size,
      totalCount: snapshot.counts.total,
      pendingAuthCount: snapshot.pendingGrants.length + pendingCalls.length,
      onInsertTools: () => insertInstructionsRef.current(),
      onOpenSidebar: () => setOpen(true),
    });
  }, [
    adapter,
    enabledTools.size,
    pendingCalls.length,
    snapshot.counts.total,
    snapshot.pendingGrants.length,
    snapshot.status,
  ]);

  useEffect(() => {
    syncInlineChip();
  }, [syncInlineChip, settings.showInlineChip]);

  useEffect(() => {
    return () => {
      inlineChipRef.current?.unmount();
    };
  }, []);

  // Batch DOM mutations. The timer also checks the context when the page is idle.
  useEffect(() => {
    let frame: number | undefined;
    const scan = () => {
      frame = undefined;
      if (!isActive()) return;
      scanDomCalls();
      syncInlineChip();
    };
    const scheduleScan = () => {
      frame ??= requestAnimationFrame(scan);
    };
    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.body, { childList: true, subtree: true });
    const interval = setInterval(() => {
      if (isActive()) scheduleScan();
    }, 1500);
    return () => {
      observer.disconnect();
      clearInterval(interval);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [isActive, scanDomCalls, syncInlineChip]);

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

  const handleApproveGrant = async (grant: PendingGrant) => {
    setBusyGrantId(grant.id);
    try {
      const res = (await sendRuntime({
        type: 'ANIMA_APPROVE_GRANT',
        id: grant.id,
      })) as GrantApprovalResult;
      if (!res?.ok) {
        showToast(`Authorization failed: ${res?.error ?? 'unknown error'}`);
        return;
      }
      showToast(res.message ?? 'Capability authorized & activated');
      const resultBlock = formatAuthorizedCapabilityResult(grant, res);
      await insertAndMaybeSend(resultBlock, `grant-${grant.action.kind}`);
    } finally {
      setBusyGrantId(null);
    }
  };

  const handleDenyGrant = async (grant: PendingGrant) => {
    setBusyGrantId(grant.id);
    try {
      const res = await sendRuntime({ type: 'ANIMA_DENY_GRANT', id: grant.id });
      if (!res?.ok) {
        showToast(`Failed to deny: ${res?.error}`);
        return;
      }
      showToast('Capability request denied');
      const block = formatToolResultBlock(
        grant.id,
        'propose_capability',
        `User DENIED capability request (${grant.action.kind}). Do not retry without explicit user instruction.`,
        true,
      );
      insertAndMaybeSend(block);
    } finally {
      setBusyGrantId(null);
    }
  };

  const handleLoadAudit = async () => {
    const next = !showAudit;
    setShowAudit(next);
    if (next) {
      const res = await sendRuntime({ type: 'ANIMA_GET_AUDIT', limit: 30 });
      if (res?.ok && Array.isArray(res.entries)) {
        setAuditEntries(res.entries);
      }
    }
  };

  const handleInsertInstructions = async () => {
    if (!isActive()) return;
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
            alwaysInclude: ['read_file', 'edit_file', 'propose_capability'],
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

    if (!isActive()) return;
    const instructions = buildAnimaInstructions(targetTools, routedQuery);
    const ok = adapter.insertText(instructions);
    showToast(
      ok
        ? `Inserted ${targetTools.length} tool specs${routedQuery ? ' (BM25 routed)' : ''}`
        : 'Could not locate chat input box',
    );
  };

  insertInstructionsRef.current = () => {
    void handleInsertInstructions();
  };

  const handleApproveCall = (call: ParsedToolCall) => {
    setPendingCalls(prev => prev.filter(c => c.id !== call.id));
    void runBatchAndInsert([call]);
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
    void insertAndMaybeSend(block, call.name);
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

  const renderGrantCard = (grant: PendingGrant) => {
    const a = grant.action;
    const isBusy = busyGrantId === grant.id;
    let headline = '';
    let detail = '';
    if (a.kind === 'add_root') {
      headline = `Add Workspace Root`;
      detail = a.path;
    } else if (a.kind === 'mount_upstream') {
      headline = `Mount External MCP (${a.name})`;
      detail = `${a.command} ${a.args.join(' ')}`.trim();
    } else if (a.kind === 'unmount_upstream') {
      headline = `Unmount External MCP (${a.name})`;
      detail = a.name;
    } else if (a.kind === 'forge_tool') {
      headline = `Forge New Tool: ${a.name} [${a.runtime}]`;
      detail = a.code;
    }

    return (
      <div
        key={grant.id}
        className="anima-card"
        style={{
          borderColor: 'rgba(167, 139, 250, 0.65)',
          background: 'linear-gradient(180deg, rgba(124, 58, 237, 0.14), rgba(15, 23, 42, 0.95))',
        }}
      >
        <div className="anima-group-title" style={{ color: '#ddd6fe' }}>
          <span>Capability Request</span>
          <span className="anima-badge forged">{a.kind}</span>
        </div>
        <div style={{ fontWeight: 700, color: '#f8fafc', marginBottom: 4 }}>{headline}</div>
        <div style={{ fontSize: 12, color: '#cbd5e1', marginBottom: 4 }}>{grant.reason}</div>
        <pre className="anima-pre">{detail}</pre>
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <button
            className="anima-btn primary"
            disabled={isBusy}
            onClick={() => void handleApproveGrant(grant)}
          >
            {isBusy ? 'Activating...' : 'Authorize & Activate'}
          </button>
          <button
            className="anima-btn danger"
            disabled={isBusy}
            onClick={() => void handleDenyGrant(grant)}
          >
            Deny
          </button>
        </div>
      </div>
    );
  };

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

  const totalPendingBadge = snapshot.pendingGrants.length + pendingCalls.length;

  if (!open) {
    return (
      <>
        <button className="anima-fab" onClick={() => setOpen(true)}>
          <span className={`anima-dot ${snapshot.status}`} />
          <span>Anima</span>
          <span style={{ opacity: 0.72, fontWeight: 500 }}>
            ({enabledTools.size}/{snapshot.counts.total})
          </span>
          {totalPendingBadge > 0 && (
            <span className="anima-badge forged">{totalPendingBadge} Auth</span>
          )}
        </button>
        {toast && (
          <div className="anima-toast anima-toast-floating" role="status">{toast}</div>
        )}
      </>
    );
  }


  return (
    <div className="anima-drawer">
      <div className="anima-header">
        <div className="anima-brand">
          <span className={`anima-dot ${snapshot.status}`} />
          <span>Anima Bridge</span>
          <span className="anima-site-pill">
            {adapter.label}
            {adapter.subMode?.() ? ` · ${adapter.subMode()}` : ''}
          </span>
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
          Activity {totalPendingBadge > 0 ? `(${totalPendingBadge})` : ''}
        </button>
        <button
          className={`anima-tab ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => setTab('settings')}
        >
          Settings
        </button>
      </div>

      <div className="anima-body">
        {toast && <div className="anima-toast" role="status">{toast}</div>}
        {snapshot.error && (
          <div className="anima-card" style={{ borderColor: 'rgba(244, 63, 94, 0.45)', color: '#fda4af' }}>
            {snapshot.error}
          </div>
        )}

        {/* Always surface pending Capability Authorizations across tabs */}
        {snapshot.pendingGrants.map(renderGrantCard)}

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
            <div className="anima-toolbar" style={{ justifyContent: 'space-between' }}>
              <button className="anima-btn" onClick={() => scanDomCalls(true)}>
                Re-scan Latest Reply
              </button>
              <button className="anima-btn" onClick={() => void handleLoadAudit()}>
                {showAudit ? 'Hide Daemon Audit' : 'Daemon Audit'}
              </button>
            </div>

            {showAudit && (
              <div className="anima-card">
                <div className="anima-group-title">
                  <span>Recent Daemon Audit</span>
                  <span>{auditEntries.length}</span>
                </div>
                <pre className="anima-pre">
                  {auditEntries.length === 0
                    ? 'No audit records yet.'
                    : auditEntries
                        .map(
                          e =>
                            `[${e.event}] ${e.target}${e.origin ? ` (${e.origin})` : ''}${e.duration_ms !== undefined ? ` ${e.duration_ms}ms` : ''}${e.is_error ? ' ERR' : ''}`,
                        )
                        .join('\n')}
                </pre>
              </div>
            )}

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
                No tool calls recorded in this conversation yet. Click &ldquo;Insert Tools&rdquo; below to equip the model.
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
              <span>Auto-execute safe tool calls (batched)</span>
              <input
                type="checkbox"
                checked={settings.autoExecute}
                onChange={e => setSettings(s => ({ ...s, autoExecute: e.target.checked }))}
              />
            </label>

            <label className="anima-toggle">
              <span>Require approval for exec / delete / forge</span>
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
              <span>Show inline composer chip (⚡ MCP)</span>
              <input
                type="checkbox"
                checked={settings.showInlineChip}
                onChange={e => setSettings(s => ({ ...s, showInlineChip: e.target.checked }))}
              />
            </label>

            <label className="anima-toggle">
              <span>Auto-attach large results as .txt file</span>
              <input
                type="checkbox"
                checked={settings.autoAttachLargeResults}
                onChange={e =>
                  setSettings(s => ({ ...s, autoAttachLargeResults: e.target.checked }))
                }
              />
            </label>

            {settings.autoAttachLargeResults && (
              <label style={{ fontSize: 12 }}>
                Attachment threshold (chars)
                <input
                  className="anima-input"
                  type="number"
                  min={2000}
                  step={1000}
                  style={{ marginTop: 4 }}
                  value={settings.largeResultThreshold}
                  onChange={e =>
                    setSettings(s => ({
                      ...s,
                      largeResultThreshold: Math.max(2000, Number(e.target.value) || 12000),
                    }))
                  }
                />
              </label>
            )}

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
