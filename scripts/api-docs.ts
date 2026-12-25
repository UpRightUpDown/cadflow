// Makes the package api's docs from their sources: the reference pages and each type's page of the
// docs site from the doc comments in packages/api/cadflow.d.ts, the manifest's schema, acme's
// manifest in packages/api/acme.ts and the operations, and llms.txt, a map of the guides and that
// reference for agents. The site and the app each make their own copy when they build, through
// scripts/docs.ts, so none is kept in the repo.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OperationDefinition } from '@cadflow/contracts/operation';
import { acmeManifest } from '@cadflow/api/acme.ts';
import * as packageModule from '@cadflow/contracts/package';
import { apiFunctions, apiProblems, placesOf, readDeclarations, tag, type ApiItem } from './api-declarations.ts';
import { root } from './run.ts';
import { plainMarkdown } from '../apps/docs/src/plain-markdown.ts';
import { base, site } from '../apps/docs/src/site.ts';

interface Schema {
  type?: string | string[];
  description?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  $ref?: string;
  additionalProperties?: Schema | boolean;
  default?: unknown;
  examples?: unknown[];
}

/** The source files, read from the repo. */
export interface Sources {
  declarations: string;
  /** Each guide's file name and text, in the order of the site's sidebar. */
  guides: { file: string; text: string }[];
  /** The API changes page. */
  changes: string;
}

/** The site's pages for package developers, which the in-app docs serve too. */
export const packagesDocs = 'apps/docs/src/content/docs/packages';

/** A page's title and sidebar order, from its frontmatter. */
function pageInfo(text: string): { title?: string; order?: number } {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
  const title = /^title: (.+)$/m.exec(front)?.[1]?.trim();
  const order = /^\s+order: (\d+)$/m.exec(front)?.[1];
  return { ...(title ? { title: title.startsWith('"') ? (JSON.parse(title) as string) : title } : {}), ...(order ? { order: Number(order) } : {}) };
}

const guidesFolder = join(root, packagesDocs, 'guides');
const contracts = join(root, 'packages/contracts/src');
const contractFiles = () => readdirSync(contracts).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');

export function readSources(): Sources {
  return {
    declarations: read(join(root, 'packages/api/cadflow.d.ts')),
    guides: readdirSync(guidesFolder)
      .filter((file) => file.endsWith('.mdoc'))
      .map((file) => ({ file, text: read(join(guidesFolder, file)) }))
      .toSorted((a, b) => (pageInfo(a.text).order ?? Infinity) - (pageInfo(b.text).order ?? Infinity) || (a.file < b.file ? -1 : 1)),
    changes: read(join(root, packagesDocs, 'changes.mdoc')),
  };
}

/** Every file the docs are made from, this code included, so a dev server can make them again when one changes. */
export function inputs(): string[] {
  const code = [
    'scripts/docs.ts',
    'scripts/api-docs.ts',
    'scripts/api-declarations.ts',
    'scripts/run.ts',
    'apps/docs/src/plain-markdown.ts',
    'apps/docs/src/site.ts',
  ];
  return [
    ...code.map((file) => join(root, file)),
    join(root, 'packages/api/cadflow.d.ts'),
    join(root, 'packages/api/acme.ts'),
    join(root, packagesDocs, 'changes.mdoc'),
    ...contractFiles().map((file) => join(contracts, file)),
    ...readdirSync(guidesFolder).map((file) => join(guidesFolder, file)),
  ];
}

// acme's manifest is the example of a whole manifest.
export const manifestSchema = (): Schema => ({
  ...(packageModule.manifest.toJSONSchema({ io: 'input', target: 'draft-7' }) as Schema),
  examples: [acmeManifest],
});

const isOperation = (value: unknown): value is OperationDefinition =>
  typeof value === 'object' && value !== null && 'name' in value && 'access' in value && 'args' in value && 'errors' in value;

// Every operation outside control serves, found in every contracts module so a new module needs no
// list to join the docs. Sorted by name, so where an operation is defined does not move it.
const operations = (
  await Promise.all(contractFiles().map((file) => import(`@cadflow/contracts/${file.slice(0, -'.ts'.length)}`) as Promise<Record<string, unknown>>))
)
  .flatMap((module) => Object.values(module).filter(isOperation))
  .toSorted((a, b) => (a.name < b.name ? -1 : 1));

