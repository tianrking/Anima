import { createRoot } from 'react-dom/client';
import { resolveSiteAdapter } from './adapters/index.ts';
import { Sidebar } from './ui/Sidebar.tsx';
import { ANIMA_SHADOW_CSS } from './ui/styles.ts';

const HOST_ID = 'anima-bridge-shadow-host';
const REPLACE_EVENT = 'anima-bridge-replace';

function hasRuntimeContext(): boolean {
  try {
    return Boolean(chrome.runtime.getManifest());
  } catch {
    return false;
  }
}

function mountAnimaBridge() {
  const adapter = resolveSiteAdapter();
  if (adapter.id === 'generic') return;

  // Another injection of this build keeps the live mount. An invalidated mount
  // disposes itself so the new context can take over the same document.
  const existing = document.getElementById(HOST_ID);
  existing?.dispatchEvent(new Event(REPLACE_EVENT));
  if (existing?.isConnected) return;

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.setAttribute('data-theme', 'light');
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = ANIMA_SHADOW_CSS;
  shadow.appendChild(style);

  const container = document.createElement('div');
  shadow.appendChild(container);

  const root = createRoot(container);
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    root.unmount();
    host.remove();
  }
  host.addEventListener(REPLACE_EVENT, () => {
    if (!hasRuntimeContext()) dispose();
  });
  function isActive() {
    if (disposed || !host.isConnected) return false;
    if (hasRuntimeContext()) return true;
    queueMicrotask(dispose);
    return false;
  }

  root.render(
    <Sidebar
      adapter={adapter}
      isActive={isActive}
      onThemeChange={theme => host.setAttribute('data-theme', theme)}
    />,
  );
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountAnimaBridge, { once: true });
} else {
  mountAnimaBridge();
}
