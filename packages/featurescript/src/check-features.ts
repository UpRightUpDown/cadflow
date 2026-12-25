// Checks about features: their annotations, what their preconditions may hold, and their editing logic.
import {
  type Block,
  type Declaration,
  type Expression,
  type FunctionDeclaration,
  type Lambda,
  type MapLiteral,
  type Name,
  type Statement,
  walk,
} from './ast.ts';
import { type DeclaredParameter, type Feature, featureOf, Reader } from './dialog.ts';
import type { Report } from './report.ts';
import { keywords } from './scanner.ts';
import type { Local } from './scopes.ts';
import type { Found } from './studio.ts';

/** The annotation keys Onshape knows. It ignores any other. */
const annotationKeys = new Set([
  'Abbreviation',
  'AdditionalBoxSelectFilter',
  'Collapsed By Default',
  'Column Name',
  'ComputedConfigurationInputs',
  'Default',
  'Deprecated',
  'Description',
  'Description Image',
  'Driven query',
  'Driving Parameter',
  'Editing Logic Function',
  'Feature Name Template',
  'Feature Type Description',
  'Feature Type Name',
  'Filter',
  'Filter Selector',
  'Group Name',
  'Hidden',
  'Icon',
  'Item label template',
  'Item name',
  'Library Definition',
  'Lookup Table',
  'Lookup Table Path',
  'Manipulator Change Function',
  'MaxLength',
  'MaxNumberOfPicks',
  'Message',
  'MinLength',
  'Name',
  'Parameter Library Purpose Id',
  'Property Function Name',
  'Show labels only',
  'Table Type Name',
  'Tolerance Type Name',
  'Tooltip Template',
  'UIHint',
  'message',
  'unused',
  'showDefaultAlignmentPoints',
]);

/** The annotation keys that name a function, and which of its parameters is the definition. */
const functionKeys: Record<string, number> = { 'Editing Logic Function': 3, 'Manipulator Change Function': 1 };

type Callable = FunctionDeclaration | Lambda;

const textKey = (key: Expression) => (key.kind === 'literal' && typeof key.value === 'string' ? key.value : undefined);
const entry = (annotation: MapLiteral | undefined, name: string) => annotation?.entries.find(({ key }) => textKey(key) === name)?.value;
/** A function that is given a definition, and every parameter of the features that give it one. */
interface Given {
  callable: Callable;
  declared: Set<string>;
  /** Editing logic, whose definition goes back to Onshape. */
  editing: boolean;
  /** False when a feature may have parameters that are not known. */
  complete: boolean;
}

/** What the checks of every feature in the file share. */
interface Shared {
  /** Preconditions and predicates already checked. */
  seen: Set<Statement>;
  /** By the parameter that takes the definition. */
  given: Map<Local, Given>;
  /** The first predicate that each predicate calls, if it calls one. */
  calls: Map<FunctionDeclaration, string | undefined>;
}

const isPredicate = (found: Found) => ('std' in found ? found.std.kind : found.declaration.kind) === 'predicate';

export function checkFeatures(report: Report): void {
  const { studio } = report;
  /** Keys this file gives to maps, which may be how a definition gets a key that is not a parameter. */
  const set = new Set<string>();
  const shared: Shared = { seen: new Set(), given: new Map(), calls: new Map() };
  for (const declaration of studio.source.program.declarations) {
    annotations(report, declaration);
    walk(declaration, (node) => {
      if (node.kind === 'assign' && node.target.kind === 'member') set.add(node.target.name.text);
      if (node.kind === 'map') for (const { key } of node.entries) set.add(textKey(key) ?? '');
    });
  }
  for (const declaration of studio.source.program.declarations) {
    const feature = declaration.kind === 'constant' ? featureOf(declaration) : undefined;
    const titled = entry(declaration.annotation, 'Feature Type Name');
    if (feature === undefined) {
      if (titled !== undefined && declaration.kind !== 'import' && studio.complete && !mayDefine(declaration)) {
        report.add(
          'feature-annotation',
          titled,
          `This annotation belongs to a feature, but ${declaration.name.text} comes after it. Put it right before the feature's export const.`,
        );
      }
      continue;
    }
    if (titled !== undefined && !declaration.exported) {
      report.add('feature-annotation', feature.name, `Write export before const ${feature.name.text}. Without it, nobody can add this feature.`);
    }
    checkFeature(report, feature, shared);
  }
  for (const [definition, given] of shared.given) if (given.complete) definitionKeys(report, definition, given, set);
}

