import { build } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toFirefoxManifest } from './src/shared/manifest.ts';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(rootDir, 'dist');
const firefoxDistDir = path.join(rootDir, 'dist-firefox');
const publicDir = path.join(rootDir, 'public');

/**
 * Empties a build directory without removing the directory itself.
 *
 * Chrome holds an unpacked extension by path. Deleting and recreating that
 * directory makes it vanish mid-build, and Chrome disables the extension with
 * "manifest file is missing or unreadable" — so a plain `pnpm build` would
 * knock a loaded dev extension offline. Keeping the inode means `dist/` can
 * stay loaded in `chrome://extensions/` across rebuilds, and picking up a
 * change is just the ↻ reload button.
 */
function emptyDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const entry of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

emptyDir(distDir);
emptyDir(firefoxDistDir);

// 1. Background Service Worker (self-contained ES module)
await build({
  root: rootDir,
  configFile: false,
  logLevel: 'warn',
  build: {
    outDir: distDir,
    emptyOutDir: false,
    minify: true,
    lib: {
      entry: path.join(rootDir, 'src/background/index.ts'),
      formats: ['es'],
      fileName: () => 'background.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});

// 2. Content Script (self-contained IIFE so MV3 injection works across all pages without import maps)
await build({
  root: rootDir,
  configFile: false,
  logLevel: 'warn',
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  build: {
    outDir: distDir,
    emptyOutDir: false,
    minify: true,
    lib: {
      entry: path.join(rootDir, 'src/content/index.tsx'),
      name: 'AnimaBridgeContent',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});

// 3. Extension Popup Page
await build({
  root: path.join(rootDir, 'src/popup'),
  base: './',
  configFile: false,
  logLevel: 'warn',
  build: {
    outDir: path.join(distDir, 'popup'),
    emptyOutDir: true,
    minify: true,
    rollupOptions: {
      input: path.join(rootDir, 'src/popup/index.html'),
    },
  },
});

// Standalone settings page: identical components, no web-chat content script.
await build({
  root: path.join(rootDir, 'src/options'),
  base: './', configFile: false, logLevel: 'warn',
  build: {
    outDir: path.join(distDir, 'options'),
    emptyOutDir: true, minify: true,
    rollupOptions: { input: path.join(rootDir, 'src/options/index.html') },
  },
});

// 4. Copy manifest.json and icons for Chrome / Edge / Brave
fs.cpSync(publicDir, distDir, { recursive: true });

// package.json is the single source of truth for the version, so a release
// can never ship a manifest that disagrees with the package it was built from.
const chromeManifestPath = path.join(distDir, 'manifest.json');
const { version } = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const stampedManifest = {
  ...JSON.parse(fs.readFileSync(chromeManifestPath, 'utf8')),
  version,
};
fs.writeFileSync(chromeManifestPath, `${JSON.stringify(stampedManifest, null, 2)}\n`, 'utf8');

// 5. Generate Firefox MV3 bundle in dist-firefox/
fs.cpSync(distDir, firefoxDistDir, { recursive: true });
const chromeManifest = JSON.parse(fs.readFileSync(chromeManifestPath, 'utf8'));
const firefoxManifest = toFirefoxManifest(chromeManifest);
fs.writeFileSync(
  path.join(firefoxDistDir, 'manifest.json'),
  `${JSON.stringify(firefoxManifest, null, 2)}\n`,
  'utf8',
);

console.log('[Anima Bridge] Built Chrome (dist/) and Firefox (dist-firefox/) cleanly:');
console.log('  - dist/manifest.json (Chrome MV3 service_worker)');
console.log('  - dist-firefox/manifest.json (Firefox MV3 scripts + gecko id)');
console.log('  - background.js (ESM), content.js (IIFE), popup/index.html, options/index.html');
