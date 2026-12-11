import { AnimaSseClient } from '../mcp/sseClient.ts';
import { AnimaWsClient, appendAuthTokenToUrl, type McpTransportClient } from '../mcp/wsClient.ts';
import { resolveToolEnablement } from '../shared/toolEnablement.ts';
import {
  DEFAULT_BRIDGE_SETTINGS,
  type AnimaTool,
  type BridgeSettings,
  type DaemonSnapshot,
  type RuntimeBroadcast,
  type RuntimeRequest,
  type ToolCounts,
} from '../shared/types.ts';

const SETTINGS_KEY = 'anima.bridge.settings';
const ENABLED_TOOLS_KEY = 'anima.bridge.enabledTools';
const KNOWN_TOOLS_KEY = 'anima.bridge.knownTools';

let settings: BridgeSettings = { ...DEFAULT_BRIDGE_SETTINGS };
let client: McpTransportClient | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let refreshInFlight: Promise<void> | null = null;

let snapshot: DaemonSnapshot = {
  status: 'disconnected',
  serverUrl: DEFAULT_BRIDGE_SETTINGS.serverUrl,
  transport: DEFAULT_BRIDGE_SETTINGS.transport,
  tools: [],
  counts: { total: 0, builtin: 0, forged: 0, upstream: 0 },
  hotLoadedNames: [],
};

function computeHttpBaseUrl(transportUrl: string): string {
  const u = new URL(transportUrl);
  u.protocol = u.protocol === 'wss:' || u.protocol === 'https:' ? 'https:' : 'http:';
  u.pathname = '';
  u.search = '';
  return u.toString().replace(/\/$/, '');
}

async function loadSettings(): Promise<BridgeSettings> {
  try {
    const stored = await chrome.storage.local.get(SETTINGS_KEY);
    if (stored[SETTINGS_KEY] && typeof stored[SETTINGS_KEY] === 'object') {
      settings = { ...DEFAULT_BRIDGE_SETTINGS, ...(stored[SETTINGS_KEY] as Partial<BridgeSettings>) };
    }
  } catch {
    // Fallback to defaults
  }
  return settings;
}

async function saveSettings(patch: Partial<BridgeSettings>): Promise<BridgeSettings> {
  settings = { ...settings, ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  return settings;
}

async function broadcastSnapshot(): Promise<void> {
  const msg: RuntimeBroadcast = { type: 'ANIMA_STATE_UPDATED', snapshot };
  try {
    await chrome.runtime.sendMessage(msg);
  } catch {
    // No popup listening
  }
  try {
    const tabs = await chrome.tabs.query({});
    await Promise.allSettled(
      tabs
        .filter(t => typeof t.id === 'number')
        .map(t => chrome.tabs.sendMessage(t.id!, msg).catch(() => {})),
    );
  } catch {
    // Ignore tab query errors
  }
}

async function fetchDetailedTools(): Promise<{ tools: AnimaTool[]; counts: ToolCounts }> {
  const base = computeHttpBaseUrl(settings.serverUrl);
  const url = appendAuthTokenToUrl(`${base}/api/tools?include_code=true`, settings.authToken);
  const headers: Record<string, string> = {};
  if (settings.authToken.trim()) {
    headers.Authorization = `Bearer ${settings.authToken.trim()}`;
  }

  try {
    const res = await fetch(url, { headers });
    if (res.ok) {
      const data = (await res.json()) as { tools?: AnimaTool[]; counts?: ToolCounts };
      if (Array.isArray(data.tools)) {
        const counts = data.counts ?? {
          total: data.tools.length,
          builtin: data.tools.filter(t => t.origin === 'builtin').length,
          forged: data.tools.filter(t => t.origin === 'forged').length,
          upstream: data.tools.filter(t => t.origin === 'upstream').length,
        };
        return { tools: data.tools, counts };
      }
    }
  } catch {
    // Fallback to MCP tools/list below
  }

  if (!client || !client.isOpen()) {
    return { tools: [], counts: { total: 0, builtin: 0, forged: 0, upstream: 0 } };
  }

  const raw = await client.listTools();
  const tools: AnimaTool[] = raw.map(t => ({
    name: t.name,
    description: t.description ?? '',
    inputSchema: t.inputSchema ?? { type: 'object' },
    origin: t.name.includes('.') ? 'upstream' : 'builtin',
    ...(t.name.includes('.') ? { upstream_name: t.name.split('.')[0] } : {}),
  }));
  return {
    tools,
    counts: {
      total: tools.length,
      builtin: tools.filter(t => t.origin === 'builtin').length,
      forged: 0,
      upstream: tools.filter(t => t.origin === 'upstream').length,
    },
  };
}

async function applyToolEnablementSync(tools: AnimaTool[]): Promise<string[]> {
  const names = tools.map(t => t.name);
  const stored = await chrome.storage.local.get([ENABLED_TOOLS_KEY, KNOWN_TOOLS_KEY]);

  const storedEnabled = new Set<string>(
    Array.isArray(stored[ENABLED_TOOLS_KEY]) ? (stored[ENABLED_TOOLS_KEY] as string[]) : [],
  );
  const storedKnown = Array.isArray(stored[KNOWN_TOOLS_KEY])
    ? new Set<string>(stored[KNOWN_TOOLS_KEY] as string[])
    : null;

  const { enabled, known, newlyAdded } = resolveToolEnablement(storedEnabled, storedKnown, names);

  await chrome.storage.local.set({
    [ENABLED_TOOLS_KEY]: [...enabled],
    [KNOWN_TOOLS_KEY]: [...known],
  });

  return newlyAdded;
}

async function refreshTools(isHotReload = false): Promise<void> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const { tools, counts } = await fetchDetailedTools();
      const newlyAdded = await applyToolEnablementSync(tools);
      snapshot = {
        ...snapshot,
        tools,
        counts,
        hotLoadedNames: isHotReload && newlyAdded.length > 0 ? newlyAdded : snapshot.hotLoadedNames,
      };
      await broadcastSnapshot();
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

function scheduleReconnect(): void {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectDaemon();
  }, 5000);
}

