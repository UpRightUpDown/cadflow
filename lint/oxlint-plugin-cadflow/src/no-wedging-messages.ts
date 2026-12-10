import type { Rule } from './rule.ts';

// Onshape never answers these, and every later call to the element then waits for minutes, even
// across a reload. See "Traps" in docs/internals/02_onshape.md.
const wedging = 'GBTUniqueMatrixTransformOccurrences';

export const noWedgingMessages: Rule = {
  meta: { type: 'problem', docs: { description: 'Never send a message that wedges an Onshape element' } },
  create(context): Record<string, (node: never) => void> {
    const check = (node: object, text: unknown) => {
      if (typeof text === 'string' && text.includes(wedging)) {
        context.report({ node, message: `${wedging} wedges the element it is sent to; never send it` });
      }
    };
    return {
      Identifier: (node: { name: string }) => check(node, node.name),
      Literal: (node: { value: unknown }) => check(node, node.value),
      TemplateElement: (node: { value: { cooked?: string | null } }) => check(node, node.value.cooked),
      // A drag that starts with no measuring call never ends: its GBTUiAssemblyDragEnd is never answered.
      Property: (node: {
        computed: boolean;
        key: { type: string; name?: string; value?: unknown };
        value: { type: string; value?: unknown };
      }) => {
        if (node.computed) return;
        const key = node.key.type === 'Identifier' ? node.key.name : node.key.value;
        if (key === 'measureDuringDragCall' && node.value.type === 'Literal' && node.value.value === null) {
          context.report({ node, message: 'A drag with measureDuringDragCall: null wedges the element; pass a call' });
        }
      },
    };
  },
};
