import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { developerDocs } from './docs-build.ts';
import { packageScreen } from './screen-build.ts';
import { pageToolkit } from './toolkit-build.ts';

// Everything the app uses is a devDependency, so electron-vite bundles it all and the installer
// carries no node_modules.
export default defineConfig({
  main: {
    // Inputs are relative to this folder, where electron-vite runs, so knip can read them too.
    // The installed app carries the `cadflow` command line too; its launchers in bin run it. host.js
    // is what each package's host process runs, and installer-path.js what the Windows installer runs.
    build: {
      rollupOptions: {
        input: {
          index: 'src/main/index.ts',
          cli: '../../packages/control/bin/cadflow.ts',
          host: 'src/main/host.ts',
          'installer-path': 'src/main/installer-path.ts',
        },
      },
    },
    plugins: [developerDocs()],
  },
  preload: {
    // Sandboxed pages can only run a preload that is one CommonJS file. A tab's preload carries the
    // toolkit (toolkit-build.ts), and the screen library and icons packages' interfaces use (screen-build.ts).
    plugins: [pageToolkit(), packageScreen()],
    build: {
      isolatedEntries: true,
      rollupOptions: {
        input: { shell: 'src/preload/shell.ts', page: 'src/preload/page.ts', 'package-tab': 'src/preload/package-tab.ts' },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    plugins: [react(), tailwindcss(), packageScreen()],
  },
});