/** Whether a declaration may be a feature made some other way than by calling defineFeature, as some of std's are. */
function mayDefine(declaration: Declaration): boolean {
  if (declaration.kind === 'constant' && declaration.value.kind === 'call') return true;
  const [first, second] = callableOf(declaration)?.parameters ?? [];
  return first?.type?.name === 'Context' && second?.type?.name === 'Id';
}

function annotations(report: Report, declaration: Declaration): void {
  const read = (annotation: MapLiteral | undefined) => {
    for (const { key } of annotation?.entries ?? []) {
      const name = textKey(key);
      if (name !== undefined && !annotationKeys.has(name)) {
        report.add('annotation-key', key, `Onshape knows no annotation "${name}", so it does nothing.${report.didYouMean(name, annotationKeys)}`, 'warning');
      }
    }
    if (annotation === undefined) return;
    walk(annotation, (node) => {
      if (node.kind !== 'literal' || typeof node.value !== 'string') return;
      const [odd] = /[^\t\r\n\x20-\x7e]/u.exec(report.text(node)) ?? [];
      if (odd !== undefined)
        report.add(
          'annotation-ascii',
          node,
          `Onshape refuses ${JSON.stringify(odd)} in an annotation, which may only hold plain ASCII. Write it another way, such as "degrees" for a degree sign.`,
        );
    });
  };
  if (declaration.kind === 'enum') for (const { annotation } of declaration.members) read(annotation);
  walk(declaration, (node) => {
    if ('annotation' in node) read(node.annotation);
  });
}

function checkFeature(report: Report, feature: Feature, shared: Shared): void {
  const { seen, given } = shared;
  const { studio } = report;
  const reader = new Reader(studio);
  reader.read(feature);
  const { parameters } = reader;

  const first = new Map<string, DeclaredParameter>();
  for (const parameter of parameters) {
    const name = parameter.id.slice(parameter.id.lastIndexOf('.') + 1);
    const earlier = first.get(name);
    if (earlier === undefined) first.set(name, parameter);
    else {
      report.add(
        'duplicate-parameter',
        parameter.at,
        `The parameter ${name} is already declared on line ${report.line(earlier.at)}. Onshape refuses two with one name, even in different branches of an if. Rename one, or declare it once for both.`,
      );
    }
    if (
      studio.find(parameter.type).some((found) => ('std' in found ? found.std.kind : found.declaration.kind) === 'enum') &&
      !studio.passesOn(parameter.type)
    ) {
      report.add(
        'unexported-enum',
        parameter.at,
        `${parameter.type} is the type of a parameter, so this file must export it. ${howToExport(report, parameter.type)}`,
      );
    }
  }
  const last = new Map(parameters.map(({ id }, index) => [id, index]));
  for (const { id, at, declared } of reader.reads) {
    const index = last.get(id);
    if (index !== undefined && index >= declared) {
      report.add('parameter-order', at, `This condition reads ${id}, which is declared after it. Declare ${id} first.`, 'warning');
    }
  }

  // Without a title no dialog shows, and a precondition may then hold any check.
  if (entry(feature.annotation, 'Feature Type Name') === undefined) return;
  const { precondition } = feature.lambda;
  for (const body of [precondition, ...[...reader.predicates].map((node) => node.body)]) {
    if (body === undefined || seen.has(body) || !isOwn(report, body, feature)) continue;
    seen.add(body);
    preconditionRules(report, body, shared);
  }

  const give = (callable: Callable, definition: Name | undefined, editing: boolean) => {
    const local = definition && report.scopes.locals.get(definition);
    if (local === undefined) return;
    const known = given.get(local) ?? { callable, declared: new Set(), editing, complete: true };
    for (const name of first.keys()) known.declared.add(name);
    known.complete &&= reader.complete;
    given.set(local, known);
  };
  const functions = new Map<string, Callable>();
  for (const [key, position] of Object.entries(functionKeys)) {
    const written = entry(feature.annotation, key);
    const name = written && textKey(written);
    if (written === undefined || name === undefined) continue;
    const found = studio.find(name);
    if (found.length === 0) {
      if (studio.complete)
        report.add('annotation-function', written, `This file has no function ${name}, which "${key}" names.${report.didYouMean(name, studio.own.keys())}`);
      continue;
    }
    const [target] = found;
    const callable = target && 'studio' in target && target.studio === studio ? callableOf(target.declaration) : undefined;
    if (callable === undefined) continue;
    functions.set(key, callable);
    give(callable, callable.parameters[position]?.name, position === 3);
  }
  give(feature.lambda, feature.lambda.parameters.find(({ name }) => name.text === feature.definition)?.name, false);
  if (reader.complete) buttons(report, parameters, functions.get('Editing Logic Function'), entry(feature.annotation, 'Editing Logic Function') !== undefined);
}

