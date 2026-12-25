// Checks the ids operations are made under. Onshape refuses an id used twice, and a parent id whose
// operations do not all come one after another. This follows each path through a function and reports
// only what happens on every way to a place, so a branch that may not run raises no false alarm.
import { children, type Block, type Call, type Expression, type Lambda, type Parameter, type Statement, walk } from './ast.ts';
import type { Report } from './report.ts';
import { type Local, settled } from './scopes.ts';

/** An id: the parameter it starts from, the texts added to it, and whether something unknown follows. */
interface Id {
  root: Local;
  /** The model the operation is made in. Ids in one have nothing to do with those in another. */
  context?: Local;
  parts: string[];
  dynamic: boolean;
}

/** What must have happened by some point. The keys are ids as text. */
interface State {
  /** Ids an operation was made under. */
  used: Map<string, Call>;
  /** Ids with operations at or below them. */
  parents: Set<string>;
  /** Those of `parents` that another operation came after, with that operation. */
  interrupted: Map<string, Call>;
  /** The function ended, so what follows does not run. */
  ended: boolean;
}

interface Callable {
  parameters: Parameter[];
  body: Block | Expression;
}

const start = (): State => ({ used: new Map(), parents: new Set(), interrupted: new Map(), ended: false });

/** What holds whichever way the code went. */
function either(a: State, b: State): State {
  if (a.ended) return b;
  if (b.ended) return a;
  return {
    used: new Map([...a.used].filter(([id]) => b.used.has(id))),
    parents: new Set([...a.parents].filter((id) => b.parents.has(id))),
    interrupted: new Map([...a.interrupted].filter(([id]) => b.interrupted.has(id))),
    ended: false,
  };
}

const text = ({ parts }: Id) => (parts.length === 0 ? 'id' : `id + ${parts.map((part) => JSON.stringify(part)).join(' + ')}`);
const modelOf = (id: Id) => `[${id.context?.name.start},`;
const keyOf = (id: Id, length = id.parts.length) => modelOf(id) + JSON.stringify([id.root.name.start, ...id.parts.slice(0, length)]);
/** What the key of every id below another starts with. */
const below = (id: Id, length?: number) => `${keyOf(id, length).slice(0, -1)},`;

/** How many ids one function's branches may copy before the reading of it stops. */
const mostCopied = 100_000;

/** How much of the functions of one file may be read, counted in nodes. The longest file in std takes about 2% of it. */
const mostRead = 1_000_000;

/** A std function that adds an operation to the model under its id. */
const isOperation = (name: string) => /^op[A-Z]/.test(name) || name === 'newSketch' || name === 'newSketchOnPlane';

export function checkIds(report: Report): void {
  /** The functions of this file that make an operation with the same id under theirs on every call. */
  const certain = new Map<Callable, boolean>();
  const all: Callable[] = [];
  for (const declaration of report.studio.source.program.declarations) {
    walk(declaration, (node) => {
      if ((node.kind === 'function' || node.kind === 'lambda') && !undoes(node.body)) all.push(node);
    });
  }
  const room = { left: mostRead };
  for (const tell of [false, true]) for (const callable of all) new Path(report, certain, tell, room).follow(callable);
}

class Path {
  private readonly report: Report;
  private readonly certain: Map<Callable, boolean>;
  private readonly tell: boolean;
  /** What may still be read, which the functions of the file share. */
  private readonly room: { left: number };
  private state = start();
  private ids = new Map<Local, Id>();
  /** The models this function was given. Those that code makes itself are not followed. */
  private contexts = new Set<Local>();
  /** What holds at every return so far. */
  private returned: State | undefined;
  private secondRound = false;
  /** The second round is of a loop that may go round once. */
  private unsure = false;
  private copied = 0;

  constructor(report: Report, certain: Map<Callable, boolean>, tell: boolean, room: { left: number }) {
    this.report = report;
    this.certain = certain;
    this.tell = tell;
    this.room = room;
  }

