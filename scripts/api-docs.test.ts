import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  appFiles,
  appLink,
  examplesOf,
  manifestProblems,
  manifestSchema,
  packagesDocs,
  readSources,
  renderLlms,
  renderReference,
  renderTypes,
  typeOf,
  type Sources,
} from './api-docs.ts';
import { root } from './run.ts';

const declarations = readFileSync(join(root, 'packages/api/cadflow.d.ts'), 'utf8');

describe('typeOf', () => {
  it('writes a schema as a short type', () => {
    expect(
      typeOf({
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'integer' },
          names: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
          mode: { enum: ['a', 'b'] },
          value: { allOf: [{ $ref: '#/definitions/x' }] },
        },
      }),
    ).toBe('{ id: number; names?: (string | null)[]; mode?: "a" | "b"; value?: JSON }');
  });

  it('writes a value of several types as a union', () => {
    expect(typeOf({ type: ['boolean', 'string'] })).toBe('boolean | string');
  });
});

describe('manifestProblems', () => {
  it('finds a description and an example on every field of the manifest', () => {
    expect(manifestProblems(manifestSchema())).toEqual([]);
  });

  it('names a field with no description, and a setting type with no example', () => {
    const schema = manifestSchema();
    delete schema.properties!.name!.description;
    delete schema.properties!.settings!.items!.oneOf![1]!.examples;
    expect(manifestProblems(schema)).toEqual(['manifest.name has no description.', 'manifest.settings[] (choice) has no example.']);
  });
});

