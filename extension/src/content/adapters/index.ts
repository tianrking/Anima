import { defaultRegistry } from './registry.ts';
import type { SiteAdapter } from './types.ts';

export { aiStudioAdapter, isAiStudioAppsRoute, isSameAiStudioConversation } from './aistudio.ts';
export { createSiteAdapter, type DeclarativeSiteSpec } from './base.ts';
export {
  classifyGeminiButtonIconOrLabel,
  geminiAdapter,
  isSameGeminiConversation,
} from './gemini.ts';
export { AdapterRegistry, defaultRegistry, genericAdapter } from './registry.ts';
export type { SiteAdapter, SiteId } from './types.ts';

export function getConversationKey(): string {
  return `${window.location.origin}${window.location.pathname}${window.location.search}`;
}

export function resolveSiteAdapter(
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
  pathname = typeof window !== 'undefined' ? window.location.pathname : '',
): SiteAdapter {
  return defaultRegistry.resolve(hostname, pathname);
}

export function listRegisteredAdapters(): SiteAdapter[] {
  return defaultRegistry.list();
}
