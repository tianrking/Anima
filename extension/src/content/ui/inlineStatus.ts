import type { ConnectionStatus } from '../../shared/types.ts';

/** File transfer has priority over execution, so a local upload is never mislabeled as a generic result send. */
export type InlineActivity = ConnectionStatus | 'executing' | 'delivering' | 'uploading';

export function resolveInlineActivity(input: {
  status: ConnectionStatus;
  activeCallCount: number;
  deliveringResults: boolean;
  uploadingFile: boolean;
}): InlineActivity {
  if (input.uploadingFile) return 'uploading';
  if (input.activeCallCount > 0) return 'executing';
  if (input.deliveringResults) return 'delivering';
  return input.status;
}

/** Keep in-flight work understandable without needing to hover over an icon. */
export function inlineActivityLabel(activity: InlineActivity, enabledCount: number): string {
  switch (activity) {
    case 'uploading': return 'Uploading';
    case 'delivering': return 'Inserting';
    case 'executing': return 'Running';
    case 'connecting': return 'Connecting';
    case 'disconnected': return 'Offline';
    case 'error': return 'Error';
    default: return String(enabledCount);
  }
}