describe('renderReference', () => {
  const pages = renderReference(declarations);
  const page = (slug: string) => pages.find((p) => p.slug === slug)?.text ?? '';

  it('splits the reference into pages, each with a title for the site and no edit link', () => {
    expect(pages.map((p) => p.slug)).toEqual([
      'cadflow',
      'document',
      'selection',
      'model',
      'part-studio',
      'variable-studio',
      'feature-studio',
      'assembly',
      'view',
      'screen',
      'host',
      'types',
      'manifest',
      'operations',
      'operations-commands',
      'operations-packages',
    ]);
    for (const { text } of pages)
      expect(text).toMatch(/^---\n# Made by scripts\/docs\.ts.*\ntitle: ".+"\ndescription: ".+"\neditUrl: false\nsidebar:\n {2}order: \d+\n---\n/);
  });

  it('gives each function its signature, places, errors and example', () => {
    const text = page('view');
    const turnTo = text.slice(text.indexOf('## `cadflow.view.turnTo`'), text.indexOf('## `cadflow.view.fit`'));
    expect(turnTo).toContain('turnTo(view: StandardView): Promise<void>;');
    expect(turnTo).toContain('**Works in:** a Part Studio, an Assembly.');
    expect(turnTo).toContain(
      '- `wrong-place`: The tab on screen is not a Part Studio or an Assembly, or another tab came on screen before Onshape drew the model.',
    );
    expect(turnTo).toContain("await cadflow.view.turnTo('top');");
    expect(turnTo).toContain('**Types:** [`StandardView`](/packages/types/standardview/).');
  });

  it("opens an area's page with a table of its functions", () => {
    expect(page('view')).toMatch(
      /^---[\s\S]*?---\n\n\| Function \| What it does \|\n\|---\|---\|\n\| \[`cadflow\.view\.turnTo`\]\(#cadflowviewturnto\) \| Turns the view/,
    );
  });

  it("lists every type once, under the area of the namespace that uses it, and puts none on an area's page", () => {
    const types = renderTypes(declarations);
    const listed = [...page('types').matchAll(/^## (.+)$|^\| \[`(\w+)`\]\(\/packages\/types\/(\w+)\/\)/gm)];
    const under = listed.reduce<{ area: string; found: string[] }>(
      (at, [, area, name]) => (area ? { ...at, area } : { ...at, found: [...at.found, `${at.area}: ${name}`] }),
      { area: '', found: [] },
    ).found;
    expect(under.map((u) => u.split(': ')[1]).toSorted()).toEqual(types.map((t) => t.title).toSorted());
    expect(under).toEqual(
      expect.arrayContaining([
        'The 3D view: StandardView',
        'The cadflow object: EventMap',
        'Assemblies: MateSettings',
        'Interfaces: ReactApi',
        'Interfaces: ButtonProps',
      ]),
    );
    for (const slug of ['cadflow', 'view', 'assembly']) expect(page(slug)).not.toMatch(/^#+ `?(StandardView|EventMap|MateSettings)`?$/m);
  });

  it('has every manifest field and every operation', () => {
    expect(page('manifest')).toContain(
      '| `commands[].places` | `("app" \\| "onshape" \\| "partStudio" \\| "assembly" \\| "variableStudio" \\| "featureStudio" \\| "drawing")[]` | no |',
    );
    expect(page('manifest')).toContain('### `choice`');
    expect(page('operations-packages')).toContain('## `packages.reload`');
    expect(page('operations')).toContain('## `docs.read`');
  });
});

describe('renderTypes', () => {
  const types = renderTypes(declarations);
  const type = (name: string) => types.find((t) => t.title === name)?.text ?? '';

  it('gives each type a page outside the sidebar, by its name in lower case', () => {
    expect(types.find((t) => t.title === 'StandardView')?.slug).toBe('standardview');
    for (const { text } of types) expect(text).toMatch(/^---\n# Made by scripts\/docs\.ts.*\ntitle: ".+"\ndescription: ".+"\neditUrl: false\n---\n/);
  });

  it('links the functions and types that use it, and the types it names', () => {
    expect(type('StandardView')).toContain('**Used by:** [`cadflow.view.turnTo`](/packages/reference/view/#cadflowviewturnto)');
    expect(type('EventMap')).toMatch(
      /\*\*Used by:\*\* .*\[`cadflow\.events\.emit`\]\(\/packages\/reference\/cadflow\/#cadfloweventsemit\), .*\[`Handler`\]\(\/packages\/types\/handler\/\)/,
    );
    expect(type('ScreenTools')).toBe('');
  });
});

const guide = [
  '---',
  'title: First',
  'sidebar:',
  '  order: 1',
  '---',
  '',
  'See [the reference](/packages/reference/cadflow/) and [Onshape](https://onshape.com).',
  '',
  '## Build it',
  '',
  '```ts',
  'cadflow.log(1);',
  '```',
  '',
  '```json command {% title="acme.json" %}',
  '{ "id": "acme" }',
  '```',
  '',
  '```sh',
  'cadflow docs',
  '```   ',
  '',
  '{% steps %}',
  '',
  '1. Step:',
  '',
  '   ```ts',
  '   cadflow.log(2);',
  '     cadflow.log(3);',
  '   ```',
  '',
  '{% /steps %}',
  '',
  '```jsonc comand',
  '{}',
  '```',
  '',
].join('\n');

const sources: Sources = { declarations, guides: [{ file: 'first.mdoc', text: guide }], changes: '---\ntitle: API changes\n---\n' };

const guideExists = (link: string) => link.startsWith('guides/') && existsSync(join(root, packagesDocs, link.replace(/\.md$/, '.mdoc')));

describe('renderLlms', () => {
  const llms = renderLlms(sources, renderReference(declarations), renderTypes(declarations));

  it('links each guide by its title with the names of its sections, and copies none of its text', () => {
    expect(llms.startsWith('# cadflow\n\n> ')).toBe(true);
    expect(llms).toContain('- [First](guides/first.md): Build it.');
    expect(llms).not.toContain('cadflow.log(1)');
  });

  it("names every heading of the reference, with each function's first sentence", () => {
    expect(llms).toContain("- `cadflow.view.fit`: Zooms the view so the whole model fits, as Onshape's own zoom to fit does.");
    for (const name of ['StandardView', 'choice', 'Value types', 'docs.read', 'packages.reload']) expect(llms).toContain(`\`${name}\``);
    expect(llms).not.toContain('```');
  });

  it('links only to reference pages and guides that exist', () => {
    const links = [...llms.matchAll(/\]\((?!https?:)([^)#]+)/g)].map((m) => m[1]!);
    const known = [
      'guides/first.md',
      ...renderReference(declarations).map((p) => `reference/${p.slug}.md`),
      ...renderTypes(declarations).map((p) => `types/${p.slug}.md`),
      'changes.md',
    ];
    expect(links).toEqual(expect.arrayContaining(['guides/first.md', 'reference/cadflow.md', 'reference/operations.md', 'types/standardview.md']));
    expect(links.filter((link) => !known.includes(link) && !guideExists(link))).toEqual([]);
  });
});

describe('appLink', () => {
  it('points links to pages the app serves by their path, and the rest to the site', () => {
    expect(appLink('/packages/guides/first-package/#install-it')).toBe('guides/first-package.md#install-it');
    expect(appLink('/packages/reference/view/')).toBe('reference/view.md');
    expect(appLink('/packages/types/standardview/')).toBe('types/standardview.md');
    expect(appLink('/packages/changes/')).toBe('changes.md');
    expect(appLink('/packages/')).toBe('llms.txt');
    expect(appLink('/use/packages/')).toBe('https://cadflow.dev/use/packages/');
  });
});

describe('appFiles', () => {
  const files = appFiles(readSources());

  it('serves every file llms.txt links to, and the types and schema as they are', () => {
    const links = [...files['llms.txt']!.matchAll(/\]\((?!https?:)([^)#]+)/g)].map((m) => m[1]!);
    expect(links.filter((link) => !(link in files))).toEqual([]);
    expect(files['cadflow.d.ts']).toBe(declarations.replaceAll('\r\n', '\n'));
    expect(JSON.parse(files['manifest.schema.json']!)).toEqual(manifestSchema());
  });

  it('serves each page as plain Markdown, with no Markdoc tag or site path left', () => {
    const pages = Object.entries(files).filter(([file]) => file.endsWith('.md'));
    expect(pages.length).toBeGreaterThan(30);
    for (const [file, text] of pages)
      expect({ file, left: /\{%|\]\(\/(?!\/)/.exec(text.replaceAll(/```[\s\S]*?```/g, ''))?.[0] }).toEqual({ file, left: undefined });
  });
});

const where = (line: number) => `apps/docs/src/content/docs/packages/guides/first.mdoc, line ${line}`;

describe('examplesOf', () => {
  it("finds the api's examples and the guides' ts and json blocks, with where they are", () => {
    const examples = examplesOf(sources);
    expect(examples.find((e) => e.where === 'cadflow.view.fit')?.code).toBe('await cadflow.view.fit();');
    expect(examples.filter((e) => e.where.startsWith('apps/'))).toEqual([
      { where: where(11), lang: 'ts', code: 'cadflow.log(1);' },
      { where: where(15), lang: 'json', schema: 'command', code: '{ "id": "acme" }' },
      { where: where(19), lang: 'sh', code: 'cadflow docs' },
      { where: where(27), lang: 'ts', code: 'cadflow.log(2);\n  cadflow.log(3);' },
      { where: where(34), lang: 'jsonc', schema: 'comand', code: '{}' },
    ]);
  });
});
