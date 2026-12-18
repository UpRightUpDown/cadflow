// The site's llms.txt (llmstxt.org): every page, by section, linked to its plain Markdown.
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { markdownPages, markdownPath } from '../markdown.ts';
import { sectionOf, sections } from '../sections.ts';
import { site } from '../site.ts';

export const GET: APIRoute = async () => {
  const pages = (await getCollection('docs')).filter(({ id }) => id !== '404');
  for (const { id } of pages) if (!markdownPages.has(id)) throw new Error(`llms.txt has no plain Markdown for the page ${id}.`);
  // A section's overview first, then folder by folder, each in its sidebar order.
  const folder = ({ id }: (typeof pages)[number]) => (sections.some((s) => s.base === id) ? '' : id.slice(0, id.lastIndexOf('/') + 1));
  const order = ({ data }: (typeof pages)[number]) => data.sidebar.order ?? Number.MAX_SAFE_INTEGER;
  pages.sort((a, b) => folder(a).localeCompare(folder(b)) || order(a) - order(b) || a.id.localeCompare(b.id));
  const line = (page: (typeof pages)[number]) =>
    `- [${page.data.title}](${site}${markdownPath(page.id)})${page.data.description ? `: ${page.data.description}` : ''}`;
  const text = [
    '# cadflow',
    '',
    '> cadflow is a desktop browser for Onshape that people build their own CAD workflow on. A package adds commands, keys, settings and screens; outside programs drive cadflow through a command line, JSON-RPC and MCP.',
    '',
    `Each page below is plain Markdown. For the package API, [packages/llms.txt](${site}${markdownPath('packages').replace(/\.md$/, '/llms.txt')}) lists every function, type and operation.`,
    ...sections.flatMap((section) => ['', `## ${section.label}`, '', ...pages.filter((page) => sectionOf(page.id) === section).map(line)]),
    '',
    '## Optional',
    '',
    ...pages.filter((page) => !sectionOf(page.id)).map(line),
    '',
  ].join('\n');
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
