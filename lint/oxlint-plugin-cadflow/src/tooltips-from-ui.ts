import type { Rule } from './rule.ts';
import { attribute, elementName, importedNames, type ImportNode, type JsxOpeningElement } from './jsx.ts';
import { isTest } from './scope.ts';

// A `title` on an element, or on a shared component that hands it to one, opens the system's own
// tooltip box. cadflow's tooltips come from packages/ui. A screen's own components may take a title prop.
export const tooltipsFromUi: Rule = {
  meta: { type: 'problem', docs: { description: "Tooltips come from packages/ui, never the system's title box" } },
  create(context): Record<string, (node: never) => void> {
    if (isTest(context.filename)) return {};
    const shared = importedNames((source) => source.startsWith('@cadflow/ui/components/'));
    return {
      ImportDeclaration: (node: ImportNode) => shared.collect(node),
      JSXOpeningElement: (node: JsxOpeningElement) => {
        const name = elementName(node);
        if (name === undefined || !(/^[a-z]/.test(name) || shared.names.has(name))) return;
        const title = attribute(node, 'title');
        if (title !== undefined) {
          context.report({ node: title, message: 'title opens the system tooltip; wrap the control in Tooltip from @cadflow/ui/components/tooltip' });
        }
      },
    };
  },
};
