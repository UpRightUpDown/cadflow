import type { Rule } from './rule.ts';
import { attribute, elementName, importedNames, type ImportNode, type JsxOpeningElement } from './jsx.ts';

const stroke = 1.75;

export const iconStroke: Rule = {
  meta: { type: 'problem', docs: { description: `Lucide icons are drawn at one stroke weight, ${stroke}` } },
  create(context): Record<string, (node: never) => void> {
    const icons = importedNames((source) => source === 'lucide-react');
    return {
      ImportDeclaration: (node: ImportNode) => icons.collect(node),
      JSXOpeningElement: (node: JsxOpeningElement) => {
        const name = elementName(node);
        if (name === undefined || !icons.names.has(name)) return;
        // Props spread in may carry the stroke; the rule cannot see them.
        if (node.attributes.some((each) => each.type === 'JSXSpreadAttribute')) return;
        const given = attribute(node, 'strokeWidth')?.value?.expression?.value;
        if (given !== stroke) context.report({ node, message: `Draw ${name} with strokeWidth={${stroke}}` });
      },
    };
  },
};
