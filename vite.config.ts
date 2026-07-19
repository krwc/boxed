import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs, so one build runs from any path. GitHub Pages
  // serves a project site under /<repo>/ while the TrueNAS container serves
  // from the root; an absolute base would have to be correct for exactly one
  // of them. Safe here because the app is a single page whose state lives in
  // the URL hash, so there is no client-side routing to confuse.
  base: './',
  // manifold-3d resolves its .wasm file relative to import.meta.url;
  // pre-bundling would break that path in dev.
  optimizeDeps: { exclude: ['manifold-3d'] },
});
