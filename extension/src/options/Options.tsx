import { createRoot } from 'react-dom/client';
import { Sidebar } from '../content/ui/Sidebar.tsx';
import { ANIMA_SHADOW_CSS } from '../content/ui/styles.ts';
import type { SiteAdapter } from '../content/adapters/types.ts';

// No chat attachment or automation occurs in this extension-owned document.
const settingsAdapter: SiteAdapter = {
  id: 'generic', label: 'Settings', tier: 'generic', matches: () => false,
  isSameConversation: (a,b) => a === b, getInputText: () => '',
  insertText: () => false, attachFile: async () => false,
  getInlineAnchor: () => null, clickSend: () => false,
  clickSendAsync: async () => false, getLatestAssistantTexts: () => [], isGenerating: () => false,
};
const host = document.getElementById('root')!;
host.dataset.theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
const shadow = host.attachShadow({mode:'open'});
const style = document.createElement('style');
style.textContent = ANIMA_SHADOW_CSS + ':host{display:flow-root;min-height:100vh;background:var(--anima-bg);color:var(--anima-text);}';
shadow.append(style);
const container=document.createElement('div');shadow.append(container);
createRoot(container).render(<Sidebar standalone adapter={settingsAdapter} isActive={() => true} onThemeChange={theme => {host.dataset.theme=theme;document.documentElement.style.colorScheme=theme;}}/>);