/** A JSON Schema as a short TypeScript-like type, such as `{ id: string; on?: boolean }`. */
export function typeOf(schema: Schema): string {
  if (schema.$ref) return schema.$ref.endsWith('/valueType') ? 'value type' : 'JSON';
  if (schema.allOf?.length === 1) return typeOf(schema.allOf[0]!);
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(' | ');
  const union = schema.anyOf ?? schema.oneOf;
  if (union) return union.some((s) => s.$ref) ? 'JSON' : [...new Set(union.map(typeOf))].join(' | ');
  if (schema.type === 'integer') return 'number';
  if (schema.type === 'array') {
    const item = typeOf(schema.items ?? {});
    return item.includes(' | ') ? `(${item})[]` : `${item}[]`;
  }
  if (schema.type === 'object') {
    const required = new Set(schema.required ?? []);
    const fields = Object.entries(schema.properties ?? {}).map(([name, field]) => `${name}${required.has(name) ? '' : '?'}: ${typeOf(field)}`);
    if (fields.length === 0 && typeof schema.additionalProperties === 'object') return `{ [key: string]: ${typeOf(schema.additionalProperties)} }`;
    return fields.length === 0 ? '{}' : `{ ${fields.join('; ')} }`;
  }
  if (Array.isArray(schema.type)) return schema.type.map((type) => (type === 'integer' ? 'number' : type)).join(' | ');
  return schema.type ?? 'JSON';
}

/** Fields of the manifest's schema with no description, by their path. */
export function manifestProblems(schema: Schema): string[] {
  const problems: string[] = [];
  const walk = (node: Schema, path: string) => {
    if (!node.description) problems.push(`${path} has no description.`);
    if (node.items) walk(node.items, `${path}[]`);
    for (const variant of node.oneOf ?? node.anyOf ?? []) {
      const type = variant.properties?.type?.const;
      walk(variant, `${path} (${String(type)})`);
      if (!variant.examples?.length) problems.push(`${path} (${String(type)}) has no example.`);
    }
    for (const [name, field] of Object.entries(node.properties ?? {})) walk(field, `${path}.${name}`);
  };
  walk(schema, 'manifest');
  return problems;
}

const placeNames: Record<string, string> = {
  app: 'host code',
  onshape: 'any Onshape document',
  partStudio: 'a Part Studio',
  assembly: 'an Assembly',
  variableStudio: 'a Variable Studio',
  featureStudio: 'a Feature Studio',
  drawing: 'a Drawing',
  tab: "your package's own tab",
};
const fence = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\``;
const cell = (text: string) => text.replaceAll('|', '\\|');

// The reference's pages for the cadflow object: each takes the functions of some of its namespaces,
// such as `view` for `cadflow.view.fit`. A new namespace must be placed here. Each type has a page of
// its own, outside the sidebar, so an area's page holds only its functions.
const codePages = [
  {
    slug: 'cadflow',
    title: 'The cadflow object',
    description: 'What every package gets: commands, settings, secrets, events, functions, tabs, notices, the log, the clipboard and reads kept up to date.',
    namespaces: ['commands', 'settings', 'secrets', 'events', 'functions', 'tabs', 'notify', 'log', 'clipboard', 'live'],
  },
  { slug: 'document', title: 'Documents', description: 'Read and change the open document, and find other documents.', namespaces: ['document', 'documents'] },
  {
    slug: 'selection',
    title: "Selection and Onshape's commands",
    description: "Follow and change the selection, and run Onshape's own commands.",
    namespaces: ['selection', 'onshape'],
  },
  {
    slug: 'model',
    title: 'The model and lengths',
    description: 'Name the model a read saw, measure its edges against it, and parse, compare and convert lengths.',
    namespaces: ['model', 'lengths'],
  },
  {
    slug: 'part-studio',
    title: 'Part Studios',
    description: "Read and change a Part Studio's features, sketches, parts, geometry and configuration, export it, and propose fillets.",
    namespaces: ['partStudio', 'propose'],
  },
  { slug: 'variable-studio', title: 'Variable Studios', description: "Read and change a Variable Studio's variables.", namespaces: ['variableStudio'] },
  {
    slug: 'feature-studio',
    title: 'Feature Studios',
    description: "Read and write a Feature Studio's FeatureScript, with what Onshape's compiler says of it.",
    namespaces: ['featureStudio'],
  },
  {
    slug: 'assembly',
    title: 'Assemblies',
    description: "Read and change an Assembly's instances, mates, connectors and Bill of Materials.",
    namespaces: ['assembly'],
  },
  {
    slug: 'view',
    title: 'The 3D view',
    description: 'Turn and fit the view, take pictures, section it, highlight what is in it and draw shapes in it.',
    namespaces: ['view'],
  },
  {
    slug: 'screen',
    title: 'Interfaces',
    description: "Draw a package's interface on Onshape's screen: panels, labels, menus, input and styles.",
    namespaces: ['screen'],
  },
  {
    slug: 'host',
    title: 'Files, the network, the browser and programs',
    description: "What host code reaches as its manifest asks: files, the network, the person's own browser and their programs.",
    namespaces: ['files', 'net', 'browser', 'programs'],
  },
];

