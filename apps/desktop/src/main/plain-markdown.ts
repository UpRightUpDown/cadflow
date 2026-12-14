import { base, site } from '../../../docs/src/site';

// The docs site writes its pages in Markdoc, whose tags draw callouts, steps, tabs and cards. An
// agent reads the same pages through `cadflow docs`, so they are served as plain Markdown: each
// tag becomes the Markdown that says the same thing, and links point to the files the app serves.
// A tag this does not know throws, and a test converts every page, so a new tag cannot slip past.

const siteUrl = `${site}${base}`;

/** A site path as the app serves it: `guides/x.md` for a page in the packages section, else its address on the site. */
function linkTarget(path: string): string {
  if (!path.startsWith('/')) return path;
  const [route = '', hash] = path.split('#');
  const served = /^\/packages\/(guides\/[^/]+|reference\/[^/]+|changes)\/$/.exec(route)?.[1];
  const target = served ? `${served}.md` : route === '/packages/' ? 'llms.txt' : `${siteUrl}${route}`;
  return hash === undefined ? target : `${target}#${hash}`;
}

const attribute = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

// Tags that only arrange what they hold, so the Markdown keeps their content and drops them.
const wrappers = new Set(['steps', 'tabs', 'cardgrid', 'filetree']);

export function plainMarkdown(page: string): string {
  const text = page.replaceAll('\r\n', '\n');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const rawTitle = /^title: (.+)$/m.exec(front?.[1] ?? '')?.[1]?.trim();
  const title = rawTitle?.startsWith('"') ? (JSON.parse(rawTitle) as string) : rawTitle;
  const body = text.slice(front?.[0].length ?? 0).replaceAll(/<!--[\s\S]*?-->\n*/g, '');

  const out: string[] = title ? [`# ${title}`, ''] : [];
  let fence: string | null = null;
  let quote = false;
  const push = (...lines: string[]) => out.push(...lines.map((line) => (quote ? (line === '' ? '>' : `> ${line}`) : line)));

  for (const line of body.split('\n')) {
    if (fence !== null) {
      push(line);
      if (line.trim() === fence) fence = null;
      continue;
    }
    const opens = /^(\s*)(```+)(.*?)\s*(?:\{%.*%\})?\s*$/.exec(line);
    if (opens) {
      fence = opens[2]!;
      push(`${opens[1]}${opens[2]}${opens[3]}`);
      continue;
    }
    const tag = /^\s*\{%\s*(\/?)(\w+)(.*?)(\/?)\s*%\}\s*$/.exec(line);
    if (tag) {
      const [, closing, name = '', rest = ''] = tag;
      if (wrappers.has(name)) continue;
      if (name === 'aside') {
        if (closing) quote = false;
        else {
          const kind = attribute(rest, 'type') ?? 'note';
          const heading = `${kind[0]!.toUpperCase()}${kind.slice(1)}`;
          const named = attribute(rest, 'title');
          out.push(`> **${named ? `${heading}: ${named}` : heading}**`, '>');
          quote = true;
        }
      } else if (name === 'tabitem' || name === 'card') {
        // A closing tag ends the item's paragraph, so the next item's name starts its own.
        if (closing) push('');
        else push(`**${attribute(rest, name === 'card' ? 'title' : 'label') ?? ''}**`, '');
      } else if (name === 'linkcard') {
        const description = attribute(rest, 'description');
        push(`- [${attribute(rest, 'title') ?? ''}](${linkTarget(attribute(rest, 'href') ?? '')})${description ? `: ${description}` : ''}`);
      } else throw new Error(`The docs page "${title ?? ''}" uses the tag {% ${name} %}, which plainMarkdown does not know.`);
      continue;
    }
    if (/\{%/.test(line.replaceAll(/`[^`]*`/g, ''))) throw new Error(`The docs page "${title ?? ''}" has a tag inside a line: ${line.trim()}`);
    push(line.replaceAll(/\]\((\/[^)\s]*)\)/g, (_, path: string) => `](${linkTarget(path)})`));
  }
  // A dropped tag leaves its blank lines behind; one blank line is enough.
  return `${out.join('\n').replaceAll(/\n{3,}/g, '\n\n').replaceAll(/\n>\n(?=\n|$)/g, '\n').trim()}\n`;
}
