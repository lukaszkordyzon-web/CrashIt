import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/** Source revision the build was made from (stamped into the printed report for reproducibility). */
const gitRev = (() => {
  try {
    const sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const dirty = execSync('git status --porcelain', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() !== '';
    return dirty ? `${sha}+zmiany` : sha;
  } catch {
    return 'nieznana';
  }
})();

export default defineConfig({
  // found up front: finding it later reloads the page of a running dev server
  optimizeDeps: { include: ['zustand/react/shallow'] },
  // relative asset paths: the build also works from a sub-path / file host
  base: './',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __GIT_REV__: JSON.stringify(gitRev),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  // sky panoramas and the figures of people are inlined as data URLs (the published page may not fetch files)
  assetsInclude: ['**/*.exr', '**/*.bin'],
  worker: { format: 'es' },
  server: { host: true, port: 5173 },
  build: { chunkSizeWarningLimit: 1200 },
});
