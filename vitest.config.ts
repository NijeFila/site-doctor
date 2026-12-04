import { defineConfig } from 'vitest/config';

// Resolve workspace packages to their TypeScript sources so tests never depend on a build.
const conditions = ['source', 'module', 'node', 'import', 'default'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions } },
  test: {
    include: ['packages/*/test/**/*.test.{ts,tsx}'],
    environment: 'node',
    testTimeout: 15_000,
    restoreMocks: true,
  },
});
