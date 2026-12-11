import { build } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(rootDir, 'dist');
const publicDir = path.join(rootDir, 'public');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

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

// 4. Copy manifest.json and icons
fs.cpSync(publicDir, distDir, { recursive: true });

console.log('[Anima Bridge] Built dist/ cleanly:');
console.log('  - dist/manifest.json');
console.log('  - dist/background.js (ESM)');
console.log('  - dist/content.js (IIFE)');
console.log('  - dist/popup/index.html');