const namespaceOf = (path: string) => path.split('.')[1] ?? '';
const mentions = (text: string, name: string) => new RegExp(`\\b${name}\\b`).test(text);
const typeText = (item: ApiItem) => [item.signature, ...item.members.map((member) => member.type ?? member.signature)].join('\n');
const typeLink = (name: string) => `[\`${name}\`](/packages/types/${name.toLowerCase()}/)`;
// The anchor Starlight gives a heading such as `cadflow.view.turnTo`.
const anchor = (path: string) => path.toLowerCase().replaceAll('.', '');

/** The package api as the reference lays it out: its functions and types, and the page each goes on. */
function readApi(items: ApiItem[]) {
  const cadflow = items.find((item) => item.name === 'Cadflow');
  const spaces = cadflow?.members.filter((m) => !m.method) ?? [];
  const namespaceType = new Map(spaces.map((m) => [m.name, items.find((item) => item.name === m.type)]));
  const types = items.filter((item) => item !== cadflow && ![...namespaceType.values()].includes(item));
  const byLowerName = Map.groupBy(types, (type) => type.name.toLowerCase());
  for (const [lower, same] of byLowerName)
    if (same.length > 1)
      throw new Error(`${same.map((t) => t.name).join(' and ')} would share the page types/${lower}. Rename one in packages/api/cadflow.d.ts.`);
  const pageOf = (path: string) => {
    const page = codePages.findIndex((p) => p.namespaces.includes(namespaceOf(path)));
    if (page < 0) throw new Error(`${path}: add its namespace to a page in codePages in scripts/api-docs.ts.`);
    return page;
  };
  const functions = apiFunctions(items).map((f) => ({ ...f, page: pageOf(f.path) }));
  // A namespace's members that are not functions, such as `cadflow.screen.ui`.
  const properties = spaces.flatMap((space) =>
    (namespaceType.get(space.name)?.members ?? [])
      .filter((m) => !m.method)
      .map((m) => ({ path: `cadflow.${space.name}.${m.name}`, text: m.type ?? m.signature, page: pageOf(`cadflow.${space.name}`) })),
  );
  // Each type is listed under the area whose namespaces name it, else the area of a type that uses
  // it, else the first. A namespace names types through its functions and its other members, so
  // this reads the whole of each namespace's interface.
  const areaText = codePages.map((page) =>
    page.namespaces
      .map((name) => {
        const type = namespaceType.get(name);
        return type ? typeText(type) : '';
      })
      .join('\n'),
  );
  const area = new Map<ApiItem, number>();
  for (const type of types) {
    const page = areaText.findIndex((text) => mentions(text, type.name));
    if (page >= 0) area.set(type, page);
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const type of types) {
      if (area.has(type)) continue;
      const user = types.find((other) => area.has(other) && mentions(typeText(other), type.name));
      if (user) {
        area.set(type, area.get(user)!);
        grew = true;
      }
    }
  }
  for (const type of types) if (!area.has(type)) area.set(type, 0);
  return { cadflow, types, functions, properties, area };
}
type Api = ReturnType<typeof readApi>;

const functionLink = (api: Api, f: Api['functions'][number]) => `[\`${f.path}\`](/packages/reference/${codePages[f.page]!.slug}/#${anchor(f.path)})`;
const typesIn = (api: Api, text: string, except?: ApiItem) => api.types.filter((type) => type !== except && mentions(text, type.name));

