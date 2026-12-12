import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createTranslator,
  effectiveLocale,
  LANGUAGE_OPTIONS,
  LOCALES,
  resolveLocale,
  type Locale,
  type MessageKey,
} from '../src/shared/i18n.ts';
import { isVersionMismatch, readServerInfo } from '../src/shared/version.ts';

test('every shipped locale is offered in the picker', () => {
  const offered = LANGUAGE_OPTIONS.map(o => o.value);
  assert.ok(offered.includes('auto'));
  for (const locale of LOCALES) {
    assert.ok(offered.includes(locale), `${locale} missing from the picker`);
  }
});

test('browser tags map onto the locale we ship', () => {
  assert.equal(resolveLocale('en-US'), 'en');
  assert.equal(resolveLocale('es-MX'), 'es');
  assert.equal(resolveLocale('es'), 'es');
  // Traditional-script regions must not land on the simplified table.
  assert.equal(resolveLocale('zh-TW'), 'zh-TW');
  assert.equal(resolveLocale('zh-HK'), 'zh-TW');
  assert.equal(resolveLocale('zh-Hant'), 'zh-TW');
  assert.equal(resolveLocale('zh-CN'), 'zh-CN');
  assert.equal(resolveLocale('zh'), 'zh-CN');
  // Anything unknown or absent falls back rather than rendering blanks.
  assert.equal(resolveLocale('fr-FR'), 'en');
  assert.equal(resolveLocale(undefined), 'en');
  assert.equal(resolveLocale(''), 'en');
});

test('an explicit choice overrides the browser, auto follows it', () => {
  assert.equal(effectiveLocale('zh-CN', 'en-US'), 'zh-CN');
  assert.equal(effectiveLocale('auto', 'zh-HK'), 'zh-TW');
  assert.equal(effectiveLocale('auto', 'es-ES'), 'es');
  assert.equal(effectiveLocale('auto', undefined), 'en');
});

test('placeholders are filled, and unknown ones left intact', () => {
  const t = createTranslator('en');
  const msg = t('autoRoundsBadge', { used: 3, limit: 25 });
  assert.equal(msg, 'auto 3/25');
  // A slot with no matching variable stays visible instead of becoming "undefined".
  assert.match(t('versionMismatch', { bridge: '0.2.4' }), /\{daemon\}/);
});

test('a locale missing a string falls back to English rather than blank', () => {
  // `transportWs` is deliberately untranslated: it is a literal URL.
  for (const locale of LOCALES) {
    const t = createTranslator(locale);
    assert.equal(t('transportWs'), 'WebSocket (ws://127.0.0.1:3006/ws)');
  }
});

test('no locale renders an empty string for any key', () => {
  const en = createTranslator('en');
  const keys: MessageKey[] = [
    'brand',
    'hide',
    'tabTools',
    'tabActivity',
    'tabSettings',
    'approveAndRun',
    'deny',
    'language',
    'maxAutoRounds',
    'autoRunsPausedTitle',
    'resumeAutomation',
    'versionBridge',
    'versionDaemon',
    'versionsTitle',
    'versionsInSync',
    'versionsDisconnected',
    'versionsReloadHint',
    'insertTools',
    'reconnect',
    'approveAndAutoAllow',
    'fullAutoTitle',
    'fullAutoActive',
    'fullAutoDesc',
    'fullAutoEnable',
    'fullAutoDisable',
    'highRiskStillBlockedHint',
    'disableHighRiskGuard',
    'toastFullAutoEnabled',
    'toastFullAutoDisabled',
    'toastParseErrorSent',
    'theme',
    'themeLight',
    'themeDark',
    'themeAuto',
  ];
  for (const locale of LOCALES as readonly Locale[]) {
    const t = createTranslator(locale);
    for (const key of keys) {
      const value = t(key);
      assert.ok(value.trim().length > 0, `${locale}.${key} is empty`);
      assert.notEqual(value, key, `${locale}.${key} fell through to the raw key`);
    }
  }
  assert.equal(en('brand'), 'Anima Bridge');
});

test('serverInfo is read when present and tolerated when absent', () => {
  assert.deepEqual(readServerInfo({ serverInfo: { name: 'anima', version: '0.2.4' } }), {
    name: 'anima',
    version: '0.2.4',
  });
  // An older daemon that omits serverInfo must not break the handshake.
  assert.equal(readServerInfo({}), null);
  assert.equal(readServerInfo(null), null);
  assert.equal(readServerInfo('nope'), null);
});

test('a version mismatch is only reported when both sides are known', () => {
  assert.equal(isVersionMismatch('0.2.4', '0.2.3'), true);
  assert.equal(isVersionMismatch('0.2.4', '0.2.4'), false);
  // Not yet connected, or an older daemon: silence beats a false alarm.
  assert.equal(isVersionMismatch('0.2.4', undefined), false);
  assert.equal(isVersionMismatch('0.2.4', 'unknown'), false);
  assert.equal(isVersionMismatch('unknown', '0.2.4'), false);
});
