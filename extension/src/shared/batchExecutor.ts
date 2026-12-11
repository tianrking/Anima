import { formatToolResultBlock } from './callParser.ts';
import type { GrantApprovalResult, ParsedToolCall, PendingGrant } from './types.ts';

export interface BatchCallOutcome {
  call: ParsedToolCall;
  text: string;
  isError: boolean;
  durationMs: number;
}

export type ToolRunner = (
  call: ParsedToolCall,
) => Promise<{ text: string; isError: boolean }>;

/**
 * Executes a batch of tool calls concurrently, waits for all calls to settle,
 * and returns both per-call outcomes and one combined `<anima_result>` message.
 */
export async function executeBatchCalls(
  calls: ParsedToolCall[],
  runner: ToolRunner,
): Promise<{ outcomes: BatchCallOutcome[]; combinedMessage: string }> {
  const outcomes = await Promise.all(
    calls.map(async (call): Promise<BatchCallOutcome> => {
      const started = Date.now();
      try {
        const res = await runner(call);
        return {
          call,
          text: res.text,
          isError: res.isError,
          durationMs: Date.now() - started,
        };
      } catch (err) {
        return {
          call,
          text: err instanceof Error ? err.message : String(err),
          isError: true,
          durationMs: Date.now() - started,
        };
      }
    }),
  );

  const combinedMessage = outcomes
    .map(o => formatToolResultBlock(o.call.id, o.call.name, o.text, o.isError))
    .join('\n\n');

  return { outcomes, combinedMessage };
}

/**
 * Prevents auto-sending if the user edited a manual draft while tool execution was in flight.
 */
export function shouldAutoSendAfterInsert(
  inputBeforeInsert: string,
  inputAfterInsert: string,
  insertedText: string,
): boolean {
  const cleanAfter = inputAfterInsert.trim();
  const cleanInserted = insertedText.trim();
  if (!cleanAfter.includes(cleanInserted)) return false;

  const cleanBefore = inputBeforeInsert.trim();
  if (!cleanBefore) return true;
  return cleanAfter.startsWith(cleanBefore);
}

/**
 * Formats an approved capability grant into a crisp `<anima_result>` block so the model
 * immediately learns newly authorized roots or newly activated tool signatures on the next turn.
 */
export function formatAuthorizedCapabilityResult(
  grant: PendingGrant,
  approval: GrantApprovalResult,
): string {
  const lines: string[] = [
    `User AUTHORIZED capability request (${grant.id}):`,
    approval.message ?? 'Capability activated.',
  ];

  if (approval.added_root) {
    lines.push(`Unlocked allowed_root: ${approval.added_root}`);
  }

  if (approval.activated_tools && approval.activated_tools.length > 0) {
    lines.push('Newly active tools (ready to call immediately via <anima_call>):');
    for (const tool of approval.activated_tools) {
      const props =
        tool.inputSchema && typeof tool.inputSchema.properties === 'object'
          ? Object.keys(tool.inputSchema.properties as Record<string, unknown>).join(', ')
          : '';
      lines.push(`- ${tool.name}(${props}): ${tool.description}`);
    }
  }

  return formatToolResultBlock(grant.id, 'propose_capability', lines.join('\n'), false);
}