/** The cadflow object's pages: a table of the area's functions, then each function in turn. */
function renderCode(api: Api): { slug: string; title: string; description: string; body: string }[] {
  return codePages.map((page, index) => {
    const functions = api.functions.filter((f) => f.page === index);
    const out: string[] = [
      ...(index === 0 ? [api.cadflow?.doc?.text ?? '', ''] : []),
      '| Function | What it does |',
      '|---|---|',
      ...functions.map(({ path, member }) => `| [\`${path}\`](#${anchor(path)}) | ${cell(firstSentence(member.doc?.text ?? ''))} |`),
      '',
      "An example that is a whole `cadflow.commands.handle(...)` call goes straight into your code. An example with `await` outside a handler goes inside one, such as `cadflow.commands.handle('acme.count', async () => { ... })`, because page code and host code are scripts and `await` cannot stand at their top level. An example of a function that works only in your own tab goes in your tab's script instead, which has no `commands.handle`: one with `await` goes inside an async function there, such as a button's click listener.",
      '',
    ];
    for (const { path, member } of functions) {
      const errors = tag(member.doc, 'throws').map((text) => {
        const [code, ...why] = text.split(' ');
        return `- \`${code}\`: ${why.join(' ')}`;
      });
      const types = typesIn(api, member.signature);
      out.push(
        `## \`${path}\``,
        '',
        fence('ts', member.signature),
        '',
        member.doc?.text ?? '',
        '',
        `**Works in:** ${placesOf(member)
          .map((place) => placeNames[place] ?? place)
          .join(', ')}.`,
        '',
        ...(types.length > 0 ? [`**Types:** ${types.map((type) => typeLink(type.name)).join(', ')}.`, ''] : []),
        ...(errors.length > 0 ? ['**Errors:** each is a `CadflowError` with this `code`.', '', ...errors, ''] : ['**Errors:** none.', '']),
        '**Example:**',
        '',
        fence('ts', tag(member.doc, 'example').join('\n\n')),
        '',
      );
    }
    return { slug: page.slug, title: page.title, description: page.description, body: out.join('\n') };
  });
}

/** Every type by the area that uses it, each with its first sentence. */
function renderTypeIndex(api: Api): string {
  const out = [
    'The types the functions take and answer, by the area that uses them. You seldom name one: TypeScript works them out from the functions. Each has a page of its own with its fields, the types it names and what uses it.',
    '',
  ];
  for (const [index, page] of codePages.entries()) {
    const types = api.types.filter((type) => api.area.get(type) === index);
    if (types.length > 0)
      out.push(
        `## ${page.title}`,
        '',
        '| Type | What it is |',
        '|---|---|',
        ...types.map((type) => `| ${typeLink(type.name)} | ${cell(firstSentence(type.doc?.text ?? ''))} |`),
        '',
      );
  }
  return out.join('\n');
}

/** A type's own page: what it is, its fields or its declaration, the types it names and what uses it. */
function renderType(api: Api, type: ApiItem): string {
  const names = typesIn(api, typeText(type), type);
  const usedBy = [
    ...api.functions.filter((f) => mentions(f.member.signature, type.name)).map((f) => functionLink(api, f)),
    ...api.properties.filter((p) => mentions(p.text, type.name)).map((p) => `[\`${p.path}\`](/packages/reference/${codePages[p.page]!.slug}/)`),
    ...api.types.filter((other) => other !== type && mentions(typeText(other), type.name)).map((other) => typeLink(other.name)),
  ];
  const out = [type.doc?.text ?? '', ''];
  if (type.kind === 'type') out.push(fence('ts', type.signature), '');
  else {
    out.push('| Field | Type | Meaning |', '|---|---|---|');
    for (const member of type.members) out.push(`| \`${member.name}\` | \`${cell(member.type ?? member.signature)}\` | ${cell(member.doc?.text ?? '')} |`);
    out.push('');
  }
  if (names.length > 0) out.push(`**Types:** ${names.map((other) => typeLink(other.name)).join(', ')}.`, '');
  if (usedBy.length > 0) out.push(`**Used by:** ${usedBy.join(', ')}.`, '');
  return out.join('\n');
}

function fieldTable(schema: Schema, prefix: string, skip: Set<string> = new Set()): string[] {
  const required = new Set(schema.required ?? []);
  const rows = Object.entries(schema.properties ?? {})
    .filter(([name]) => !skip.has(name))
    .map(([name, field]) => {
      const fallback = field.default === undefined ? '' : ` Without it: \`${JSON.stringify(field.default)}\`.`;
      // A list of entries with fields of their own gets its own table below.
      const entries = field.type === 'array' && (field.items?.type === 'object' || field.items?.oneOf !== undefined);
      const more = entries ? ' Each entry is described below.' : '';
      return `| \`${prefix}${name}\` | \`${entries ? 'object[]' : cell(typeOf(field))}\` | ${required.has(name) ? 'yes' : 'no'} | ${cell(`${field.description ?? ''}.${more}${fallback}`)} |`;
    });
  return ['| Field | Type | Required | Meaning |', '|---|---|---|---|', ...rows, ''];
}

