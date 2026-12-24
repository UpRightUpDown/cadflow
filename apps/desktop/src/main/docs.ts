import { docsRead } from '@cadflow/contracts/operations';
import { OperationError, type Operations } from '@cadflow/runtime/operations';

export function registerDocs(operations: Operations, version: string): void {
  operations.handle(docsRead, async ({ file }) => {
    // Read on first use: the docs are most of the main bundle, and loading them at start slows it.
    const { default: files } = await import('virtual:cadflow-docs');
    const text = files.get(file);
    if (text === undefined)
      throw new OperationError(
        'no-file',
        `The docs have no ${file}. llms.txt links to every file they have; a guide's path starts with guides/ and a reference page's with reference/.`,
      );
    return { version, file, text };
  });
}
