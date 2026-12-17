import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  executeBatchCalls,
  formatBatchOutcomes,
  formatAuthorizedCapabilityResult,
  isComposerEffectivelyEmpty,
  prepareResultDelivery,
  shouldAutoSendAfterInsert,
} from '../../shared/batchExecutor.ts';
import {
  advanceCountdown,
  approvalPolicyFromSettings,
  clampCountdownMs,
  describeCountdownBatch,
  highRiskNames,
  MAX_COUNTDOWN_MS,
  MIN_COUNTDOWN_MS,
  resolveTier,
} from '../../shared/approvalPlan.ts';
import {
  formatParseErrorFeedback,
  formatToolResultBlock,
  parseAnimaCalls,
} from '../../shared/callParser.ts';
import { buildAnimaInstructions } from '../../shared/promptBuilder.ts';
import { resolveToolEnablement } from '../../shared/toolEnablement.ts';
import {
  DEFAULT_BRIDGE_SETTINGS,
  HIGH_RISK_TOOLS,
  type AnimaTool,
  type ApprovalMode,
  type AuditEntry,
  type BridgeSettings,
  type CallExecutionRecord,
  type DaemonSnapshot,
  type GrantApprovalResult,
  type ParsedToolCall,
  type PendingGrant,
  type RuntimeBroadcast,
  type RuntimeRequest,
  type ThemePreference,
} from '../../shared/types.ts';
import {
  canAutoRun,
  initialAutoRoundState,
  isBrakeEnabled,
  registerAutoRound,
  resetAutoRounds,
  type AutoRoundState,
} from '../../shared/autoRounds.ts';
import {
  createTranslator,
  effectiveLocale,
  LANGUAGE_OPTIONS,
  type LanguagePreference,
} from '../../shared/i18n.ts';
import {
  clampMaxAutoRounds,
  migrateBridgeSettings,
  resolveEffectiveTheme,
  switchTransportUrl,
} from '../../shared/settings.ts';
import { bridgeVersion, isVersionMismatch } from '../../shared/version.ts';
import { getConversationKey } from '../adapters/index.ts';
import type { AssistantReply, SiteAdapter } from '../adapters/types.ts';
import { getReplySeenMap } from './replyIdentity.ts';
import { InlineChipController } from './InlineChip.ts';
import { ThemedSelect } from './ThemedSelect.tsx';

const ENABLED_STORAGE_KEY = 'anima.bridge.enabledTools';
const KNOWN_STORAGE_KEY = 'anima.bridge.knownTools';

type ActiveTab = 'tools' | 'activity' | 'settings';
type SeenCalls = Map<string, 'history' | 'detected'>;

/** Clock resolution of the auto-run countdown. Also the banner's repaint rate. */
const COUNTDOWN_TICK_MS = 200;

/** Uniquely identifies each parsed call instance even when models reuse id="c1". */
interface QueuedCall {
  uid: string;
  call: ParsedToolCall;
}

/** Authoritative countdown state. Lives in a ref so ticks never re-run effects. */
interface CountdownRunState {
  calls: QueuedCall[];
  remainingMs: number;
  totalMs: number;
  conversationKey: string;
}

/** Render mirror of {@link CountdownRunState}. */
interface CountdownView {
  label: string;
  remainingMs: number;
  totalMs: number;
  riskyNames: string[];
  paused: boolean;
}

const DENY_REASON = {
  recordText: 'Denied by user in Anima Bridge',
  blockText: 'Tool execution denied by user approval gate.',
};

const CANCEL_REASON = {
  recordText: 'Cancelled during the auto-run countdown',
  blockText:
    'Tool execution cancelled by the user during the auto-run countdown. Do not retry without explicit user instruction.',
};

function sendRuntime(req: RuntimeRequest): Promise<any> {
  return chrome.runtime.sendMessage(req);
}

function callSignature(call: ParsedToolCall): string {
  return `${call.id}::${call.name}::${JSON.stringify(call.arguments)}`;
}

function AnimaMarkIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
      <defs>
        <linearGradient id="anima-ui-l" x1="20" y1="108" x2="66" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0284c7" />
          <stop offset="55%" stopColor="#06b6d4" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
        <linearGradient id="anima-ui-r" x1="60" y1="18" x2="108" y2="108" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4f46e5" />
          <stop offset="55%" stopColor="#7c3aed" />
          <stop offset="100%" stopColor="#a855f7" />
        </linearGradient>
      </defs>
      <path
        d="M64 16 C70 16 74 20 77 27 L107 98 C109 103 105 109 99 109 L85 109 C80 109 77 106 75 101 L55 50 C52 42 54 16 64 16 Z"
        fill="url(#anima-ui-r)"
      />
      <path
        d="M64 16 C58 16 54 20 51 27 L21 98 C19 103 23 109 29 109 L43 109 C48 109 51 106 53 101 L73 46 C76 38 73 16 64 16 Z"
        fill="url(#anima-ui-l)"
      />
      <circle cx="64" cy="73" r="6" fill="#ffffff" />
    </svg>
  );
}

