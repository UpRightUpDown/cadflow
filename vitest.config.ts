import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages,lint,scripts}/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/out/**', '**/fixtures/**'],
    ...(process.env.CI && { reporters: [...configDefaults.reporters, './scripts/slow-tests.ts'] }),
  },
});
