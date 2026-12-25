// Checks about names: ones that mean nothing, ones made twice, and values an enum does not have.
import { type Expression, walk } from './ast.ts';
import type { Report } from './report.ts';
import { keywords } from './scanner.ts';
import { isStdModule, lookup, stdVersion, visibleFrom } from './std.ts';
import { type Found, type NamedDeclaration, stdModule } from './studio.ts';

/** Names from other languages, with what FeatureScript has. */
const foreign = new Map(
  Object.entries({
    null: 'Write undefined.',
    None: 'Write undefined.',
    True: 'Write true.',
    False: 'Write false.',
    Math: 'std has the functions by themselves, such as abs, sqrt and sin.',
    console: 'Write println(value), which prints to the FeatureScript notices.',
    print_r: 'Write println(value).',
    len: 'Write size(value).',
    length: 'Write size(value).',
    str: 'Write toString(value), or join with ~.',
    String: 'Write toString(value), or join with ~.',
    parseFloat: 'Write stringToNumber(text).',
    mm: 'Write millimeter.',
    millimeters: 'Write millimeter.',
    cm: 'Write centimeter.',
    inches: 'Write inch.',
    feet: 'Write foot.',
    meters: 'Write meter.',
    deg: 'Write degree.',
    degrees: 'Write degree.',
    radians: 'Write radian.',
    float: 'The type is number.',
    int: 'The type is number.',
    bool: 'The type is boolean.',
    list: 'The type is array.',
  }),
);

const builtInTypes = new Set(['boolean', 'number', 'string', 'array', 'map', 'box', 'function', 'builtin', 'undefined']);

const kindOf = (found: Found): string => ('std' in found ? found.std.kind : found.declaration.kind);
/** Something many of which may share a name, as long as they take different parameters. */
const isCallable = (kind: string) => kind === 'function' || kind === 'predicate';

export function checkNames(report: Report): void {
  const { studio, scopes } = report;
  imports(report);
  duplicates(report);

  const locals = new Set([...scopes.locals.keys()].map(({ text }) => text));
  let known: Set<string> | undefined;
  const missing = (name: string, at: Expression | { start: number; end: number }) => {
    // A studio that is not at hand may hold any name but null.
    if (!studio.complete && name !== 'null') return;
    const hint = foreign.get(name);
    if (hint !== undefined) {
      report.add('undefined', at, `${name} is not a FeatureScript name. ${hint}`);
      return;
    }
    const [std] = lookup(name);
    if (std !== undefined) {
      report.add('not-imported', at, `${name} is in std's ${std.module}, which this file does not import. ${howToImport(report, std.module)}`);
      return;
    }
    known ??= new Set([...locals, ...studio.names()]);
    report.notInStd('undefined', at, `Nothing is called ${name} here.${report.didYouMean(name, known)}`);
  };

  for (const { namespace, name, start, end } of scopes.types) {
    if (namespace !== undefined || builtInTypes.has(name) || studio.find(name).length > 0) continue;
    const meant = name.toLowerCase();
    if (studio.complete && builtInTypes.has(meant)) report.add('undefined', { start, end }, `There is no type ${name}. The type is ${meant}.`);
    else missing(name, { start, end });
  }
  for (const { name, first } of scopes.redeclared) {
    report.add('redeclared', name, `${name.text} already exists here, from line ${report.line(first)}. Pick another name, or drop the var to set it again.`);
  }
  for (const { kind, name, used } of scopes.locals.values()) {
    if (!used && (kind === 'variable' || kind === 'constant') && name.text !== '_') {
      report.add('unused-variable', name, `Nothing uses ${name.text}. Take it out, or use it.`, 'warning');
    }
  }

  const called = new Set<Expression>();
  const enums = new Set<Expression>();
  for (const declaration of studio.source.program.declarations) {
    if (declaration.kind === 'type') called.add(declaration.typecheck);
    walk(declaration, (node) => {
      if (node.kind === 'call') {
        called.add(node.callee);
        argumentCount(report, node.callee, node.args.length);
      } else if (node.kind === 'member') {
        enumValue(report, node.target, node.name, enums);
        if (keywords.has(node.name.text)) {
          report.add(
            'keyword-field',
            node.name,
            `Onshape cannot read the keyword ${node.name.text} after a dot. Write ["${node.name.text}"], or rename the key.`,
          );
        }
      } else if (node.kind === 'map') {
        for (const { key, value, bare } of node.entries) {
          if (!bare || key.kind !== 'literal' || typeof key.value !== 'string') continue;
          const { value: name } = key;
          // As in { size : size }, where the key is the text on purpose.
          if (value.kind === 'reference' && value.name === name) continue;
          if (studio.find(name).some((found) => kindOf(found) === 'constant')) {
            report.add('bare-key', key, `This key is the text "${name}", not the value of ${name}. Write (${name}) for the value.`, 'warning');
          }
        }
      } else if (node.kind === 'reference') {
        if (node.namespace !== undefined) {
          if (studio.complete && !studio.hasNamespace(node.namespace)) report.add('undefined', node, `No import here is called ${node.namespace}.`);
          return;
        }
        if (report.local(node) !== undefined) return;
        const found = studio.find(node.name);
        if (found.length === 0) missing(node.name, node);
        else if (!called.has(node) && studio.complete && found.every((each) => isCallable(kindOf(each)) && !('std' in each && each.std.value))) {
          report.add(
            'function-value',
            node,
            `${node.name} is a ${kindOf(found[0]!)}, which can be called but not passed around. Write (a) => ${node.name}(a), or make it a constant: const ${node.name} = function(...) { ... };`,
          );
        }
      }
    });
  }
}

