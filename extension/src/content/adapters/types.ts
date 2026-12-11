export type SiteId =
  | 'gemini'
  | 'aistudio'
  | 'chatgpt'
  | 'claude'
  | 'deepseek'
  | 'grok'
  | 'kimi'
  | 'qwen'
  | 'perplexity'
  | 'mistral'
  | 'openrouter'
  | 't3chat'
  | 'ghcopilot'
  | 'z'
  | 'generic';

export interface SiteAdapter {
  id: SiteId;
  label: string;
  tier: 'primary' | 'standard' | 'generic';
  matches(hostname: string, pathname?: string): boolean;
  subMode?(): string | undefined;
  isSameConversation(prevUrl: string, nextUrl: string): boolean;
  getInputText(): string;
  insertText(text: string): boolean;
  attachFile(file: File): Promise<boolean>;
  getInlineAnchor(): Element | null;
  clickSend(): boolean;
  clickSendAsync(timeoutMs?: number): Promise<boolean>;
  getLatestAssistantTexts(): string[];
  isGenerating(): boolean;
}
