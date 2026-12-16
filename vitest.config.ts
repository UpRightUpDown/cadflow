import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages,lint,scripts}/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/out/**', '**/fixtures/**'],
    // The lint rule tests run oxlint over fixtures with the repo's config, which no test imports, so
    // `vitest --changed` would not see a change to either.
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, '**/.oxlintrc.json', '**/lint/**'],
    ...(process.env.CI && { reporters: [...configDefaults.reporters, './scripts/slow-tests.ts'] }),
  },
});
