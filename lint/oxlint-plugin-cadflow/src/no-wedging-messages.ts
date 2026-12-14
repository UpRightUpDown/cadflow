import type { Rule } from './rule.ts';

// Onshape never answers these, and every later call to the element then waits for minutes, even
// across a reload. See "Traps" in apps/docs/src/content/docs/contribute/internals/onshape/index.mdoc.
const wedging = 'GBTUniqueMatrixTransformOccurrences';

interface Expression {
  type: string;
  value?: unknown;
  expression?: Expression;
}

interface Key {
  type: string;
  name?: string;
  value?: unknown;
}

// A computed key is a name only when it is a string: `[measureDuringDragCall]` reads a variable.
function isMeasure(key: Key, computed: boolean): boolean {
  const name = key.type === 'Literal' ? key.value : !computed && key.type === 'Identifier' ? key.name : undefined;
  return name === 'measureDuringDragCall';
}

const casts = new Set(['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'TSTypeAssertion']);

// Sees through `null as never`, `null!` and the other casts, which TypeScript may need for Onshape's loose types.
function isNull(node: Expression): boolean {
  if (casts.has(node.type)) {
    return node.expression !== undefined && isNull(node.expression);
  }
  return node.type === 'Literal' && node.value === null;
}

export const noWedgingMessages: Rule = {
  meta: { type: 'problem', docs: { description: 'Never send a message that wedges an Onshape element' } },
  create(context): Record<string, (node: never) => void> {
    const report = (node: object) =>
      context.report({ node, message: 'A drag with measureDuringDragCall: null wedges the element; pass a call' });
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
      Property: (node: { computed: boolean; key: Key; value: Expression }) => {
        if (isMeasure(node.key, node.computed) && isNull(node.value)) report(node);
      },
      AssignmentExpression: (node: { left: { type: string; computed?: boolean; property?: Key }; right: Expression }) => {
        const { left } = node;
        if (left.type !== 'MemberExpression' || left.property === undefined) return;
        if (isMeasure(left.property, left.computed === true) && isNull(node.right)) report(node);
      },
    };
  },
};