function howToImport(report: Report, module: string): string {
  const { program } = report.studio.source;
  const file = ['common.fs', 'geometry.fs'].find((each) => visibleFrom(each).has(module)) ?? module;
  return `Add: import(path : "onshape/std/${file}", version : "${program.version?.number ?? stdVersion}.0");`;
}

function imports(report: Report): void {
  const { studio } = report;
  for (const node of studio.imports) {
    const module = stdModule(node);
    if (module === undefined || isStdModule(module)) continue;
    report.notInStd('unknown-import', node, `std has no file called ${module}.`);
  }
}

function duplicates(report: Report): void {
  const { studio } = report;
  const where = (found: Found) => {
    if ('std' in found) return `std's ${found.std.module} has it`;
    return found.studio === studio ? `line ${report.line(found.declaration.name)} has it` : 'a studio this file imports has it';
  };
  for (const [name, declarations] of studio.own) {
    // What has the name so far, this file's own before what it imports.
    const own = new Taken([]);
    const imported = new Taken(studio.findImported(name));
    for (const node of declarations) {
      const types = parameterTypes(node);
      const clash = isCallable(node.kind) ? (own.value ?? imported.value) : (own.first ?? imported.first);
      const same = types === undefined ? undefined : (own.byTypes.get(types) ?? imported.byTypes.get(types));
      own.add({ studio, declaration: node });
      if (clash !== undefined && !('std' in clash && clash.std.value && isCallable(node.kind))) {
        const taken = `The name ${name} is taken: ${where(clash)}.`;
        if ('std' in clash && report.older) {
          const unsure = `That is std ${stdVersion}, and this file uses an older one, which may not have it.`;
          report.add('duplicate-symbol', node.name, `${taken} ${unsure} Pick another name to be safe.`, 'warning');
        } else report.add('duplicate-symbol', node.name, `${taken} Pick another name.`);
        continue;
      }
      if (same !== undefined) {
        report.add(
          'duplicate-overload',
          node.name,
          `Onshape cannot tell this ${name} from another with the same parameter types: ${where(same)}. Take one out, or rename it.`,
        );
      }
    }
  }
}

/** The things that have one name: the first, the first that is not callable, and the first with each list of parameter types. */
class Taken {
  first: Found | undefined;
  value: Found | undefined;
  readonly byTypes = new Map<string, Found>();

  constructor(all: Found[]) {
    for (const each of all) this.add(each);
  }

  add(found: Found): void {
    this.first ??= found;
    if (!isCallable(kindOf(found))) this.value ??= found;
    const types = 'std' in found ? undefined : parameterTypes(found.declaration);
    if (types !== undefined && !this.byTypes.has(types)) this.byTypes.set(types, found);
  }
}

const parameterTypes = (node: NamedDeclaration): string | undefined =>
  'parameters' in node ? node.parameters.map(({ type }) => `${type?.namespace ?? ''}::${type?.name ?? ''},`).join('') : undefined;

function enumValue(report: Report, target: Expression, name: { text: string; start: number; end: number }, seen: Set<Expression>): void {
  if (seen.has(target)) return;
  seen.add(target);
  const found = report.global(target).find((each) => kindOf(each) === 'enum');
  if (found === undefined || target.kind !== 'reference') return;
  let values: string[];
  if ('std' in found) values = found.std.members!.map((member) => member.name);
  else if (found.declaration.kind === 'enum') values = found.declaration.members.map((member) => member.name.text);
  else return;
  if (values.includes(name.text)) return;
  const near = report.closest(name.text, values);
  const instead =
    near === undefined ? ` It has ${values.length > 12 ? `${values.slice(0, 12).join(', ')} and more` : values.join(', ')}.` : ` Did you mean ${near}?`;
  const message = `${target.name} has no value ${name.text}.${instead}`;
  if ('std' in found) report.notInStd('enum-value', name, message);
  else report.add('enum-value', name, message);
}

/** How many arguments each thing a name stands for takes, or undefined when one of them does not say. */
function countsOf(found: Found[]): Set<number> | undefined {
  const result = new Set<number>();
  for (const each of found) {
    let taken: number | undefined;
    if ('std' in each) taken = each.std.parameters?.length;
    else if ('parameters' in each.declaration) taken = each.declaration.parameters.length;
    else if (each.declaration.kind === 'constant' && each.declaration.value.kind === 'lambda') taken = each.declaration.value.parameters.length;
    if (taken === undefined) return undefined;
    result.add(taken);
  }
  return result;
}

const counted = new WeakMap<Found[], Set<number> | undefined>();
/** The same, worked out once for a name, as a studio finds the same list for it each time. */
function counts(found: Found[]): Set<number> | undefined {
  if (!counted.has(found)) counted.set(found, countsOf(found));
  return counted.get(found);
}

function argumentCount(report: Report, callee: Expression, given: number): void {
  const found = report.global(callee);
  const takes = found.length > 0 && report.studio.complete ? counts(found) : undefined;
  if (takes === undefined || takes.has(given) || callee.kind !== 'reference') return;
  const listed = [...takes].toSorted((a, b) => a - b).join(' or ');
  const message = `${callee.name} takes ${listed} argument${listed === '1' ? '' : 's'}, and this call gives ${given}.`;
  if (found.every((each) => 'std' in each)) report.notInStd('argument-count', callee, message);
  else report.add('argument-count', callee, message);
}
