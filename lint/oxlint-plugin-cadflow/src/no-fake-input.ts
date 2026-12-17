import type { Rule } from './rule.ts';
import { isTest, workspaceOfFile } from './scope.ts';

// cadflow acts through Onshape's page code and WebSocket, never by input a person did not give.
// The scenario launcher drives the app as its user would, and tests stand in for a person's input.
const inputEvents = new Set(['MouseEvent', 'PointerEvent', 'KeyboardEvent', 'InputEvent', 'TouchEvent', 'WheelEvent', 'DragEvent']);
// A method of the DevTools protocol's Input domain, such as Input.dispatchMouseEvent, which a debugger sends as a person's input.
const devtoolsInput = /^Input\.\w+$/;

interface Member {
  type: string;
  computed?: boolean;
  property?: { type: string; name?: string };
}

const propertyName = (node: Member) =>
  node.type === 'MemberExpression' && !node.computed && node.property?.type === 'Identifier' ? node.property.name : undefined;

export const noFakeInput: Rule = {
  meta: { type: 'problem', docs: { description: 'cadflow never fakes a click, key or other input' } },
  create(context): Record<string, (node: never) => void> {
    if (workspaceOfFile(context.filename) === 'testing' || isTest(context.filename)) return {};
    const report = (node: object, what: string) =>
      context.report({ node, message: `${what} fakes input; act through Onshape's page code instead` });
    return {
      CallExpression: (node: { callee: Member; arguments: unknown[] }) => {
        const name = propertyName(node.callee);
        if (name === 'click' && node.arguments.length === 0) report(node, '.click()');
        if (name === 'sendInputEvent') report(node, 'sendInputEvent');
      },
      NewExpression: (node: { callee: { type: string; name?: string } }) => {
        if (node.callee.type === 'Identifier' && inputEvents.has(node.callee.name ?? '')) report(node, `new ${node.callee.name}`);
      },
      Literal: (node: { value: unknown }) => {
        if (typeof node.value === 'string' && devtoolsInput.test(node.value)) report(node, node.value);
      },
      TemplateLiteral: (node: { expressions: unknown[]; quasis: { value: { cooked: string | null } }[] }) => {
        const text = node.expressions.length === 0 ? node.quasis[0]?.value.cooked : null;
        if (text && devtoolsInput.test(text)) report(node, text);
      },
    };
  },
};
