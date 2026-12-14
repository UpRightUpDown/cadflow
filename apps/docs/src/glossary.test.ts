import { Markdoc } from '@astrojs/markdoc/config';
import { describe, expect, it } from 'vitest';
import { markTerms, readGlossary, term } from './glossary.ts';

const glossary = readGlossary(
  [
    '---',
    'title: Glossary',
    '---',
    '',
    '| Word | Meaning |',
    '|---|---|',
    '| Host | The separate process where a package does work |',
    '| Host code | The part of a package that runs in its host |',
    '| Command | A named action |',
    '| Toolkit | The functions a package uses, in `cadflow.d.ts` |',
  ].join('\n'),
);

const config = {
  nodes: { tr: { ...Markdoc.nodes.tr, attributes: { id: { type: String } } } },
  tags: { term },
};
const render = (source: string) => {
  const document = Markdoc.parse(source);
  markTerms(document, glossary, '/glossary/');
  return Markdoc.renderers.html(Markdoc.transform(document, config as Parameters<typeof Markdoc.transform>[1]));
};

describe('readGlossary', () => {
  it('reads each row as a word and a plain meaning, leaving out words with an everyday sense', () => {
    expect(glossary).toEqual([
      { word: 'Host code', meaning: 'The part of a package that runs in its host', id: 'term-host-code' },
      { word: 'Toolkit', meaning: 'The functions a package uses, in cadflow.d.ts', id: 'term-toolkit' },
      { word: 'Host', meaning: 'The separate process where a package does work', id: 'term-host' },
    ]);
  });
});

describe('markTerms', () => {
  it('marks the first use of each word on a page, longest word first, and links it to its row', () => {
    const html = render('Hosts run host code. A host waits. Use the toolkit.');
    expect(html).toContain(
      '<span class="cf-term"><a href="/glossary/#term-host" aria-describedby="tip-term-host">Hosts</a><span class="cf-term-tip" role="tooltip" id="tip-term-host" data-pagefind-ignore="">The separate process where a package does work</span></span>',
    );
    expect(html).toContain('<a href="/glossary/#term-host-code" aria-describedby="tip-term-host-code">host code</a>');
    expect(html).toContain('A host waits');
    expect(html.match(/class="cf-term"/g)).toHaveLength(3);
  });

  it('does not mark a shorter word inside a longer one already marked', () => {
    const html = render('Write host code. Host code runs in a host.');
    expect(html).toContain('Host code runs in a <span class="cf-term"><a href="/glossary/#term-host"');
  });

  it('leaves headings, code, links and tables alone', () => {
    const html = render('# Host\n\n`host` [host](/x/) and\n\n| a | b |\n|---|---|\n| host | x |\n\nNow the host.');
    expect(html.match(/class="cf-term"/g)).toHaveLength(1);
    expect(html).toContain('Now the <span class="cf-term">');
  });

  it("gives each row of the glossary's own table the id its words link to", () => {
    const html = render('| Word | Meaning |\n|---|---|\n| Host | The process |\n| Command | A named action |');
    expect(html).toContain('<tr id="term-host">');
    expect(html).not.toContain('cf-term');
  });
});
