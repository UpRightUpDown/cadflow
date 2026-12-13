import type { Rule } from './rule.ts';

export const noBarrelFiles: Rule = {
  meta: { type: 'problem', docs: { description: 'Import from the file that defines a thing; no file passes on what another file exports' } },
  create(context): Record<string, (node: never) => void> {
    const report = (node: object) =>
      context.report({ node, message: 'Do not pass on exports from another file; import from the file that defines them' });
    return {
      ExportAllDeclaration: report,
      ExportNamedDeclaration: (node: { source?: object | null }) => {
        if (node.source) report(node);
      },
    };
  },
};