  follow(callable: Callable): void {
    for (const { name, type } of callable.parameters) {
      const local = this.report.scopes.locals.get(name);
      if (local === undefined || local.changed) continue;
      if (type?.name === 'Id') this.ids.set(local, { root: local, parts: [], dynamic: false });
      if (type?.name === 'Context') this.contexts.add(local);
    }
    if (this.ids.size === 0) return;
    const one = this.ids.size === 1 && this.contexts.size === 1;
    if (callable.body.kind === 'block') this.statement(callable.body as Block);
    else this.expression(callable.body as Expression);
    this.leave();
    this.certain.set(callable, one && !this.gaveUp && this.returned !== undefined && this.returned.used.size > 0);
  }

  private get gaveUp(): boolean {
    return this.copied > mostCopied || this.room.left <= 0;
  }

  /** Every branch copies what came before it, so many ids and many branches together would take forever. */
  private copy({ used, parents, interrupted, ended }: State): State {
    this.copied += used.size + parents.size + 1;
    return { used: new Map(used), parents: new Set(parents), interrupted: new Map(interrupted), ended };
  }

  private leave(): void {
    if (!this.state.ended) this.returned = this.returned === undefined ? this.copy(this.state) : either(this.returned, this.copy(this.state));
  }

  private statement(node: Statement): void {
    if (this.state.ended || this.gaveUp) return;
    this.room.left--;
    switch (node.kind) {
      case 'block':
        for (const each of node.statements) this.statement(each);
        return;
      case 'variable': {
        if (!node.value) return;
        this.expression(node.value);
        const local = this.report.scopes.locals.get(node.name);
        const id = this.id(node.value);
        if (local !== undefined && id !== undefined && !local.changed) this.ids.set(local, id);
        return;
      }
      case 'if': {
        this.expression(node.condition);
        const before = this.copy(this.state);
        this.statement(node.whenTrue);
        const after = this.state;
        this.state = before;
        if (node.whenFalse) this.statement(node.whenFalse);
        this.state = either(after, this.state);
        return;
      }
      case 'for':
      case 'forIn':
      case 'while': {
        if (node.kind === 'for' && node.init) this.statement(node.init);
        if (node.kind === 'forIn') this.expression(node.of);
        else if (node.condition) this.expression(node.condition);
        const before = this.copy(this.state);
        // Twice, as the second time round meets the ids of the first. Loops inside then go round once: twice
        // at every level would double the work at every level.
        this.statement(node.body);
        const repeats = this.secondRound || leaves(node.body) || mayLeave(node.body) ? false : this.repeats(node);
        if (repeats !== false) {
          this.secondRound = true;
          this.unsure = repeats === undefined;
          this.statement(node.body);
          this.secondRound = false;
          this.unsure = false;
        }
        this.state = before;
        return;
      }
      case 'try': {
        const before = this.copy(this.state);
        this.statement(node.body);
        const after = this.state;
        this.state = this.copy(before);
        if (node.handler) this.statement(node.handler);
        this.state = either(either(after, this.state), before);
        return;
      }
      case 'return':
      case 'throw':
        if (node.value) this.expression(node.value);
        if (node.kind === 'return') this.leave();
        this.state.ended = true;
        return;
      case 'break':
      case 'continue':
        this.state.ended = true;
        return;
      default:
        for (const child of children(node)) if (child !== node.annotation) this.expression(child as Expression);
    }
  }

