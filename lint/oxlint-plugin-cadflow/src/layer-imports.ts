import type { Rule } from './rule.ts';
import { importProblem, repoRootOf } from './layers.ts';

type Source = { value?: unknown } | null | undefined;

export const layerImports: Rule = {
  meta: { type: 'problem', docs: { description: 'A package imports only from the layer below it' } },
  create(context): Record<string, (node: never) => void> {
    const root = repoRootOf(context.filename);
    if (root === null) return {};
    const check = (node: object, source: Source) => {
      const value = source?.value;
      if (typeof value !== 'string') return;
      const problem = importProblem(context.filename, value, root);
      if (problem !== null) context.report({ node, message: problem });
    };
    const bySource = (node: { source?: Source }) => check(node, node.source);
    return {
      ImportDeclaration: bySource,
      ExportNamedDeclaration: bySource,
      ExportAllDeclaration: bySource,
      ImportExpression: bySource,
      // import('...').Name in a type position
      TSImportType: (node: { source?: Source; argument?: { literal?: Source } }) =>
        check(node, node.source ?? node.argument?.literal),
    };
  },
};
