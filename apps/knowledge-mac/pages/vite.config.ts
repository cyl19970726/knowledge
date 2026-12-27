import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** The pages may load themselves and nothing else: whatever they show of a library comes through the shell. The shell sends the same rule with every file. While developing, the dev server needs its own connection. */
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'";
const closed: Plugin = { name: 'closed-pages', apply: 'build', transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' }] };

export default defineConfig({
  plugins: [react(), closed],
  root: import.meta.dirname,
  // The shell serves the files under an address of its own, so they name each other by relative paths.
  base: './',
  server: { host: '127.0.0.1', port: 5391, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true, target: 'safari17' },
});
