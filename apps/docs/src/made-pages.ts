// The package reference, each type's page and the packages section's llms.txt are made from the doc
// comments in packages/api/cadflow.d.ts, the manifest's schema and the operations, by
// scripts/docs.ts. The site makes them before it builds or serves, into folders git ignores, and
// `astro dev` makes them again when a file they are made from changes.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';

const script = fileURLToPath(new URL('../../../scripts/docs.ts', import.meta.url));

/** Makes the pages and answers the files they are made from. */
function make(): string[] {
  const made = spawnSync(process.execPath, [script, '--site', '--inputs'], { encoding: 'utf8' });
  if (made.status !== 0) throw new Error(`scripts/docs.ts could not make the package reference:\n${made.stderr || made.error?.message}`);
  return (JSON.parse(made.stdout) as string[]).map((file) => resolve(file));
}

export function madePages(): AstroIntegration {
  let inputs: string[] = [];
  return {
    name: 'cadflow-made-pages',
    hooks: {
      'astro:config:setup': () => {
        inputs = make();
      },
      'astro:server:setup': ({ server, logger }) => {
        server.watcher.add(inputs);
        // A file added to or removed from an input's folder counts too, such as a new guide. Vite
        // watches only the site's own folders whole, so outside them only a known input counts.
        server.watcher.on('all', (event, file) => {
          const path = resolve(file);
          const input = event === 'change' ? inputs.includes(path) : inputs.some((one) => dirname(one) === dirname(path));
          if (!input) return;
          try {
            inputs = make();
            server.watcher.add(inputs);
          } catch (error) {
            logger.error((error as Error).message);
          }
        });
      },
    },
  };
}