  /** Whether a loop goes round more than once, or nothing when its text alone does not tell. */
  private repeats(node: Statement & { kind: 'for' | 'forIn' | 'while' }): boolean | undefined {
    if (node.kind === 'while') return undefined;
    if (node.kind === 'forIn') {
      const list = this.constant(node.of);
      if (this.stdCall(list, 'evaluateQuery') && list.args[1] && this.stdCall(this.constant(list.args[1]), 'qNthElement')) return false;
      return list.kind === 'array' ? list.items.length > 1 : list.kind === 'map' ? list.entries.length > 1 : undefined;
    }
    const { init, condition, update, body } = node;
    if (init?.kind !== 'variable' || init.value === undefined || condition?.kind !== 'binary' || update?.kind !== 'assign') return undefined;
    const isCounter = (each: Expression) => each.kind === 'reference' && each.name === init.name.text;
    let counts = isCounter(condition.left) && isCounter(update.target);
    walk(body, (each) => {
      this.room.left--;
      if (each.kind === 'assign' && isCounter(each.target)) counts = false;
      return counts;
    });
    // `i = i + 1` counts as `i += 1` does.
    const written = update.op === '=' && update.value.kind === 'binary' && isCounter(update.value.left) ? update.value : undefined;
    const op = written === undefined ? update.op : `${written.op}=`;
    const [first, step, end] = [init.value, written?.right ?? update.value, condition.right].map((each) => this.constant(each));
    if (!counts || first?.kind !== 'literal' || step?.kind !== 'literal' || end?.kind !== 'literal') return undefined;
    if (typeof first.value !== 'number' || typeof step.value !== 'number' || typeof end.value !== 'number') return undefined;
    if (op !== '+=' && op !== '-=') return undefined;
    const goesOn = (value: number) => holds(value, condition.op, end.value as number);
    if (goesOn(first.value) === false) return false;
    return goesOn(op === '+=' ? first.value + step.value : first.value - step.value);
  }

  private stdCall(node: Expression | undefined, name: string): node is Call {
    return node?.kind === 'call' && this.report.global(node.callee).some((each) => 'std' in each && each.std.name === name);
  }

  /** What a value is set to, followed through locals and constants. */
  private constant(node: Expression): Expression {
    let value = settled(node, this.report.scopes);
    let { studio } = this.report;
    // A constant may be set to another, and only text made to be slow does so many times.
    for (let step = 0; step < 50; step++) {
      const [found] = this.report.global(value, studio);
      if (found === undefined || 'std' in found || found.declaration.kind !== 'constant') break;
      ({ value } = found.declaration);
      ({ studio } = found);
    }
    return value;
  }

  private expression(node: Expression): void {
    if (this.gaveUp) return;
    this.room.left--;
    switch (node.kind) {
      // What a function inside this one does, it does when it is called.
      case 'lambda':
        return;
      case 'attempt':
      case 'ternary':
      case 'switch': {
        const before = this.copy(this.state);
        for (const child of node.kind === 'ternary' ? [node.condition] : node.kind === 'switch' ? [node.subject] : [node.value]) this.expression(child);
        if (node.kind === 'attempt') this.state = before;
        return;
      }
      default:
        for (const child of children(node)) this.expression(child as Expression);
        if (node.kind === 'call') this.call(node);
    }
  }

  private call(node: Call): void {
    if (node.callee.kind !== 'reference') return;
    const found = this.report.global(node.callee);
    const direct = found.some((each) => 'std' in each && (each.std.kind === 'feature' || isOperation(each.std.name)));
    // A function of this file puts its operations somewhere below the id it is given.
    let helper: string | undefined;
    const [only] = found;
    if (found.length === 1 && only !== undefined && 'studio' in only && only.studio === this.report.studio) {
      const { declaration } = only;
      const callable =
        declaration.kind === 'function'
          ? declaration
          : declaration.kind === 'constant' && declaration.value.kind === 'lambda'
            ? (declaration.value as Lambda)
            : undefined;
      if (callable !== undefined && this.certain.get(callable) === true) helper = node.callee.name;
    }
    if (!direct && helper === undefined) return;
    const [context] = node.args;
    const local = context?.kind === 'reference' ? this.report.local(context) : undefined;
    if (local === undefined || !this.contexts.has(local)) return;
    for (const arg of node.args) {
      const id = this.id(arg);
      if (id !== undefined) {
        this.operation(node, arg, { ...id, context: local }, helper);
        return;
      }
    }
  }

