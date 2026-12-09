import { docsRead } from '@cadflow/contracts/operations';
import { OperationError, type Operations } from '@cadflow/runtime/operations';
import types from '@cadflow/api/cadflow.d.ts?raw';
import schema from '@cadflow/api/manifest.schema.json?raw';
import llms from '../../../../docs/api/llms.txt?raw';
import full from '../../../../docs/api/llms-full.txt?raw';
import reference from '../../../../docs/api/reference.md?raw';

const guides = import.meta.glob<string>('../../../../docs/api/guides/*.md', { query: '?raw', import: 'default', eager: true });

// The developer docs are built into the app, so outside control serves exactly the docs of the
// version running. Each file is served by the path llms.txt links to it with.
const files = new Map<string, string>([
  ['llms.txt', llms],
  ['llms-full.txt', full],
  ['reference.md', reference],
  ...Object.entries(guides).map(([path, text]): [string, string] => [path.slice(path.indexOf('guides/')), text]),
  ['cadflow.d.ts', types],
  ['manifest.schema.json', schema],
]);

export function registerDocs(operations: Operations, version: string): void {
  operations.handle(docsRead, ({ file }) => {
    const text = files.get(file);
    if (text === undefined) throw new OperationError('no-file', `The docs have no ${file}. llms.txt links to every file they have; a guide's path starts with guides/.`);
    return { version, file, text };
  });
}
