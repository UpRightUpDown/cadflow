// Builds what a tab's preload carries for packages' interfaces: cadflow's screen library,
// one script each package's world runs, and the shapes of Lucide's icons, which the page runtime
// keeps once per tab instead of once per package.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { build, type Plugin, type Rolldown } from 'vite';

const world = 'virtual:cadflow-screen-world';
const icons = 'virtual:cadflow-icons';

async function buildWorld(): Promise<string> {
  const output = (await build({
    configFile: false,
    logLevel: 'warn',
    plugins: [react(), tailwindcss()],
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      minify: true,
      lib: { entry: resolve('src/package-screen/world.tsx'), formats: ['iife'], name: '__cadflowScreenWorld' },
    },
  })) as Rolldown.RolldownOutput[];
  const chunk = output[0]?.output.find((file): file is Rolldown.OutputChunk => file.type === 'chunk');
  if (!chunk) throw new Error('The screen library built no script.');
  return chunk.code;
}

// Each icon module of lucide-react names its shape; aliases are other names for the same shape.
async function iconShapes(): Promise<Record<string, unknown>> {
  const folder = join(dirname(createRequire(import.meta.url).resolve('lucide-react')), '../esm/icons');
  const shapes: Record<string, unknown> = {};
  for (const file of readdirSync(folder)) {
    if (!file.endsWith('.mjs') || file === 'index.mjs') continue;
    const { __iconData: data } = (await import(pathToFileURL(join(folder, file)).href)) as {
      __iconData?: { name: string; node: [string, Record<string, string>][]; aliases?: { name: string }[] };
    };
    if (!data) continue;
    // React's keys are not part of the shape.
    const node = data.node.map(([tag, { key: _key, ...attributes }]) => [tag, attributes]);
    for (const name of [data.name, ...(data.aliases ?? []).map((alias) => alias.name)]) shapes[name] = node;
  }
  return shapes;
}

export function packageScreen(): Plugin {
  return {
    name: 'cadflow-package-screen',
    resolveId: (id) => (id === world || id === icons ? `\0${id}` : undefined),
    async load(id) {
      if (id === `\0${world}`) {
        for (const folder of ['src/package-screen', '../../packages/ui/src']) this.addWatchFile(resolve(folder));
        return `export default ${JSON.stringify(await buildWorld())};`;
      }
      // As JSON text, read only when an icon is first asked for. With no prototype, a name such as
      // "constructor" finds no shape.
      if (id === `\0${icons}`) {
        const text = JSON.stringify(JSON.stringify(await iconShapes()));
        return `let shapes; export const iconShape = (name) => (shapes ??= Object.assign(Object.create(null), JSON.parse(${text})))[name] ?? null;`;
      }
      return undefined;
    },
  };
}
