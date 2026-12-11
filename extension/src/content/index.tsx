import { createRoot } from 'react-dom/client';
import { resolveSiteAdapter } from './adapters/index.ts';
import { Sidebar } from './ui/Sidebar.tsx';
import { ANIMA_SHADOW_CSS } from './ui/styles.ts';

const HOST_ID = 'anima-bridge-shadow-host';

function mountAnimaBridge() {
  if (document.getElementById(HOST_ID)) return;

  const host = document.createElement('div');
  host.id = HOST_ID;
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = ANIMA_SHADOW_CSS;
  shadow.appendChild(style);

  const container = document.createElement('div');
  shadow.appendChild(container);

  const adapter = resolveSiteAdapter();
  createRoot(container).render(<Sidebar adapter={adapter} />);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountAnimaBridge, { once: true });
} else {
  mountAnimaBridge();
}
