import type { Rule } from './rule.ts';
import { isTest, workspaceOfFile } from './scope.ts';

// A colour written out: #rgb, #rgba, #rrggbb, #rrggbbaa, or a CSS colour function. The hex must stand
// alone, so an entity such as "&#123;" is not one. A link fragment spelt in hex, such as "#add", would be.
// Tailwind writes spaces in an arbitrary value as "_", so "_" is a boundary too.
const colour = /(?<![a-z0-9&])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![a-z0-9-])|(?<![a-z0-9-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;

// Screen code: the shell's screens and the shared components. The toolkit and runtime carry colours
// that are model data, such as a part's colour, and tests compare against the tokens' own values.
const screens = new Set(['desktop', 'ui']);

export const tokensOnly: Rule = {
  meta: { type: 'problem', docs: { description: 'Screen code takes its colours from the design tokens' } },
  create(context): Record<string, (node: never) => void> {
    const workspace = workspaceOfFile(context.filename);
    if (workspace === null || !screens.has(workspace) || isTest(context.filename)) return {};
    const check = (node: object, text: unknown) => {
      if (typeof text !== 'string') return;
      const found = colour.exec(text)?.[0];
      if (found !== undefined) {
        context.report({ node, message: `${found} is a raw colour; use a token from packages/ui/src/tokens.css` });
      }
    };
    return {
      Literal: (node: { value: unknown }) => check(node, node.value),
      TemplateElement: (node: { value: { cooked?: string | null } }) => check(node, node.value.cooked),
    };
  },
};
