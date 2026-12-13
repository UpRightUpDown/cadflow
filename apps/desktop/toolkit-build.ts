// Builds the toolkit a tab's preload starts in the page's own world: onshape-toolkit.ts and every
// kit it imports, bundled into the body of one function. Electron's executeInMainWorld copies a
// function there as text, so the function must use nothing from outside its own body.
import { fileURLToPath } from 'node:url';
import { build, type Plugin, type Rolldown } from 'vite';

const toolkit = 'virtual:cadflow-toolkit';
const source = fileURLToPath(new URL('../../packages/toolkit/src/', import.meta.url));

async function buildToolkit(): Promise<string> {
  const output = (await build({
    configFile: false,
    logLevel: 'warn',
    build: {
      write: false,
      // Kept readable: a fault in the page names the toolkit's own functions.
      minify: false,
      lib: { entry: `${source}onshape-toolkit.ts`, formats: ['iife'], name: '__cadflowToolkit' },
    },
  })) as Rolldown.RolldownOutput[];
  const chunk = output[0]?.output.find((file): file is Rolldown.OutputChunk => file.type === 'chunk');
  if (!chunk) throw new Error('The toolkit built no script.');
  return chunk.code;
}

export function pageToolkit(): Plugin {
  return {
    name: 'cadflow-page-toolkit',
    resolveId: (id) => (id === toolkit ? `\0${id}` : undefined),
    async load(id) {
      if (id !== `\0${toolkit}`) return undefined;
      this.addWatchFile(source);
      // The bundle's `var` is the function's own, so nothing is left on the page's window.
      return `export default function toolkitWorld(options) {\n${await buildToolkit()}\nreturn __cadflowToolkit.onshapeToolkit(options);\n}`;
    },
  };
}
