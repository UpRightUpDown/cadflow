import type { Rule } from './rule.ts';

interface Comment {
  value: string;
}

// `oxlint-disable-next-line rule -- why` and the eslint- spelling oxlint also honours. An enable
// comment ends a suppression, so it needs no reason.
// The comment may run over several lines.
const suppression = /^\s*\*?\s*(?:oxlint|eslint)-disable(?:-next-line|-line)?\b[\s\S]*?(?:--\s*(\S[\s\S]*))?$/;

// knip skips an export tagged @pending (see knip.json); the reason says which sibling PR uses it.
const pending = /@pending\b(?:[ \t]+([^\s*][^\n]*))?/;

export const reasonedSuppression: Rule = {
  meta: { type: 'suggestion', docs: { description: 'Every lint suppression and @pending tag gives its reason' } },
  create(context): Record<string, (node: never) => void> {
    return {
      Program: () => {
        for (const comment of context.sourceCode.getAllComments() as Comment[]) {
          const disable = suppression.exec(comment.value);
          if (disable !== null && disable[1] === undefined) {
            context.report({ node: comment, message: 'Give the reason after the rule: `-- why it is safe here`' });
          }
          const tag = pending.exec(comment.value);
          if (tag !== null && tag[1] === undefined) {
            context.report({ node: comment, message: 'Say what will use it: `@pending #123 reads this`' });
          }
        }
      },
    };
  },
};
