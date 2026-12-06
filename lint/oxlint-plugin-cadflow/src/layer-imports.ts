import type { Rule } from './rule.ts';
import { importProblem } from './layers.ts';

export const layerImports: Rule = {
  meta: { type: 'problem', docs: { description: 'A package imports only from the layer below it' } },
  create(context) {
    const check = (node: { source?: { value?: unknown } | null }) => {
      const source = node.source?.value;
      if (typeof source !== 'string') return;
      const problem = importProblem(context.filename, source);
      if (problem !== null) context.report({ node, message: problem });
    };
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
    };
  },
};
