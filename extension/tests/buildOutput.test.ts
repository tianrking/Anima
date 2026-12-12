import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test('the build empties dist/ in place instead of recreating it', () => {
  const source = fs.readFileSync(path.join(rootDir, 'build.mjs'), 'utf8');

  // Chrome holds an unpacked extension by path: removing the directory itself
  // makes it vanish mid-build and Chrome disables the extension with
  // "manifest file is missing or unreadable". Keeping the inode is what lets
  // dist/ stay loaded across rebuilds, so a ↻ reload is all a dev needs.
  assert.match(source, /function emptyDir/, 'build.mjs should clean via emptyDir');
  assert.ok(
    !/fs\.rmSync\(\s*distDir/.test(source),
    'build.mjs must not rmSync distDir itself — it would unload the extension in Chrome',
  );
  assert.ok(
    !/fs\.rmSync\(\s*firefoxDistDir/.test(source),
    'build.mjs must not rmSync firefoxDistDir itself',
  );
});

test('the published manifest version tracks package.json', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const source = fs.readFileSync(path.join(rootDir, 'build.mjs'), 'utf8');
  // package.json is the single source of truth; the manifest is stamped at build time.
  assert.match(source, /package\.json/, 'build.mjs should read the version from package.json');

  const distManifest = path.join(rootDir, 'dist', 'manifest.json');
  if (fs.existsSync(distManifest)) {
    const built = JSON.parse(fs.readFileSync(distManifest, 'utf8'));
    assert.equal(built.version, pkg.version, 'dist/manifest.json is stale — run pnpm build');
  }
});
