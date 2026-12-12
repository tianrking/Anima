import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AdapterRegistry,
  classifyGeminiButtonIconOrLabel,
  isAiStudioAppsRoute,
  isSameAiStudioConversation,
  isSameGeminiConversation,
  listRegisteredAdapters,
  resolveSiteAdapter,
} from '../src/content/adapters/index.ts';

test('defaultRegistry registers all 14 decoupled site adapters with Google primary tier first', () => {
  const list = listRegisteredAdapters();
  assert.equal(list.length, 14);
  assert.equal(list[0].id, 'gemini');
  assert.equal(list[0].tier, 'primary');
  assert.equal(list[1].id, 'aistudio');
  assert.equal(list[1].tier, 'primary');

  const cases: Array<{ host: string; path?: string; expectedId: string }> = [
    { host: 'gemini.google.com', expectedId: 'gemini' },
    { host: 'aistudio.google.com', expectedId: 'aistudio' },
    { host: 'chatgpt.com', expectedId: 'chatgpt' },
    { host: 'chat.openai.com', expectedId: 'chatgpt' },
    { host: 'claude.ai', expectedId: 'claude' },
    { host: 'chat.deepseek.com', expectedId: 'deepseek' },
    { host: 'grok.com', expectedId: 'grok' },
    { host: 'x.com', path: '/i/grok', expectedId: 'grok' },
    { host: 'x.com', path: '/home', expectedId: 'generic' },
    { host: 'kimi.com', expectedId: 'kimi' },
    { host: 'kimi.moonshot.cn', expectedId: 'kimi' },
    { host: 'chat.qwen.ai', expectedId: 'qwen' },
    { host: 'www.perplexity.ai', expectedId: 'perplexity' },
    { host: 'chat.mistral.ai', expectedId: 'mistral' },
    { host: 'openrouter.ai', expectedId: 'openrouter' },
    { host: 't3.chat', expectedId: 't3chat' },
    { host: 'github.com', path: '/copilot/c/123', expectedId: 'ghcopilot' },
    { host: 'github.com', path: '/tianrking/Anima', expectedId: 'generic' },
    { host: 'chat.z.ai', expectedId: 'z' },
    { host: 'example.com', expectedId: 'generic' },
  ];

  for (const tc of cases) {
    const adapter = resolveSiteAdapter(tc.host, tc.path ?? '');
    assert.equal(
      adapter.id,
      tc.expectedId,
      `Expected ${tc.host}${tc.path ?? ''} -> ${tc.expectedId}, got ${adapter.id}`,
    );
  }
});

test('AdapterRegistry allows isolated extension/override without modifying core router', () => {
  const reg = new AdapterRegistry();
  assert.equal(reg.resolve('custom.ai').id, 'generic');
  reg.register({
    ...resolveSiteAdapter('chatgpt.com'),
    id: 'chatgpt',
    matches: host => host === 'custom.chatgpt.internal',
  });
  assert.equal(reg.resolve('custom.chatgpt.internal').id, 'chatgpt');
});

test('isSameGeminiConversation preserves turn state across first-turn /app -> /app/<id> migration', () => {
  assert.equal(
    isSameGeminiConversation('https://gemini.google.com/app', 'https://gemini.google.com/app/abc123def'),
    true,
  );
  assert.equal(
    isSameGeminiConversation('https://gemini.google.com/u/1/app', 'https://gemini.google.com/u/1/app/conv42'),
    true,
  );
  assert.equal(
    isSameGeminiConversation('https://gemini.google.com/app/abc', 'https://gemini.google.com/app/xyz'),
    false,
  );
});

test('isAiStudioAppsRoute and isSameAiStudioConversation handle chat and /apps build routes', () => {
  assert.equal(isAiStudioAppsRoute('/app/apps'), true);
  assert.equal(isAiStudioAppsRoute('/u/0/app/apps/my-app'), true);
  assert.equal(isAiStudioAppsRoute('/apps/xyz'), true);
  assert.equal(isAiStudioAppsRoute('/app/prompts/new_chat'), false);

  assert.equal(
    isSameAiStudioConversation(
      'https://aistudio.google.com/app/prompts/new_chat',
      'https://aistudio.google.com/app/prompts/1abcDEF',
    ),
    true,
  );
  assert.equal(
    isSameAiStudioConversation(
      'https://aistudio.google.com/app/apps',
      'https://aistudio.google.com/app/apps/drive123',
    ),
    true,
  );
  assert.equal(
    isSameAiStudioConversation(
      'https://aistudio.google.com/app/prompts/one',
      'https://aistudio.google.com/app/prompts/two',
    ),
    false,
  );
});

test('classifyGeminiButtonIconOrLabel handles locale-agnostic Material icons and stops non-send icons', () => {
  assert.equal(classifyGeminiButtonIconOrLabel('send', '', ''), 'send');
  assert.equal(classifyGeminiButtonIconOrLabel('arrow_upward', '', ''), 'send');
  assert.equal(classifyGeminiButtonIconOrLabel('stop_circle', '', ''), 'stop');
  assert.equal(classifyGeminiButtonIconOrLabel('mic', 'Send message', ''), 'other');
  assert.equal(classifyGeminiButtonIconOrLabel('attach_file', '', 'send-button'), 'other');
  assert.equal(classifyGeminiButtonIconOrLabel(null, '发送', ''), 'send');
  assert.equal(classifyGeminiButtonIconOrLabel(null, '發送', ''), 'send');
  assert.equal(classifyGeminiButtonIconOrLabel(null, '送出', ''), 'send');
  assert.equal(classifyGeminiButtonIconOrLabel(null, '提交', ''), 'send');
  assert.equal(classifyGeminiButtonIconOrLabel(null, '停止回應', ''), 'stop');
  assert.equal(classifyGeminiButtonIconOrLabel(null, '停止回答', ''), 'stop');
  assert.equal(classifyGeminiButtonIconOrLabel(null, '', 'send-button stop'), 'stop');
});
