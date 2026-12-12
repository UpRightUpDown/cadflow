import type { Rule } from './rule.ts';

interface Comment {
  value: string;
}

// `oxlint-disable-next-line rule -- why` and the eslint- spelling oxlint also honours. An enable
// comment ends a suppression, so it needs no reason.
// The comment may run over several lines.
export const suppression = /^\s*\*?\s*(?:oxlint|eslint)-disable(?:-next-line|-line)?\b[\s\S]*?(?:--\s*(\S[\s\S]*))?$/;

// knip skips an export tagged @pending (see knip.jsonc); the reason says which sibling PR uses it.
export const pending = /(?<![\w.])@pending\b(?:[ \t]+([^\s*][^\n]*))?/;

// What a comment's text lacks, or undefined when it needs no reason or gives one.
export function missingReason(text: string): string | undefined {
  const disable = suppression.exec(text);
  if (disable !== null && disable[1] === undefined) return 'Give the reason after the rule: `-- why it is safe here`';
  const tag = pending.exec(text);
  if (tag !== null && tag[1] === undefined) return 'Say what will use it: `@pending #123 reads this`';
  return undefined;
}

// A disable comment that names no rule turns this rule off too, so a test runs the same check
// over every file (reasoned-suppression.test.ts).
export const reasonedSuppression: Rule = {
  meta: { type: 'suggestion', docs: { description: 'Every lint suppression and @pending tag gives its reason' } },
  create(context): Record<string, (node: never) => void> {
    return {
      Program: () => {
        for (const comment of context.sourceCode.getAllComments() as Comment[]) {
          const message = missingReason(comment.value);
          if (message !== undefined) context.report({ node: comment, message });
        }
      },
    };
  },
};
