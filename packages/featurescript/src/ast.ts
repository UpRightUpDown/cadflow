// The syntax tree `parse` builds. Every node keeps where it is in the text. Nothing changes a tree once
// it is built, and no tree is deeper than the parser's limit, so code may walk one by calling itself.
import type { Span } from './scanner.ts';

/** A name where it is written. */
export interface Name extends Span {
  text: string;
}

export interface TypeName extends Span {
  namespace?: string;
  name: string;
}

interface Node extends Span {
  /** Written inside parentheses. */
  grouped?: true;
}

export type Expression =
  | Literal
  | Reference
  | Member
  | (Node & { kind: 'index'; target: Expression; index: Expression; safe: boolean })
  /** `box[]` */
  | (Node & { kind: 'unbox'; target: Expression; safe: boolean })
  | Call
  /** `@name(...)`, one of Onshape's own functions, which only the standard library may call. */
  | (Node & { kind: 'builtin'; name: string; args: Expression[] })
  | (Node & { kind: 'unary'; op: string; operand: Expression })
  | (Node & { kind: 'binary'; op: string; left: Expression; right: Expression })
  | (Node & { kind: 'ternary'; condition: Expression; whenTrue: Expression; whenFalse: Expression })
  | (Node & { kind: 'is' | 'as'; value: Expression; type: TypeName })
  | MapLiteral
  | (Node & { kind: 'array'; items: Expression[] })
  | Lambda
  /** `new box(...)` */
  | (Node & { kind: 'box'; value: Expression })
  | (Node & { kind: 'switch'; subject: Expression; entries: MapEntry[] })
  | (Node & { kind: 'attempt'; value: Expression; silent: boolean });

type Literal = Node & { kind: 'literal'; value: string | number | boolean | undefined };
export type Reference = Node & { kind: 'reference'; namespace?: string; name: string };
type Member = Node & { kind: 'member'; target: Expression; name: Name; safe: boolean };
/** `callee(args)`. For `a->f(b)`, `a` is the first of `args` and `arrow` is true. */
export type Call = Node & { kind: 'call'; callee: Expression; args: Expression[]; arrow: boolean };
export type MapLiteral = Node & { kind: 'map'; entries: MapEntry[] };
/** `bare` marks a key written as a plain name, which stands for that name as a string. */
export interface MapEntry {
  key: Expression;
  value: Expression;
  bare?: true;
}

export interface Parameter extends Span {
  name: Name;
  type?: TypeName;
}

interface Signature {
  parameters: Parameter[];
  returns?: TypeName;
  precondition?: Statement;
}

/** `function(...) { ... }` or `(...) => ...`, whose body may be an expression. */
export type Lambda = Node & Signature & { kind: 'lambda'; body: Block | Expression };

/** A statement keeps the annotation written before it. */
interface StatementNode extends Span {
  annotation?: MapLiteral;
}

export type Statement =
  | Block
  | VariableStatement
  | (StatementNode & { kind: 'assign'; target: Expression; op: string; value: Expression })
  | (StatementNode & { kind: 'expression'; value: Expression })
  | (StatementNode & { kind: 'if'; condition: Expression; whenTrue: Statement; whenFalse?: Statement })
  | (StatementNode & { kind: 'for'; init?: Statement; condition?: Expression; update?: Statement; body: Statement })
  /** `for (var name in of)`, or `for (var key, name in of)`. `declared` is false without the `var`. */
  | (StatementNode & { kind: 'forIn'; key?: Name; name: Name; of: Expression; body: Statement; declared: boolean })
  | (StatementNode & { kind: 'while'; condition: Expression; body: Statement })
  | (StatementNode & { kind: 'return'; value?: Expression })
  | (StatementNode & { kind: 'throw'; value: Expression })
  | (StatementNode & { kind: 'break' | 'continue' })
  | (StatementNode & { kind: 'try'; body: Statement; silent: boolean; error?: Name; handler?: Statement });

export type Block = StatementNode & { kind: 'block'; statements: Statement[] };
export type VariableStatement = StatementNode & { kind: 'variable'; constant: boolean; name: Name; type?: TypeName; value?: Expression };

/** A declaration keeps its annotation and the text of the doc comment above it. */
interface DeclarationNode extends Span {
  exported: boolean;
  annotation?: MapLiteral;
  doc?: string;
}

/** For a function, `name` is its name; for an operator, the operator. */
export type FunctionDeclaration = DeclarationNode & Signature & { kind: 'function' | 'predicate' | 'operator'; name: Name; body: Block };
export type ConstantDeclaration = DeclarationNode & { kind: 'constant'; name: Name; type?: TypeName; value: Expression };
export type EnumDeclaration = DeclarationNode & { kind: 'enum'; name: Name; members: EnumMember[] };
export interface EnumMember {
  name: Name;
  annotation?: MapLiteral;
}
type TypeDeclaration = DeclarationNode & { kind: 'type'; name: Name; typecheck: Expression };
export type ImportDeclaration = DeclarationNode & { kind: 'import'; namespace?: Name; path: string; version?: string };

export type Declaration = FunctionDeclaration | ConstantDeclaration | EnumDeclaration | TypeDeclaration | ImportDeclaration;

export interface Program {
  /** The `FeatureScript 1234;` line. */
  version?: Span & { number?: string };
  declarations: Declaration[];
}

type AnyNode = Expression | Statement | Declaration;

/** The nodes directly inside one, in the order they are written. */
export function children(node: AnyNode): AnyNode[] {
  const found: AnyNode[] = [];
  const add = (value: unknown) => {
    if (Array.isArray(value)) for (const item of value) add(item);
    else if (typeof value === 'object' && value !== null) {
      if ('kind' in value) found.push(value as AnyNode);
      else if ('value' in value || 'annotation' in value) for (const part of Object.values(value)) add(part);
    }
  };
  for (const part of Object.values(node)) add(part);
  return found;
}

/** Calls `visit` for a node and everything in it. Return false from `visit` to skip what is inside. */
export function walk(node: AnyNode, visit: (node: AnyNode) => boolean | void): void {
  if (visit(node) === false) return;
  for (const child of children(node)) walk(child, visit);
}
