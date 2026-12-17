import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  executeBatchCalls,
  formatAuthorizedCapabilityResult,
  isComposerEffectivelyEmpty,
  prepareResultDelivery,
  shouldAutoSendAfterInsert,
} from '../src/shared/batchExecutor.ts';
import type { GrantApprovalResult, ParsedToolCall, PendingGrant } from '../src/shared/types.ts';

test('executeBatchCalls runs calls concurrently and preserves call order in combinedMessage', async () => {
  const calls: ParsedToolCall[] = [
    { id: 'c1', name: 'read_file', arguments: { path: 'a.txt' }, rawBlock: '<anima_call id="c1" name="read_file">{}</anima_call>' },
    { id: 'c2', name: 'exec_command', arguments: { command: 'echo ok' }, rawBlock: '<anima_call id="c2" name="exec_command">{}</anima_call>' },
  ];

  const { outcomes, combinedMessage } = await executeBatchCalls(calls, async call => {
    if (call.id === 'c1') {
      await new Promise(r => setTimeout(r, 25));
      return { text: 'alpha', isError: false };
    }
    return { text: 'beta failed', isError: true };
  });

  assert.equal(outcomes.length, 2);
  assert.equal(outcomes[0].text, 'alpha');
  assert.equal(outcomes[0].isError, false);
  assert.equal(outcomes[1].text, 'beta failed');
  assert.equal(outcomes[1].isError, true);

  assert.match(combinedMessage, /<anima_result id="c1" name="read_file" status="ok">/);
  assert.match(combinedMessage, /<anima_result id="c2" name="exec_command" status="error">/);
  assert.ok(combinedMessage.indexOf('id="c1"') < combinedMessage.indexOf('id="c2"'));
});

test('auto-send tolerates editor line breaks and requires the complete result in an empty composer', () => {
  const inserted = '<anima_result id="c1" name="read_file" status="ok">\nok\n</anima_result>';
  const editorText = inserted.replaceAll('\n', '\r\n\r\n');
  assert.equal(shouldAutoSendAfterInsert('', inserted, inserted), true);
  assert.equal(shouldAutoSendAfterInsert('', editorText, inserted), true);
  assert.equal(shouldAutoSendAfterInsert('my note', 'my note\n\n' + inserted, inserted), false);
  assert.equal(shouldAutoSendAfterInsert('', 'my note\n' + inserted, inserted), false);
  assert.equal(shouldAutoSendAfterInsert('', inserted.replace('ok\n', 'edited\n'), inserted), false);
  assert.equal(shouldAutoSendAfterInsert('', '', ''), false);
});

test('auto-send handles NBSP, zero-width placeholders, and collapsed multi-space output', () => {
  assert.equal(isComposerEffectivelyEmpty('\u200B\u00A0\n '), true);
  assert.equal(isComposerEffectivelyEmpty('\u200Bdraft'), false);

  const inserted = '<anima_result id="c1" name="exec_command" status="ok">\nFilesystem   Size   Avail\n/dev/disk3   460Gi  164Gi\n</anima_result>';
  const quillRendered = inserted
    .replace(/ /g, '\u00A0')
    .replace(/\n/g, '\n\n') + '\u200B';

  assert.equal(shouldAutoSendAfterInsert('\u200B\u00A0', quillRendered, inserted), true);
  assert.equal(shouldAutoSendAfterInsert('user note', quillRendered, inserted), false);
  assert.equal(
    shouldAutoSendAfterInsert('', '<anima_result id="c1" name="exec_command" status="ok">\n\tFilesystem\tSize\tAvail\n/dev/disk3 460Gi 164Gi\n</anima_result>', inserted),
    true,
  );
});

test('formatAuthorizedCapabilityResult formats newly authorized roots and tools', () => {
  const grant: PendingGrant = {
    id: 'grant-123',
    action: { kind: 'add_root', path: '/tmp/notes' },
    reason: 'Need access to notes',
    status: 'approved',
    created_at_epoch_ms: Date.now(),
    expires_at_epoch_ms: Date.now() + 60_000,
  };
  const approval: GrantApprovalResult = {
    ok: true,
    grant,
    message: 'Root added and saved.',
    added_root: '/tmp/notes',
    activated_tools: [
      {
        name: 'custom_weather',
        description: 'Fetch weather',
        inputSchema: { type: 'object', properties: { city: { type: 'string' } } },
      },
    ],
  };

  const formatted = formatAuthorizedCapabilityResult(grant, approval);
  assert.match(formatted, /grant-123/);
  assert.match(formatted, /Unlocked allowed_root: \/tmp\/notes/);
  assert.match(formatted, /custom_weather\(city\): Fetch weather/);
  assert.match(formatted, /<anima_result id="grant-123" name="propose_capability" status="ok">/);
});

test('prepareResultDelivery switches huge payloads to .txt attachments and keeps small ones inline', () => {
  const small = prepareResultDelivery('short result', { autoAttach: true, threshold: 12000, tag: 'read_file' });
  assert.equal(small.mode, 'inline');

  const bigText = 'x'.repeat(15000);
  const big = prepareResultDelivery(bigText, { autoAttach: true, threshold: 12000, tag: 'search_code' });
  assert.equal(big.mode, 'attachment');
  if (big.mode === 'attachment') {
    assert.equal(big.fileName, 'anima-result-search_code.txt');
    assert.equal(big.fileContent.length, 15000);
    assert.match(big.pointerText, /<anima_result_attachment file="anima-result-search_code.txt"/);
  }

  const disabled = prepareResultDelivery(bigText, { autoAttach: false, threshold: 12000, tag: 'search_code' });
  assert.equal(disabled.mode, 'inline');
});

test('auto-send leaves a manually staged attachment for explicit submission', () => {
  const result = 'Local tool result';
  assert.equal(shouldAutoSendAfterInsert('', result, result, true), false);
  assert.equal(shouldAutoSendAfterInsert('', result, result, false), true);
});