function renderManifest(schema: Schema): string {
  const props = schema.properties ?? {};
  const command = props.commands?.items ?? {};
  const variants = props.settings?.items?.oneOf ?? props.settings?.items?.anyOf ?? [];
  const common = new Set(
    Object.keys(variants[0]?.properties ?? {}).filter((name) =>
      variants.every((v) => v.properties?.[name]?.description === variants[0]?.properties?.[name]?.description),
    ),
  );
  const out = [
    "A package's `manifest.json` says everything the package adds, so cadflow can list the package without running its code. It is JSON with comments. A manifest with a mistake makes the package unusable, and the **Packages** screen and `packages.list` name the file, the line and the field. `manifest.schema.json` holds the rules for each field, so an editor flags most mistakes as you type. cadflow also checks what the schema cannot, such as that the package's id does not start with a word cadflow keeps for itself, like `settings` or `tabs`, that every id the manifest declares starts with the package's id and appears once within its list, and that a setting's default fits its options or limits.",
    '',
    ...fieldTable(schema, ''),
    '## Commands',
    '',
    `${command.description}.`,
    '',
    ...fieldTable(command, 'commands[].'),
    '## Settings',
    '',
    'Each setting has these fields, and the fields of its type below.',
    '',
    ...fieldTable(variants[0] ?? {}, 'settings[].', new Set(Object.keys(variants[0]?.properties ?? {}).filter((name) => !common.has(name)))),
  ];
  for (const variant of variants) {
    const type = String(variant.properties?.type?.const);
    out.push(
      `### \`${type}\``,
      '',
      `${variant.description}.`,
      '',
      ...fieldTable(variant, 'settings[].', new Set([...common].filter((name) => name !== 'type'))),
    );
    for (const example of variant.examples ?? []) out.push(fence('json', JSON.stringify(example, null, 2)), '');
  }
  // Panels, functions, events, needs and tabs: their fields, and an example of each.
  for (const [field, title] of [
    ['panels', 'Panels'],
    ['functions', 'Functions'],
    ['events', 'Events'],
    ['needs', 'Needs'],
    ['tabs', 'Tabs'],
  ] as const) {
    const entry = props[field]?.items ?? {};
    out.push(`## ${title}`, '', `${entry.description}.`, '', ...fieldTable(entry, `${field}[].`));
    for (const example of entry.examples ?? []) out.push(fence('json', JSON.stringify(example, null, 2)), '');
  }
  out.push(
    '## Value types',
    '',
    "A function's `args` and `result`, and an event's `data`, are value types: a small part of JSON Schema. cadflow refuses a call, an answer or an event whose value does not fit. Each has a `type`: `string`, `number`, `integer`, `boolean`, `null`, `array` or `object`. A string or number can list the only values allowed in `enum`, and a number its `minimum` and `maximum`. An array gives its entries' type in `items`. An object gives its fields in `properties`, and those it must have in `required`; it takes no other fields. Any of them can have a `description`, which the package's docs and types show.",
    '',
  );
  out.push('## A whole manifest', '', 'The manifest of acme, the made-up package every example uses:', '');
  for (const example of schema.examples ?? []) out.push(fence('json', JSON.stringify(example, null, 2)), '');
  return out.join('\n');
}

// The operations' pages, each taking the operations whose names start with one of its words, such as
// `tabs` for `tabs.open`. A new word must be placed here.
const operationPages = [
  {
    slug: 'operations',
    title: 'Operations: the app',
    description: 'The operations that drive the window, its tabs and their layout and the shell, and read the docs, logs and events.',
    words: ['app', 'window', 'tabs', 'layout', 'shell', 'toolkit', 'docs', 'logs', 'events'],
  },
  {
    slug: 'operations-commands',
    title: 'Operations: commands, settings and programs',
    description:
      "The operations that list and run commands, follow runs, change keys and settings, call packages' functions, read their proposals and pair outside programs.",
    words: ['commands', 'runs', 'keys', 'settings', 'functions', 'proposals', 'programs'],
  },
  {
    slug: 'operations-packages',
    title: 'Operations: packages',
    description: 'The operations that install, load, turn on and off, check and remove packages.',
    words: ['packages'],
  },
];

