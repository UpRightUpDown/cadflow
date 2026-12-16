// npm run check:unused fails on unused files, exports and dependencies.
import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  // Every workspace exports "./*". Without these two, each file in packages/ would be an entry, so
  // neither it nor its exports could ever count as unused.
  includeEntryExports: true,
  includeSubpathExports: true,
  treatConfigHintsAsErrors: true,
  workspaces: {
    '.': {
      entry: ['scripts/*.ts'],
    },
    'apps/desktop': {
      // An entry's exports are read by its bundler, not by our code.
      includeEntryExports: false,
      // screen-build.ts bundles the package screen in a build of its own, which knip cannot read.
      entry: ['src/package-screen/world.tsx'],
    },
    'apps/docs': {
      // Starlight loads its component overrides and route middleware by path.
      entry: ['src/components/*.astro', 'src/theme/*.astro', 'src/route-data.ts'],
      includeEntryExports: false,
    },
    // The package api's types are for package developers; tsc reads the type checks beside them.
    'packages/api': {
      entry: ['*.check.ts'],
      includeEntryExports: false,
    },
    'packages/testing': {
      entry: ['src/scenario.ts', 'src/live.ts', 'src/onshape-session.ts', 'scenarios/*.ts'],
      // Example packages, each a project of its own: cadflow build reads examples/*, not this workspace.
      ignore: ['packages/**', 'examples/**'],
    },
    // oxlint loads the plugin's default export by path.
    'lint/oxlint-plugin-cadflow': {
      includeEntryExports: false,
      ignore: ['fixtures/**'],
    },
  },
};

export default config;
