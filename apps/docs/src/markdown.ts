import { plainMarkdown } from './plain-markdown.ts';
import { base, site } from './site.ts';

// Every page of the site is also served as plain Markdown, for agents and for the copy button.
const sources = import.meta.glob<string>('./content/docs/**/*.{md,mdoc}', { query: '?raw', import: 'default', eager: true });

/** Where a page's plain Markdown is served: the page's address with .md, and index.md for the home page, whose id is `index`. */
export const markdownPath = (id: string) => `${base}/${id}.md`;

/** Each page as plain Markdown, by its page id (`index` for the home page), with links to the pages on the site. */
export const markdownPages = new Map(
  Object.entries(sources).map(([path, text]) => [
    path.slice('./content/docs/'.length).replace(/\.mdoc?$/, '').replace(/\/index$/, ''),
    plainMarkdown(text, (route) => `${site}${base}${route}`),
  ]),
);
