import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages,lint,scripts}/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/out/**', '**/fixtures/**'],
    // The lint rule tests run oxlint over fixtures with the repo's config, which no test imports, so
    // `vitest --changed` would not see a change to either. A new lockfile or shared tsconfig can
    // change any test without changing a file it imports.
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, '**/.oxlintrc.json', '**/lint/**', '**/package-lock.json', '**/tsconfig.base.json'],
    ...(process.env.CI && { reporters: [...configDefaults.reporters, './scripts/slow-tests.ts'] }),
  },
});