/** A predicate's body may be another studio's, whose places are not this file's. */
function isOwn(report: Report, body: Statement, { lambda }: Feature): boolean {
  return body === lambda.precondition || [...report.studio.own.values()].flat().some((node) => node.kind === 'predicate' && node.body === body);
}

function callableOf(node: Declaration): Callable | undefined {
  if (node.kind === 'function') return node;
  return node.kind === 'constant' && node.value.kind === 'lambda' ? node.value : undefined;
}

function howToExport(report: Report, name: string): string {
  const [found] = report.studio.find(name);
  if (found !== undefined && 'std' in found)
    return `Add: export import(path : "onshape/std/${found.std.module}", version : "${report.studio.source.program.version?.number ?? ''}.0");`;
  return found !== undefined && found.studio === report.studio ? 'Write export before enum.' : 'Write export before the import that brings it.';
}

/** What Onshape can read of a precondition, which it does without running it. */
function preconditionRules(report: Report, body: Statement, shared: Shared): void {
  walk(body, (node) => {
    if (node.kind === 'map') return false;
    if (node.kind === 'if') condition(report, node.condition, shared);
    if (node.kind === 'forIn') {
      walk(node.body, (inner) => {
        const group = inner.kind === 'block' ? entry(inner.annotation, 'Group Name') : undefined;
        if (group !== undefined)
          report.add('group-in-array', group, 'Onshape refuses a group inside an array parameter. Take the group out and keep what is in it.');
      });
    }
    if ((node.kind === 'member' || node.kind === 'index') && isParameter(report, node.target)) {
      report.add(
        'parameter-field',
        node,
        'Onshape cannot read a part of a parameter in a precondition. Set a hidden parameter from it in editing logic, and read that.',
      );
      return false;
    }
    return true;
  });
}

/** Whether an expression is a parameter: `definition.x`, or `item.x` in an array's loop. */
function isParameter(report: Report, node: Expression): boolean {
  if (node.kind !== 'member' || node.target.kind !== 'reference') return false;
  const kind = report.local(node.target)?.kind;
  return kind === 'parameter' || kind === 'loop';
}

function condition(report: Report, node: Expression, shared: Shared): void {
  walk(node, (inner) => {
    if (inner.kind === 'index') return false;
    if (inner.kind !== 'reference') {
      if (inner.kind === 'call' && inner.callee.kind === 'reference') nested(report, inner.callee.name, inner.callee, inner.args.length, shared);
      return true;
    }
    const found = report.global(inner);
    const readable = found.length === 0 || found.some((each) => isPredicate(each) || ('std' in each ? each.std.kind : each.declaration.kind) === 'enum');
    if (!readable) {
      report.add(
        'dialog-condition',
        inner,
        `Onshape cannot use ${inner.name} in a precondition's condition. Only parameters, enum values, plain values and predicates work there.`,
        'warning',
      );
    }
    return true;
  });
}