function renderOperations(operations: OperationDefinition[], page: (typeof operationPages)[number]): string {
  // Each page names the other two, so a reader who lands on one can find any operation.
  const others = operationPages.filter((other) => other !== page).map((other) => `[${other.title}](/packages/reference/${other.slug}/)`);
  const out = [
    `The operations are on three pages by area: this one, ${others.join(' and ')}.`,
    '',
    'Every operation runs the same way from the command line (`cadflow call <name> <json>`), over JSON-RPC (the method is the name) and over MCP (the tool is the name). Access is the level a paired program needs: `read` only looks, `act` also runs commands and changes tabs and models, and `full` also installs packages and runs development operations. Besides the errors listed, any call can end with `unknown-operation`, `invalid-args`, `not-allowed` or `internal`.',
    '',
  ];
  for (const operation of operations) {
    const args = operation.args.toJSONSchema({ io: 'input', target: 'draft-7' }) as Schema;
    const required = new Set(args.required ?? []);
    const argLines = Object.entries(args.properties ?? {}).map(
      ([name, field]) =>
        `- \`${name}\`${required.has(name) ? '' : ' (optional)'}: \`${typeOf(field)}\`${field.description ? `. ${field.description}` : ''}${field.default === undefined ? '' : `. Without it: \`${JSON.stringify(field.default)}\``}.`,
    );
    const errors = Object.entries(operation.errors).map(([code, meaning]) => `- \`${code}\`: ${meaning}`);
    out.push(
      `## \`${operation.name}\``,
      '',
      `${operation.description} Access: ${operation.access}.`,
      '',
      ...(argLines.length > 0 ? ['Arguments:', '', ...argLines, ''] : ['Arguments: none.', '']),
      `Answers: \`${typeOf(operation.result.toJSONSchema({ target: 'draft-7' }) as Schema)}\``,
      '',
      ...(errors.length > 0 ? ['Errors:', '', ...errors, ''] : []),
    );
  }
  return out.join('\n');
}

// A YAML comment in the frontmatter, so neither the site nor the in-app docs show it.
const generated =
  '# Made by scripts/docs.ts from the doc comments in packages/api/cadflow.d.ts, the manifest schema in packages/contracts/src/package.ts, acme in packages/api/acme.ts and the operations in packages/contracts. Edit those, never this file.';

/** One page of the reference, as the site and the in-app docs serve it. */
export interface ReferencePage {
  slug: string;
  title: string;
  text: string;
}

// A made page has no source on the site to edit, so it shows no edit link. A page with no order is
// in no sidebar.
const madePage = (title: string, description: string, body: string, order?: number) =>
  `---\n${generated}\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\neditUrl: false\n${order === undefined ? '' : `sidebar:\n  order: ${order}\n`}---\n\n${body}`
    .replaceAll(/\n{3,}/g, '\n\n')
    .trimEnd()
    .concat('\n');

/** The reference: the cadflow object's functions in pages by area, the list of types, the manifest, and the operations. */
export function renderReference(declarations: string): ReferencePage[] {
  const api = readApi(readDeclarations(declarations));
  for (const { name } of operations) {
    if (!operationPages.some((page) => page.words.includes(name.split('.')[0]!)))
      throw new Error(`${name}: add its first word to a page in operationPages in scripts/api-docs.ts.`);
  }
  const pages = [
    ...renderCode(api),
    {
      slug: 'types',
      title: 'Types',
      description: 'Every type the functions take and answer, by area, each with a page of its own.',
      body: renderTypeIndex(api),
    },
    {
      slug: 'manifest',
      title: 'The manifest',
      description: "Every field of a package's manifest.json, with examples.",
      body: renderManifest(manifestSchema()),
    },
    ...operationPages.map((page) => ({
      ...page,
      body: renderOperations(
        operations.filter(({ name }) => page.words.includes(name.split('.')[0]!)),
        page,
      ),
    })),
  ];
  return pages.map(({ slug, title, description, body }, index) => ({ slug, title, text: madePage(title, description, body, index + 1) }));
}

/** Each type's own page, by the slug of its address under packages/types/. */
export function renderTypes(declarations: string): ReferencePage[] {
  const api = readApi(readDeclarations(declarations));
  return api.types.map((type) => ({
    slug: type.name.toLowerCase(),
    title: type.name,
    text: madePage(type.name, firstSentence(type.doc?.text ?? ''), renderType(api, type)),
  }));
}

