import type { Rule } from './rule.ts';
import { repoRootOf, workspaceOf } from './layers.ts';
import { onshapeNameIn } from '@cadflow/toolkit/onshape-names';

export const onshapeOnlyInToolkit: Rule = {
  meta: { type: 'problem', docs: { description: 'Only packages/toolkit names anything inside Onshape' } },
  create(context): Record<string, (node: never) => void> {
    const root = repoRootOf(context.filename);
    if (root !== null && workspaceOf(context.filename, root) === 'toolkit') return {};
    const check = (node: object, text: unknown) => {
      if (typeof text !== 'string') return;
      const name = onshapeNameIn(text);
      if (name !== null) {
        context.report({ node, message: `${name} is internal to Onshape; only packages/toolkit may name it` });
      }
    };
    return {
      Identifier: (node: { name: string }) => check(node, node.name),
      Literal: (node: { value: unknown }) => check(node, node.value),
      TemplateElement: (node: { value: { cooked?: string | null } }) => check(node, node.value.cooked),
    };
  },
};
