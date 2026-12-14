// npm run check:unused fails on unused files, exports and dependencies.
import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  // Every workspace exports "./*". Without these two, each file in packages/ would be an entry, so
  // neither it nor its exports could ever count as unused.
  includeEntryExports: true,
  includeSubpathExports: true,
  // An export only a sibling PR uses yet: `/** @pending #123 the parts tab reads it */`.
  tags: ['-pending'],
  // A new file only a sibling PR imports yet, each with that PR's number and what uses it. Once the
  // file is used, knip fails until its line here is removed.
  ignoreFiles: [],
  treatConfigHintsAsErrors: true,
  // A Windows tool the installer test calls, and the Linux tool that registers cadflow:// links.
  ignoreBinaries: ['reg', 'xdg-mime'],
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
      // Starlight loads its component overrides and route middleware by path. cookie pins Astro's
      // own version over the older one hoisted to the root.
      entry: ['src/components/*.astro', 'src/theme/Head.astro', 'src/route-data.ts'],
      includeEntryExports: false,
      ignoreDependencies: ['cookie'],
    },
    // The package api's types are for package developers; tsc reads the type checks beside them.
    'packages/api': {
      entry: ['*.check.ts'],
      includeEntryExports: false,
    },
    'packages/testing': {
      entry: ['src/scenario.ts', 'src/live.ts', 'src/onshape-session.ts', 'scenarios/*.ts'],
      ignore: ['packages/**'],
    },
    // oxlint loads the plugin's default export by path.
    'lint/oxlint-plugin-cadflow': {
      includeEntryExports: false,
      ignore: ['fixtures/**'],
    },
  },
};

export default config;
