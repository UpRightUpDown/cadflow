import type { Rule } from './rule.ts';

// A disable comment that names no rule turns this rule off too; unicorn/no-abusive-eslint-disable
// reports that one.
export const reasonedSuppression: Rule = {
  meta: { type: 'suggestion', docs: { description: 'Every lint suppression gives its reason' } },
  create(context): Record<string, (node: never) => void> {
    return {
      Program: () => {
        // oxlint parses `-- why` off the end of a disable comment as its justification.
        for (const directive of context.sourceCode.getDisableDirectives().directives) {
          if (directive.type === 'enable' || directive.justification.trim() !== '') continue;
          context.report({ node: directive.node, message: 'Give the reason after the rule: `-- why it is safe here`' });
        }
      },
    };
  },
};
