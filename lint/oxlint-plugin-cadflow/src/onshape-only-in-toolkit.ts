import type { Rule } from './rule.ts';
import { isToolkitFile, onshapeNameIn } from './onshape-names.ts';

export const onshapeOnlyInToolkit: Rule = {
  meta: { type: 'problem', docs: { description: 'Only packages/toolkit names anything inside Onshape' } },
  create(context): Record<string, (node: never) => void> {
    if (isToolkitFile(context.filename)) return {};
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
