/** Compare the mounted virtual tail with the virtual rail, not the viewport. */
export function isVirtualTailMounted(railBottom: number, mountedBottom: number, tolerance = 48): boolean {
  return Number.isFinite(railBottom) && Number.isFinite(mountedBottom) && Math.abs(railBottom - mountedBottom) <= tolerance;
}

/** Explicit incomplete/cancelled states are never executable assistant replies. */
export function isCompletedTurn(state: string | null): boolean {
  return state === null || state === 'complete' || state === 'completed';
}

export function stableChatGptReplyKey(unitKey: string | null, messageIds: string | null): string | undefined {
  const ids = [...new Set((messageIds ?? '').trim().split(/\s+/).filter(Boolean))].sort().join(' ');
  if (unitKey) return ids ? `${unitKey}|${ids}` : unitKey;
  return ids || undefined;
}
