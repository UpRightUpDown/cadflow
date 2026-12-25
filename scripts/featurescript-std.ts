// Makes packages/featurescript/src/std.json, the index of Onshape's standard library, from a folder
// that holds std's own .fs files:
//   node scripts/featurescript-std.ts <folder>
// std is public, at https://cad.onshape.com/documents/12312312345abcabcabcdeff, one tab per file.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Declaration, type EnumMember, type FunctionDeclaration, type Lambda, type TypeName, walk } from '@cadflow/featurescript/ast';
import { parse } from '@cadflow/featurescript/parse';
import { mapGiven, resolve } from '@cadflow/featurescript/scopes';
import type { StdIndex, StdParameter, StdSymbol } from '@cadflow/featurescript/std';
import { root } from './run.ts';

const [folder] = process.argv.slice(2);
if (folder === undefined) {
  console.error('Say which folder holds the .fs files: node scripts/featurescript-std.ts <folder>');
  process.exit(1);
}

const stdPath = 'onshape/std/';
/** Longer constants are tables of data, which nothing here reads. */
const longestConstant = 400;

const typeText = (type: TypeName) => (type.namespace === undefined ? type.name : `${type.namespace}::${type.name}`);

/** The keys a doc comment gives the map of each parameter: `@param definition {{ @field depth {ValueWithUnits} : ... }}`. */
function fieldsByParameter(doc: string): Map<string, NonNullable<StdParameter['fields']>> {
  const found = new Map<string, NonNullable<StdParameter['fields']>>();
  let parameter: string | undefined;
  let depth = 0;
  // Each tag, its text up to the next, and the brackets that open or close a map.
  for (const [piece, tag, name, type] of doc.matchAll(/@(param|field)\s+(\w+)\s*(?:\{\s*([\w ]+?)\s*\})?|\{\{|\}\}|@(?:optional|requiredif)\b/gi)) {
    if (piece === '{{') depth++;
    else if (piece === '}}') depth = Math.max(depth - 1, 0);
    else if (tag?.toLowerCase() === 'param') {
      parameter = name;
      depth = 0;
    } else if (parameter !== undefined && depth === 1) {
      const fields = found.get(parameter) ?? [];
      const last = fields.at(-1);
      if (tag !== undefined) fields.push({ name: name!, ...(type !== undefined && { type }) });
      else if (last !== undefined) last.optional = true;
      found.set(parameter, fields);
    }
  }
  return found;
}

function signature(node: FunctionDeclaration | Lambda, doc: string): Pick<StdSymbol, 'parameters' | 'returns'> {
  const fields = fieldsByParameter(doc);
  return {
    parameters: node.parameters.map(({ name, type }) => ({
      name: name.text,
      ...(type && { type: typeText(type) }),
      ...(fields.has(name.text) && { fields: fields.get(name.text) }),
    })),
    ...(node.returns && { returns: typeText(node.returns) }),
  };
}

function member({ name, annotation }: EnumMember): NonNullable<StdSymbol['members']>[number] {
  const values = new Map(annotation?.entries.map(({ key, value }) => [key.kind === 'literal' && key.value, value.kind === 'literal' && value.value]));
  const label = values.get('Name');
  return { name: name.text, ...(typeof label === 'string' && { label }), ...(values.get('Hidden') === true && { hidden: true }) };
}

/** The constants a predicate uses that its file does not export, with their values. */
function unexported(predicate: Declaration, declarations: Declaration[], text: string): Record<string, string> | undefined {
  const uses: Record<string, string> = {};
  walk(predicate, (node) => {
    if (node.kind !== 'reference') return;
    const constant = declarations.find((each) => each.kind === 'constant' && !each.exported && each.name.text === node.name);
    if (constant?.kind === 'constant') uses[node.name] = text.slice(constant.value.start, constant.value.end);
  });
  return Object.keys(uses).length > 0 ? uses : undefined;
}

function symbol(node: Declaration, module: string, text: string, declarations: Declaration[]): StdSymbol | undefined {
  if (!node.exported || node.kind === 'import' || node.kind === 'operator') return undefined;
  const { doc = '' } = node;
  const common = { name: node.name.text, module, ...(doc && { doc }), ...((!doc || doc.includes('@internal')) && { internal: true as const }) };
  const source = text.slice(node.start, node.end);
  switch (node.kind) {
    case 'function':
      return { kind: 'function', ...common, ...signature(node, doc) };
    case 'predicate': {
      const uses = unexported(node, declarations, text);
      return { kind: 'predicate', ...common, ...signature(node, doc), source, ...(uses && { uses }) };
    }
    case 'type':
      return { kind: 'type', ...common };
    case 'enum':
      return { kind: 'enum', ...common, members: node.members.map(member) };
    case 'constant': {
      const { value } = node;
      if (value.kind === 'lambda') return { kind: 'function', ...common, ...signature(value, doc), value: true };
      if (value.kind === 'call' && value.callee.kind === 'reference' && ['defineFeature', 'defineSheetMetalFeature'].includes(value.callee.name)) {
        return { kind: 'feature', ...common, ...(value.args[0]?.kind === 'lambda' && signature(value.args[0], doc)) };
      }
      const written = text.slice(value.start, value.end);
      return { kind: 'constant', ...common, ...(written.length <= longestConstant && { source: written }) };
    }
  }
}

