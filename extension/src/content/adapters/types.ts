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
  | 'arena'
  | 'generic';

export interface AssistantReply {
  source: Element;
  text: string;
  /** Stable assistant identity, if supplied by the host. */
  key?: string;
}

export interface SiteAdapter {
  id: SiteId;
  label: string;
  tier: 'primary' | 'standard' | 'generic';
  matches(hostname: string, pathname?: string): boolean;
  subMode?(): string | undefined;
  isSameConversation(prevUrl: string, nextUrl: string): boolean;
  getInputText(): string;
  insertText(text: string): boolean | Promise<boolean>;
  attachFile(file: File): Promise<boolean>;
  getInlineAnchor(): Element | null;
  clickSend(): boolean;
  clickSendAsync(timeoutMs?: number, canSend?: () => boolean): Promise<boolean>;
  /** Optional non-sensitive diagnostic after an unconfirmed auto-send. */
  getSendFailureReason?(): string | null;
  getLatestAssistantTexts(): string[];
  getLatestAssistantMessage?(): AssistantReply | null;
  hasUnrenderedLatestTurn?(): boolean;
  recoverLatestAssistantMessage?(canContinue: () => boolean): Promise<AssistantReply | null>;
  isGenerating(): boolean;
}
