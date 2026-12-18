import { Markdoc, type AstroMarkdocConfig } from '@astrojs/markdoc/config';

// The glossary page's table is the one list of cadflow's words. Each page shows the meaning of a
// word where it first uses it, as a link to the word's row with the meaning on hover and focus.

type Node = InstanceType<typeof Markdoc.Ast.Node>;
type Schema = NonNullable<NonNullable<AstroMarkdocConfig['tags']>[string]>;
export type Term = { word: string; meaning: string; id: string };

// Words the docs also use in their everyday sense, such as a step in a procedure, a JavaScript
// function, one of Onshape's panels or the shapes of a type, where a definition would often be
// the wrong one.
const everyday = new Set([
  'package',
  'command',
  'event',
  'step',
  'function',
  'setting',
  'developer',
  'tab',
  'release',
  'review',
  'place',
  'shell',
  'panel',
  'shapes',
  'bars',
  'approval',
]);

/**
 * The tag `markTerms` adds: plain HTML, because Astro imports a tag's component only when the page's
 * own text uses the tag. theme.css shows the meaning on hover and focus.
 */
export const term: Schema = {
  attributes: { meaning: { type: String }, href: { type: String }, id: { type: String } },
  transform(node, config) {
    const { meaning, href, id } = node.transformAttributes(config) as Record<string, string>;
    return new Markdoc.Tag('span', { class: 'cf-term' }, [
      new Markdoc.Tag('a', { href, 'aria-describedby': id }, node.transformChildren(config)),
      // Search leaves the meaning out, so a page is found by its own words.
      new Markdoc.Tag('span', { class: 'cf-term-tip', role: 'tooltip', id, 'data-pagefind-ignore': '' }, [meaning]),
    ]);
  },
};

const idOf = (word: string) => `term-${word.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}`;

/** The words to mark, longest first so "Host code" wins over "Host", from the glossary page's text. */
export function readGlossary(page: string): Term[] {
  return [...page.matchAll(/^\| ([^|]+?) \| ([^|]+?) \|$/gm)]
    .map(([, word = '', meaning = '']) => ({ word, meaning: meaning.replaceAll('`', ''), id: idOf(word) }))
    .filter(({ word }) => word !== 'Word' && !everyday.has(word.toLowerCase()))
    .toSorted((a, b) => b.word.length - a.word.length);
}

const textOf = (node: Node): string => (node.type === 'text' ? String(node.attributes.content) : node.children.map(textOf).join(''));
const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
const skipped = new Set(['heading', 'fence', 'code', 'link', 'image']);

/** Marks the first use of each term in a parsed page, and gives the glossary's own rows their ids. */
export function markTerms(document: Node, terms: Term[], glossaryHref: string): void {
  const left = new Map(terms.map((each) => [each.word.toLowerCase(), each]));
  // Every word stays in the pattern, so a marked "Host code" still claims its "Host" later on.
  const pattern = new RegExp(`\\b(${terms.map((each) => escape(each.word)).join('|')})s?\\b`, 'gi');

  const split = (content: string): Node[] | undefined => {
    if (left.size === 0) return undefined;
    const found = [...content.matchAll(pattern)].find((match) => left.has(match[1]!.toLowerCase()));
    if (!found) return undefined;
    const used = left.get(found[1]!.toLowerCase())!;
    left.delete(used.word.toLowerCase());
    const after = content.slice(found.index + found[0].length);
    const attributes = { meaning: used.meaning, href: `${glossaryHref}#${used.id}`, id: `tip-${used.id}` };
    return [
      new Markdoc.Ast.Node('text', { content: content.slice(0, found.index) }),
      new Markdoc.Ast.Node('tag', attributes, [new Markdoc.Ast.Node('text', { content: found[0] })], 'term'),
      ...(split(after) ?? [new Markdoc.Ast.Node('text', { content: after })]),
    ];
  };

  const visit = (node: Node) => {
    if (node.type === 'table') {
      const [head, body] = node.children;
      if (head && body && textOf(head.children[0]?.children[0] ?? head).trim() === 'Word')
        for (const row of body.children) row.attributes.id = idOf(textOf(row.children[0] ?? row).trim());
      return;
    }
    if (skipped.has(node.type) || node.tag === 'term') return;
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i]!;
      const parts = child.type === 'text' ? split(String(child.attributes.content)) : (visit(child), undefined);
      if (parts) {
        node.children.splice(i, 1, ...parts);
        i += parts.length - 1;
      }
    }
  };
  visit(document);
}
