import { docsRead } from '@cadflow/contracts/operations';
import { OperationError, type Operations } from '@cadflow/runtime/operations';
import files from 'virtual:cadflow-docs';

export function registerDocs(operations: Operations, version: string): void {
  operations.handle(docsRead, ({ file }) => {
    const text = files.get(file);
    if (text === undefined)
      throw new OperationError(
        'no-file',
        `The docs have no ${file}. llms.txt links to every file they have; a guide's path starts with guides/ and a reference page's with reference/.`,
      );
    return { version, file, text };
  });
}
