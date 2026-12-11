export interface SiteAdapter {
  id: 'gemini' | 'aistudio' | 'chatgpt' | 'claude' | 'generic';
  label: string;
  matches(hostname: string): boolean;
  getInputText(): string;
  insertText(text: string): boolean;
  clickSend(): boolean;
  getLatestAssistantTexts(): string[];
  isGenerating(): boolean;
}
