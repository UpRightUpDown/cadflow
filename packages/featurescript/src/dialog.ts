// Reads a feature's dialog from its precondition and annotations, as Onshape does: without running
// anything. The rules follow FRCDesignApp's dialog reader (MIT, Alex Kempen; see ../NOTICE.md).
import type { Declaration, Expression, FunctionDeclaration, Lambda, MapLiteral, Name, Statement, TypeName } from './ast.ts';
import type { Span } from './scanner.ts';
import { type Predicate, Studio, type Studios } from './studio.ts';
import { callScope, Definition, enumOptions, EnumValue, evaluate, isUnknown, type MapValue, mapValue, type Scope, units, type Value, Work } from './values.ts';

/** When an item shows. Ids are of parameters; one inside an array item is `array.name`, and means the item it is in. */
export type Condition =
  | { is: 'equal'; id: string; value: string | number | boolean }
  | { is: 'not'; of: Condition }
  | { is: 'all' | 'any'; of: Condition[] }
  /** What reading alone cannot decide. The mockup shows such an item. */
  | { is: 'unknown'; text: string };

interface ItemBase {
  /** Without it, the item shows whenever what it is in does. */
  shownWhen?: Condition;
}

export interface Group extends ItemBase {
  kind: 'group';
  label: string;
  collapsed: boolean;
  /** The id of the checkbox in the group's header that turns it on. */
  drivenBy?: string;
  items: Item[];
}

interface FieldBase extends ItemBase {
  id: string;
  label: string;
  description?: string;
  /** The names of its UI hints, such as SHOW_LABEL. */
  hints: string[];
}

interface Choice {
  value: string;
  label: string;
}

/** One dropdown of a lookup table, and the one that follows each of its choices. */
export interface LookupLevel {
  label: string;
  default?: string;
  options: { value: string; next?: LookupLevel }[];
}

type Bounds = Record<string, { default: number; min?: number; max?: number }>;

export type Field = FieldBase &
  (
    | { kind: 'checkbox'; default: boolean }
    | { kind: 'choice'; type: string; options: Choice[]; default?: string }
    /** `bounds` gives each unit's default, with the limits where the FeatureScript sets them. */
    | { kind: 'quantity'; quantity: 'length' | 'angle' | 'integer' | 'real'; bounds: Bounds }
    | { kind: 'text'; default: string; maxLength?: number }
    /** `anything` takes any expression. */
    | { kind: 'anything'; default: string }
    /** `filter` is the FeatureScript of what it accepts. */
    | { kind: 'query'; filter?: string; most?: number }
    | { kind: 'lookup'; table?: LookupLevel }
    /** `items` is what each row holds. */
    | { kind: 'array'; itemName: string; itemLabel?: string; items: Item[] }
    | { kind: 'button' }
    /** A type cadflow has no control for, such as a picked Part Studio. */
    | { kind: 'other'; type: string }
  );

export type Item = Group | Field;

export interface Dialog {
  /** The name of the constant that holds the feature. */
  feature: string;
  title: string;
  description?: string;
  items: Item[];
  /** What reading the text could not tell, in sentences. */
  notes: string[];
}

/** A `defineFeature` call or another that makes something with a dialog, or a function annotated as a feature. */
export interface Feature {
  name: Name;
  annotation?: MapLiteral;
  /** The function with the precondition. */
  callable: Lambda | FunctionDeclaration;
  /** What it calls its definition. */
  definition: string;
}

const definers = new Set(['defineFeature', 'defineSheetMetalFeature', 'defineTable', 'defineComputedPartProperty']);

/** The feature a declaration makes, if it makes one. */
export function featureOf(node: Declaration): Feature | undefined {
  let callable: Expression | FunctionDeclaration | undefined;
  if (node.kind === 'constant' && node.value.kind === 'call' && node.value.callee.kind === 'reference' && definers.has(node.value.callee.name)) {
    [callable] = node.value.args;
  } else if (node.kind === 'function' && node.precondition !== undefined) {
    const isTitled = node.annotation?.entries.some(({ key }) => key.kind === 'literal' && key.value === 'Feature Type Name');
    if (isTitled) callable = node;
  }
  if (callable === undefined || !('parameters' in callable) || !('name' in node)) return undefined;
  const definition = callable.parameters.findLast(({ type }) => type === undefined || type.name === 'map')?.name.text ?? 'definition';
  return { name: node.name, callable, definition, ...(node.annotation && { annotation: node.annotation }) };
}