async function connectDaemon(): Promise<void> {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  client?.close();
  client = null;

  snapshot = {
    ...snapshot,
    status: 'connecting',
    error: undefined,
    serverUrl: settings.serverUrl,
    transport: settings.transport,
  };
  await broadcastSnapshot();

  const onToolsChanged = () => {
    void refreshTools(true);
  };
  const onDisconnected = (reason: string) => {
    snapshot = { ...snapshot, status: 'disconnected', error: reason };
    void broadcastSnapshot();
    scheduleReconnect();
  };

  const nextClient: McpTransportClient =
    settings.transport === 'sse'
      ? new AnimaSseClient(settings.serverUrl, {
          authToken: settings.authToken,
          onToolsChanged,
          onDisconnected,
        })
      : new AnimaWsClient(settings.serverUrl, {
          authToken: settings.authToken,
          onToolsChanged,
          onDisconnected,
        });

  try {
    await nextClient.connect();
    client = nextClient;
    snapshot = {
      ...snapshot,
      status: 'connected',
      error: undefined,
      serverUrl: settings.serverUrl,
      transport: settings.transport,
    };
    await refreshTools(false);
  } catch (err) {
    nextClient.close();
    client = null;
    snapshot = {
      ...snapshot,
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
    };
    await broadcastSnapshot();
    scheduleReconnect();
  }
}

async function routeToolsViaDaemon(
  query: string,
  topK: number,
  alwaysInclude: string[],
): Promise<AnimaTool[]> {
  const base = computeHttpBaseUrl(settings.serverUrl);
  const url = appendAuthTokenToUrl(`${base}/api/route-tools`, settings.authToken);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.authToken.trim()) {
    headers.Authorization = `Bearer ${settings.authToken.trim()}`;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, top_k: topK, always_include: alwaysInclude }),
  });
  if (!res.ok) {
    throw new Error(`route-tools HTTP ${res.status}`);
  }
  const data = (await res.json()) as { tools?: AnimaTool[] };
  return Array.isArray(data.tools) ? data.tools : [];
}

async function handleMessage(msg: RuntimeRequest): Promise<unknown> {
  switch (msg.type) {
    case 'ANIMA_GET_STATE':
      return { ok: true, snapshot };

    case 'ANIMA_GET_SETTINGS':
      return { ok: true, settings };

    case 'ANIMA_SAVE_SETTINGS': {
      const updated = await saveSettings(msg.settings);
      return { ok: true, settings: updated };
    }

    case 'ANIMA_RECONNECT': {
      if (msg.settings) {
        await saveSettings(msg.settings);
      }
      await connectDaemon();
      return { ok: true, snapshot };
    }

    case 'ANIMA_DISCONNECT': {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      client?.close();
      client = null;
      snapshot = { ...snapshot, status: 'disconnected', error: undefined };
      await broadcastSnapshot();
      return { ok: true, snapshot };
    }

    case 'ANIMA_REFRESH_TOOLS': {
      if (!client || !client.isOpen()) {
        await connectDaemon();
      } else {
        await refreshTools(false);
      }
      return { ok: true, snapshot };
    }

    case 'ANIMA_CALL_TOOL': {
      if (!client || !client.isOpen()) {
        await connectDaemon();
      }
      if (!client || !client.isOpen()) {
        throw new Error('Not connected to Anima daemon');
      }
      const res = await client.callTool(msg.name, msg.arguments);
      const text = (res.content ?? [])
        .map(c => c.text ?? JSON.stringify(c))
        .join('\n');
      return { ok: true, text, isError: Boolean(res.isError) };
    }

    case 'ANIMA_ROUTE_TOOLS': {
      const routed = await routeToolsViaDaemon(msg.query, msg.topK, msg.alwaysInclude);
      return { ok: true, tools: routed };
    }
  }
}

chrome.runtime.onMessage.addListener((msg: RuntimeRequest, _sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('ANIMA_')) {
    return false;
  }
  handleMessage(msg)
    .then(res => sendResponse(res))
    .catch(err =>
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    );
  return true;
});

void (async () => {
  await loadSettings();
  await connectDaemon();
})();
