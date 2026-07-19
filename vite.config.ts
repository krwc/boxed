import { defineConfig } from 'vite';

export default defineConfig({
  // manifold-3d resolves its .wasm file relative to import.meta.url;
  // pre-bundling would break that path in dev.
  optimizeDeps: { exclude: ['manifold-3d'] },
});
