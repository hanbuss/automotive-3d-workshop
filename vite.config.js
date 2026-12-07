import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  base: './',
  server: {
    watch: { ignored: ['**/artifacts/**', '**/.work/**'], usePolling: true, interval: 700 },
  },
  build: {
    target: 'es2022', chunkSizeWarningLimit: 900, sourcemap: false,
    rollupOptions: {
      input: {
        porsche: fileURLToPath(new URL('./index.html', import.meta.url)),
        su7: fileURLToPath(new URL('./su7/index.html', import.meta.url)),
      },
    },
  },
});