/** A parameter a precondition declares, directly or through a predicate. */
export interface DeclaredParameter {
  id: string;
  /** The type after `is`, or the predicate that declares it, such as isLength. */
  type: string;
  /** Where the feature's own file declares it, or calls the predicate that does. */
  at: Span;
}

/** Predicates that declare a parameter, and what each declares. */
const declarers: Record<string, 'length' | 'angle' | 'integer' | 'real' | 'anything' | 'button'> = {
  isLength: 'length',
  isAngle: 'angle',
  isInteger: 'integer',
  isReal: 'real',
  isAnything: 'anything',
  isButton: 'button',
};

const mostFields = 2000;

const typeText = ({ namespace, name }: TypeName) => (namespace === undefined ? name : `${namespace}::${name}`);

const plainText = (value: Value) => (typeof value === 'string' ? value : undefined);

const annotationOf = ({ annotation }: Feature, scope: Scope): MapValue => (annotation ? mapValue(annotation, scope) : new Map<string, Value>());

const titleOf = ({ name }: Feature, annotation: MapValue): string =>
  plainText(annotation.get('Feature Type Name') ?? annotation.get('Table Type Name') ?? annotation.get('Property Function Name')) ?? name.text;

/** A description may hold simple HTML, such as <b>. Only its words are kept. */
const withoutMarkup = (html: string) =>
  html
    .replaceAll(/<br\s*\/?>/gi, '\n')
    .replaceAll(/<\/?[a-z][^<>]*>/gi, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
    .trim();

/** Where the reading stands. */
interface Place {
  scope: Scope;
  /** What must hold for this to show, inside the group or row it is in. */
  conditions: Condition[];
  /** What must hold for the group or row itself to show. */
  outer: Condition[];
  into: Item[];
  /** The call in the feature's own file, once the reading has gone into a predicate. */
  at?: Span;
  /** The text the nodes being read count their places in. */
  text: string;
}

export class Reader {
  readonly parameters: DeclaredParameter[] = [];
  readonly notes = new Set<string>();
  /** Parameters that conditions read, with how many were declared by then. */
  readonly reads: { id: string; at: Span; declared: number }[] = [];
  /** The predicates it went through. */
  readonly predicates = new Set<FunctionDeclaration>();
  /** False when a predicate is not at hand, so there may be more parameters. */
  complete = true;
  private readonly work: Work;
  private readonly studio: Studio;
  /** Each array parameter: where the fields of its rows go, and what must hold for it to show, as text. */
  private readonly arrays = new Map<string, { items: Item[]; conditions: Set<string> }>();
  private readonly texts = new Map<Expression, string>();
  /** What a predicate checks, when that is all it holds, or nothing. */
  private readonly checks = new Map<FunctionDeclaration, Expression[] | undefined>();
  /** Predicates being read, so one that calls itself ends. */
  private readonly inside = new Set<unknown>();

  constructor(studio: Studio, work = new Work()) {
    this.studio = studio;
    this.work = work;
  }

  read(feature: Feature): Dialog {
    const { text } = this.studio.source;
    const scope: Scope = { locals: new Map([[feature.definition, new Definition('')]]), names: this.studio, work: this.work };
    const constants: Scope = { ...scope, locals: new Map() };
    const annotation = annotationOf(feature, constants);

    const items: Item[] = [];
    if (feature.callable.precondition) this.statement(feature.callable.precondition, { scope, conditions: [], outer: [], into: items, text });

    const logic = plainText(annotation.get('Editing Logic Function'));
    if (logic !== undefined) this.notes.add(`${logic} runs in Onshape as the dialog changes, and can set values. It does not run here.`);
    this.damaged(this.studio, 'This text');
    if (this.work.gaveUp || this.work.letters <= 0) {
      this.complete = false;
      this.notes.add('This precondition takes too much work to read, so some of it may be missing or wrong.');
    }
    const description = plainText(annotation.get('Feature Type Description'));
    return {
      feature: feature.name.text,
      title: titleOf(feature, annotation),
      ...(description && { description: withoutMarkup(description) }),
      items,
      notes: [...this.notes],
    };
  }

  private damaged({ source }: Studio, what: string): void {
    if (source.lost === undefined) return;
    this.complete = false;
    this.notes.add(`${what} has a mistake on line ${source.position(source.lost.start).line}, so part of the dialog may be missing.`);
  }

  /** Takes what a value adds to the dialog off what it may still hold, and says whether it fits. */
  private affords(value: unknown): boolean {
    if (this.work.letters <= 0) return false;
    this.work.letters -= typeof value === 'string' ? value.length + 8 : 8;
    if (typeof value === 'object' && value !== null) for (const part of Object.values(value)) if (!this.affords(part)) return false;
    return this.work.letters > 0;
  }

  private note(text: string): void {
    if (this.affords(text)) this.notes.add(text);
  }

  private statement(node: Statement, place: Place): void {
    if (this.work.letters <= 0) return;
    this.work.deeper(
      () => this.readStatement(node, place),
      () => {},
    );
  }

  private readStatement(node: Statement, place: Place): void {
    const { scope } = place;
    switch (node.kind) {
      case 'block': {
        const annotation = node.annotation && mapValue(node.annotation, scope);
        const label = annotation?.get('Group Name');
        let inner = place;
        if (annotation !== undefined && label !== undefined) {
          const driver = plainText(annotation.get('Driving Parameter'));
          const group: Group = {
            kind: 'group',
            label: typeof label === 'string' ? label : 'Group',
            collapsed: annotation.get('Collapsed By Default') !== false,
            ...(driver !== undefined && { drivenBy: driver }),
            ...shownWhen(place.conditions),
            items: [],
          };
          if (!this.affords(group)) return;
          place.into.push(group);
          inner = { ...place, conditions: [], outer: [...place.outer, ...place.conditions], into: group.items };
        }
        for (const statement of node.statements) this.statement(statement, inner);
        return;
      }
      case 'if': {
        const condition = this.condition(node.condition, place);
        if (!this.affords(condition)) return;
        if (condition !== false)
          this.statement(node.whenTrue, { ...place, conditions: condition === true ? place.conditions : [...place.conditions, condition] });
        if (node.whenFalse !== undefined && condition !== true) {
          this.statement(node.whenFalse, { ...place, conditions: condition === false ? place.conditions : [...place.conditions, not(condition)] });
        }
        return;
      }
      case 'forIn': {
        const id = this.parameterId(node.of, scope);
        const array = id === undefined ? undefined : this.arrays.get(id);
        if (array === undefined) {
          this.complete = false;
          this.note(`cadflow cannot tell which array this loop is about, so what it adds is missing: ${this.written(node.of, place)}`);
          return;
        }
        const locals = new Map(scope.locals).set(node.name.text, new Definition(`${id}.`));
        // The loop may stand under conditions that the array itself does not.
        const outer = [...place.outer, ...place.conditions];
        if (!this.affords(outer)) return;
        const conditions = outer.filter((each) => !array.conditions.has(JSON.stringify(each)));
        this.statement(node.body, { ...place, scope: { ...scope, locals }, conditions, outer, into: array.items });
        return;
      }
      case 'expression':
        this.declaration(node.value, node.annotation, node, place);
    }
  }

  private enter({ node, names }: Predicate): void {
    this.inside.add(node);
    this.predicates.add(node);
    if (names instanceof Studio && names !== this.studio) this.damaged(names, 'A studio this file imports');
  }

  /** A line of a precondition that declares a parameter, or calls a predicate that does. */
  private declaration(node: Expression, annotated: MapLiteral | undefined, statement: Span, place: Place): void {
    const at = place.at ?? { start: statement.start, end: statement.end };
    if (node.kind === 'is') {
      this.addField(node.value, typeText(node.type), annotated, at, place, undefined);
      return;
    }
    if (node.kind !== 'call' || node.callee.kind !== 'reference') return;
    const { name, namespace } = node.callee;
    const [first] = node.args;
    if (namespace === undefined && Object.hasOwn(declarers, name) && first !== undefined) {
      this.addField(first, name, annotated, at, place, node.args[1]);
      return;
    }
    const passesDefinition = node.args.some((arg) => evaluate(arg, place.scope) instanceof Definition);
    if (!passesDefinition) return;
    const predicate = namespace === undefined ? place.scope.names.predicate(name, node.args.length) : undefined;
    if (predicate === undefined) {
      this.complete = false;
      this.note(`${name} is not in this file or in what cadflow was given, so what it adds to the dialog is missing.`);
      return;
    }
    if (this.inside.has(predicate.node)) return;
    this.enter(predicate);
    const scope = callScope(predicate, node.args, place.scope);
    this.statement(predicate.node.body, { ...place, scope, at, text: predicate.text });
    this.inside.delete(predicate.node);
  }

  private addField(node: Expression, type: string, annotated: MapLiteral | undefined, at: Span, place: Place, boundsNode: Expression | undefined): void {
    const id = this.parameterId(node, place.scope);
    if (id === undefined) {
      if (node.kind === 'index' && evaluate(node.target, place.scope) instanceof Definition) {
        this.complete = false;
        this.note(`cadflow cannot work out the name of a parameter, so it is missing: ${this.written(node, place)}`);
      }
      return;
    }
    this.parameters.push({ id, type, at });
    if (this.parameters.length > mostFields) {
      this.note(`Only the first ${mostFields} parameters are shown.`);
      return;
    }
    const { scope } = place;
    const annotation: MapValue = annotated ? mapValue(annotated, scope) : new Map<string, Value>();
    const named = annotation.get('UIHint');
    const listed: Value[] = Array.isArray(named) ? named : [named];
    const hints = listed.flatMap((hint) => (hint instanceof EnumValue ? hint.name : (plainText(hint) ?? [])));
    const description = plainText(annotation.get('Description'));
    const base = {
      id,
      label: plainText(annotation.get('Name')) ?? id.slice(id.lastIndexOf('.') + 1),
      ...(description && { description: withoutMarkup(description) }),
      hints,
      ...shownWhen(place.conditions),
    };
    const bounds = boundsNode === undefined ? {} : boundsOf(evaluate(boundsNode, scope));
    if (boundsNode !== undefined && Object.keys(bounds).length === 0) {
      this.note(`cadflow cannot work out the bounds of ${base.label}, so it starts empty: ${this.written(boundsNode, place)}`);
    }
    const { table, options, ...control } = this.control(type, annotated, annotation, bounds, place);
    // Those two are weighed as they are made.
    if (!this.affords({ ...base, ...control })) return;
    const takesDefault = 'default' in control || options !== undefined;
    if (takesDefault && isUnknown(annotation.get('Default')))
      this.note(`cadflow cannot work out the default of ${base.label}, so it starts as if it had none.`);
    const field = { ...base, ...control, ...(table !== undefined && { table }), ...(options !== undefined && { options }) } as Field;
    if (field.kind === 'array') {
      if (!this.affords(place.outer)) return;
      this.arrays.set(id, { items: field.items, conditions: new Set([...place.outer, ...place.conditions].map((each) => JSON.stringify(each))) });
    }
    place.into.push(field);
  }

  /** What a parameter of one type takes. */
  private control(type: string, annotated: MapLiteral | undefined, annotation: MapValue, bounds: Bounds, place: Place): Record<string, unknown> {
    const { scope } = place;
    // The map that may follow the lambda in defineFeature is for calls from code. A new dialog starts from this alone.
    const fallback = annotation.get('Default');
    const declared = Object.hasOwn(declarers, type) ? declarers[type] : undefined;
    if (declared === 'button') return { kind: 'button' };
    if (declared === 'anything') return { kind: 'anything', default: plainText(fallback) ?? '' };
    if (declared !== undefined) return { kind: 'quantity', quantity: declared, bounds };
    switch (type) {
      case 'boolean':
        return { kind: 'checkbox', default: fallback === true };
      case 'string': {
        const maxLength = annotation.get('MaxLength');
        return { kind: 'text', default: plainText(fallback) ?? '', ...(typeof maxLength === 'number' && { maxLength }) };
      }
      case 'Query': {
        const most = annotation.get('MaxNumberOfPicks');
        const filter = annotated?.entries.find(({ key }) => key.kind === 'literal' && key.value === 'Filter')?.value;
        return { kind: 'query', ...(filter && { filter: this.written(filter, place) }), ...(typeof most === 'number' && { most }) };
      }
      case 'LookupTablePath': {
        const table = this.lookupLevel(annotation.get('Lookup Table'));
        if (table === undefined) this.notes.add('A lookup table is not in what cadflow was given, so its choices are missing.');
        return { kind: 'lookup', ...(table && { table }) };
      }
      case 'array': {
        const itemLabel = plainText(annotation.get('Item label template'));
        return { kind: 'array', itemName: plainText(annotation.get('Item name')) ?? 'item', ...(itemLabel && { itemLabel }), items: [] };
      }
    }
    const enumeration = scope.names.enumeration(type);
    if (enumeration === undefined) {
      if ((scope.names instanceof Studio && !scope.names.complete) || type.includes('::'))
        this.note(`${type} is not in what cadflow was given, so its choices are missing.`);
      return { kind: 'other', type };
    }
    const shown = enumOptions(enumeration, scope).filter(({ hidden }) => !hidden);
    const options = shown.map(({ value, label }) => ({ value, label })).filter((option) => this.affords(option));
    const chosen = fallback instanceof EnumValue ? fallback.name : options[0]?.value;
    return { kind: 'choice', type, options, ...(chosen !== undefined && { default: chosen }) };
  }

  private lookupLevel(value: Value): LookupLevel | undefined {
    if (!(value instanceof Map)) return undefined;
    const entries = value.get('entries');
    if (!(entries instanceof Map)) return undefined;
    const chosen = plainText(value.get('default'));
    const label = plainText(value.get('displayName')) ?? plainText(value.get('name')) ?? '';
    if (!this.affords([label, chosen])) return undefined;
    const options: LookupLevel['options'] = [];
    for (const [name, inner] of entries) {
      if (!this.affords(name)) break;
      const next = this.work.deeper(
        () => this.lookupLevel(inner),
        () => undefined,
      );
      options.push({ value: name, ...(next && { next }) });
    }
    return { label, ...(chosen !== undefined && { default: chosen }), options };
  }

  /** The id of the parameter an expression reads, such as `definition.depth`. */
  private parameterId(node: Expression, scope: Scope): string | undefined {
    if (node.kind !== 'member' && node.kind !== 'index') return undefined;
    const target = evaluate(node.target, scope);
    if (!(target instanceof Definition)) return undefined;
    const name = node.kind === 'member' ? node.name.text : evaluate(node.index, scope);
    return typeof name === 'string' ? target.path + name : undefined;
  }

  private readParameter(node: Expression, place: Place): string | undefined {
    const id = this.parameterId(node, place.scope);
    if (id !== undefined) this.reads.push({ id, at: place.scope.names === this.studio ? node : place.at!, declared: this.parameters.length });
    return id;
  }

  /** The FeatureScript of an expression, on one line. */
  private written(node: Expression, { text }: Place): string {
    const known = this.texts.get(node) ?? text.slice(node.start, node.end).replaceAll(/\s+/g, ' ');
    this.texts.set(node, known);
    return known;
  }

  private checksOf({ node }: Predicate): Expression[] | undefined {
    if (!this.checks.has(node)) {
      const { statements } = node.body;
      const checks = statements.flatMap((statement) => (statement.kind === 'expression' ? statement.value : []));
      this.checks.set(node, checks.length === statements.length ? checks : undefined);
    }
    return this.checks.get(node);
  }

  private condition(node: Expression, place: Place): Condition | boolean {
    if (this.work.letters <= 0) return { is: 'unknown', text: '' };
    return this.work.deeper(
      () => this.conditionOf(node, place),
      () => ({ is: 'unknown', text: '' }),
    );
  }

  private conditionOf(node: Expression, place: Place): Condition | boolean {
    const { scope } = place;
    const value = evaluate(node, scope);
    if (typeof value === 'boolean') return value;
    const id = this.readParameter(node, place);
    if (id !== undefined) return { is: 'equal', id, value: true };
    if (node.kind === 'unary' && node.op === '!') {
      const inner = this.condition(node.operand, place);
      return typeof inner === 'boolean' ? !inner : not(inner);
    }
    if (node.kind === 'binary' && (node.op === '&&' || node.op === '||')) {
      return join(node.op === '&&' ? 'all' : 'any', [this.condition(node.left, place), this.condition(node.right, place)]);
    }
    if (node.kind === 'binary' && (node.op === '==' || node.op === '!=')) {
      const left = this.parameterId(node.left, scope);
      const compared = left ?? this.parameterId(node.right, scope);
      const other = evaluate(left === undefined ? node.left : node.right, scope);
      // In a dialog every parameter has a value.
      if (compared !== undefined && other === undefined) return node.op === '!=';
      this.readParameter(left === undefined ? node.right : node.left, place);
      const plain = other instanceof EnumValue ? other.name : other;
      if (compared !== undefined && (typeof plain === 'string' || typeof plain === 'number' || typeof plain === 'boolean')) {
        const equal: Condition = { is: 'equal', id: compared, value: plain };
        return node.op === '==' ? equal : not(equal);
      }
    }
    if (node.kind === 'call' && node.callee.kind === 'reference' && node.callee.namespace === undefined) {
      const predicate = scope.names.predicate(node.callee.name, node.args.length);
      const checks = predicate && this.checksOf(predicate);
      if (predicate !== undefined && checks !== undefined && !this.inside.has(predicate.node)) {
        this.enter(predicate);
        const at = place.at ?? { start: node.start, end: node.end };
        const inner = { ...place, scope: callScope(predicate, node.args, scope), at, text: predicate.text };
        const all = join(
          'all',
          checks.map((each) => this.condition(each, inner)),
        );
        this.inside.delete(predicate.node);
        return all;
      }
    }
    return this.undecided(node, place);
  }

  private undecided(node: Expression, place: Place): Condition {
    // Weighed before it is kept, as one condition can hold it any number of times.
    const text = this.written(node, place);
    if (!this.affords(text)) return { is: 'unknown', text: '' };
    this.note(`cadflow cannot tell when this holds, so what depends on it always shows: ${text}`);
    return { is: 'unknown', text };
  }
}

const not = (of: Condition): Condition => (of.is === 'not' ? of.of : { is: 'not', of });

function join(is: 'all' | 'any', parts: (Condition | boolean)[]): Condition | boolean {
  const ends = is === 'any';
  if (parts.includes(ends)) return ends;
  const of = parts.filter((part) => typeof part !== 'boolean').flatMap((part) => (part.is === is ? part.of : part));
  return of.length === 0 ? !ends : of.length === 1 ? of[0]! : { is, of };
}

function shownWhen(conditions: Condition[]): { shownWhen?: Condition } {
  const all = join('all', conditions);
  return typeof all === 'boolean' ? {} : { shownWhen: all };
}

const limit = (name: 'min' | 'max', bound: Value) => (typeof bound === 'number' && Number.isFinite(bound) ? { [name]: bound } : {});

function boundsOf(value: Value): Bounds {
  if (!(value instanceof Map)) return {};
  return Object.fromEntries(
    [...value].flatMap(([unit, bound]) => {
      if (!units.has(unit)) return [];
      if (typeof bound === 'number') return [[unit, { default: bound }]];
      if (!Array.isArray(bound) || typeof bound[1] !== 'number') return [];
      return [[unit, { default: bound[1], ...limit('min', bound[0]), ...limit('max', bound[2]) }]];
    }),
  );
}

/**
 * The dialog of one feature in a Feature Studio's text. `feature` is the name of its constant or its
 * "Feature Type Name", and may be left out when the file holds one feature.
 */
export function dialog(text: string, feature?: string, studios?: Studios): Dialog {
  const studio = Studio.open(text, studios);
  const features = studio.source.program.declarations.flatMap((node) => featureOf(node) ?? []);
  const { lost, position } = studio.source;
  const mistake = lost === undefined ? '' : ` The text has a mistake on line ${position(lost.start).line}, which may hide it.`;
  if (features.length === 0 && mistake !== '') throw new Error(`No feature can be read from this text.${mistake}`);
  if (features.length === 0)
    throw new Error('This text holds no feature. A feature is a constant set to defineFeature(function(...) precondition { ... } { ... }).');
  const constants: Scope = { locals: new Map(), names: studio, work: new Work() };
  const found =
    feature === undefined && features.length === 1
      ? features[0]
      : (features.find(({ name }) => name.text === feature) ?? features.find((each) => titleOf(each, annotationOf(each, constants)) === feature));
  if (found !== undefined) return new Reader(studio).read(found);
  const names = features.map(({ name }) => name.text).join(', ');
  throw new Error(
    feature === undefined
      ? `This text holds several features. Name one: ${names}.`
      : `This text holds no feature called ${feature}. It has ${names}.${mistake}`,
  );
}