  private operation(node: Call, at: Expression, id: Id, helper: string | undefined): void {
    const { state } = this;
    const lengths = Array.from({ length: id.parts.length }, (_, index) => index + 1);
    const line = (call: Call) => `line ${this.report.line(call)}`;
    const own = `${keyOf(id)} ${helper ?? ''}`;
    const again = state.used.get(own);
    if (!id.dynamic && again !== undefined) {
      const message =
        again === node
          ? `Every round of this loop makes an operation with the id ${text(id)}, and Onshape refuses a second. Add something that changes, such as ${text(id)} + i.`
          : `The operation on ${line(again)} already has the id ${text(id)}, and Onshape refuses a second. Give each its own, such as ${text(id)} + "second".`;
      this.say('repeated-id', at, message);
    }
    for (const length of lengths) {
      const parent = keyOf(id, length);
      const between = state.interrupted.get(parent);
      if (between !== undefined && !(length === id.parts.length && again !== undefined)) {
        const shared = text({ ...id, parts: id.parts.slice(0, length) });
        this.say(
          'split-id',
          at,
          `Operations under ${shared} must come one after another, but the one on ${line(between)} comes between. Move them together, or start this id with another text.`,
        );
        break;
      }
    }
    // An id with something unknown in it may be below any that starts with what is known of it.
    const comesBetween = (parent: string) => parent.startsWith(below(id, 0)) && !(id.dynamic && parent.startsWith(below(id)));
    const mine = new Set(lengths.map((length) => keyOf(id, length)));
    for (const parent of state.parents) if (comesBetween(parent) && !mine.has(parent) && !state.interrupted.has(parent)) state.interrupted.set(parent, node);
    for (const parent of mine) {
      state.parents.add(parent);
      state.interrupted.delete(parent);
    }
    // Each operation also goes through every id so far.
    this.copied += state.parents.size;
    if (!id.dynamic) state.used.set(own, node);
  }

  private say(rule: string, at: Expression, message: string): void {
    if (!this.tell || this.gaveUp) return;
    if (this.unsure) this.report.add(rule, at, `This loop may go round more than once. ${message}`, 'warning');
    else this.report.add(rule, at, message);
  }

  /** The id an expression makes, when it starts from one this function was given. */
  private id(node: Expression): Id | undefined {
    if (node.kind === 'reference') {
      const local = this.report.local(node);
      return local && this.ids.get(local);
    }
    if (node.kind !== 'binary' || node.op !== '+') return undefined;
    const left = this.id(node.left);
    if (left === undefined || left.dynamic) return left;
    if (node.right.kind === 'literal' && typeof node.right.value === 'string') return { ...left, parts: [...left.parts, node.right.value] };
    return { ...left, dynamic: true };
  }
}

/** Whether a counter at this value goes round, or nothing for an operator that is not one of order. */
function holds(value: number, op: string, end: number): boolean | undefined {
  if (op === '<') return value < end;
  if (op === '<=') return value <= end;
  if (op === '>') return value > end;
  return op === '>=' ? value >= end : undefined;
}

/** Whether a loop's body always leaves the loop, so it runs once at most. */
function leaves(node: Statement): boolean {
  return node.kind === 'block' ? node.statements.some(leaves) : node.kind === 'return' || node.kind === 'throw' || node.kind === 'break';
}

/** Whether some round of a loop may stop before its end, so what the loop makes may be made once. */
function mayLeave(node: Statement, inner = false): boolean {
  switch (node.kind) {
    case 'block':
      return node.statements.some((each) => mayLeave(each, inner));
    case 'if':
      return mayLeave(node.whenTrue, inner) || (node.whenFalse !== undefined && mayLeave(node.whenFalse, inner));
    case 'try':
      return mayLeave(node.body, inner) || (node.handler !== undefined && mayLeave(node.handler, inner));
    case 'for':
    case 'forIn':
    case 'while':
      return mayLeave(node.body, true);
    case 'break':
    case 'continue':
      return !inner;
    default:
      return node.kind === 'return';
  }
}

/** Whether code takes operations back, after which their ids are free again. */
function undoes(body: Block | Expression): boolean {
  let found = false;
  walk(body, (node) => {
    found ||= node.kind === 'reference' && node.name === 'abortFeature';
  });
  return found;
}
