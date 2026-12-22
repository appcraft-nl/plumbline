import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  publicDir: false,
  build: {
    target: 'es2017',
    outDir: 'dist',
    emptyOutDir: false,
    lib: {
      entry: 'page/path-match.ts',
      name: 'PlumblinePathMatch',
      formats: ['iife'],
      fileName: () => 'path-match.iife.js',
    },
  },
});
