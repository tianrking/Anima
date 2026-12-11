export interface SiteAdapter {
  id: 'gemini' | 'aistudio' | 'chatgpt' | 'claude' | 'generic';
  label: string;
  matches(hostname: string): boolean;
  subMode?(): string | undefined;
  isSameConversation(prevUrl: string, nextUrl: string): boolean;
  getInputText(): string;
  insertText(text: string): boolean;
  clickSend(): boolean;
  clickSendAsync(timeoutMs?: number): Promise<boolean>;
  getLatestAssistantTexts(): string[];
  isGenerating(): boolean;
}
