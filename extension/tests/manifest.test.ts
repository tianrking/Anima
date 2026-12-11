import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { toFirefoxManifest } from '../src/shared/manifest.ts';

test('toFirefoxManifest converts service_worker to scripts and preserves permissions', () => {
  const chromePath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../public/manifest.json',
  );
  const chromeManifest = JSON.parse(fs.readFileSync(chromePath, 'utf8'));
  const ff = toFirefoxManifest(chromeManifest);

  assert.equal(ff.version, chromeManifest.version);
  assert.deepEqual(ff.permissions, chromeManifest.permissions);
  assert.deepEqual(ff.host_permissions, chromeManifest.host_permissions);
  assert.deepEqual(ff.content_scripts, chromeManifest.content_scripts);

  assert.deepEqual(ff.background, {
    scripts: ['background.js'],
    type: 'module',
  });
  assert.deepEqual(ff.browser_specific_settings, {
    gecko: {
      id: 'anima-bridge@tianrking.github.io',
      strict_min_version: '121.0',
    },
  });
});
