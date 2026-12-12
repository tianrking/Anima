/**
 * The Bridge's own version.
 *
 * Read from the manifest at runtime rather than written down in code, because
 * a literal here drifts the moment a release bumps package.json — the MCP
 * handshake used to announce `0.2.0` long after the extension had moved on.
 */
export function bridgeVersion(): string {
  try {
    return chrome.runtime.getManifest().version;
  } catch {
    return 'unknown';
  }
}

/** `serverInfo` as reported by the daemon during the MCP handshake. */
export interface McpServerInfo {
  name?: string;
  version?: string;
}

/**
 * Pulls `serverInfo` out of an `initialize` result, tolerating a daemon that
 * omits it (older builds) without failing the handshake.
 */
export function readServerInfo(initializeResult: unknown): McpServerInfo | null {
  if (!initializeResult || typeof initializeResult !== 'object') return null;
  const info = (initializeResult as { serverInfo?: unknown }).serverInfo;
  if (!info || typeof info !== 'object') return null;
  const { name, version } = info as McpServerInfo;
  return {
    name: typeof name === 'string' ? name : undefined,
    version: typeof version === 'string' ? version : undefined,
  };
}

/**
 * Whether the Bridge and daemon are on different releases.
 *
 * Only a mismatch worth surfacing counts: an unknown version on either side is
 * not evidence of drift, so it stays quiet rather than crying wolf.
 */
export function isVersionMismatch(bridge: string, daemon?: string): boolean {
  if (!daemon || daemon === 'unknown' || bridge === 'unknown') return false;
  return bridge !== daemon;
}
