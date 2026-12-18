import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { plainMarkdown as convert } from './plain-markdown';

// Where a link to a page on the site leads, so a test can tell it was turned.
const plainMarkdown = (text: string) => convert(text, (path) => `site:${path}`);

const page = (...lines: string[]) => ['---', 'title: Build it', 'description: How to build it.', '---', '', ...lines, ''].join('\n');

describe('plainMarkdown', () => {
  it('starts with the title as a heading, and leaves out the rest of the frontmatter and comments', () => {
    expect(plainMarkdown(page('<!-- A note for whoever edits it -->', '', 'Text.'))).toBe('# Build it\n\nText.\n');
  });

  it('turns callouts into quotes that name their kind', () => {
    expect(plainMarkdown(page('{% aside type="caution" title="Before you start" %}', 'Save first.', '', 'Then go.', '{% /aside %}'))).toBe(
      '# Build it\n\n> **Caution: Before you start**\n>\n> Save first.\n>\n> Then go.\n',
    );
    expect(plainMarkdown(page('{% aside %}', 'A note.', '{% /aside %}'))).toBe('# Build it\n\n> **Note**\n>\n> A note.\n');
  });

  it('keeps what steps, tabs and cards hold, with each tab and card named', () => {
    const text = page(
      '{% steps %}',
      '1. One.',
      '{% /steps %}',
      '',
      '{% tabs %}',
      '{% tabitem label="Windows" %}',
      'Press Ctrl.',
      '{% /tabitem %}',
      '{% /tabs %}',
      '',
      '{% card title="Fast" icon="rocket" %}',
      'Very.',
      '{% /card %}',
    );
    expect(plainMarkdown(text)).toBe('# Build it\n\n1. One.\n\n**Windows**\n\nPress Ctrl.\n\n**Fast**\n\nVery.\n');
  });

  it('starts each tab on a paragraph of its own, even with no blank line between tabs', () => {
    const text = page(
      '{% tabs %}',
      '{% tabitem label="One" %}',
      'First.',
      '{% /tabitem %}',
      '{% tabitem label="Two" %}',
      'Second.',
      '{% /tabitem %}',
      '{% /tabs %}',
    );
    expect(plainMarkdown(text)).toBe('# Build it\n\n**One**\n\nFirst.\n\n**Two**\n\nSecond.\n');
  });

  it('turns a section box into its name and a button into a link', () => {
    const text = page(
      '{% section title="Use it" subtitle="For you" icon="laptop" %}',
      'Text.',
      '',
      '{% linkbutton href="/use/" icon="right-arrow" %}Start{% /linkbutton %}',
      '{% /section %}',
    );
    expect(plainMarkdown(text)).toBe('# Build it\n\n**Use it**: For you\n\nText.\n\n[Start](site:/use/)\n');
  });

  it('turns a link card into a link', () => {
    expect(plainMarkdown(page('{% linkcard title="Tabs" href="/packages/guides/tabs/" description="Open your own." /%}'))).toBe(
      '# Build it\n\n- [Tabs](site:/packages/guides/tabs/): Open your own.\n',
    );
    expect(plainMarkdown(page('{% linkcard title="Onshape" href="https://onshape.com" /%}'))).toBe('# Build it\n\n- [Onshape](https://onshape.com)\n');
  });

  it('hands every path on the site to the link function, and leaves the rest alone', () => {
    const text = page('[a](/packages/guides/first-package/#install-it) [b](https://onshape.com) [c](#here)', '{% linkcard title="Use" href="/use/" /%}');
    expect(plainMarkdown(text)).toBe(
      '# Build it\n\n[a](site:/packages/guides/first-package/#install-it) [b](https://onshape.com) [c](#here)\n- [Use](site:/use/)\n',
    );
  });

  it('names a picture kept beside the page, whose built address the Markdown cannot know', () => {
    expect(plainMarkdown(page('![The palette](../assets/palette.png) ![Logo](https://x.org/a.png)'))).toBe(
      '# Build it\n\n*Picture: The palette* ![Logo](https://x.org/a.png)\n',
    );
  });

  it("drops a code block's site annotations and leaves its code alone", () => {
    expect(plainMarkdown(page('```ts {% title="page.ts" %}', "const x = '{% kept %}';", '```'))).toBe("# Build it\n\n```ts\nconst x = '{% kept %}';\n```\n");
  });

  it('refuses a tag it does not know, so no page reaches an agent half converted', () => {
    expect(() => plainMarkdown(page('{% youtube id="x" /%}'))).toThrow(/youtube/);
  });

  // The made reference and type pages are not in the repo; scripts/api-docs.test.ts converts those.
  it('converts every page of the site', () => {
    const folder = join(import.meta.dirname, 'content/docs');
    const made = /^packages[\\/](?:reference|types)[\\/]/;
    const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(?:md|mdoc)$/.test(file) && !made.test(file));
    expect(files.length).toBeGreaterThan(30);
    for (const file of files) {
      const text = plainMarkdown(readFileSync(join(folder, file), 'utf8'));
      // A Markdoc tag, or a link still written as a path on the site.
      expect({ file, left: /\{%|\]\(\/(?!\/)/.exec(text.replaceAll(/```[\s\S]*?```/g, ''))?.[0] }).toEqual({ file, left: undefined });
    }
  });
});
