/**
 * Converts Anima Bridge's Chrome MV3 manifest into a Firefox MV3 manifest
 * using `background.scripts` and `browser_specific_settings.gecko`.
 */
export function toFirefoxManifest(chromeManifest: Record<string, unknown>): Record<string, unknown> {
  const cloned = JSON.parse(JSON.stringify(chromeManifest)) as Record<string, unknown>;
  const bg = (cloned.background ?? {}) as Record<string, unknown>;
  const worker = typeof bg.service_worker === 'string' ? bg.service_worker : 'background.js';

  cloned.background = {
    scripts: [worker],
    ...(bg.type ? { type: bg.type } : { type: 'module' }),
  };

  cloned.browser_specific_settings = {
    gecko: {
      id: 'anima-bridge@tianrking.github.io',
      strict_min_version: '121.0',
    },
  };

  return cloned;
}
