import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { examplesOf, manifestProblems, manifestSchema, renderFull, renderLlms, renderReference, typeOf, type Sources } from './api-docs.ts';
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
  const reference = renderReference(declarations);

  it('gives each function its signature, places, errors and example', () => {
    const turnTo = reference.slice(reference.indexOf('### cadflow.view.turnTo'), reference.indexOf('### cadflow.view.fit'));
    expect(turnTo).toContain('turnTo(view: StandardView): Promise<{ view: StandardView }>;');
    expect(turnTo).toContain('**Works in:** a Part Studio, an Assembly.');
    expect(turnTo).toContain('- `wrong-place`: The tab on screen is not a Part Studio or an Assembly.');
    expect(turnTo).toContain("const shown = await cadflow.view.turnTo('top');");
  });

  it('has every manifest field and every operation', () => {
    expect(reference).toContain('| `commands[].places` | `("app" \\| "onshape" \\| "partStudio" \\| "assembly")[]` | no |');
    expect(reference).toContain('#### choice');
    expect(reference).toContain('### packages.reload');
    expect(reference).toContain('### docs.read');
  });
});

const sources: Sources = {
  declarations,
  guides: [
    {
      file: '01_first.md',
      text: '# First\n\nSee [the reference](../reference.md) and [Onshape](https://onshape.com).\n\n## Build it\n\n```ts\ncadflow.log(1);\n```\n\n```json command\n{ "id": "acme" }\n```\n\n```sh\ncadflow docs\n```   \n\n1. Step:\n\n   ```ts\n   cadflow.log(2);\n     cadflow.log(3);\n   ```\n\n```jsonc comand\n{}\n```\n',
    },
  ],
};

describe('renderLlms', () => {
  const reference = renderReference(declarations);
  const llms = renderLlms(sources, reference);

  it('links each guide with the names of its sections, and copies none of its text', () => {
    expect(llms.startsWith('# cadflow\n\n> ')).toBe(true);
    expect(llms).toContain('- [First](guides/01_first.md): Build it.');
    expect(llms).not.toContain('cadflow.log(1)');
  });

  it("names every heading of the reference, with each function's first sentence", () => {
    expect(llms).toContain("- `cadflow.view.fit`: Zooms the view so the whole model fits, as Onshape's own zoom to fit does.");
    for (const name of ['StandardView', 'choice', 'Value types', 'docs.read', 'packages.reload']) expect(llms).toContain(`\`${name}\``);
    expect(llms).not.toContain('```');
  });

  it('links only to files the docs are made into, or guides', () => {
    const links = [...llms.matchAll(/\]\((?!https?:)([^)#]+)/g)].map((m) => m[1]!);
    expect(links).toEqual(expect.arrayContaining(['guides/01_first.md', 'reference.md', 'llms-full.txt']));
    const missing = links.filter((link) => link !== 'llms-full.txt' && link !== 'guides/01_first.md' && !existsSync(join(root, 'docs/api', link)));
    expect(missing).toEqual([]);
  });
});

describe('renderFull', () => {
  it('puts every guide and the reference under one title, a level down, with no links between files', () => {
    const llms = renderFull(sources, '# cadflow api reference\n\n## Page code\n');
    expect(llms.startsWith('# cadflow\n\n> ')).toBe(true);
    expect(llms).toContain('## First\n\nSee the reference and [Onshape](https://onshape.com).\n\n### Build it');
    expect(llms).toContain('## cadflow api reference\n\n### Page code');
    expect(llms).toContain('```ts\ncadflow.log(1);\n```');
  });
});

describe('examplesOf', () => {
  it("finds the api's examples and the guides' ts and json blocks, with where they are", () => {
    const examples = examplesOf(sources);
    expect(examples.find((e) => e.where === 'cadflow.view.fit')?.code).toBe('await cadflow.view.fit();');
    expect(examples.filter((e) => e.where.startsWith('docs/'))).toEqual([
      { where: 'docs/api/guides/01_first.md, line 7', lang: 'ts', code: 'cadflow.log(1);' },
      { where: 'docs/api/guides/01_first.md, line 11', lang: 'json', schema: 'command', code: '{ "id": "acme" }' },
      { where: 'docs/api/guides/01_first.md, line 15', lang: 'sh', code: 'cadflow docs' },
      { where: 'docs/api/guides/01_first.md, line 21', lang: 'ts', code: 'cadflow.log(2);\n  cadflow.log(3);' },
      { where: 'docs/api/guides/01_first.md, line 26', lang: 'jsonc', schema: 'comand', code: '{}' },
    ]);
  });
});