/** Adds a key that a doc comment leaves out, so that using it is not taken for a mistake. */
function add(parameter: StdParameter | undefined, key: string): void {
  if (parameter?.fields !== undefined && !parameter.fields.some(({ name }) => name === key)) parameter.fields.push({ name: key, undocumented: true });
}

/** Adds the keys that std's functions read from their own maps, and those that std's calls give. */
function addUndocumented(declarations: Declaration[]): void {
  const scopes = resolve(declarations);
  // A constant that is changed later still names real keys.
  for (const local of scopes.locals.values()) local.changed = false;
  for (const declaration of declarations) {
    // What a function or feature reads from its own map.
    const own = symbols.find(({ kind, name }) => 'name' in declaration && kind !== 'enum' && name === declaration.name?.text);
    walk(declaration, (node) => {
      if (node.kind === 'member' && node.target.kind === 'reference') {
        const { name } = node.target;
        add(
          own?.parameters?.find((parameter) => parameter.name === name),
          node.name.text,
        );
      }
      if (node.kind !== 'call' || node.callee.kind !== 'reference') return;
      const { name } = node.callee;
      for (const called of symbols.filter((each) => each.name === name && each.parameters?.length === node.args.length)) {
        node.args.forEach((arg, index) => {
          for (const { key } of mapGiven(arg, scopes)?.entries ?? [])
            if (key.kind === 'literal' && typeof key.value === 'string') add(called.parameters![index], key.value);
        });
      }
    });
  }
}

const symbols: StdSymbol[] = [];
const texts = new Map<string, string>();
const all: Declaration[] = [];
const passesOn: StdIndex['passesOn'] = {};
let version = 0;
for (const module of readdirSync(folder)
  .filter((file) => file.endsWith('.fs'))
  .toSorted()) {
  const text = readFileSync(join(folder, module), 'utf8').replaceAll('\r\n', '\n');
  const { program, problems } = parse(text);
  if (problems.length > 0) throw new Error(`${module}: ${problems[0]!.message}`);
  // std's files keep the version they last changed in, so the newest is the version of the whole.
  version = Math.max(version, Number(program.version?.number ?? 0));
  passesOn[module] = program.declarations.flatMap((node) =>
    node.kind === 'import' && node.exported && node.path.startsWith(stdPath) ? [node.path.slice(stdPath.length)] : [],
  );
  texts.set(module, text);
  all.push(...program.declarations);
  symbols.push(...program.declarations.flatMap((node) => symbol(node, module, text, program.declarations) ?? []));
}
if (symbols.length === 0) throw new Error(`${folder} holds no std files.`);
addUndocumented(all);

const file = join(root, 'packages', 'featurescript', 'src', 'std.json');
/** One entry a line, so a change of version shows as the names that changed. */
const lines = (entries: string[]) => entries.join(',\n');
function write(): void {
  writeFileSync(
    file,
    `{
"version": ${version},
"passesOn": {
${lines(Object.entries(passesOn).map(([module, others]) => `${JSON.stringify(module)}: ${JSON.stringify(others)}`))}
},
"symbols": [
${lines(symbols.map((entry) => JSON.stringify(entry)))}
]
}
`,
  );
}
write();

// What a feature takes, its precondition says, partly through std's predicates. Reading those needs the
// index, so it is loaded only now, and written again with what they add.
const { featureOf, Reader } = await import('@cadflow/featurescript/dialog');
const { Studio } = await import('@cadflow/featurescript/studio');
for (const { kind, name, module, parameters } of symbols) {
  const definition = parameters?.find(({ fields }) => fields !== undefined);
  if (kind !== 'feature' || definition === undefined) continue;
  const studio = Studio.open(texts.get(module)!);
  const [node] = studio.own.get(name)!;
  const feature = node?.kind === 'constant' ? featureOf(node) : undefined;
  if (feature === undefined) throw new Error(`${module}: cannot read ${name}.`);
  const reader = new Reader(studio);
  reader.read(feature);
  for (const { id } of reader.parameters) if (!id.includes('.')) add(definition, id);
}
write();
console.log(`std ${version}: ${symbols.length} names from ${Object.keys(passesOn).length} files -> ${file}`);
