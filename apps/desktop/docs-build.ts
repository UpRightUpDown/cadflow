// Makes what docs.read serves, with the same script that makes the docs site's reference: each page
// of the site's packages section as plain Markdown, llms.txt, the api's types and the manifest's
// schema. They are built into the main bundle, so outside control reads the docs of the version
// running, and `electron-vite dev` makes them again when a file they are made from changes.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const docs = 'virtual:cadflow-docs';
const script = fileURLToPath(new URL('../../scripts/docs.ts', import.meta.url));

export function developerDocs(): Plugin {
  return {
    name: 'cadflow-developer-docs',
    resolveId: (id) => (id === docs ? `\0${id}` : undefined),
    load(id) {
      if (id !== `\0${docs}`) return undefined;
      const made = spawnSync(process.execPath, [script, '--app'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
      if (made.status !== 0) throw new Error(`scripts/docs.ts could not make the docs:\n${made.stderr || made.error?.message}`);
      const { files, inputs } = JSON.parse(made.stdout) as { files: Record<string, string>; inputs: string[] };
      for (const input of inputs) this.addWatchFile(input);
      return `export default new Map(Object.entries(${JSON.stringify(files)}));`;
    },
  };
}