interface SidebarProps {
  standalone?: boolean;
  adapter: SiteAdapter;
  isActive: () => boolean;
  onThemeChange?: (theme: 'light' | 'dark') => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ adapter, isActive, onThemeChange, standalone = false }) => {
  const [open, setOpen] = useState(standalone);
  const [tab, setTab] = useState<ActiveTab>(standalone ? 'settings' : 'activity');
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
  const [pendingCalls, setPendingCalls] = useState<QueuedCall[]>([]);
  const [showAudit, setShowAudit] = useState(false);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [busyGrantId, setBusyGrantId] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<CountdownView | null>(null);
  /** Render mirror of `autoRoundsRef`, so the banner and badge update. */
  const [autoRounds, setAutoRounds] = useState<AutoRoundState>(initialAutoRoundState);
  const [prefersDark, setPrefersDark] = useState<boolean>(
    () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches),
  );

  const effectiveTheme = useMemo(
    () => resolveEffectiveTheme(settings.theme, prefersDark),
    [settings.theme, prefersDark],
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (evt: MediaQueryListEvent) => setPrefersDark(evt.matches);
    setPrefersDark(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    onThemeChange?.(effectiveTheme);
  }, [effectiveTheme, onThemeChange]);

  /**
   * Authoritative automation budget. Kept in a ref because the gate is consulted
   * inside the scan callback, which must not re-subscribe when the count moves.
   */
  const autoRoundsRef = useRef<AutoRoundState>(initialAutoRoundState());
  const pendingCallsRef = useRef<QueuedCall[]>([]);
  const callSeqRef = useRef(0);
  const nextUid = useCallback(() => `u_${++callSeqRef.current}`, []);
  const deliveryQueueRef = useRef<Promise<void>>(Promise.resolve());
  // A manually staged attachment must never be sent by an unrelated result.
  // Keep the hold per conversation until a new user submission is observed.
  const manualAttachmentHoldsRef = useRef(new Map<string, number>());
  const hasManualAttachmentHold = useCallback((conversation: string) =>
    Array.from(manualAttachmentHoldsRef.current.keys()).some(key =>
      adapter.isSameConversation(key, conversation)), [adapter]);
  const pendingStableScanRef = useRef<{ text: string; since: number } | null>(null);
  const stableTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scanDomCallsRef = useRef<(forceIncludeExisting?: boolean) => void>(() => {});
  const countdownRef = useRef<CountdownRunState | null>(null);
  const processedSignaturesRef = useRef<SeenCalls>(new Map());
  const processedRepliesRef = useRef(new WeakMap<Element, SeenCalls>());
  const processedReplyKeysRef = useRef(new Map<string, SeenCalls>());
  const recoveredReplyRef = useRef<AssistantReply | null>(null);
  const awaitingHistorySeedRef = useRef(false);
  const wasGeneratingRef = useRef(false);
  const recoveryRef = useRef({ pending: false, attempts: 0, inFlight: false, nextAt: 0 });
  const knownToolsRef = useRef<Set<string> | null>(null);
  const settingsLoadedRef = useRef(false);
  const conversationKeyRef = useRef<string>(getConversationKey());
  const inlineChipRef = useRef<InlineChipController | null>(null);
  const [inlineChipMounted, setInlineChipMounted] = useState(false);
  const inlineChipMountedRef = useRef(false);
  const updateInlineChipMounted = useCallback((mounted: boolean) => {
    if (inlineChipMountedRef.current === mounted) return;
    inlineChipMountedRef.current = mounted;
    setInlineChipMounted(mounted);
  }, []);
  const activeToolCallsRef = useRef<Set<string>>(new Set());
  const deliveringResultsRef = useRef(0);
  const uploadingFilesRef = useRef(0);
  const refreshInlineActivity = useCallback(() => {
    inlineChipRef.current?.setActivity(
      activeToolCallsRef.current.size,
      deliveringResultsRef.current > 0,
      uploadingFilesRef.current > 0,
    );
  }, []);
  const attachFileWithStatus = useCallback(async (file: File): Promise<boolean> => {
    uploadingFilesRef.current += 1;
    refreshInlineActivity();
    try {
      return await adapter.attachFile(file);
    } finally {
      uploadingFilesRef.current = Math.max(0, uploadingFilesRef.current - 1);
      refreshInlineActivity();
    }
  }, [adapter, refreshInlineActivity]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const enabledRef = useRef(enabledTools);
  enabledRef.current = enabledTools;

  const t = useMemo(
    () => createTranslator(effectiveLocale(settings.language, navigator.language)),
    [settings.language],
  );
  const tRef = useRef(t);
  tRef.current = t;

  const updatePendingCalls = useCallback(
    (updater: (prev: QueuedCall[]) => QueuedCall[]) => {
      const next = updater(pendingCallsRef.current);
      pendingCallsRef.current = next;
      setPendingCalls(next);
    },
    [],
  );

  /** Hands the budget back after any sign that a human is watching. */
  const clearAutoRoundPause = useCallback(() => {
    autoRoundsRef.current = resetAutoRounds();
    setAutoRounds(autoRoundsRef.current);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast(curr => (curr === msg ? null : curr));
    }, 3800);
  }, []);

  const getAssistantBlocks = useCallback((): { text: string; seen: SeenCalls; key?: string }[] => {
    if (!adapter.getLatestAssistantMessage) {
      return adapter.getLatestAssistantTexts().map(text => ({ text, seen: processedSignaturesRef.current }));
    }
    const reply = adapter.getLatestAssistantMessage() ?? recoveredReplyRef.current;
    if (!reply) return [];
    const seen = getReplySeenMap(processedRepliesRef.current, processedReplyKeysRef.current, reply.source, reply.key);
    return [{ text: reply.text, seen, key: reply.key }];
  }, [adapter]);

  const seedExistingHistoryCalls = useCallback(() => {
    const blocks = getAssistantBlocks();
    awaitingHistorySeedRef.current = !blocks.length && adapter.hasUnrenderedLatestTurn?.() === true;
    for (const { text, seen } of blocks) {
      for (const call of parseAnimaCalls(text)) {
        seen.set(call.parseError ? call.rawBlock : callSignature(call), 'history');
      }
    }
  }, [adapter, getAssistantBlocks]);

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
    if (!standalone) seedExistingHistoryCalls();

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

    const listener = (msg: RuntimeBroadcast, _sender: chrome.runtime.MessageSender, sendResponse: (response?: unknown) => void) => {
      if (msg?.type === 'ANIMA_OPEN_SETTINGS') {
        if (!isActive()) return;
        setTab('settings');
        setOpen(true);
        sendResponse({ ok: true });
        return;
      }
      if (!isActive()) return;
      if (msg?.type === 'ANIMA_STATE_UPDATED' && msg.snapshot) {
        setSnapshot(msg.snapshot);
        void syncEnablementFromTools(msg.snapshot.tools, true).catch(() => { isActive(); });
      } else if (msg?.type === 'ANIMA_SETTINGS_UPDATED' && msg.settings) {
        settingsRef.current = msg.settings;
        settingsLoadedRef.current = true;
        setSettings(msg.settings);
      }
    };
    chrome.runtime.onMessage.addListener(listener);

    // Recovery path of last resort. A push broadcast is only as reliable as
    // the moment it is sent: if the service worker was dormant (or killed
    // right after its last "connecting" broadcast), the page freezes on that
    // stale snapshot until a refresh. Any message from a content script wakes
    // the MV3 service worker, so this poll both converges a stale UI and
    // drives reconnect attempts while a chat tab is open — without betting on
    // chrome.alarms, whose firings Chrome may delay arbitrarily.
    const pollTimer = setInterval(() => {
      if (!mounted || !isActive()) return;
      void (async () => {
        try {
          const stateRes = await sendRuntime({ type: 'ANIMA_GET_STATE' });
          if (!mounted || !isActive() || !stateRes?.ok || !stateRes.snapshot) return;
          setSnapshot(stateRes.snapshot);
          await syncEnablementFromTools(stateRes.snapshot.tools, false);
        } catch {
          // Extension context reload
        }
      })();
    }, 10000);

    return () => {
      mounted = false;
      clearInterval(pollTimer);
      try {
        chrome.runtime.onMessage.removeListener(listener);
      } catch {
        // Chrome has already removed the listener when the context was invalidated.
      }
    };
  }, [isActive, seedExistingHistoryCalls, syncEnablementFromTools, standalone]);

  const insertAndMaybeSend = useCallback(
    (
      payloadText: string,
      tag?: string,
      conversation = getConversationKey(),
      allowAutoSend = true,
    ): Promise<void> => {
      const task = deliveryQueueRef.current
        .catch(() => {})
        .then(async () => {
          const canDeliver = () =>
            isActive() && adapter.isSameConversation(conversation, getConversationKey());
          if (!canDeliver() || !settingsRef.current.autoInsert) return;

          let textToInsert = payloadText;
          let attached = false;
          const plan = prepareResultDelivery(payloadText, {
            autoAttach: settingsRef.current.autoAttachLargeResults,
            threshold: settingsRef.current.largeResultThreshold,
            tag,
          });
          if (plan.mode === 'attachment') {
            const file = new File([plan.fileContent], plan.fileName, {
              type: 'text/plain;charset=utf-8',
            });
            attached = await attachFileWithStatus(file);
            if (!canDeliver()) return;
            if (attached) {
              textToInsert = plan.pointerText;
              showToast(
                `Attached ${plan.fileName} (${Math.max(1, Math.round(plan.fileContent.length / 1024))} KB)`,
              );
            }
          }

          const before = adapter.getInputText();
          if (!(await adapter.insertText(textToInsert))) {
            showToast(tRef.current('toastInsertFailed'));
            return;
          }
          if (!allowAutoSend || !settingsRef.current.autoSend) return;
          if (hasManualAttachmentHold(conversation)) {
            showToast(tRef.current('toastResultLeft'));
            return;
          }

          if (!isComposerEffectivelyEmpty(before)) {
            showToast(tRef.current('toastResultLeft'));
            return;
          }

          const canSend = () =>
            canDeliver() &&
            settingsRef.current.autoSend &&
            shouldAutoSendAfterInsert(before, adapter.getInputText(), textToInsert,
              hasManualAttachmentHold(conversation));
          const sent = await adapter.clickSendAsync(attached ? 14000 : 10000, canSend);
          if (!sent && canDeliver()) {
            const reason = adapter.getSendFailureReason?.();
            showToast(`${tRef.current('toastAutoSendSkipped')}${reason ? ` [${reason}]` : ''}`);
          }
        });
      deliveryQueueRef.current = task;
      return task;
    },
    [adapter, attachFileWithStatus, hasManualAttachmentHold, isActive, showToast],
  );

  const runBatchAndInsert = useCallback(
    async (calls: QueuedCall[]) => {
      if (!isActive() || calls.length === 0) return;

      const convKeyAtStart = getConversationKey();
      const uidSet = new Set(calls.map(c => c.uid));
      setRecords(prev => [
        ...calls.map(q => ({
          uid: q.uid,
          id: q.call.id,
          name: q.call.name,
          arguments: q.call.arguments,
          status: 'running' as const,
          timestamp: Date.now(),
        })),
        ...prev.filter(r => !uidSet.has(r.uid)),
      ]);

      for (const q of calls) activeToolCallsRef.current.add(q.uid);
      refreshInlineActivity();
      let outcomes: Awaited<ReturnType<typeof executeBatchCalls>>['outcomes'];
      let combinedMessage: string;
      try {
        const result = await executeBatchCalls(
          calls.map(q => q.call),
          async call => {
            try {
              const res = await sendRuntime({
                type: 'ANIMA_CALL_TOOL',
                name: call.name,
                arguments: call.arguments,
              });
              return {
                text: res?.ok ? String(res.text ?? '') : String(res?.error ?? 'Execution failed'),
                isError: !res?.ok || Boolean(res?.isError),
                attachment: res?.ok ? res.attachment : undefined,
              };
            } finally {
              const queued = calls.find(q => q.call === call);
              if (queued) activeToolCallsRef.current.delete(queued.uid);
              refreshInlineActivity();
            }
          },
        );
        outcomes = result.outcomes;
        combinedMessage = result.combinedMessage;
      } finally {
        for (const q of calls) activeToolCallsRef.current.delete(q.uid);
        refreshInlineActivity();
      }

      if (!isActive() || !adapter.isSameConversation(convKeyAtStart, getConversationKey())) {
        return;
      }

      // Put explicit attachment staging on the same queue as sending, so a
      // previously clicked Send cannot race with a newly staged manual file.
      if (outcomes.some(outcome => !outcome.isError && outcome.attachment)) {
        const holds = manualAttachmentHoldsRef.current;
        holds.set(convKeyAtStart, (holds.get(convKeyAtStart) ?? 0) + 1);
        const stageTask = deliveryQueueRef.current.catch(() => {}).then(async () => {
          // Stage file attachments only after the daemon has returned safe file
          // bytes, and only in the same conversation which initiated the request.
          for (const outcome of outcomes) {
            if (outcome.isError || !outcome.attachment) continue;
            if (!isActive() || !adapter.isSameConversation(convKeyAtStart, getConversationKey())) return;
            try {
              const data = outcome.attachment;
              if (!Number.isSafeInteger(data.size) || data.size < 0 || data.size > 8 * 1024 * 1024 ||
                  !data.fileName || /[/\\]/.test(data.fileName) || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.base64)) {
                throw new Error('Invalid or oversized file attachment payload');
              }
              const raw = atob(data.base64);
              if (raw.length !== data.size) throw new Error('Attachment size mismatch');
              const bytes = new Uint8Array(raw.length);
              for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
              const file = new File([bytes], data.fileName, { type: data.mimeType || 'application/octet-stream' });
              const accepted = await attachFileWithStatus(file);
              if (!isActive() || !adapter.isSameConversation(convKeyAtStart, getConversationKey())) return;
              if (!accepted) throw new Error('Web composer did not confirm the attachment');
              outcome.text = `Attachment staged in current conversation (NOT SENT): ${data.fileName} (${data.size} bytes). Review the attachment and send manually.`;
              showToast(`Staged ${data.fileName}; send manually`);
            } catch (err) {
              outcome.isError = true;
              outcome.text = `Attachment failed: ${err instanceof Error ? err.message : String(err)}. No upload success was confirmed.`;
              showToast(outcome.text);
            } finally {
              // Don't retain a second copy of base64 in the React activity history.
              outcome.attachment = undefined;
            }
          }
        });
        deliveryQueueRef.current = stageTask;
        try {
          await stageTask;
        } finally {
          holds.set(convKeyAtStart, Math.max(0, (holds.get(convKeyAtStart) ?? 1) - 1));
        }
        if (!isActive() || !adapter.isSameConversation(convKeyAtStart, getConversationKey())) return;
      }
      combinedMessage = formatBatchOutcomes(outcomes);

      const outcomeByUid = new Map(calls.map((q, idx) => [q.uid, outcomes[idx]]));
      setRecords(prev =>
        prev.map(r => {
          const hit = outcomeByUid.get(r.uid);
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

      deliveringResultsRef.current += 1;
      refreshInlineActivity();
      try {
        await insertAndMaybeSend(
          combinedMessage,
          calls[0]?.call.name ?? 'batch',
          convKeyAtStart,
          !calls.some(q => q.call.name === 'attach_file'),
        );
      } finally {
        deliveringResultsRef.current = Math.max(0, deliveringResultsRef.current - 1);
        refreshInlineActivity();
      }
    },
    [adapter, attachFileWithStatus, insertAndMaybeSend, isActive, refreshInlineActivity],
  );

  /**
   * Rejects a batch and tells the model once, so a denied or cancelled call is
   * never silently dropped (which would make the model retry it verbatim).
   */
  const rejectCalls = useCallback(
    (calls: QueuedCall[], reason: { recordText: string; blockText: string }) => {
      if (calls.length === 0) return;
      const uids = new Set(calls.map(c => c.uid));
      updatePendingCalls(prev => prev.filter(c => !uids.has(c.uid)));
      setRecords(prev =>
        prev.map(r =>
          uids.has(r.uid)
            ? { ...r, status: 'denied' as const, resultText: reason.recordText, isError: true }
            : r,
        ),
      );
      const block = calls
        .map(q => formatToolResultBlock(q.call.id, q.call.name, reason.blockText, true))
        .join('\n\n');
      void insertAndMaybeSend(block, calls[0]?.call.name);
    },
    [insertAndMaybeSend, updatePendingCalls],
  );

  /** Drops the countdown without notifying the model (conversation left / context gone). */
  const clearCountdown = useCallback(() => {
    countdownRef.current = null;
    inlineChipRef.current?.setCountdown(null);
    setCountdown(null);
  }, []);

  const takeCountdown = useCallback((): QueuedCall[] => {
    const state = countdownRef.current;
    clearCountdown();
    return state?.calls ?? [];
  }, [clearCountdown]);

  const cancelCountdown = useCallback(() => {
    rejectCalls(takeCountdown(), CANCEL_REASON);
  }, [rejectCalls, takeCountdown]);

  const runCountdownNow = useCallback(() => {
    const calls = takeCountdown();
    if (calls.length > 0) void runBatchAndInsert(calls);
  }, [runBatchAndInsert, takeCountdown]);

  const publishCountdown = useCallback((state: CountdownRunState) => {
    const parsedCalls = state.calls.map(q => q.call);
    inlineChipRef.current?.setCountdown(Math.max(0, state.remainingMs / 1000));
    setCountdown({
      label: describeCountdownBatch(parsedCalls),
      remainingMs: state.remainingMs,
      totalMs: state.totalMs,
      riskyNames: highRiskNames(parsedCalls),
      paused: document.hidden,
    });
  }, []);

  /**
   * Opens (or extends) the undo window. Calls detected while one is already
   * running join that batch, so a single assistant turn still executes once and
   * produces a single `<anima_result>`.
   */
  const startCountdown = useCallback(
    (calls: QueuedCall[], delayMs: number) => {
      const existing = countdownRef.current;
      const next: CountdownRunState = {
        calls: existing ? [...existing.calls, ...calls] : calls,
        remainingMs: Math.max(existing?.remainingMs ?? 0, delayMs),
        totalMs: Math.max(existing?.totalMs ?? 0, delayMs),
        conversationKey: existing?.conversationKey ?? getConversationKey(),
      };
      countdownRef.current = next;
      const uidSet = new Set(calls.map(c => c.uid));
      setRecords(prev => [
        ...calls.map(q => ({
          uid: q.uid,
          id: q.call.id,
          name: q.call.name,
          arguments: q.call.arguments,
          status: 'counting_down' as const,
          timestamp: Date.now(),
        })),
        ...prev.filter(r => !uidSet.has(r.uid)),
      ]);
      publishCountdown(next);
    },
    [publishCountdown],
  );

  const countdownActive = countdown !== null;

  useEffect(() => {
    if (!countdownActive) return;
    let lastTick = Date.now();

    // Chrome throttles background intervals to roughly once a minute, so the
    // first tick after returning to the tab would otherwise bill the whole
    // hidden stretch against the clock and drain it instantly. Restart the
    // measurement at the moment the tab becomes visible again.
    const onVisibility = () => {
      lastTick = Date.now();
      if (!document.hidden) {
        setCountdown(v => (v?.paused ? { ...v, paused: false } : v));
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const id = setInterval(() => {
      const now = Date.now();
      const elapsed = now - lastTick;
      lastTick = now;

      const state = countdownRef.current;
      if (!state) return;

      if (!isActive()) {
        clearCountdown();
        return;
      }

      const step = advanceCountdown(state.remainingMs, elapsed, document.hidden);
      if (step.action === 'hold') {
        setCountdown(v => (v && !v.paused ? { ...v, paused: true } : v));
        return;
      }

      // Leaving the conversation mid-countdown must not fire into the new one.
      if (!adapter.isSameConversation(state.conversationKey, getConversationKey())) {
        clearCountdown();
        return;
      }

      state.remainingMs = step.remainingMs;
      if (step.action === 'tick') {
        publishCountdown(state);
        return;
      }

      const batch = state.calls;
      clearCountdown();
      void runBatchAndInsert(batch);
    }, COUNTDOWN_TICK_MS);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(id);
    };
  }, [adapter, clearCountdown, countdownActive, isActive, publishCountdown, runBatchAndInsert]);

  // Never leave a timer or a chip badge behind when the mount goes away.
  useEffect(() => {
    return () => {
      clearCountdown();
      if (stableTimerRef.current) {
        clearTimeout(stableTimerRef.current);
        stableTimerRef.current = null;
      }
    };
  }, [clearCountdown]);

  const persistSettings = useCallback((patch: Partial<BridgeSettings>): BridgeSettings => {
    const next = migrateBridgeSettings({ ...settingsRef.current, ...patch });
    settingsRef.current = next;
    setSettings(next);
    void sendRuntime({ type: 'ANIMA_SAVE_SETTINGS', settings: next });
    return next;
  }, []);

  const flushPendingCallsWithPolicy = useCallback(
    (nextSettings: BridgeSettings) => {
      const queued = pendingCallsRef.current;
      if (queued.length === 0) return;

      const limit = nextSettings.maxAutoRounds;
      if (!canAutoRun(autoRoundsRef.current, limit)) return;

      const policy = approvalPolicyFromSettings(nextSettings);
      const instantQueued: QueuedCall[] = [];
      const countdownQueued: QueuedCall[] = [];
      const remainingManual: QueuedCall[] = [];
      let delayMs = 0;

      for (const q of queued) {
        const resolved = resolveTier(q.call.name, policy);
        if (resolved.tier === 'instant') {
          instantQueued.push(q);
        } else if (resolved.tier === 'countdown') {
          countdownQueued.push(q);
          delayMs = Math.max(delayMs, resolved.delayMs);
        } else {
          remainingManual.push(q);
        }
      }

      if (instantQueued.length === 0 && countdownQueued.length === 0) return;

      updatePendingCalls(() => remainingManual);

      const { state, justPaused } = registerAutoRound(autoRoundsRef.current, limit);
      autoRoundsRef.current = state;
      setAutoRounds(state);
      if (justPaused) {
        showToast(tRef.current('toastAutomationPaused', { limit }));
      }

      if (countdownQueued.length > 0) {
        startCountdown(countdownQueued, delayMs);
      }
      if (instantQueued.length > 0) {
        void runBatchAndInsert(instantQueued);
      }
    },
    [runBatchAndInsert, showToast, startCountdown, updatePendingCalls],
  );

  const enableFullAuto = useCallback(() => {
    clearAutoRoundPause();
    const next = persistSettings({
      approvalMode: 'instant',
      autoExecute: true,
      confirmHighRisk: false,
      autoInsert: true,
      autoSend: true,
    });
    flushPendingCallsWithPolicy(next);
    showToast(tRef.current('toastFullAutoEnabled'));
  }, [clearAutoRoundPause, flushPendingCallsWithPolicy, persistSettings, showToast]);

  const disableFullAuto = useCallback(() => {
    const next = persistSettings({
      approvalMode: 'countdown',
      autoExecute: false,
      confirmHighRisk: true,
      autoSend: false,
    });
    flushPendingCallsWithPolicy(next);
    showToast(tRef.current('toastFullAutoDisabled'));
  }, [flushPendingCallsWithPolicy, persistSettings, showToast]);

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
          processedReplyKeysRef.current.clear();
          recoveredReplyRef.current = null;
          wasGeneratingRef.current = false;
          recoveryRef.current = { pending: false, attempts: 0, inFlight: false, nextAt: 0 };
          pendingStableScanRef.current = null;
          if (stableTimerRef.current) {
            clearTimeout(stableTimerRef.current);
            stableTimerRef.current = null;
          }
          clearCountdown();
          // A new conversation is a fresh start for the automation budget too.
          autoRoundsRef.current = resetAutoRounds();
          setAutoRounds(autoRoundsRef.current);
          updatePendingCalls(() => []);
          setRecords([]);
          seedExistingHistoryCalls();
          return;
        }
      }

      if (adapter.isGenerating()) {
        if (!wasGeneratingRef.current) {
          for (const [key, pending] of manualAttachmentHoldsRef.current) {
            if (pending === 0 && adapter.isSameConversation(key, currentKey)) {
              manualAttachmentHoldsRef.current.delete(key);
            }
          }
          recoveredReplyRef.current = null;
          pendingStableScanRef.current = null;
          recoveryRef.current = { pending: false, attempts: 0, inFlight: false, nextAt: 0 };
          awaitingHistorySeedRef.current = false;
        }
        wasGeneratingRef.current = true;
        return;
      }

      if (wasGeneratingRef.current) {
        wasGeneratingRef.current = false;
        recoveryRef.current = { pending: Boolean(adapter.recoverLatestAssistantMessage), attempts: 0, inFlight: false, nextAt: 0 };
      }

      const blocks = getAssistantBlocks();
      const recovery = recoveryRef.current;
      if (blocks.length) recovery.pending = false;
      // Never run history just because scrolling mounted it after extension startup.
      if (awaitingHistorySeedRef.current && blocks.length) {
        seedExistingHistoryCalls();
        if (!forceIncludeExisting) return;
      }
      if (!blocks.length && recovery.pending && !recovery.inFlight && recovery.attempts < 2 && Date.now() >= recovery.nextAt && !document.hidden && adapter.hasUnrenderedLatestTurn?.() && adapter.recoverLatestAssistantMessage) {
        recovery.inFlight = true;
        recovery.attempts += 1;
        const canContinue = () => isActive() && recoveryRef.current === recovery && adapter.isSameConversation(currentKey, getConversationKey());
        void adapter.recoverLatestAssistantMessage(canContinue).then(reply => {
          if (reply && canContinue() && !adapter.isGenerating()) {
            recoveredReplyRef.current = reply;
            recovery.pending = false;
          }
        }).catch(() => {}).finally(() => {
          recovery.inFlight = false;
          recovery.nextAt = Date.now() + 1000;
          if (canContinue()) scanDomCallsRef.current(false);
        });
        return;
      }
      const pendingValid: Array<{ call: ParsedToolCall; seen: SeenCalls; sig: string }> = [];
      const pendingErrors: Array<{ call: ParsedToolCall; seen: SeenCalls; sig: string }> = [];

      for (const { text, seen } of blocks) {
        for (const call of parseAnimaCalls(text)) {
          const sig = call.parseError ? call.rawBlock : callSignature(call);
          const previous = seen.get(sig);
          const recheckingHistory = forceIncludeExisting &&
            (!adapter.getLatestAssistantMessage || previous === 'history');
          if (previous && !recheckingHistory) continue;
          if (call.parseError) {
            pendingErrors.push({ call, seen, sig });
          } else {
            pendingValid.push({ call, seen, sig });
          }
        }
      }

      if (pendingValid.length === 0 && pendingErrors.length === 0) {
        pendingStableScanRef.current = null;
        return;
      }

      if (!forceIncludeExisting) {
        const snapshotText = blocks.map(b => `${b.key ?? ''}\n${b.text}`).join('\n\n---\n\n');
        const now = Date.now();
        const prevStable = pendingStableScanRef.current;
        if (!prevStable || prevStable.text !== snapshotText) {
          pendingStableScanRef.current = { text: snapshotText, since: now };
          if (stableTimerRef.current) clearTimeout(stableTimerRef.current);
          stableTimerRef.current = setTimeout(() => {
            stableTimerRef.current = null;
            scanDomCallsRef.current(false);
          }, 320);
          return;
        }
        if (now - prevStable.since < 300) {
          if (!stableTimerRef.current) {
            stableTimerRef.current = setTimeout(() => {
              stableTimerRef.current = null;
              scanDomCallsRef.current(false);
            }, 310 - (now - prevStable.since));
          }
          return;
        }
      }

      pendingStableScanRef.current = null;
      if (stableTimerRef.current) {
        clearTimeout(stableTimerRef.current);
        stableTimerRef.current = null;
      }

      for (const item of pendingErrors) item.seen.set(item.sig, 'detected');
      for (const item of pendingValid) item.seen.set(item.sig, 'detected');

      const limit = settingsRef.current.maxAutoRounds;
      let turnRoundRegistered = false;

      if (pendingErrors.length > 0) {
        const errorRecords: CallExecutionRecord[] = pendingErrors.map(item => ({
          uid: nextUid(),
          id: item.call.id,
          name: item.call.name,
          arguments: item.call.arguments,
          status: 'error',
          resultText: item.call.parseError,
          isError: true,
          timestamp: Date.now(),
        }));
        setRecords(prev => [...errorRecords, ...prev]);

        if (settingsRef.current.autoInsert) {
          const feedback = pendingErrors.map(item => formatParseErrorFeedback(item.call)).join('\n\n');
          let allowSend = settingsRef.current.autoSend;
          if (allowSend) {
            if (!canAutoRun(autoRoundsRef.current, limit)) {
              allowSend = false;
            } else {
              const { state, justPaused } = registerAutoRound(autoRoundsRef.current, limit);
              autoRoundsRef.current = state;
              setAutoRounds(state);
              turnRoundRegistered = true;
              if (justPaused) {
                showToast(tRef.current('toastAutomationPaused', { limit }));
              }
            }
          }
          void insertAndMaybeSend(feedback, 'parse-error', getConversationKey(), allowSend);
          showToast(tRef.current('toastParseErrorSent'));
        }
      }

      if (pendingValid.length === 0) return;

      const policy = approvalPolicyFromSettings(settingsRef.current);
      const instantQueued: QueuedCall[] = [];
      const countdownQueued: QueuedCall[] = [];
      const manualQueued: QueuedCall[] = [];
      let delayMs = 0;

      for (const item of pendingValid) {
        const queued: QueuedCall = { uid: nextUid(), call: item.call };
        const resolved = resolveTier(item.call.name, policy);
        if (resolved.tier === 'instant') {
          instantQueued.push(queued);
        } else if (resolved.tier === 'manual') {
          manualQueued.push(queued);
        } else {
          countdownQueued.push(queued);
          delayMs = Math.max(delayMs, resolved.delayMs);
        }
      }

      // The automation brake. Once the budget is spent, everything that would
      // have run on its own falls back to manual approval instead — the loop
      // stops advancing rather than stopping dead, so nothing is lost.
      const braked = !turnRoundRegistered && !canAutoRun(autoRoundsRef.current, limit);
      const autoToManual = braked ? [...countdownQueued, ...instantQueued] : [];
      const allManual = [...manualQueued, ...autoToManual];

      if (allManual.length > 0) {
        updatePendingCalls(prev => [...prev, ...allManual]);
        setRecords(prev => [
          ...allManual.map(q => ({
            uid: q.uid,
            id: q.call.id,
            name: q.call.name,
            arguments: q.call.arguments,
            status: 'awaiting_approval' as const,
            timestamp: Date.now(),
          })),
          ...prev,
        ]);
      }

      if (braked) return;

      // One assistant turn handled without a human is one round, whether it
      // went through the countdown or ran instantly.
      if (!turnRoundRegistered && (countdownQueued.length > 0 || instantQueued.length > 0)) {
        const { state, justPaused } = registerAutoRound(autoRoundsRef.current, limit);
        autoRoundsRef.current = state;
        setAutoRounds(state);
        if (justPaused) {
          showToast(tRef.current('toastAutomationPaused', { limit }));
        }
      }

      if (countdownQueued.length > 0) {
        startCountdown(countdownQueued, delayMs);
      }

      if (instantQueued.length > 0) {
        void runBatchAndInsert(instantQueued);
      }
    },
    [
      adapter,
      clearCountdown,
      getAssistantBlocks,
      insertAndMaybeSend,
      isActive,
      nextUid,
      runBatchAndInsert,
      seedExistingHistoryCalls,
      showToast,
      startCountdown,
      updatePendingCalls,
    ],
  );
  scanDomCallsRef.current = scanDomCalls;

  const syncInlineChip = useCallback(() => {
    if (!inlineChipRef.current) {
      inlineChipRef.current = new InlineChipController();
    }
    try {
      inlineChipRef.current.sync({
        // Only mount the tool-count chip on a healthy connection: an error /
        // disconnected daemon must not leave a noisy chip in the composer.
        enabled: settingsRef.current.showInlineChip && snapshot.status === 'connected',
        anchor: adapter.getInlineAnchor(),
        status: snapshot.status,
        enabledCount: enabledTools.size,
        totalCount: snapshot.counts.total,
        pendingAuthCount: snapshot.pendingGrants.length + pendingCalls.length,
        activeCallCount: activeToolCallsRef.current.size,
        deliveringResults: deliveringResultsRef.current > 0,
        uploadingFile: uploadingFilesRef.current > 0,
        theme: effectiveTheme,
        onOpenSidebar: () => setOpen(true),
      });
      updateInlineChipMounted(inlineChipRef.current.isMounted());
    } catch {
      // Host DOM mutations or Trusted Types policies must not unmount the sidebar
      updateInlineChipMounted(false);
    }
  }, [
    adapter,
    effectiveTheme,
    enabledTools.size,
    updateInlineChipMounted,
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
    if (standalone) return;
    let frame: number | undefined;
    const scan = () => {
      frame = undefined;
      if (!isActive()) return;
      try {
        scanDomCalls();
      } catch {
        // Keep observer alive across transient site DOM errors
      }
      try {
        syncInlineChip();
      } catch {
        // Keep observer alive across transient anchor errors
      }
    };
    const scheduleScan = () => {
      frame ??= requestAnimationFrame(scan);
    };
    const observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-talvt-turn-state', 'data-final-response', 'data-content-search-unit-key', 'aria-busy', 'aria-disabled', 'disabled', 'data-testid'],
    });
    const interval = setInterval(() => {
      if (isActive()) scheduleScan();
    }, 600);
    return () => {
      observer.disconnect();
      clearInterval(interval);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [isActive, scanDomCalls, syncInlineChip, standalone]);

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
      showToast(tRef.current('toastCapabilityDenied'));
      const block = formatToolResultBlock(
        grant.id,
        'propose_capability',
        `User DENIED capability request (${grant.action.kind}). Do not retry without explicit user instruction.`,
        true,
      );
      await insertAndMaybeSend(block);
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
    const ok = await adapter.insertText(instructions);
    showToast(
      ok
        ? `Inserted ${targetTools.length} tool specs${routedQuery ? ' (BM25 routed)' : ''}`
        : 'Could not locate chat input box',
    );
  };


  // Approving or denying is a human in the loop, which is exactly what the
  // brake was waiting for: give the budget back.
  const handleApproveCall = (queued: QueuedCall) => {
    updatePendingCalls(prev => prev.filter(c => c.uid !== queued.uid));
    clearAutoRoundPause();
    void runBatchAndInsert([queued]);
  };

  const handleApproveAndAutoAllow = () => {
    enableFullAuto();
  };

  const handleDenyCall = (queued: QueuedCall) => {
    clearAutoRoundPause();
    rejectCalls([queued], DENY_REASON);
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
        className="anima-card anima-card-grant"
      >
        <div className="anima-group-title anima-grant-title">
          <span>Capability Request</span>
          <span className="anima-badge forged">{a.kind}</span>
        </div>
        <div className="anima-strong" style={{ fontWeight: 700, marginBottom: 4 }}>{headline}</div>
        <div className="anima-secondary" style={{ fontSize: 12, marginBottom: 4 }}>{grant.reason}</div>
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
    if (!items.length) return null;
    return <section className="anima-settings-section" key={title} aria-label={title}>
      <h2 className="anima-settings-heading anima-list-heading"><span>{title}</span><span>{items.length}</span></h2>
      <div className="anima-list-panel">
        {items.map(tool => {
          const isExpanded = expandedTool === tool.name;
          return <div key={tool.name} className={`anima-tool-row${isExpanded ? ' expanded' : ''}`}>
            <div className="anima-tool-header">
              <button type="button" className="anima-tool-expand" aria-expanded={isExpanded} title={tool.name} onClick={() => setExpandedTool(isExpanded ? null : tool.name)}>
                <svg className="anima-tool-chevron" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
                <span className="anima-tool-copy"><span className="anima-tool-title">{tool.name}{tool.origin !== 'builtin' && <span className={`anima-badge ${badgeClass}`}>{tool.origin === 'forged' ? tool.runtime ?? 'forged' : tool.upstream_name ?? 'upstream'}</span>}</span><span className="anima-tool-description">{tool.description}</span></span>
              </button>
              <label className="anima-toggle anima-tool-switch"><input type="checkbox" aria-label={tool.name} checked={enabledTools.has(tool.name)} onChange={() => toggleTool(tool.name)} /></label>
            </div>
            {isExpanded && <div className="anima-tool-details">
              <pre className="anima-pre">{JSON.stringify(tool.inputSchema, null, 2)}</pre>
              {tool.origin === 'forged' && tool.code && <pre className="anima-pre">{tool.code}</pre>}
              {tool.origin === 'forged' && <button className="anima-btn danger" onClick={() => void handleUnforge(tool.name)}>Unforge Tool</button>}
            </div>}
          </div>;
        })}
      </div>
    </section>;
  };

  const totalPendingBadge = snapshot.pendingGrants.length + pendingCalls.length;

  const extVersion = bridgeVersion();
  // The extension release is always available; a daemon version is only
  // trustworthy once the current endpoint has completed its handshake.
  const connectedDaemonVersion = snapshot.status === 'connected' ? snapshot.daemonVersion : undefined;
  const versionMismatch = isVersionMismatch(extVersion, connectedDaemonVersion);
  const brakeOn = isBrakeEnabled(settings.maxAutoRounds);
  const isFullAuto =
    settings.approvalMode === 'instant' &&
    !settings.confirmHighRisk &&
    settings.autoInsert &&
    settings.autoSend;

  /**
   * The cancel affordance has to be reachable without opening the drawer,
   * otherwise the countdown is invisible most of the time and degrades into
   * plain instant execution.
   */
  const renderCountdownBar = (inline: boolean) => {
    if (!countdown) return null;
    const seconds = Math.max(0, countdown.remainingMs / 1000);
    const percent =
      countdown.totalMs > 0
        ? Math.max(0, Math.min(100, (countdown.remainingMs / countdown.totalMs) * 100))
        : 0;
    const risky = countdown.riskyNames.length > 0;
    return (
      <div
        className={`anima-countdown${inline ? ' inline' : ''}${risky ? ' high-risk' : ''}`}
        role="alert"
        aria-live="assertive"
      >
        <div className="anima-countdown-row">
          <span className="anima-countdown-clock">{seconds.toFixed(1)}s</span>
          <span className="anima-countdown-label" title={countdown.label}>
            Auto-running {countdown.label}
          </span>
          <button className="anima-btn danger" onClick={cancelCountdown}>
            Cancel
          </button>
          <button className="anima-btn primary" onClick={runCountdownNow}>
            Run now
          </button>
        </div>
        <div className="anima-countdown-track">
          <div className="anima-countdown-fill" style={{ width: `${percent}%` }} />
        </div>
        {risky && (
          <div className="anima-countdown-detail">
            high-risk: {countdown.riskyNames.join(', ')}
          </div>
        )}
        {countdown.paused && (
          <div className="anima-countdown-paused">
            Paused while this tab is in the background.
          </div>
        )}
      </div>
    );
  };

  if (!open) {
    return (
      <>
        <button className="anima-fab" style={{ display: !settings.showInlineChip || snapshot.status !== 'connected' || inlineChipMounted ? 'none' : undefined }} onClick={() => setOpen(true)}>
          <AnimaMarkIcon size={16} />
          <span className={`anima-dot ${snapshot.status}`} />
          <span>{t('pill')}</span>
          <span style={{ opacity: 0.72, fontWeight: 500 }}>
            ({enabledTools.size}/{snapshot.counts.total})
          </span>
          {totalPendingBadge > 0 && (
            <span className="anima-badge forged">
              {totalPendingBadge} {t('authBadge')}
            </span>
          )}
        </button>
        {renderCountdownBar(false)}
        {toast && (
          <div className="anima-toast anima-toast-floating" role="status">{toast}</div>
        )}
      </>
    );
  }


  return (
    <div className={`anima-drawer${standalone ? ' anima-standalone' : ''}`}>
      <div className="anima-header">
        <div className="anima-brand">
          <AnimaMarkIcon size={18} />
          <span className={`anima-dot ${snapshot.status}`} />
          <span>{t('brand')}</span>
          <span className="anima-header-version" title={`${t('versionBridge')} v${extVersion}`}>
            v{extVersion}
          </span>
          {!standalone && <span className="anima-site-pill">
            {adapter.label}
            {adapter.subMode?.() ? ` · ${adapter.subMode()}` : ''}
          </span>}
        </div>
        {!standalone && <button className="anima-btn anima-close-button" type="button" title={t('hide')} aria-label={t('hide')} onClick={() => setOpen(false)}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>}
      </div>

      {/* A single extension version in the header; the daemon's independently
          negotiated version belongs next to its endpoint settings. */}

      {!standalone && <div className="anima-tabs">
        <button
          className={`anima-tab ${tab === 'activity' ? 'active' : ''}`}
          onClick={() => setTab('activity')}
        >
          {t('tabActivity')} {totalPendingBadge > 0 ? `(${totalPendingBadge})` : ''}
        </button>
        <button
          className={`anima-tab ${tab === 'tools' ? 'active' : ''}`}
          onClick={() => setTab('tools')}
        >
          {t('tabTools')} ({snapshot.counts.total})
        </button>
        <button
          className={`anima-tab ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => setTab('settings')}
        >
          {t('tabSettings')}
        </button>
      </div>}

      <div className="anima-body">
        {renderCountdownBar(true)}
        {toast && <div className="anima-toast" role="status">{toast}</div>}
        {snapshot.error && (
          <div className="anima-card anima-card-error">
            {snapshot.error}
          </div>
        )}

        {/* The brake has engaged: say so wherever the user happens to be. */}
        {autoRounds.paused && brakeOn && (
          <div className="anima-card anima-card-warn">
            <div className="anima-group-title anima-warn-text">
              <span>{t('autoRunsPausedTitle')}</span>
            </div>
            <div className="anima-secondary" style={{ fontSize: 12, marginTop: 4 }}>
              {t('autoRunsPausedBody', { limit: settings.maxAutoRounds })}
            </div>
            <button
              className="anima-btn primary"
              style={{ marginTop: 8 }}
              onClick={() => {
                clearAutoRoundPause();
                showToast(t('toastAutomationResumed'));
              }}
            >
              {t('resumeAutomation')}
            </button>
          </div>
        )}

        {/* Always surface pending Capability Authorizations across tabs */}
        {!standalone && snapshot.pendingGrants.map(renderGrantCard)}

        {tab === 'tools' && (
          <>
            <div className="anima-toolbar">
              <input
                className="anima-input"
                placeholder={t('searchPlaceholder')}
                aria-label={t('searchPlaceholder')}
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <button
                className="anima-btn"
                onClick={() => void sendRuntime({ type: 'ANIMA_REFRESH_TOOLS' })}
              >
                {t('refresh')}
              </button>
            </div>
            <div className="anima-toolbar anima-tools-summary anima-muted" style={{ justifyContent: 'space-between', fontSize: 11 }}>
              <span>
                {t('enabledCount')}: {enabledTools.size}/{snapshot.counts.total}
              </span>
              <span style={{ display: 'flex', gap: 6 }}>
                <button className="anima-btn" onClick={handleEnableAll}>{t('all')}</button>
                <button className="anima-btn" onClick={handleDisableAll}>{t('none')}</button>
              </span>
            </div>

            {renderToolGroup(t('groupForged'), grouped.forged, 'forged')}
            {renderToolGroup(t('groupUpstream'), grouped.upstream, 'upstream')}
            {renderToolGroup(t('groupBuiltin'), grouped.builtin, 'builtin')}
          </>
        )}

        {tab === 'activity' && (
          <>
            <div className="anima-toolbar anima-activity-toolbar" style={{ justifyContent: 'space-between' }}>
              <button className="anima-btn" onClick={() => scanDomCalls(true)}>
                {t('rescanLatest')}
              </button>
              <button className="anima-btn" onClick={() => void handleLoadAudit()}>
                {showAudit ? t('hideDaemonAudit') : t('daemonAudit')}
              </button>
            </div>

            {showAudit && (
              <div className="anima-card">
                <div className="anima-group-title">
                  <span>{t('recentDaemonAudit')}</span>
                  <span>{auditEntries.length}</span>
                </div>
                <pre className="anima-pre">
                  {auditEntries.length === 0
                    ? t('noAuditRecords')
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
              <div className="anima-card anima-card-warn">
                <div className="anima-group-title anima-warn-text">
                  <span>{t('awaitingApproval')}</span>
                  <span>{pendingCalls.length}</span>
                </div>
                {pendingCalls.map(queued => (
                  <div key={queued.uid} className="anima-row-divider">
                    <div style={{ fontWeight: 600 }}>
                      {queued.call.name}{' '}
                      {HIGH_RISK_TOOLS.has(queued.call.name) && (
                        <span className="anima-badge danger">
                          {t('highRisk')}
                        </span>
                      )}
                    </div>
                    <details className="anima-activity-arguments" open={HIGH_RISK_TOOLS.has(queued.call.name)}>
                      <summary>{t('callArguments')}</summary>
                      <pre className="anima-pre">{JSON.stringify(queued.call.arguments, null, 2)}</pre>
                    </details>
                    <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                      <button className="anima-btn primary" onClick={() => handleApproveCall(queued)}>
                        {t('approveAndRun')}
                      </button>
                      <button className="anima-btn" onClick={handleApproveAndAutoAllow}>
                        {t('approveAndAutoAllow')}
                      </button>
                      <button className="anima-btn danger" onClick={() => handleDenyCall(queued)}>
                        {t('deny')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {records.length === 0 ? (
              <div className="anima-list-panel anima-empty-state anima-muted">{t('noToolCalls')}</div>
            ) : (
              <section className="anima-settings-section"><h2 className="anima-settings-heading anima-list-heading">{t('recentCalls')}<span>{records.length}</span></h2><div className="anima-list-panel anima-activity-list" aria-label={t('recentCalls')}>
                {records.map(rec => (
                  <details key={rec.uid} className="anima-activity-entry" data-status={rec.status}>
                    <summary className="anima-activity-summary">
                      <span className="anima-activity-indicator" aria-hidden="true" />
                      <span className="anima-activity-name" title={rec.name}>{rec.name}</span>
                      <span className="anima-activity-meta">
                        {rec.status}{rec.durationMs !== undefined ? ` · ${rec.durationMs}ms` : ''}
                      </span>
                      <svg className="anima-activity-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
                    </summary>
                    {rec.resultText && <pre className="anima-pre anima-activity-result">{rec.resultText}</pre>}
                  </details>
                ))}
              </div></section>
            )}
          </>
        )}

        {tab === 'settings' && (
          <div className="anima-settings-layout">
            <section className="anima-settings-section" aria-label={t('settingsAppearance')}>
              <h2 className="anima-settings-heading">{t('settingsAppearance')}</h2>
              <div className="anima-settings-panel">
              <ThemedSelect label={t('theme')} leading={<><span className="anima-settings-label">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>
                  <span>{t('theme')}</span>
                </span></>} value={settings.theme} options={[{value:'auto',label:t('themeAutoShort')},{value:'light',label:t('themeLightShort')},{value:'dark',label:t('themeDarkShort')}]} onChange={value => persistSettings({ theme: value as ThemePreference })} />
              <ThemedSelect label={t('language')} leading={<><span className="anima-settings-label">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.5 3.6 5.5 3.6 9S14.5 18.5 12 21c-2.5-2.5-3.6-5.5-3.6-9S9.5 5.5 12 3Z"/></svg>
                  <span>{t('language')}</span>
                </span></>} value={settings.language} options={LANGUAGE_OPTIONS} onChange={value => persistSettings({ language: value as LanguagePreference })} />
            <label className="anima-toggle">
              <span>{t('showInlineChip')}</span>
              <input
                type="checkbox"
                checked={settings.showInlineChip}
                onChange={e => persistSettings({ showInlineChip: e.target.checked })}
              />
            </label>
              </div>
            </section>
            <section className="anima-settings-section" aria-label={t('settingsConnection')}>
              <h2 className="anima-settings-heading">{t('settingsConnection')}</h2>
              <div className="anima-settings-panel">
              <div className={`anima-settings-connection-summary${versionMismatch && connectedDaemonVersion ? ' mismatch' : ''}`} role="status">
                <div className="anima-settings-connection-main">
                  <span className={`anima-connection-dot ${snapshot.status}`} aria-hidden="true" />
                  <span className="anima-settings-connection-name">Anima daemon</span>
                  <span className="anima-muted anima-settings-connection-status">{snapshot.status}</span>
                </div>
              {versionMismatch && connectedDaemonVersion && (
                <div className="anima-warn-text" style={{ fontSize: 11, marginTop: 6 }} role="status">
                  {t('versionMismatch', { bridge: extVersion, daemon: connectedDaemonVersion })}
                  <div className="anima-muted" style={{ marginTop: 4 }}>
                    {t('versionsReloadHint')}
                  </div>
                </div>
              )}
            </div>

              <details className="anima-settings-details">
                <summary>{t('endpointUri')}<span aria-hidden="true">›</span></summary>
                <div className="anima-settings-detail-body">
            <ThemedSelect label={t('transport')} value={settings.transport} options={[{value:'websocket',label:t('transportWs')},{value:'sse',label:t('transportSse')}]} onChange={value => {
                  const transport = value as 'websocket' | 'sse';
                  setSettings(s => ({
                    ...s,
                    transport,
                    serverUrl: switchTransportUrl(s.serverUrl, transport),
                  }));
                }} />

            <label style={{ fontSize: 12 }}>
              {t('endpointUri')}
              <input
                className="anima-input"
                style={{ marginTop: 4 }}
                value={settings.serverUrl}
                onChange={e => setSettings(s => ({ ...s, serverUrl: e.target.value }))}
              />
            </label>

            <label style={{ fontSize: 12 }}>
              {t('authToken')}
              <input
                className="anima-input"
                type="password"
                style={{ marginTop: 4 }}
                placeholder={t('authTokenPlaceholder')}
                value={settings.authToken}
                onChange={e => setSettings(s => ({ ...s, authToken: e.target.value }))}
              />
            </label>



              <div className="anima-settings-actions">
                <button
                  type="button"
                  className="anima-btn primary"
                  style={{ flex: 1 }}
                  onClick={async () => {
                    await sendRuntime({ type: 'ANIMA_RECONNECT', settings });
                    showToast(t('toastSaved'));
                  }}
                >
                  {t('saveReconnect')}
                </button>
                <button
                  type="button"
                  className="anima-btn"
                  onClick={() => void sendRuntime({ type: 'ANIMA_DISCONNECT' })}
                >
                  {t('disconnect')}
                </button>
              </div>
                </div>
              </details>
              </div>
            </section>
            <section className="anima-settings-section" aria-label={t('settingsExecution')}>
              <h2 className="anima-settings-heading">{t('settingsExecution')}</h2>
              <div className="anima-settings-panel">
              <label className="anima-toggle anima-settings-full-auto">
                <span className="anima-settings-full-auto-copy">
                  <strong>{t('fullAutoTitle')}</strong>
                  <small>{t('fullAutoDesc')}</small>
                </span>
                <input
                  type="checkbox"
                  aria-label={t('fullAutoTitle')}
                  checked={isFullAuto}
                  onChange={e => e.target.checked ? enableFullAuto() : disableFullAuto()}
                />
              </label>

            <ThemedSelect label={t('approvalMode')} value={settings.approvalMode} options={[{value:'manual',label:t('modeManual')},{value:'countdown',label:t('modeCountdown')},{value:'instant',label:t('modeInstant')}]} onChange={value => {
                  const approvalMode = value as ApprovalMode;
                  const next = persistSettings({
                    approvalMode,
                    autoExecute: approvalMode === 'instant',
                  });
                  flushPendingCallsWithPolicy(next);
                }} />

            {settings.approvalMode !== 'manual' && settings.confirmHighRisk && (
              <div className="anima-hint-warn">
                <div>{t('highRiskStillBlockedHint')}</div>
                <button
                  className="anima-btn"
                  style={{ marginTop: 6 }}
                  onClick={() => {
                    const next = persistSettings({ confirmHighRisk: false });
                    flushPendingCallsWithPolicy(next);
                  }}
                >
                  {t('disableHighRiskGuard')}
                </button>
              </div>
            )}

            {settings.approvalMode === 'countdown' && (
              <>
                <label style={{ fontSize: 12 }}>
                  {t('countdownMs')}
                  <input
                    className="anima-input"
                    type="number"
                    min={MIN_COUNTDOWN_MS}
                    max={MAX_COUNTDOWN_MS}
                    step={500}
                    style={{ marginTop: 4 }}
                    value={settings.countdownMs}
                    onChange={e =>
                      persistSettings({
                        countdownMs: clampCountdownMs(
                          e.target.value,
                          DEFAULT_BRIDGE_SETTINGS.countdownMs,
                        ),
                      })
                    }
                  />
                </label>

                {!settings.confirmHighRisk && (
                  <label style={{ fontSize: 12 }}>
                    {t('highRiskCountdownMs')}
                    <input
                      className="anima-input"
                      type="number"
                      min={MIN_COUNTDOWN_MS}
                      max={MAX_COUNTDOWN_MS}
                      step={1000}
                      style={{ marginTop: 4 }}
                      value={settings.highRiskCountdownMs}
                      onChange={e =>
                        persistSettings({
                          highRiskCountdownMs: clampCountdownMs(
                            e.target.value,
                            DEFAULT_BRIDGE_SETTINGS.highRiskCountdownMs,
                          ),
                        })
                      }
                    />
                  </label>
                )}

                <label className="anima-toggle">
                  <span>{t('skipReadOnly')}</span>
                  <input
                    type="checkbox"
                    checked={settings.readOnlyInstant}
                    onChange={e => {
                      const next = persistSettings({ readOnlyInstant: e.target.checked });
                      flushPendingCallsWithPolicy(next);
                    }}
                  />
                </label>
              </>
            )}

            <label style={{ fontSize: 12 }}>
              {t('maxAutoRounds')}
              <input
                className="anima-input"
                type="number"
                min={0}
                max={1000}
                step={1}
                style={{ marginTop: 4 }}
                value={settings.maxAutoRounds}
                onChange={e =>
                  persistSettings({
                    maxAutoRounds: clampMaxAutoRounds(e.target.value),
                  })
                }
              />
              <div className="anima-muted" style={{ marginTop: 3, fontSize: 11 }}>
                {t('maxAutoRoundsHint')}
                {brakeOn && (
                  <>
                    {' '}
                    <strong>
                      {t('autoRoundsBadge', {
                        used: autoRounds.used,
                        limit: settings.maxAutoRounds,
                      })}
                    </strong>
                  </>
                )}
              </div>
            </label>

            <label className="anima-toggle">
              <span>{t('requireHighRisk')}</span>
              <input
                type="checkbox"
                checked={settings.confirmHighRisk}
                onChange={e => {
                  const next = persistSettings({ confirmHighRisk: e.target.checked });
                  flushPendingCallsWithPolicy(next);
                }}
              />
            </label>

              </div>
            </section>
            <section className="anima-settings-section" aria-label={t('settingsWorkflow')}>
              <h2 className="anima-settings-heading">{t('settingsWorkflow')}</h2>
              <div className="anima-settings-panel">
            <label className="anima-toggle">
              <span>{t('autoInsert')}</span>
              <input
                type="checkbox"
                checked={settings.autoInsert}
                onChange={e => persistSettings({ autoInsert: e.target.checked })}
              />
            </label>

            <label className="anima-toggle">
              <span>{t('autoSend')}</span>
              <input
                type="checkbox"
                checked={settings.autoSend}
                onChange={e => persistSettings({ autoSend: e.target.checked })}
              />
            </label>


            <label className="anima-toggle">
              <span>{t('autoAttachLarge')}</span>
              <input
                type="checkbox"
                checked={settings.autoAttachLargeResults}
                onChange={e =>
                  persistSettings({ autoAttachLargeResults: e.target.checked })
                }
              />
            </label>

            {settings.autoAttachLargeResults && (
              <label style={{ fontSize: 12 }}>
                {t('attachmentThreshold')}
                <input
                  className="anima-input"
                  type="number"
                  min={2000}
                  step={1000}
                  style={{ marginTop: 4 }}
                  value={settings.largeResultThreshold}
                  onChange={e =>
                    persistSettings({
                      largeResultThreshold: Math.max(2000, Number(e.target.value) || 12000),
                    })
                  }
                />
              </label>
            )}

              </div>
            </section>
            <section className="anima-settings-section" aria-label={t('settingsAdvanced')}>
              <h2 className="anima-settings-heading">{t('settingsAdvanced')}</h2>
              <div className="anima-settings-panel">
            <label className="anima-toggle">
              <span>{t('bm25Routing')}</span>
              <input
                type="checkbox"
                checked={settings.bm25Routing}
                onChange={e => persistSettings({ bm25Routing: e.target.checked })}
              />
            </label>

            {settings.bm25Routing && (
              <label style={{ fontSize: 12 }}>
                {t('bm25TopK')}
                <input
                  className="anima-input"
                  type="number"
                  min={3}
                  max={50}
                  style={{ marginTop: 4 }}
                  value={settings.bm25TopK}
                  onChange={e =>
                    persistSettings({ bm25TopK: Math.max(3, Number(e.target.value) || 15) })
                  }
                />
              </label>
            )}

              {!standalone && <button
                type="button"
                className="anima-btn primary anima-insert-tools-action"
                onClick={() => void handleInsertInstructions()}
              >
                {t('insertTools')} ({enabledTools.size})
              </button>}
              </div>
            </section>
          </div>
        )}
      </div>

    </div>
  );
};