/** Onshape puts a predicate's text in place of its call in a condition, but not the predicates that one calls. */
function nested(report: Report, name: string, at: Expression, args: number, { calls }: Shared): void {
  const predicate = report.studio.predicate(name, args);
  if (predicate === undefined) return;
  if (!calls.has(predicate.node)) {
    let inner: string | undefined;
    walk(predicate.node.body, (node) => {
      if (inner !== undefined) return false;
      if (node.kind === 'call' && node.callee.kind === 'reference' && predicate.names.predicate(node.callee.name, node.args.length)) inner = node.callee.name;
      return true;
    });
    calls.set(predicate.node, inner);
  }
  const inner = calls.get(predicate.node);
  if (inner === undefined) return;
  report.add(
    'nested-predicate',
    at,
    `${name} calls the predicate ${inner}, and a predicate used in a precondition's condition cannot call another. Write that condition out in ${name}.`,
  );
}

const isUndefined = (node: Expression) => node.kind === 'literal' && node.value === undefined;

/** Keys of the definition that no precondition declares: read by mistake, or set in editing logic, which Onshape refuses. */
function definitionKeys(report: Report, definition: Local, { callable, declared, editing }: Given, set: Set<string>): void {
  // Only when what it returns is the definition it was given, with nothing taken off it since.
  let returnsIt = editing && !definition.replaced;
  const cleared = new Set<string>();
  /** Keys the code itself knows may be missing: it compares them with undefined, or with true, which undefined is not. */
  const optional = new Set<string>();
  const targets = new Set<Expression>();
  walk(callable.body as Block, (node) => {
    if (node.kind === 'assign' && node.target.kind === 'member') {
      targets.add(node.target);
      if (isUndefined(node.value)) cleared.add(node.target.name.text);
    }
    if (node.kind === 'binary' && ['==', '!=', '??'].includes(node.op)) {
      for (const [side, other] of [
        [node.left, node.right],
        [node.right, node.left],
      ] as const)
        if (side.kind === 'member' && (node.op === '??' || isUndefined(other) || (other.kind === 'literal' && other.value === true)))
          optional.add(side.name.text);
    }
    if (node.kind === 'return' && !(node.value?.kind === 'reference' && report.local(node.value) === definition)) returnsIt = false;
  });
  walk(callable.body as Block, (node) => {
    if (node.kind !== 'member' || node.target.kind !== 'reference' || report.local(node.target) !== definition) return;
    const { name } = node;
    if (declared.has(name.text) || optional.has(name.text)) return;
    if (targets.has(node)) {
      if (!returnsIt || cleared.has(name.text)) return;
      report.add(
        'unknown-parameter',
        name,
        `The precondition declares no parameter ${name.text}, and Onshape refuses editing logic that sets one it does not have.${report.didYouMean(name.text, declared)}`,
      );
      return;
    }
    if (set.has(name.text) || node.safe || keywords.has(name.text)) return;
    report.add(
      'unknown-key',
      name,
      `Nothing declares or sets ${name.text} on ${definition.name.text}, so it is undefined.${report.didYouMean(name.text, declared)}`,
      'warning',
    );
  });
}

function buttons(report: Report, parameters: DeclaredParameter[], logic: Callable | undefined, hasLogic: boolean): void {
  const names = new Map(parameters.filter(({ type }) => type === 'isButton').map((parameter) => [parameter.id, parameter]));
  if (!hasLogic) {
    for (const [name, { at }] of names)
      report.add(
        'button',
        at,
        `Nothing hears the button ${name}. Give the feature an "Editing Logic Function" that checks clickedButton == "${name}".`,
        'warning',
      );
  }
  const clicked = logic?.parameters.find(({ type }) => type?.name === 'string');
  const local = clicked && report.scopes.locals.get(clicked.name);
  if (logic === undefined || local === undefined) return;
  walk(logic.body as Block, (node) => {
    if (node.kind !== 'binary' || (node.op !== '==' && node.op !== '!=')) return;
    for (const [side, other] of [
      [node.left, node.right],
      [node.right, node.left],
    ] as const) {
      const name = textKey(other);
      if (side.kind !== 'reference' || report.local(side) !== local || name === undefined || name === '' || names.has(name)) continue;
      report.add('button', other, `The precondition declares no button ${name}, so this is never true.${report.didYouMean(name, names.keys())}`);
    }
  });
}
