import type { ParsedToolCall } from './types.ts';

const ANIMA_CALL_RE = /<anima_call\b([^>]*)>([\s\S]*?)<\/anima_call>/gi;

function extractAttr(attrs: string, key: string): string | undefined {
  const re = new RegExp(`\\b${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(attrs);
  return m ? (m[1] ?? m[2]) : undefined;
}

/**
 * Extracts `<anima_call id="..." name="...">JSON</anima_call>` blocks from model text.
 */
export function parseAnimaCalls(text: string): ParsedToolCall[] {
  const calls: ParsedToolCall[] = [];
  const seenIds = new Set<string>();
  let idx = 0;

  for (const match of text.matchAll(ANIMA_CALL_RE)) {
    const rawBlock = match[0];
    const attrs = match[1] ?? '';
    const inner = (match[2] ?? '').trim();
    const name = extractAttr(attrs, 'name')?.trim() ?? '';
    const rawId = extractAttr(attrs, 'id')?.trim();
    idx += 1;
    const id = rawId && !seenIds.has(rawId) ? rawId : `call_${idx}`;
    seenIds.add(id);

    if (!name) {
      calls.push({
        id,
        name: 'unknown',
        arguments: {},
        rawBlock,
        parseError: 'Missing tool name attribute on <anima_call>',
      });
      continue;
    }

    const cleanedJson = inner
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    if (!cleanedJson) {
      calls.push({ id, name, arguments: {}, rawBlock });
      continue;
    }

    try {
      const parsed = JSON.parse(cleanedJson);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        calls.push({
          id,
          name,
          arguments: {},
          rawBlock,
          parseError: 'Arguments inside <anima_call> must be a JSON object',
        });
      } else {
        calls.push({
          id,
          name,
          arguments: parsed as Record<string, unknown>,
          rawBlock,
        });
      }
    } catch (err) {
      calls.push({
        id,
        name,
        arguments: {},
        rawBlock,
        parseError: `Invalid JSON arguments: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  return calls;
}

export function formatToolResultBlock(
  id: string,
  name: string,
  resultText: string,
  isError: boolean,
): string {
  const status = isError ? 'error' : 'ok';
  return [
    `<anima_result id="${id}" name="${name}" status="${status}">`,
    resultText,
    `</anima_result>`,
  ].join('\n');
}
