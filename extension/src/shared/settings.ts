import { clampCountdownMs } from './approvalPlan.ts';
import {
  DEFAULT_BRIDGE_SETTINGS,
  type ApprovalMode,
  type BridgeSettings,
} from './types.ts';

const APPROVAL_MODES: ApprovalMode[] = ['manual', 'countdown', 'instant'];

function isApprovalMode(value: unknown): value is ApprovalMode {
  return typeof value === 'string' && (APPROVAL_MODES as string[]).includes(value);
}

/**
 * Normalizes any stored settings blob into a complete `BridgeSettings`.
 *
 * Settings persisted before `approvalMode` existed only carry the legacy
 * `autoExecute` boolean, so the mode is derived from it and an upgrade keeps
 * behaving exactly as it did. The mirror is written back as
 * `autoExecute = mode === 'instant'`, which makes a downgrade fail safe:
 * an older build reading a `countdown` profile falls back to manual approval
 * rather than to unconfirmed execution.
 *
 * Idempotent: feeding the result back in is a no-op.
 */
export function migrateBridgeSettings(raw: unknown): BridgeSettings {
  const stored = (raw && typeof raw === 'object' ? raw : {}) as Partial<BridgeSettings>;
  const merged: BridgeSettings = { ...DEFAULT_BRIDGE_SETTINGS, ...stored };

  const mode: ApprovalMode = isApprovalMode(stored.approvalMode)
    ? stored.approvalMode
    : merged.autoExecute
      ? 'instant'
      : 'manual';

  return {
    ...merged,
    approvalMode: mode,
    autoExecute: mode === 'instant',
    countdownMs: clampCountdownMs(merged.countdownMs, DEFAULT_BRIDGE_SETTINGS.countdownMs),
    highRiskCountdownMs: clampCountdownMs(
      merged.highRiskCountdownMs,
      DEFAULT_BRIDGE_SETTINGS.highRiskCountdownMs,
    ),
    readOnlyInstant:
      typeof merged.readOnlyInstant === 'boolean'
        ? merged.readOnlyInstant
        : DEFAULT_BRIDGE_SETTINGS.readOnlyInstant,
  };
}
