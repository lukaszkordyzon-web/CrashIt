import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config';

/** One-bundle build for embedding as a single HTML file (Streamlit): no code splitting. */
export default mergeConfig(
  base,
  defineConfig({
    build: {
      outDir: 'dist-single',
      emptyOutDir: true,
      chunkSizeWarningLimit: 4000,
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  }),
);
