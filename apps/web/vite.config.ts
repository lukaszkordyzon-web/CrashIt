import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  // relative asset paths: the build also works from a sub-path / file host
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  server: { host: true, port: 5173 },
  build: { chunkSizeWarningLimit: 1200 },
});
