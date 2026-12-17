export type SelectMenuPosition = { left: number; width: number; maxHeight: number; top?: number; bottom?: number };

/** Keep the menu inside the viewport, anchored to the right edge of its trigger. */
export function getSelectMenuPosition(rect: { top: number; bottom: number; right: number; width: number }, viewport: { width: number; height: number }, optionCount: number): SelectMenuPosition {
  const gap = 6, inset = 8;
  const below = viewport.height - rect.bottom - gap - inset;
  const above = rect.top - gap - inset;
  const desired = Math.min(280, optionCount * 40 + 12);
  const upwards = below < desired && above > below;
  const width = Math.max(0, Math.min(Math.max(175, rect.width), viewport.width - inset * 2));
  return {
    left: Math.max(inset, Math.min(rect.right - width, viewport.width - width - inset)),
    width,
    maxHeight: Math.max(0, Math.min(280, upwards ? above : below)),
    ...(upwards ? { bottom: viewport.height - rect.top + gap } : { top: rect.bottom + gap }),
  };
}
