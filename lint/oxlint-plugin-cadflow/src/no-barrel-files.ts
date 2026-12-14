import type { Rule } from './rule.ts';

// Every workspace exports each file at its own path ("./*"), so an import names the file that
// defines what it uses. A file that passes on another's exports hides where a thing lives, and
// importing it loads every file it passes on.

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
