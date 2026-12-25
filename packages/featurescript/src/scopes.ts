// Works out which local variable each name in a file means. What is left are names from the file's top level.
import {
  children,
  type Declaration,
  type Expression,
  type Lambda,
  type MapLiteral,
  type Name,
  type Parameter,
  type Reference,
  type Statement,
  type TypeName,
} from './ast.ts';

/** A variable, a parameter, or the name a loop or a catch gives. */
export interface Local {
  name: Name;
  kind: 'variable' | 'constant' | 'parameter' | 'loop' | 'error';
  /** What it is set to where it is made. */
  value?: Expression;
  type?: TypeName;
  /** Read for more than giving itself a new value, as `x = x + 1` does. */
  used: boolean;
  /** Given a new value after it is made. */
  changed: boolean;
  /** Set to something else altogether, not only in a part of it. */
  replaced: boolean;
}

export interface Scopes {
  /** What each name that is not from the top level means. */
  meaning: Map<Reference, Local>;
  /** Every local, by where it is made. */
  locals: Map<Name, Local>;
  /** Names made twice where the first is still in the way. */
  redeclared: { name: Name; first: Name }[];
  /** Every type written, in `is`, `as`, `returns` and parameters. */
  types: TypeName[];
}

type Names = Map<string, Local>;

/** What an expression was set to: itself, or the value of a local that nothing changes. */
export function settled(node: Expression, scopes: Scopes): Expression {
  let at = node;
  // Code people write passes a value on a few times. Text made to be slow may do so thousands of times.
  for (let step = 0; step < 50; step++) {
    const local = at.kind === 'reference' ? scopes.meaning.get(at) : undefined;
    if (at.kind === 'as') at = at.value;
    else if (local?.value !== undefined && !local.changed) at = local.value;
    else break;
  }
  return at;
}

/** The map a call is given, written in the call or in a constant nothing changes. */
export function mapGiven(node: Expression, scopes: Scopes): MapLiteral | undefined {
  const value = settled(node, scopes);
  return value.kind === 'map' ? value : undefined;
}

export function resolve(declarations: readonly Declaration[]): Scopes {
  const walker = new Walker();
  for (const node of declarations) walker.declaration(node);
  return walker;
}

class Walker implements Scopes {
  readonly meaning = new Map<Reference, Local>();
  readonly locals = new Map<Name, Local>();
  readonly redeclared: Scopes['redeclared'] = [];
  readonly types: TypeName[] = [];
  /** The names in sight, the innermost block's last. */
  private scopes: Names[] = [];
  /** The local a statement gives a value to, whose own reads there do not count as use. */
  private setting: Local | undefined;

  declaration(node: Declaration): void {
    if (node.annotation) this.expression(node.annotation);
    switch (node.kind) {
      case 'function':
      case 'predicate':
      case 'operator':
        this.callable(node);
        return;
      case 'constant':
        if (node.type) this.types.push(node.type);
        this.expression(node.value);
        return;
      case 'type':
        this.expression(node.typecheck);
        return;
      case 'enum':
        for (const { annotation } of node.members) if (annotation) this.expression(annotation);
    }
  }

  private inside(names: Names, read: () => void): void {
    this.scopes.push(names);
    read();
    this.scopes.pop();
  }

  private callable(node: { parameters: Parameter[]; returns?: TypeName; precondition?: Statement; body: Statement | Expression }): void {
    const { setting } = this;
    this.setting = undefined;
    this.inside(new Map(), () => {
      for (const { name, type } of node.parameters) this.add({ name, kind: 'parameter', ...(type && { type }) });
      if (node.returns) this.types.push(node.returns);
      if (node.precondition) this.statement(node.precondition);
      if (node.body.kind === 'block') this.block(node.body.statements);
      else this.expression(node.body as Expression);
    });
    this.setting = setting;
  }

  private add(local: Omit<Local, 'used' | 'changed' | 'replaced'>): void {
    const names = this.scopes.at(-1)!;
    const first = names.get(local.name.text);
    if (first !== undefined && local.name.text !== '_') this.redeclared.push({ name: local.name, first: first.name });
    if (local.type) this.types.push(local.type);
    const added = { ...local, used: false, changed: false, replaced: false };
    this.locals.set(added.name, added);
    names.set(local.name.text, added);
  }

  private find(name: string): Local | undefined {
    return this.scopes.findLast((names) => names.has(name))?.get(name);
  }

  private block(statements: Statement[]): void {
    for (const statement of statements) this.statement(statement);
  }

  private statement(node: Statement): void {
    if (node.annotation) this.expression(node.annotation);
    switch (node.kind) {
      case 'block':
        this.inside(new Map(), () => this.block(node.statements));
        return;
      case 'variable':
        if (node.value) this.expression(node.value);
        this.add({
          name: node.name,
          kind: node.constant ? 'constant' : 'variable',
          ...(node.value && { value: node.value }),
          ...(node.type && { type: node.type }),
        });
        return;
      case 'assign': {
        const local = this.target(node.target);
        const { setting } = this;
        this.setting = local;
        this.expression(node.target);
        this.expression(node.value);
        this.setting = setting;
        if (local) {
          local.changed = true;
          local.replaced ||= node.target.kind === 'reference';
        }
        return;
      }
      case 'for':
        this.inside(new Map(), () => {
          if (node.init) this.statement(node.init);
          if (node.condition) this.expression(node.condition);
          if (node.update) this.statement(node.update);
          this.statement(node.body);
        });
        return;
      case 'forIn':
        this.expression(node.of);
        this.inside(new Map(), () => {
          for (const name of [node.key, node.name]) {
            if (name === undefined) continue;
            const local = node.declared ? undefined : this.find(name.text);
            if (node.declared) this.add({ name, kind: 'loop' });
            else if (local) local.changed = local.replaced = true;
          }
          this.statement(node.body);
        });
        return;
      case 'try':
        this.statement(node.body);
        if (node.handler) {
          this.inside(new Map(), () => {
            if (node.error) this.add({ name: node.error, kind: 'error' });
            this.statement(node.handler!);
          });
        }
        return;
      default:
        for (const child of children(node)) {
          if (child === node.annotation) continue;
          if ('whenTrue' in node && (child === node.whenTrue || child === node.whenFalse)) this.inside(new Map(), () => this.statement(child as Statement));
          else if (node.kind === 'while' && child === node.body) this.statement(child as Statement);
          else this.expression(child as Expression);
        }
    }
  }

  /** The variable an assignment changes: `x` in `x.y[0] = 1`. Setting what is in a box is a use of the box. */
  private target(node: Expression): Local | undefined {
    if (node.kind === 'member' || node.kind === 'index') return this.target(node.target);
    return node.kind === 'reference' && node.namespace === undefined ? this.find(node.name) : undefined;
  }

  private expression(node: Expression | MapLiteral): void {
    switch (node.kind) {
      case 'reference': {
        const local = node.namespace === undefined ? this.find(node.name) : undefined;
        if (local === undefined) return;
        this.meaning.set(node, local);
        if (local !== this.setting) local.used = true;
        return;
      }
      case 'lambda':
        this.callable(node satisfies Lambda);
        return;
      case 'is':
      case 'as':
        this.types.push(node.type);
        this.expression(node.value);
        return;
      default:
        for (const child of children(node)) this.expression(child as Expression);
    }
  }
}
