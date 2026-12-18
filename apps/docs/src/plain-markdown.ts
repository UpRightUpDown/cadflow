// The docs site writes its pages in Markdoc, whose tags draw callouts, steps, tabs and cards. An
// agent reads the same pages as plain Markdown, from the app through `cadflow docs` and from the
// site as each page's .md, so each tag becomes the Markdown that says the same thing. A tag this
// does not know throws, and a test converts every page, so a new tag cannot slip past.

const attribute = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

// Tags that only arrange what they hold, so the Markdown keeps their content and drops them.
const wrappers = new Set(['steps', 'tabs', 'cardgrid', 'filetree']);

/**
 * A page as plain Markdown. `link` turns a path on the site, such as `/use/packages/#turn-one-on`,
 * into where the reader finds that page.
 */
export function plainMarkdown(page: string, link: (path: string) => string): string {
  const target = (path: string) => (path.startsWith('/') ? link(path) : path);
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
    // A button is one line: its text sits between its tags.
    const button = /^\s*\{%\s*linkbutton\b(.*?)%\}(.*?)\{%\s*\/linkbutton\s*%\}\s*$/.exec(line);
    if (button) {
      push(`[${button[2]!.trim()}](${target(attribute(button[1]!, 'href') ?? '')})`);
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
      } else if (name === 'tabitem' || name === 'card' || name === 'section') {
        // A closing tag ends the item's paragraph, so the next item's name starts its own.
        const subtitle = name === 'section' ? attribute(rest, 'subtitle') : undefined;
        if (closing) push('');
        else push(`**${attribute(rest, name === 'tabitem' ? 'label' : 'title') ?? ''}**${subtitle ? `: ${subtitle}` : ''}`, '');
      } else if (name === 'linkcard') {
        const description = attribute(rest, 'description');
        push(`- [${attribute(rest, 'title') ?? ''}](${target(attribute(rest, 'href') ?? '')})${description ? `: ${description}` : ''}`);
      } else throw new Error(`The docs page "${title ?? ''}" uses the tag {% ${name} %}, which plainMarkdown does not know.`);
      continue;
    }
    if (/\{%/.test(line.replaceAll(/`[^`]*`/g, ''))) throw new Error(`The docs page "${title ?? ''}" has a tag inside a line: ${line.trim()}`);
    // A picture beside the page is built to an address of its own, so the Markdown keeps what it shows.
    const pictured = line.replaceAll(/!\[([^\]]*)\]\((?![a-z]+:|\/)[^)]*\)/g, (_, alt: string) => `*Picture: ${alt}*`);
    push(pictured.replaceAll(/\]\((\/[^)\s]*)\)/g, (_, path: string) => `](${target(path)})`));
  }
  // A dropped tag leaves its blank lines behind; one blank line is enough.
  return `${out
    .join('\n')
    .replaceAll(/\n{3,}/g, '\n\n')
    .replaceAll(/\n>\n(?=\n|$)/g, '\n')
    .trim()}\n`;
}
