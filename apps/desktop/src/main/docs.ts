import { docsRead } from '@cadflow/contracts/operations';
import { OperationError, type Operations } from '@cadflow/runtime/operations';
import types from '@cadflow/api/cadflow.d.ts?raw';
import llms from '@cadflow/api/llms.txt?raw';
import schema from '@cadflow/api/manifest.schema.json?raw';
import { plainMarkdown } from '../../../docs/src/plain-markdown';
import { base, site } from '../../../docs/src/site';

// The docs site's pages for package developers: the guides, the reference and the API changes.
const pages = import.meta.glob<string>(['../../../docs/src/content/docs/packages/**/*.{md,mdoc}', '!**/index.mdoc'], { query: '?raw', import: 'default', eager: true });

/** A site path as the app serves it: `guides/x.md` for a page in the packages section, else its address on the site. */
export function appLink(path: string): string {
  const [route = '', hash] = path.split('#');
  const served = /^\/packages\/(guides\/[^/]+|reference\/[^/]+|types\/[^/]+|changes)\/$/.exec(route)?.[1];
  const target = served ? `${served}.md` : route === '/packages/' ? 'llms.txt' : `${site}${base}${route}`;
  return hash === undefined ? target : `${target}#${hash}`;
}

// The developer docs are built into the app, so outside control serves exactly the docs of the
// version running, as plain Markdown. Each file is served by the path llms.txt links to it with,
// such as guides/first-package.md.
const files = new Map<string, string>([
  ['llms.txt', llms],
  ...Object.entries(pages).map(([path, text]): [string, string] => [path.slice(path.indexOf('/packages/') + '/packages/'.length).replace(/\.mdoc$/, '.md'), plainMarkdown(text, appLink)]),
  ['cadflow.d.ts', types],
  ['manifest.schema.json', schema],
]);

export function registerDocs(operations: Operations, version: string): void {
  operations.handle(docsRead, ({ file }) => {
    const text = files.get(file);
    if (text === undefined) throw new OperationError('no-file', `The docs have no ${file}. llms.txt links to every file they have; a guide's path starts with guides/ and a reference page's with reference/.`);
    return { version, file, text };
  });
}
