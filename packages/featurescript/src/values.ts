// Works out the constant expressions a precondition and its annotations use: bounds, enum values, lookup
// tables, and the text that predicates join into a parameter's name. It runs no functions.
import type { Expression, MapLiteral } from './ast.ts';
import type { Enumeration, Names, Predicate } from './studio.ts';

/** What cannot be worked out without running the code. */
const unknown: unique symbol = Symbol('unknown');
export const isUnknown = (value: Value) => value === unknown;

/** The definition map, or an item of an array parameter. `path` is what its parameters' ids start with. */
export class Definition {
  readonly path: string;
  constructor(path: string) {
    this.path = path;
  }
}

export class EnumValue {
  readonly type: string;
  readonly name: string;
  constructor(type: string, name: string) {
    this.type = type;
    this.name = name;
  }
}

/** A map, with its keys as text. The key `(inch)` is "inch". */
export type MapValue = Map<string, Value>;
export type Value = string | number | boolean | undefined | EnumValue | Definition | MapValue | Value[] | typeof unknown;

/**
 * How much work a reading may still do, and the constants it has worked out. All features of a file share one. Constants and predicates
 * that each use the next one twice would otherwise double the work at every step, and a long chain of them
 * would fill the stack.
 */
export class Work {
  left = 500_000;
  /** How much text dialogs may still hold. Constants can repeat a long one without end. */
  letters = 20_000_000;
  readonly constants = new Map<Expression, Value>();
  private depth = 0;
  /** Whether anything was left unread for want of work or levels. */
  gaveUp = false;

  /** Runs `read` one level down, or gives `otherwise` when there is no work or no level left. */
  deeper<T>(read: () => T, otherwise: () => T): T {
    if (this.left-- <= 0 || this.depth >= 500) {
      this.gaveUp = true;
      return otherwise();
    }
    this.depth++;
    const result = read();
    this.depth--;
    return result;
  }
}

/** What the names in an expression mean: the values of a predicate's parameters, then the file's own names. */
export interface Scope {
  locals: ReadonlyMap<string, Value>;
  names: Names;
  work: Work;
}

export const units = new Set('unitless meter centimeter millimeter inch foot yard degree radian'.split(' '));

const longestText = 10_000;

export function evaluate(node: Expression, scope: Scope): Value {
  return scope.work.deeper(
    () => evaluated(node, scope),
    () => unknown,
  );
}

function evaluated(node: Expression, scope: Scope): Value {
  switch (node.kind) {
    case 'literal':
      return node.value;
    case 'reference':
      return node.namespace === undefined ? named(node.name, scope) : unknown;
    case 'member': {
      if (node.target.kind === 'reference' && node.target.namespace === undefined && !scope.locals.has(node.target.name)) {
        const type = scope.names.enumeration(node.target.name);
        // An enum from a file that is not at hand is still read as one.
        if (type !== undefined || (/^[A-Z][A-Za-z0-9]*$/.test(node.target.name) && scope.names.constant(node.target.name) === undefined)) {
          return new EnumValue(node.target.name, node.name.text);
        }
      }
      const target = evaluate(node.target, scope);
      return target instanceof Map ? target.get(node.name.text) : unknown;
    }
    case 'index': {
      const target = evaluate(node.target, scope);
      const index = evaluate(node.index, scope);
      if (target instanceof Map) return typeof index === 'string' ? target.get(index) : unknown;
      return Array.isArray(target) && typeof index === 'number' ? target[index] : unknown;
    }
    case 'unary': {
      const value = evaluate(node.operand, scope);
      if (node.op === '!') return typeof value === 'boolean' ? !value : unknown;
      if (typeof value !== 'number') return unknown;
      return node.op === '-' ? -value : value;
    }
    case 'binary':
      return combine(node.op, evaluate(node.left, scope), evaluate(node.right, scope));
    case 'ternary': {
      const condition = evaluate(node.condition, scope);
      return typeof condition === 'boolean' ? evaluate(condition ? node.whenTrue : node.whenFalse, scope) : unknown;
    }
    case 'as':
      return evaluate(node.value, scope);
    case 'map':
      return mapValue(node, scope);
    case 'array':
      return node.items.map((item) => evaluate(item, scope));
    default:
      return unknown;
  }
}

