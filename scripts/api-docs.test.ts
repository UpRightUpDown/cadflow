import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { examplesOf, manifestProblems, manifestSchema, packagesDocs, renderLlms, renderReference, typeOf, type Sources } from './api-docs.ts';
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
    expect(pages.map((p) => p.slug)).toEqual(['cadflow', 'document', 'part-studio', 'variable-studio', 'assembly', 'view', 'screen', 'host', 'manifest', 'operations']);
    for (const { text } of pages) expect(text).toMatch(/^---\n# Made by `npm run docs`.*\ntitle: ".+"\ndescription: ".+"\neditUrl: false\nsidebar:\n {2}order: \d+\n---\n/);
  });

  it('gives each function its signature, places, errors and example', () => {
    const text = page('view');
    const turnTo = text.slice(text.indexOf('## `cadflow.view.turnTo`'), text.indexOf('## `cadflow.view.fit`'));
    expect(turnTo).toContain('turnTo(view: StandardView): Promise<void>;');
    expect(turnTo).toContain('**Works in:** a Part Studio, an Assembly.');
    expect(turnTo).toContain('- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.');
    expect(turnTo).toContain("await cadflow.view.turnTo('top');");
  });

  it('puts each type once, on the page of the namespace that uses it', () => {
    const types = pages.flatMap((p) => [...p.text.matchAll(/^### `(\w+)`$/gm)].map(([, name]) => `${p.slug}: ${name}`));
    expect(new Set(types.map((t) => t.split(': ')[1])).size).toBe(types.length);
    expect(types).toEqual(expect.arrayContaining(['view: StandardView', 'cadflow: EventMap', 'assembly: MateSettings', 'screen: ReactApi', 'screen: ButtonProps']));
  });

  it('has every manifest field and every operation', () => {
    expect(page('manifest')).toContain('| `commands[].places` | `("app" \\| "onshape" \\| "partStudio" \\| "assembly" \\| "variableStudio" \\| "drawing")[]` | no |');
    expect(page('manifest')).toContain('### choice');
    expect(page('operations')).toContain('## `packages.reload`');
    expect(page('operations')).toContain('## `docs.read`');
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

const sources: Sources = { declarations, guides: [{ file: 'first.mdoc', text: guide }] };

const guideExists = (link: string) => link.startsWith('guides/') && existsSync(join(root, packagesDocs, link.replace(/\.md$/, '.mdoc')));

describe('renderLlms', () => {
  const llms = renderLlms(sources, renderReference(declarations));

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
    const known = ['guides/first.md', ...renderReference(declarations).map((p) => `reference/${p.slug}.md`), 'changes.md'];
    expect(links).toEqual(expect.arrayContaining(['guides/first.md', 'reference/cadflow.md', 'reference/operations.md']));
    expect(links.filter((link) => !known.includes(link) && !guideExists(link))).toEqual([]);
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