/** The text of each Markdown heading at these levels, outside code. */
function headings(markdown: string, ...levels: number[]): string[] {
  let code = false;
  const found: string[] = [];
  for (const line of markdown.split('\n')) {
    if (line.startsWith('```')) code = !code;
    const heading = code ? null : /^(#+) (.*)$/.exec(line);
    if (heading && levels.includes(heading[1]!.length)) found.push(heading[2]!.replaceAll('`', '').trim());
  }
  return found;
}

function firstSentence(text: string): string {
  const flat = text.replaceAll(/\s+/g, ' ').trim();
  return /^.*?[.!?](?= |$)/.exec(flat)?.[0] ?? flat;
}

const summary =
  '> cadflow is a desktop browser for Onshape that people build their own CAD workflow on. A package adds commands, bindings and settings; its page code uses the toolkit to read and change the model and the 3D view. Outside programs drive cadflow through a command line, JSON-RPC and MCP.';

// What an agent needs before it opens a guide. The guides and the reference hold the rest, so this
// stays a few lines.
const start = [
  `This file says where each part of the docs is, for one version of cadflow. The running cadflow serves each file it links to by that path: \`cadflow docs <path>\` prints one, and so does the \`docs.read\` operation over JSON-RPC and MCP. The same pages are on the docs site, ${site}${base}/packages/.`,
  '',
  '## Build a package',
  '',
  '- A package is a folder with a `manifest.json`, which says what the package adds, and its code. Page code runs in every Onshape document tab and gets one object, `cadflow`. Host code does what needs files, the network or programs.',
  "- Save the api's types and the manifest's schema of the cadflow you run beside your code: `cadflow docs cadflow.d.ts > cadflow.d.ts` and `cadflow docs manifest.schema.json > manifest.schema.json`.",
  '- [Build your first package](guides/first-package.md) goes from an empty folder to a command with a key.',
  '- [Change and check a package](guides/the-loop.md) is the loop an agent runs: `cadflow dev <folder>` loads your working folder, the `commands.run` operation runs a command, and `packages.log` says what happened.',
  '',
];

/** llms.txt: where each part of the docs is, small enough for an agent to read whole first. */
export function renderLlms(sources: Sources, reference: ReferencePage[], types: ReferencePage[]): string {
  const sentences = new Map(apiFunctions(readDeclarations(sources.declarations)).map(({ path, member }) => [path, firstSentence(member.doc?.text ?? '')]));
  const guides = sources.guides.map(
    (guide) => `- [${pageInfo(guide.text).title ?? guide.file}](guides/${guide.file.replace(/\.mdoc$/, '.md')}): ${headings(guide.text, 2).join('; ')}.`,
  );
  // Each section of the reference by its headings. A function also gets its first sentence, since
  // its name alone seldom says which one to read.
  const sections = reference.flatMap((page) => {
    if (page.slug === 'types') return [`### [Types](reference/types.md)`, '', types.map((type) => `[\`${type.title}\`](types/${type.slug}.md)`).join(', '), ''];
    const names = headings(page.text, 2, 3);
    const functions = names.filter((name) => sentences.has(name));
    const rest = names.filter((name) => !sentences.has(name));
    const lines = [
      ...functions.map((name) => `- \`${name}\`: ${sentences.get(name)}`),
      ...(rest.length > 0
        ? [...(functions.length > 0 ? [''] : []), `${functions.length > 0 ? 'Types: ' : ''}${rest.map((name) => `\`${name}\``).join(', ')}`]
        : []),
    ];
    return [`### [${page.title}](reference/${page.slug}.md)`, '', ...lines, ''];
  });
  return [
    '# cadflow',
    '',
    summary,
    '',
    ...start,
    '## Guides',
    '',
    ...guides,
    '',
    '## Reference',
    '',
    'The reference has every function, manifest field and operation, each under a heading named as below: the functions of the `cadflow` object in pages by area, then the types, each on a page of its own, then the manifest and the operations. [changes.md](changes.md) lists what changed in each release.',
    '',
    ...sections,
  ]
    .join('\n')
    .trimEnd()
    .concat('\n');
}

/** A site path as the app serves it: `guides/x.md` for a page in the packages section, else its address on the site. */
export function appLink(path: string): string {
  const [route = '', hash] = path.split('#');
  const served = /^\/packages\/(guides\/[^/]+|reference\/[^/]+|types\/[^/]+|changes)\/$/.exec(route)?.[1];
  const target = served ? `${served}.md` : route === '/packages/' ? 'llms.txt' : `${site}${base}${route}`;
  return hash === undefined ? target : `${target}#${hash}`;
}

function made(sources: Sources) {
  const reference = renderReference(sources.declarations);
  const types = renderTypes(sources.declarations);
  return { reference, types, llms: renderLlms(sources, reference, types) };
}

/** What the docs site makes before it builds, by path in the repo: the reference and type pages, and the packages section's llms.txt. */
export function siteFiles(sources: Sources): Record<string, string> {
  const { reference, types, llms } = made(sources);
  return {
    ...Object.fromEntries(reference.map((page) => [`${packagesDocs}/reference/${page.slug}.mdoc`, page.text])),
    ...Object.fromEntries(types.map((page) => [`${packagesDocs}/types/${page.slug}.mdoc`, page.text])),
    'apps/docs/public/packages/llms.txt': llms,
  };
}

/**
 * What `docs.read` serves, by the path llms.txt links to each file with: llms.txt, every page of the
 * packages section as plain Markdown, the api's types and the manifest's schema.
 */
export function appFiles(sources: Sources): Record<string, string> {
  const { reference, types, llms } = made(sources);
  const page = (path: string, text: string): [string, string] => [path, plainMarkdown(text, appLink)];
  return Object.fromEntries([
    ['llms.txt', llms],
    ...sources.guides.map((guide) => page(`guides/${guide.file.replace(/\.mdoc$/, '.md')}`, guide.text)),
    ...reference.map((one) => page(`reference/${one.slug}.md`, one.text)),
    ...types.map((one) => page(`types/${one.slug}.md`, one.text)),
    page('changes.md', sources.changes),
    ['cadflow.d.ts', sources.declarations],
    ['manifest.schema.json', `${JSON.stringify(manifestSchema(), null, 2)}\n`],
  ]);
}

/** Everything the reference would be missing: doc comments, places, examples and manifest descriptions. */
export function docsProblems(sources: Sources): string[] {
  return [
    ...apiProblems(readDeclarations(sources.declarations)).map((p) => `packages/api/cadflow.d.ts, ${p}`),
    ...manifestProblems(manifestSchema()).map((p) => `packages/contracts/src/package.ts: ${p}`),
  ];
}

export interface Example {
  /** Where it is written, such as `cadflow.view.fit` or `.../guides/first-package.mdoc, line 40`. */
  where: string;
  /** The language as its fence names it, such as ts, json, jsonc or sh. */
  lang: string;
  /** The mark after the language in its fence, such as `manifest` in ```json manifest. */
  schema?: string;
  code: string;
  /** Whether it runs in host code: a function that works only in `app`, or a block marked ```ts host. */
  host?: boolean;
  /** Whether it runs only in your package's own tab: a function that works only in `tab`. */
  tab?: boolean;
}

/** Every example in the docs: the api's @example tags, and every code block in the guides. */
export function examplesOf(sources: Sources): Example[] {
  const items = readDeclarations(sources.declarations);
  const fromApi = apiFunctions(items).flatMap(({ path, member }) => {
    const host = placesOf(member).every((place) => place === 'app');
    const tab = placesOf(member).every((place) => place === 'tab');
    return tag(member.doc, 'example').map((code) => ({ where: path, lang: 'ts' as const, code, ...(host ? { host } : {}), ...(tab ? { tab } : {}) }));
  });
  const fromGuides = sources.guides.flatMap(({ file, text }) => {
    const found: Example[] = [];
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      // A block inside a list step is indented; its lines lose that indent.
      // The language and any mark after it are kept as written, so scripts/docs.ts can refuse a
      // mistyped one rather than skip the block.
      // A Markdoc annotation such as {% title="page.ts" %} is for the site, not a mark.
      const open = /^( *)```([\w-]*)(?:\s+([^\s{][^{]*?))?\s*(?:\{%.*%\})?\s*$/.exec(lines[i]!);
      if (!open) continue;
      const [indent, lang, schema] = [open[1]!, open[2]!, open[3]];
      const start = i;
      while (++i < lines.length && lines[i]!.trimEnd() !== `${indent}\`\`\``);
      const code = lines.slice(start + 1, i).map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line));
      found.push({
        where: `${packagesDocs}/guides/${file}, line ${start + 1}`,
        lang,
        ...(schema ? { schema } : {}),
        ...(lang === 'ts' && schema === 'host' ? { host: true } : {}),
        code: code.join('\n'),
      });
    }
    return found;
  });
  return [...fromApi, ...fromGuides];
}
