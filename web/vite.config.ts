import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const serviceWorker = (): Plugin => ({
  name: 'omac-service-worker',
  generateBundle(_options, bundle) {
    // Listen's voice (phonon-tts, #1889) is loaded at the first listen only: its WebAssembly and its worker stay out of the
    // page's precache, or every device would download some 20 MB on its first visit.
    const files = Object.keys(bundle).filter((name) => !name.endsWith('.map') && !name.endsWith('.wasm') && !/^assets\/(phonon|worker)[\w.-]*\.js$/.test(name) && !isPhonon(bundle[name]));
    const page = ['/', '/app.css', '/icon.png', '/icon-256.png', ...files.map((name) => `/${name}`)];
    const version = createHash('sha256').update(files.join()).digest('hex').slice(0, 8);
    const source = readFileSync(join(import.meta.dirname, '..', 'packages', 'cockpit', 'serve', 'web', 'sw.js'), 'utf8')
      .replace(/const CACHE = "[^"]*";/, `const CACHE = "omac-react-${version}";`)
      .replace(/const PAGE = \[[^\]]*\];/, `const PAGE = ${JSON.stringify(page)};`);
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  },
});

// The dependencies in two parts of their own (#1389), named by their content's hash: a change of web/src alone leaves
// their names as they were, so the browser and the phone keep them from one deploy to the next (omac serve sends them
// immutable). React, the slowest to change, apart from the others.
const REACT_PACKAGES = /\/node_modules\/(react|react-dom|scheduler|use-sync-external-store)\//;

const PHONON = /\/node_modules\/phonon-tts\//;
const isPhonon = (output: { type: string; facadeModuleId?: string | null; moduleIds?: string[] }) =>
  output.type === 'chunk' && !!output.moduleIds?.length && output.moduleIds.every((id) => PHONON.test(id));

// What reads a date in a line of the checklist (checklistDay.ts) loads with that page alone.
const DATES = /\/node_modules\/chrono-node\//;

const vendorChunk = (id: string): string | undefined => {
  if (!id.includes('/node_modules/') || PHONON.test(id) || DATES.test(id)) return undefined;
  return REACT_PACKAGES.test(id) ? 'react' : 'vendor';
};

export default defineConfig({
  plugins: [react(), serviceWorker()],
  // Phonon's worker (Listen, #1889) loads its WebAssembly glue by import: a module worker.
  worker: { format: 'es' },
  // Left out of the dev server's pre-bundling, which would lose the worker and WebAssembly files it finds beside it.
  optimizeDeps: { exclude: ['phonon-tts'] },
  build: {
    target: 'safari15', cssTarget: 'safari15', outDir: 'dist', emptyOutDir: true, assetsDir: 'assets',
    rollupOptions: {
      input: { main: join(import.meta.dirname, 'index.html'), demo: join(import.meta.dirname, 'demo.html') },
      output: { manualChunks: vendorChunk },
    },
  },
});
