import { docsRead } from '@cadflow/contracts/operations';
import type { Operations } from '@cadflow/runtime/operations';
import types from '@cadflow/api/cadflow.d.ts?raw';
import schema from '@cadflow/api/manifest.schema.json?raw';
import llms from '../../../../docs/api/llms.txt?raw';

// The developer docs are built into the app, so outside control serves exactly the docs of the
// version running (PRD V11).
const files = { 'llms.txt': llms, 'cadflow.d.ts': types, 'manifest.schema.json': schema };

export function registerDocs(operations: Operations, version: string): void {
  operations.handle(docsRead, ({ file }) => ({ version, file, text: files[file] }));
}