function named(name: string, scope: Scope): Value {
  if (scope.locals.has(name)) return scope.locals.get(name);
  const constant = scope.names.constant(name);
  if (constant === undefined) return unknown;
  const { constants } = scope.work;
  const { value } = constant.node;
  if (!constants.has(value)) {
    // Until it is worked out it is unknown, so a constant that uses itself ends.
    constants.set(value, unknown);
    constants.set(value, evaluate(value, { ...scope, locals: new Map(), names: constant.names }));
  }
  return constants.get(value);
}

export function mapValue(node: MapLiteral, scope: Scope): MapValue {
  const result: MapValue = new Map();
  for (const { key, value } of node.entries) {
    if (key.kind === 'reference' && units.has(key.name) && !scope.locals.has(key.name)) result.set(key.name, evaluate(value, scope));
    else {
      const name = evaluate(key, scope);
      if (typeof name === 'string' || typeof name === 'number') result.set(String(name), evaluate(value, scope));
    }
  }
  return result;
}

function combine(op: string, left: Value, right: Value): Value {
  if (op === '&&' && (left === false || right === false)) return false;
  if (op === '||' && (left === true || right === true)) return true;
  if (typeof left === 'boolean' && typeof right === 'boolean' && (op === '&&' || op === '||')) return op === '&&' ? left && right : left || right;
  if (op === '==' || op === '!=') {
    const same = equal(left, right);
    return same === unknown ? unknown : same === (op === '==');
  }
  if (op === '~') {
    const isText = (value: Value) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
    const joined = isText(left) && isText(right) ? String(left) + String(right) : unknown;
    return typeof joined === 'string' && joined.length > longestText ? unknown : joined;
  }
  if (typeof left !== 'number' || typeof right !== 'number') return unknown;
  switch (op) {
    case '+':
      return left + right;
    case '-':
      return left - right;
    case '*':
      return left * right;
    case '/':
      return right === 0 ? unknown : left / right;
    case '^':
      return left ** right;
    case '<':
      return left < right;
    case '>':
      return left > right;
    case '<=':
      return left <= right;
    case '>=':
      return left >= right;
    default:
      return unknown;
  }
}

function equal(left: Value, right: Value): boolean | typeof unknown {
  if (left instanceof EnumValue && right instanceof EnumValue) return left.type === right.type && left.name === right.name;
  const plain = (value: Value) => value === undefined || ['string', 'number', 'boolean'].includes(typeof value) || value instanceof EnumValue;
  return plain(left) && plain(right) ? left === right : unknown;
}

/** The scope inside a predicate: its parameters, with the values the call gives them. */
export function callScope(predicate: Predicate, args: Expression[], scope: Scope): Scope {
  const locals = new Map<string, Value>(predicate.node.parameters.map(({ name }, index) => [name.text, evaluate(args[index]!, scope)]));
  return { ...scope, locals, names: predicate.names };
}

/** An enum's values, with what a dialog shows for each. A hidden value has no place in a dialog. */
export function enumOptions(type: Enumeration, scope: Scope): { value: string; label: string; hidden: boolean }[] {
  if ('members' in type) return type.members.map(({ name, label, hidden }) => ({ value: name, label: label ?? name, hidden: hidden === true }));
  return type.node.members.map(({ name, annotation }) => {
    const values = annotation && mapValue(annotation, { ...scope, locals: new Map(), names: type.names });
    const label = values?.get('Name');
    return { value: name.text, label: typeof label === 'string' ? label : name.text, hidden: values?.get('Hidden') === true };
  });
}
