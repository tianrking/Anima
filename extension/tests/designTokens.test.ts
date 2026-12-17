import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANIMA_THEME_CSS, ANIMA_DOCUMENT_THEME_CSS } from '../src/content/ui/designTokens.ts';
import { resolveEffectiveTheme } from '../src/shared/settings.ts';

test('popup uses valid document selectors and both shared palettes', () => {
  assert.match(ANIMA_DOCUMENT_THEME_CSS, /:root\s*\{/);
  assert.match(ANIMA_DOCUMENT_THEME_CSS, /:root\[data-theme="dark"\]\s*\{/);
  assert.doesNotMatch(ANIMA_DOCUMENT_THEME_CSS, /:root\(|:host|all: initial/);
  assert.match(ANIMA_THEME_CSS, /:host\(\[data-theme="dark"\]\)/);
  const tokens = (css: string) => css.match(/--anima-[\w-]+:\s*[^;]+;/g);
  assert.deepEqual(tokens(ANIMA_DOCUMENT_THEME_CSS), tokens(ANIMA_THEME_CSS));
  assert.match(ANIMA_DOCUMENT_THEME_CSS, /--anima-bg:\s*#ffffff;/);
  assert.match(ANIMA_DOCUMENT_THEME_CSS, /--anima-bg:\s*#212121;/);
});

test('explicit and system-driven popup themes resolve consistently', () => {
  for (const systemDark of [false, true]) {
    assert.equal(resolveEffectiveTheme('light', systemDark), 'light');
    assert.equal(resolveEffectiveTheme('dark', systemDark), 'dark');
    assert.equal(resolveEffectiveTheme('auto', systemDark), systemDark ? 'dark' : 'light');
  }
});
