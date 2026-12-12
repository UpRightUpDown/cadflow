// npm run check:unused fails on unused files, exports and dependencies.
import { spawnSync } from 'node:child_process';
import type { KnipConfig } from 'knip';

// A file holding a @pending tag waits for a sibling PR to import it, so it is not an unused file
// yet. Lint requires the tag's reason; take the tag off once that PR lands.
const pendingFiles = spawnSync('git', ['grep', '-l', '--untracked', '-E', '@pending[[:space:]]', '--', '.', ':!knip.ts', ':!lint/oxlint-plugin-cadflow'], {
  encoding: 'utf8',
}).stdout.split('\n').filter(Boolean);

const config: KnipConfig = {
  // Every workspace exports "./*". Without these two, each file in packages/ would be an entry, so
  // neither it nor its exports could ever count as unused.
  includeEntryExports: true,
  includeSubpathExports: true,
  // An export only a sibling PR uses yet: `/** @pending #123 the parts tab reads it */`.
  tags: ['-pending'],
  // ignoreIssues, not ignoreFiles: knip hints to remove an ignoreFiles entry once the file is used.
  ignoreIssues: Object.fromEntries(pendingFiles.map((file) => [file, ['files']])),
  // A Windows tool the installer test calls.
  ignoreBinaries: ['reg'],
  workspaces: {
    '.': {
      entry: ['scripts/*.ts'],
    },
    'apps/desktop': {
      // knip's electron-vite plugin reads Windows paths from the config wrongly and crashes, so the
      // entries are named here. An entry's exports are read by its bundler, not by our code.
      'electron-vite': false,
      includeEntryExports: false,
      entry: [
        'electron.vite.config.ts',
        'src/main/index.ts',
        'src/main/host.ts',
        'src/preload/shell.ts',
        'src/preload/page.ts',
        'src/renderer/index.html',
        'src/package-screen/world.tsx',
      ],
    },
    // The package api's types are for package developers.
    'packages/api': {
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
