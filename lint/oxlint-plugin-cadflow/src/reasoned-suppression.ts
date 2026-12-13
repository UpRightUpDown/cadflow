import type { Rule } from './rule.ts';

interface Comment {
  value: string;
}

// knip skips an export tagged @pending (see knip.ts); the reason says which sibling PR uses it.
const pending = /(?<![\w.])@pending\b(?:[ \t]+([^\s*][^\n]*))?/;

// A disable comment that names no rule turns this rule off too; unicorn/no-abusive-eslint-disable
// reports that one.
export const reasonedSuppression: Rule = {
  meta: { type: 'suggestion', docs: { description: 'Every lint suppression and @pending tag gives its reason' } },
  create(context): Record<string, (node: never) => void> {
    return {
      Program: () => {
        // oxlint parses `-- why` off the end of a disable comment as its justification.
        for (const directive of context.sourceCode.getDisableDirectives().directives) {
          if (directive.type === 'enable' || directive.justification.trim() !== '') continue;
          context.report({ node: directive.node, message: 'Give the reason after the rule: `-- why it is safe here`' });
        }
        for (const comment of context.sourceCode.getAllComments() as Comment[]) {
          const tag = pending.exec(comment.value);
          if (tag !== null && tag[1] === undefined) context.report({ node: comment, message: 'Say what will use it: `@pending #123 reads this`' });
        }
      },
    };
  },
};
