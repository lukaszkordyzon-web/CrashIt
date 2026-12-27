import { defineConfig } from 'vitest/config';

export default defineConfig({
  assetsInclude: ['**/*.exr'],
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/web/src/**/*.test.ts'],
    testTimeout: 180_000,
  },
});
