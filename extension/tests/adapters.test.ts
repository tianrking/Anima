import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyGeminiButtonIconOrLabel,
  isAiStudioAppsRoute,
  isSameAiStudioConversation,
  isSameGeminiConversation,
  resolveSiteAdapter,
} from '../src/content/adapters/index.ts';

test('resolveSiteAdapter prioritizes Google Gemini and Google AI Studio accurately', () => {
  const gemini = resolveSiteAdapter('gemini.google.com');
  assert.equal(gemini.id, 'gemini');
  assert.equal(gemini.label, 'Gemini');

  const studio = resolveSiteAdapter('aistudio.google.com');
  assert.equal(studio.id, 'aistudio');
  assert.equal(studio.label, 'AI Studio');

  const gpt = resolveSiteAdapter('chatgpt.com');
  assert.equal(gpt.id, 'chatgpt');

  const claude = resolveSiteAdapter('claude.ai');
  assert.equal(claude.id, 'claude');

  const fallback = resolveSiteAdapter('example.com');
  assert.equal(fallback.id, 'generic');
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
  assert.equal(classifyGeminiButtonIconOrLabel(null, '停止回應', ''), 'stop');
});
