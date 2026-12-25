// Reads FeatureScript into the tree in ast.ts. It goes on after a mistake, so one mistake does not hide
// the rest. Based on FRCDesignApp's strict parser (MIT, Alex Kempen; see ../NOTICE.md).
import type {
  Block,
  Declaration,
  EnumMember,
  Expression,
  FunctionDeclaration,
  ImportDeclaration,
  Lambda,
  MapEntry,
  MapLiteral,
  Name,
  Parameter,
  Program,
  Statement,
  TypeName,
  VariableStatement,
} from './ast.ts';
import { assignments, type Comment, positions, type Position, scan, type Span, stringValue, type Token } from './scanner.ts';

interface Problem extends Span {
  rule: 'syntax' | 'precedence';
  message: string;
}

export interface Source {
  text: string;
  program: Program;
  comments: Comment[];
  /** What is not FeatureScript, or reads other than it looks. */
  problems: Problem[];
  /** The first mistake that could not be read past, so the program lacks what it is in. */
  lost?: Span;
  position(offset: number): Position;
}

/** How deep a tree may go. Real files stay under 60; past this, code that walks a tree could run out of stack. */
const deepest = 400;

// How tightly each operator binds, loosest first. Onshape publishes no table. That `??` is looser than
// `&&`, `~` looser than `==`, and `is` tighter than it, is as measured in Onshape by the project
// asib/featurescript-engine (its fixtures/batch-001). That `as` is looser than `*` follows from std's
// `matrix(result) * meter ^ -2 as MatrixWithUnits`, which fails read any other way. Where `~` sits
// against `&&` is not known, so the parser warns about mixing them.
const levels = [['??'], ['||'], ['&&'], ['~'], ['==', '!='], ['<', '>', '<=', '>='], ['is', 'as'], ['+', '-'], ['*', '/', '%'], ['!'], ['^']];
const binding = new Map(levels.flatMap((operators, level) => operators.map((op) => [op, level] as const)));
const unaryBinding = binding.get('!')!;
const comparisons = new Set(['==', '!=', '<', '>', '<=', '>=', '&&', '||', '??']);

/** Names that Onshape reads as built-in types, so nothing can be called by them. */
const reserved = new Set(['boolean', 'number', 'string', 'array', 'map', 'box', 'builtin']);

/** Operators other languages have, each with FeatureScript's own. */
const foreign = new Map(Object.entries({ '===': '==', '!==': '!=', and: '&&', or: '||' }));

/** Units as people write them, each with its name in std. */
const shortUnits = new Map(
  Object.entries({
    mm: 'millimeter',
    cm: 'centimeter',
    m: 'meter',
    in: 'inch',
    ft: 'foot',
    yd: 'yard',
    deg: 'degree',
    rad: 'radian',
    kg: 'kilogram',
    s: 'second',
  }),
);

/** A node before its place in the text is known. */
type Unplaced<T> = T extends unknown ? Omit<T, keyof Span> : never;

/** Thrown to give up on a statement, once its problem is recorded. */
class GiveUp extends Error {}

export function parse(text: string): Source {
  const { tokens, comments, unclosed } = scan(text);
  const parser = new Parser(tokens, comments, text, new Set(unclosed.map(({ start }) => start)));
  for (const { kind, start, end } of unclosed) {
    // It took what stood after it.
    parser.lose({ start, end });
    parser.report({ start, end: Math.min(end, start + 1) }, `This ${kind} never closes. Add ${kind === 'comment' ? '*/' : 'the closing quote'}.`);
  }
  const program = parser.program();
  const { problems, lost } = parser;
  return { text, program, comments, problems: problems.toSorted((a, b) => a.start - b.start), ...(lost && { lost }), position: positions(text) };
}

class Parser {
  problems: Problem[] = [];
  lost: Span | undefined;
  private index = 0;
  private depth = 0;
  /** How deep the tree under each node goes. */
  private heights = new WeakMap<object, number>();
  /** For each opening bracket's index, the index of the bracket that closes it. */
  private closing = new Map<number, number>();

  private tokens: Token[];
  private comments: Comment[];
  private text: string;
  /** Where the strings that never close start. */
  private unclosed: Set<number>;

  constructor(tokens: Token[], comments: Comment[], text: string, unclosed: Set<number>) {
    this.tokens = tokens;
    this.comments = comments;
    this.text = text;
    this.unclosed = unclosed;
    const open: number[] = [];
    tokens.forEach((token, index) => {
      if (token.kind !== 'symbol') return;
      if ('([{'.includes(token.text) || token.text === '?[') open.push(index);
      else if (')]}'.includes(token.text) && open.length > 0) this.closing.set(open.pop()!, index);
    });
  }

  // Reading tokens

  private get token(): Token {
    return this.tokens[this.index]!;
  }

  private peek(distance = 1): Token {
    return this.tokens[Math.min(this.index + distance, this.tokens.length - 1)]!;
  }

  private get previous(): Token {
    return this.tokens[Math.max(this.index - 1, 0)]!;
  }

  private next(): Token {
    const token = this.token;
    if (token.kind !== 'end') this.index++;
    return token;
  }

  private is(text: string, token = this.token): boolean {
    return token.text === text && (token.kind === 'symbol' || token.kind === 'keyword' || token.kind === 'name');
  }

  private accept(text: string): boolean {
    if (!this.is(text)) return false;
    this.index++;
    return true;
  }

  private onNewLine(): boolean {
    return this.text.slice(this.previous.end, this.token.start).includes('\n');
  }

  // Reporting

  report(span: Span, message: string, rule: Problem['rule'] = 'syntax'): void {
    this.problems.push({ rule, message, start: span.start, end: span.end });
  }

  private problem(span: Span, message: string, rule?: Problem['rule']): void {
    // A string that never closes took the rest of its line, so what is missing after it is not a second mistake.
    if (!this.unclosed.has(this.previous.start)) this.report(span, message, rule);
  }

  /** Notes that part of the text is not in the program. */
  lose(span: Span): void {
    if (this.lost === undefined || span.start < this.lost.start) this.lost = { start: span.start, end: span.end };
  }

  private fail(message: string, span: Span = this.token): never {
    this.problem(span, message);
    this.lose(span);
    throw new GiveUp();
  }

  /** The token here, as a message names it. */
  private get found(): string {
    const { kind, text } = this.token;
    if (kind === 'end') return 'the file ends here';
    return `this has ${text.length > 30 ? `${text.slice(0, 30)}…` : text}`;
  }

  private expect(text: string, where: string): Token {
    if (!this.is(text)) this.fail(`Expected ${text} ${where}, but ${this.found}.`);
    return this.next();
  }

  private name(what: string): Name {
    const token = this.token;
    // std names a parameter `type`. After a dot, `check` says that a keyword does not work.
    if (token.kind !== 'name' && token.kind !== 'keyword') this.fail(`Expected ${what}, but ${this.found}.`);
    this.index++;
    return { text: token.text, start: token.start, end: token.end };
  }

  /** The name of something new, which cannot be a built-in type's. */
  private newName(what: string): Name {
    const name = this.name(what);
    if (reserved.has(name.text)) this.problem(name, `${name.text} is a built-in type, so nothing can be named that. Pick another name.`);
    return name;
  }

  // Building nodes

  private node<T extends Expression | Statement | Declaration>(start: number, node: Unplaced<T>): T {
    const built = { ...node, start, end: this.previous.end } as unknown as T;
    let height = 0;
    const measure = (value: unknown) => {
      if (Array.isArray(value)) for (const item of value) measure(item);
      else if (typeof value === 'object' && value !== null) {
        const known = this.heights.get(value);
        if (known !== undefined) height = Math.max(height, known);
        else if ('key' in value || 'annotation' in value) for (const part of Object.values(value)) measure(part);
      }
    };
    for (const part of Object.values(node)) measure(part);
    if (height >= deepest) this.fail('This is too long, or nested too deeply, to read. Split it up.', { start, end: this.previous.end });
    this.heights.set(built, height + 1);
    return built;
  }

  /** Runs `read` one level down, and gives up when the text nests past what a stack can hold. */
  private deeper<T>(read: () => T): T {
    if (this.depth >= deepest) this.fail('This is nested too deeply to read. Split it up.');
    this.depth++;
    try {
      return read();
    } finally {
      this.depth--;
    }
  }

  /** Reads one item, or records its mistake and moves to where the next one starts. */
  private recovering<T>(read: () => T, inBlock: boolean): T | undefined {
    const start = this.index;
    try {
      return read();
    } catch (error) {
      if (!(error instanceof GiveUp)) throw error;
      this.skip(start, inBlock);
      return undefined;
    }
  }

  /** Moves past the item that started at `start`: to after its `;`, or to what closes the block it is in. */
  private skip(start: number, inBlock: boolean): void {
    // The braces this item opened and has not closed, such as a map's.
    let open = 0;
    for (let at = start; at < this.index; at++) {
      if (this.is('{', this.tokens[at])) open++;
      else if (this.is('}', this.tokens[at])) open = Math.max(open - 1, 0);
    }
    for (; this.token.kind !== 'end'; this.index++) {
      if (this.index > start && this.startsDeclaration()) return;
      if (this.is('{')) open++;
      else if (this.is('}')) {
        if (open === 0 && inBlock) return;
        open = Math.max(open - 1, 0);
        if (open === 0 && !inBlock && !this.is(';', this.peek()) && !this.is(')', this.peek())) {
          this.index++;
          return;
        }
      } else if (this.is(';') && (open === 0 || !this.is('}', this.peek()))) {
        this.index++;
        return;
      }
    }
  }

  /** Whether a top-level declaration starts here, which no statement does. */
  private startsDeclaration(): boolean {
    const following = this.peek();
    const named = following.kind === 'name' && this.token.kind === 'keyword';
    if (this.is('export')) return named || following.kind === 'keyword';
    if (this.is('import')) return this.is('(', following);
    return named && ['function', 'predicate', 'enum', 'type'].includes(this.token.text);
  }

  private semicolon(after: string): void {
    if (this.accept(';')) return;
    if (this.token.kind === 'end' || this.is('}') || this.onNewLine()) {
      const { end } = this.previous;
      this.problem({ start: end, end }, `Add ; after ${after}.`);
      return;
    }
    this.fail(`Expected ; after ${after}, but ${this.found}.`);
  }

  /** The items up to `close`, with a comma between them and, if any, after the last. */
  private list<T>(close: string, what: string, read: () => T): T[] {
    const items: T[] = [];
    while (!this.is(close)) {
      items.push(read());
      if (this.accept(',')) continue;
      if (this.is(close)) break;
      const { end } = this.previous;
      if (this.token.kind === 'end' || this.token.kind === 'symbol' || this.token.kind === 'unknown' || (this.token.kind === 'keyword' && close !== '}')) {
        this.fail(`Expected , or ${close} in ${what}, but ${this.found}.`);
      }
      this.problem({ start: end, end }, `Add , between the items of ${what}.`);
      // Something else may be missing, and then the items are not what they seem.
      this.lose({ start: end, end });
    }
    this.index++;
    return items;
  }

  // The top level

  program(): Program {
    let version: Program['version'];
    const { start } = this.token;
    if (this.accept('FeatureScript')) {
      const number = this.token.kind === 'number' ? this.next() : undefined;
      version = { ...(number && { number: number.text }), start, end: this.previous.end };
      if (number === undefined) this.problem(version, 'Write the version of FeatureScript as a number, such as FeatureScript 1234;');
      // Whatever follows, the declarations after it are still read.
      if (!this.accept(';') && number !== undefined) this.problem({ start: this.previous.end, end: this.previous.end }, 'Add ; after the version line.');
    }
    const declarations: Declaration[] = [];
    while (this.token.kind !== 'end') {
      const declaration = this.recovering(() => this.declaration(), false);
      if (declaration !== undefined) declarations.push(declaration);
    }
    return { ...(version && { version }), declarations };
  }

  private declaration(): Declaration | undefined {
    if (this.accept(';')) return undefined;
    if (this.is('}')) {
      // What stands before it may belong in what it closed too soon.
      this.lose(this.token);
      this.problem(this.next(), 'This } closes nothing. Remove it, or check the { above it.');
      return undefined;
    }
    const doc = this.docComment();
    const annotation = this.is('annotation') ? this.annotation() : undefined;
    const { start } = this.token;
    const exported = this.accept('export');
    const common = { exported, ...(annotation && { annotation }), ...(doc !== undefined && { doc }) };

    if (this.is('import')) return this.importDeclaration(start, common);
    if (this.is('::', this.peek()) && this.is('import', this.peek(2))) {
      const namespace = this.name('a namespace');
      this.index++;
      return this.importDeclaration(start, { ...common, namespace });
    }
    if (this.is('const') || this.is('var') || this.is('let')) {
      if (!this.is('const')) this.problem(this.token, `A file can only declare constants. Write const, not ${this.token.text}.`);
      this.index++;
      const { name, type, value } = this.variable();
      if (value === undefined) this.fail(`Give ${name.text} a value: const ${name.text} = ...;`, name);
      this.semicolon(`the value of ${name.text}`);
      return this.node(start, { kind: 'constant', name, ...(type && { type }), value, ...common });
    }
    if (this.is('function') && this.is('(', this.peek())) {
      // A script for Onshape's evaluate call is one function with no name. It is not a Feature Studio.
      this.lose(this.token);
      this.problem(this.token, 'Give this function a name: function example(...). A Feature Studio cannot hold a function without one.');
      this.expression();
      return undefined;
    }
    for (const kind of ['function', 'predicate', 'operator'] as const) {
      if (!this.accept(kind)) continue;
      const token = this.token;
      if (kind === 'operator' && token.kind === 'symbol') this.index++;
      const name = kind === 'operator' ? { text: token.text, start: token.start, end: token.end } : this.newName(`the name of the ${kind}`);
      const signature = this.signature(kind);
      const body = this.block(`the ${kind}'s body`);
      return this.node<FunctionDeclaration>(start, { kind, name, ...signature, body, ...common });
    }
    if (this.accept('enum')) {
      const name = this.newName('the name of the enum');
      this.expect('{', 'before the values of the enum');
      const members = this.list('}', 'the enum', () => this.enumMember());
      return this.node(start, { kind: 'enum', name, members, ...common });
    }
    if (this.accept('type')) {
      const name = this.newName('the name of the type');
      this.expect('typecheck', 'and a predicate after the name of the type');
      const typecheck = this.postfix();
      this.semicolon('the type');
      return this.node(start, { kind: 'type', name, typecheck, ...common });
    }
    if (annotation !== undefined && this.token.kind === 'end')
      this.fail('This annotation belongs to nothing. Put it right before what it describes.', annotation);
    return this.fail(`Expected a declaration (import, const, function, predicate, enum or type), but ${this.found}.`);
  }

  private importDeclaration(start: number, common: { exported: boolean; namespace?: Name }): ImportDeclaration | undefined {
    this.index++;
    this.expect('(', 'after import');
    const fields = new Map<string, string>();
    this.list(')', 'the import', () => {
      const key = this.name('path or version');
      this.expect(':', `after ${key.text}`);
      if (this.token.kind !== 'string') this.fail(`Expected the ${key.text} in quotes, but ${this.found}.`);
      fields.set(key.text, stringValue(this.next().text));
    });
    this.semicolon('the import');
    const path = fields.get('path');
    if (path === undefined) {
      const at = { start, end: this.previous.end };
      this.lose(at);
      this.problem(at, 'An import needs a path: import(path : "onshape/std/common.fs", version : "1234.0");');
      return undefined;
    }
    const version = fields.get('version');
    return this.node(start, { kind: 'import', path, ...(version !== undefined && { version }), ...common });
  }

  private enumMember(): EnumMember {
    const annotation = this.is('annotation') ? this.annotation() : undefined;
    return { name: this.newName('a value of the enum'), ...(annotation && { annotation }) };
  }

  /** The text of the doc comment right above here, without its stars. */
  private docComment(): string | undefined {
    const from = this.index === 0 ? 0 : this.previous.end;
    let low = 0;
    for (let high = this.comments.length; low < high;) {
      const middle = (low + high) >> 1;
      if (this.comments[middle]!.end <= this.token.start) low = middle + 1;
      else high = middle;
    }
    for (let at = low - 1; at >= 0 && this.comments[at]!.start >= from; at--) {
      const { text } = this.comments[at]!;
      if (!text.startsWith('/**')) continue;
      return text
        .slice(3, text.endsWith('*/') ? -2 : undefined)
        .split('\n')
        .map((line) => line.replace(/^\s*\* ?/, '').trimEnd())
        .join('\n')
        .trim();
    }
    return undefined;
  }

  private annotation(): MapLiteral {
    this.index++;
    if (!this.is('{')) this.fail(`Expected { after annotation, but ${this.found}.`);
    return this.map();
  }

  private signature(kind: string): Pick<FunctionDeclaration, 'parameters' | 'returns' | 'precondition'> {
    this.expect('(', `before the parameters of the ${kind}`);
    const parameters = this.parameters();
    const returns = this.accept('returns') ? this.typeName() : undefined;
    let precondition: Statement | undefined;
    if (this.accept('precondition')) precondition = this.is('{') ? this.block('the precondition') : this.body('the precondition');
    return { parameters, ...(returns && { returns }), ...(precondition && { precondition }) };
  }

  /** The parameters after their opening parenthesis. */
  private parameters(): Parameter[] {
    return this.list(')', 'the parameters', () => {
      const { start } = this.token;
      const following = this.peek();
      const looksLikeType = ({ text }: Token) => reserved.has(text) || /^[A-Z]/.test(text);
      const ends = this.is(',', this.peek(2)) || this.is(')', this.peek(2));
      if (ends && this.token.kind === 'name' && following.kind === 'name' && looksLikeType(this.token) !== looksLikeType(following)) {
        const [name, type] = looksLikeType(following) ? [this.token, following] : [following, this.token];
        this.index += 2;
        // It may also be two parameters with no comma between.
        this.lose({ start, end: following.end });
        this.problem({ start, end: following.end }, `Write the type of a parameter after its name, with is between them: ${name.text} is ${type.text}.`);
        const place = ({ start: from, end }: Token) => ({ start: from, end });
        return { name: { text: name.text, ...place(name) }, type: { name: type.text, ...place(type) }, start, end: following.end };
      }
      const name = this.newName('the name of a parameter');
      const type = this.declaredType(name);
      return { name, ...(type && { type }), start, end: this.previous.end };
    });
  }

  /** The `is Type` after a name being declared. */
  private declaredType(name: Name): TypeName | undefined {
    if (this.is(':') && (this.peek().kind === 'name' || this.peek().kind === 'keyword')) {
      this.problem(this.token, `Write the type of ${name.text} with is, not a colon: ${name.text} is ${this.peek().text}.`);
      this.index++;
      return this.typeName();
    }
    return this.accept('is') ? this.typeName() : undefined;
  }

  private typeName(): TypeName {
    const { start } = this.token;
    const first = this.name('the name of a type').text;
    const second = this.accept('::') ? this.name('the name of a type').text : undefined;
    return { ...(second === undefined ? { name: first } : { namespace: first, name: second }), start, end: this.previous.end };
  }

  // Statements

  private block(what: string): Block {
    const { start } = this.token;
    const open = this.expect('{', `before ${what}`);
    return this.deeper(() => {
      const statements: Statement[] = [];
      while (!this.is('}')) {
        if (this.token.kind === 'end' || this.startsDeclaration()) {
          return this.unclosedBlock(open, statements);
        }
        const before = this.index;
        const statement = this.recovering(() => this.statement(), true);
        if (statement !== undefined) statements.push(statement);
        // A declaration's annotation, met inside a block that never closed, is the declaration's to read.
        else if (this.index === before && this.is('annotation')) {
          return this.unclosedBlock(open, statements);
        }
      }
      this.index++;
      return this.node<Block>(start, { kind: 'block', statements });
    });
  }

  private unclosedBlock(open: Token, statements: Statement[]): Block {
    this.lose(open);
    this.problem(open, 'This { never closes. Add the } that ends it.');
    return this.node<Block>(open.start, { kind: 'block', statements });
  }

  /** The statement an `if`, a loop or a `try` runs. */
  private body(what: string): Statement {
    const { start } = this.token;
    if (this.is('}') || this.token.kind === 'end') this.fail(`Expected ${what} here, but ${this.found}.`);
    return this.deeper(() => this.statement()) ?? this.node<Block>(start, { kind: 'block', statements: [] });
  }

  private condition(after: string): Expression {
    this.expect('(', `after ${after}`);
    const condition = this.expression();
    if (this.is('=')) this.fail('This sets a value. Compare with ==.');
    this.expect(')', `after the condition of the ${after}`);
    return condition;
  }

  private statement(): Statement | undefined {
    const from = this.index;
    if (!this.is('annotation')) return this.plainStatement();
    const annotation = this.annotation();
    if (this.startsDeclaration()) {
      this.index = from;
      return undefined;
    }
    if (this.is('}')) {
      this.problem(annotation, 'This annotation belongs to nothing. Put it right before the parameter or group it describes.');
      return undefined;
    }
    const statement = this.plainStatement();
    return statement && this.node<Statement>(statement.start, { ...statement, annotation });
  }

  private plainStatement(): Statement | undefined {
    const { start, kind, text } = this.token;
    if (this.accept(';')) return undefined;
    if (this.is('{')) return this.block('the statements');
    if (kind === 'keyword') {
      switch (text) {
        case 'var':
        case 'const': {
          const variable = this.variableStatement();
          this.semicolon(`${text} ${variable.name.text}`);
          return variable;
        }
        case 'if': {
          this.index++;
          const condition = this.condition('if');
          const whenTrue = this.body('what the if does');
          const elif = this.is('elif') || this.is('elseif');
          if (elif) this.problem(this.token, 'Write else if.');
          let whenFalse: Statement | undefined;
          if (elif) whenFalse = this.deeper(() => this.elseIf());
          else if (this.accept('else')) whenFalse = this.body('what the else does');
          return this.node(start, { kind: 'if', condition, whenTrue, ...(whenFalse && { whenFalse }) });
        }
        case 'for':
          return this.forStatement();
        case 'while': {
          this.index++;
          const condition = this.condition('while');
          return this.node(start, { kind: 'while', condition, body: this.body('what the loop does') });
        }
        case 'do':
          return this.fail('FeatureScript has no do loop. Use while.');
        case 'return': {
          this.index++;
          const value = this.is(';') || this.is('}') ? undefined : this.expression();
          this.semicolon('return');
          return this.node(start, { kind: 'return', ...(value && { value }) });
        }
        case 'break':
        case 'continue':
          this.index++;
          this.semicolon(text);
          return this.node(start, { kind: text });
        case 'throw': {
          this.index++;
          const value = this.expression();
          this.semicolon('throw');
          return this.node(start, { kind: 'throw', value });
        }
        case 'try': {
          const silent = this.is('silent', this.peek());
          if (!this.is('(', this.peek(silent ? 2 : 1))) return this.tryStatement();
          break;
        }
        case 'case':
        case 'default':
          return this.fail('FeatureScript has no switch statement. Use if and else, or a switch expression: switch (x) { A : 1, B : 2 }.');
        // Any other keyword starts an expression, or is a mistake that `expression` reports.
      }
    }
    if (this.isLet()) {
      this.noLet();
      const variable = this.variableStatement();
      this.semicolon(`var ${variable.name.text}`);
      return variable;
    }
    const statement = this.simpleStatement();
    this.semicolon('this statement');
    return statement;
  }

  /** Whether another language's `let` starts a variable here. It is also a name a variable may have. */
  private isLet(): boolean {
    return this.is('let') && this.peek().kind === 'name';
  }

  private noLet(): void {
    this.problem(this.token, 'Declare a variable with var, or const when it never changes. FeatureScript has no let.');
  }

  /** What follows an `elif`, read as the `if` of an `else if`. */
  private elseIf(): Statement {
    const { start } = this.token;
    this.index++;
    const condition = this.condition('else if');
    return this.node(start, { kind: 'if', condition, whenTrue: this.body('what the else if does') });
  }

  private variable(): Pick<VariableStatement, 'name' | 'type' | 'value'> {
    const name = this.newName('the name of the variable');
    const type = this.declaredType(name);
    const value = this.accept('=') ? this.expression() : undefined;
    return { name, ...(type && { type }), ...(value && { value }) };
  }

  private variableStatement(): VariableStatement {
    const { start, text } = this.next();
    return this.node(start, { kind: 'variable', constant: text === 'const', ...this.variable() });
  }

  /** An expression or an assignment, which FeatureScript does not count as an expression. */
  private simpleStatement(): Statement {
    const { start } = this.token;
    const target = this.expression();
    const { kind, text } = this.token;
    if (kind === 'symbol' && assignments.has(text)) {
      this.index++;
      return this.node(start, { kind: 'assign', target, op: text, value: this.expression() });
    }
    if (text === '++' || text === '--') {
      this.problem(this.next(), `FeatureScript has no ${text}. Write ${text[0]}= 1.`);
      const one = this.node<Expression>(start, { kind: 'literal', value: 1 });
      return this.node(start, { kind: 'assign', target, op: `${text[0]}=`, value: one });
    }
    return this.node(start, { kind: 'expression', value: target });
  }

  private forStatement(): Statement {
    const { start } = this.next();
    this.expect('(', 'after for');
    const from = this.index;
    const isLet = this.isLet();
    if (isLet) this.noLet();
    const declared = this.accept('var') || this.accept('const') || (isLet && this.accept('let'));
    if (this.token.kind === 'name' || this.token.kind === 'keyword') {
      const first = this.newName('a name');
      const second = this.accept(',') ? this.newName('a name for the value') : undefined;
      if (this.is('of') || this.is('in')) {
        if (this.is('of')) this.problem(this.token, 'Write in, not of: for (var item in items).');
        this.index++;
        const of = this.expression();
        this.expect(')', 'after what the loop goes over');
        const body = this.body('what the loop does');
        return this.node(start, { kind: 'forIn', ...(second && { key: first }), name: second ?? first, of, body, declared });
      }
    }
    this.index = from;
    let init: Statement | undefined;
    if (!this.is(';')) init = this.is('var') || this.is('const') || isLet ? this.variableStatement() : this.simpleStatement();
    this.expect(';', "after the loop's start");
    const condition = this.is(';') ? undefined : this.expression();
    this.expect(';', "after the loop's condition");
    const update = this.is(')') ? undefined : this.simpleStatement();
    this.expect(')', "after the loop's step");
    const body = this.body('what the loop does');
    return this.node(start, { kind: 'for', ...(init && { init }), ...(condition && { condition }), ...(update && { update }), body });
  }

  private tryStatement(): Statement {
    const { start } = this.next();
    const silent = this.accept('silent');
    const body = this.body('what to try');
    let error: Name | undefined;
    let handler: Statement | undefined;
    if (this.accept('catch')) {
      if (this.accept('(')) {
        error = this.newName('a name for the error');
        this.expect(')', 'after the name of the error');
      }
      handler = this.body('what the catch does');
    }
    return this.node(start, { kind: 'try', body, silent, ...(error && { error }), ...(handler && { handler }) });
  }

  // Expressions

  private expression(): Expression {
    return this.deeper(() => {
      const { start } = this.token;
      let expression = this.binary(0);
      while (this.is('?')) {
        const question = this.next();
        if (expression.kind === 'ternary' && !expression.grouped) {
          this.problem(question, 'Onshape reads a ? b : c ? d : e as (a ? b : c) ? d : e. Put the second choice in parentheses.', 'precedence');
        }
        const whenTrue = this.expression();
        this.expect(':', 'between the two values of ?');
        const whenFalse = this.binary(0);
        expression = this.node(start, { kind: 'ternary', condition: expression, whenTrue, whenFalse });
      }
      return expression;
    });
  }

  /** An expression whose operators all bind at least as tightly as `level`. */
  private binary(level: number): Expression {
    const { start } = this.token;
    const negative = this.is('-') && this.peek().kind === 'number';
    let left = this.unary();
    for (;;) {
      const { token } = this;
      const op = token.kind === 'symbol' || token.kind === 'name' ? (foreign.get(token.text) ?? token.text) : token.text;
      const bound = binding.get(op);
      if (bound === undefined || bound < level || op === '!' || token.kind === 'string') return left;
      this.index++;
      if (op === 'is' || op === 'as') {
        if (left.kind === 'unary' && left.op === '!' && !left.grouped) {
          this.problem(token, `Put parentheses around what ! turns around: !(x ${op} Type).`, 'precedence');
        }
        left = this.node(start, { kind: op, value: left, type: this.typeName() });
        continue;
      }
      if (op !== token.text) this.problem(token, `Write ${op}. FeatureScript has no ${token.text}.`);
      if (op === '^' && negative && left.kind === 'literal' && !left.grouped) {
        this.problem(token, 'Onshape reads -2 ^ 2 as (-2) ^ 2, which is 4. Add parentheses to show which you mean.', 'precedence');
      }
      // ^ goes right to left, and the others left to right.
      const right = op === '^' ? this.deeper(() => this.binary(bound)) : this.binary(bound + 1);
      this.checkMix(op, token, left, right);
      left = this.node(start, { kind: 'binary', op, left, right });
    }
  }

  /** Warns where Onshape's order differs from what other languages lead people to expect. */
  private checkMix(op: string, token: Token, left: Expression, right: Expression): void {
    for (const side of [left, right]) {
      if (side.grouped || side.kind !== 'binary') continue;
      const joins = op === '~' && comparisons.has(side.op);
      if (!joins && !(side.op === '~' && comparisons.has(op))) continue;
      const other = joins ? side.op : op;
      this.problem(token, `Onshape joins text with ~ after it works out ${other}. Put parentheses around the text or the comparison.`, 'precedence');
      return;
    }
  }

  private unary(): Expression {
    const { start, kind, text } = this.token;
    const following = this.peek();
    const not = this.is('not') && following.kind !== 'symbol' && !['is', 'as', 'in'].includes(following.text);
    if (not) this.problem(this.token, 'Write !. FeatureScript has no not.');
    // Onshape reads a minus before a number as part of the number.
    const sign = kind === 'symbol' && (text === '!' || text === '+' || (text === '-' && this.peek().kind !== 'number'));
    if (!not && !sign) return this.postfix();
    this.index++;
    const operand = this.deeper(() => this.binary(unaryBinding));
    return this.node(start, { kind: 'unary', op: not ? '!' : text, operand });
  }

  private postfix(): Expression {
    const { start } = this.token;
    let node = this.primary();
    for (;;) {
      const { kind, text } = this.token;
      if (kind !== 'symbol') return node;
      if (text === '.' || text === '?.') {
        this.index++;
        const name = this.name(`the name of a field after ${text}`);
        node = this.node(start, { kind: 'member', target: node, name, safe: text === '?.' });
      } else if (text === '[' || text === '?[') {
        this.index++;
        const safe = text === '?[';
        if (this.accept(']')) node = this.node(start, { kind: 'unbox', target: node, safe });
        else {
          const index = this.expression();
          this.expect(']', 'after the index');
          node = this.node(start, { kind: 'index', target: node, index, safe });
        }
      } else if (text === '(') {
        node = this.node(start, { kind: 'call', callee: node, args: this.args(), arrow: false });
      } else if (text === '->') {
        this.index++;
        const callee = this.reference();
        if (!this.is('(')) this.fail(`Expected ( after ->${callee.kind === 'reference' ? callee.name : ''}, but ${this.found}.`);
        node = this.node(start, { kind: 'call', callee, args: [node, ...this.args()], arrow: true });
      } else {
        return node;
      }
    }
  }

  private args(): Expression[] {
    this.index++;
    return this.list(')', 'the arguments', () => this.expression());
  }

  private reference(): Expression {
    const { start } = this.token;
    const first = this.name('a name').text;
    const second = this.accept('::') ? this.name('a name').text : undefined;
    return this.node(start, { kind: 'reference', ...(second === undefined ? { name: first } : { namespace: first, name: second }) });
  }

  private literal(value: string | number | boolean | undefined): Expression {
    const { start } = this.next();
    return this.node(start, { kind: 'literal', value });
  }

  private numberLiteral(): Expression {
    const { start } = this.token;
    const sign = this.accept('-') ? -1 : 1;
    const token = this.next();
    const following = this.token;
    if (following.start === token.end && (following.kind === 'name' || following.kind === 'keyword' || following.kind === 'number')) {
      this.index++;
      const hex = token.text === '0' && /^x/i.test(following.text);
      const message = hex
        ? 'Write numbers in decimal. FeatureScript has no hexadecimal.'
        : `Write a unit as a product: ${token.text} * ${shortUnits.get(following.text) ?? following.text}.`;
      // The number alone is not the value that was meant.
      this.lose({ start: token.start, end: following.end });
      this.problem({ start: token.start, end: following.end }, message);
    }
    return this.node(start, { kind: 'literal', value: sign * Number(token.text) });
  }

  private primary(): Expression {
    const { start, kind, text } = this.token;
    if (kind === 'number' || (this.is('-') && this.peek().kind === 'number')) return this.numberLiteral();
    if (kind === 'string') return this.literal(stringValue(text));
    if (kind === 'builtin') {
      this.index++;
      if (!this.is('(')) this.fail(`Expected ( after ${text}, but ${this.found}.`);
      return this.node(start, { kind: 'builtin', name: text.slice(1), args: this.args() });
    }
    if (kind === 'name' || kind === 'keyword') {
      if (this.is('=>', this.peek())) {
        const name = this.newName('the name of a parameter');
        this.index++;
        return this.arrow(start, [{ name, start, end: name.end }], undefined);
      }
    }
    if (kind === 'keyword') {
      if (text === 'true' || text === 'false') return this.literal(text === 'true');
      if (text === 'undefined') return this.literal(undefined);
      if (text === 'inf') return this.literal(Infinity);
      if (text === 'function') {
        this.index++;
        const signature = this.signature('function');
        const body = this.block("the function's body");
        return this.node<Lambda>(start, { kind: 'lambda', ...signature, body });
      }
      if (text === 'new') {
        this.index++;
        this.expect('box', 'after new, which makes nothing else');
        this.expect('(', 'after new box');
        const value = this.expression();
        this.expect(')', "after the box's value");
        return this.node(start, { kind: 'box', value });
      }
      if (text === 'switch') {
        this.index++;
        const subject = this.condition('switch');
        this.expect('{', 'before the cases');
        if (this.is('case') || this.is('default')) this.fail('A switch gives a value: switch (x) { A : 1, B : 2 }. It has no case, default or break.');
        const entries = this.list('}', 'the switch', () => this.mapEntry(false));
        return this.node(start, { kind: 'switch', subject, entries });
      }
      if (text === 'try') {
        this.index++;
        const silent = this.accept('silent');
        this.expect('(', 'after try');
        const value = this.expression();
        this.expect(')', 'after what to try');
        return this.node(start, { kind: 'attempt', value, silent });
      }
    }
    if (kind === 'name' || (kind === 'keyword' && ['type', 'operator', 'typecheck', 'typeconvert'].includes(text))) return this.reference();
    if (this.is('(')) {
      if (this.opensArrow()) {
        this.index++;
        const parameters = this.parameters();
        const returns = this.accept('returns') ? this.typeName() : undefined;
        this.expect('=>', 'before what the function gives');
        return this.arrow(start, parameters, returns);
      }
      this.index++;
      const inner = this.expression();
      this.expect(')', 'to close the parentheses');
      inner.grouped = true;
      return inner;
    }
    if (this.is('[')) {
      this.index++;
      const items = this.list(']', 'the array', () => this.expression());
      return this.node(start, { kind: 'array', items });
    }
    if (this.is('{')) return this.map();
    if (text === '`') this.fail('FeatureScript has no template strings. Join text with ~: "x is " ~ x.');
    return this.fail(`Expected a value, but ${this.found}.`);
  }

  /** Whether the `(` here opens an arrow function's parameters. */
  private opensArrow(): boolean {
    const close = this.closing.get(this.index);
    const after = close === undefined ? undefined : this.tokens[close + 1];
    return after !== undefined && (this.is('=>', after) || this.is('returns', after));
  }

  private arrow(start: number, parameters: Parameter[], returns: TypeName | undefined): Expression {
    const body = this.is('{') && !this.opensMap() ? this.block("the function's body") : this.expression();
    return this.node<Lambda>(start, { kind: 'lambda', parameters, ...(returns && { returns }), body });
  }

  /** Whether the `{` here opens a map, rather than a block: it is empty, or holds a key and a colon. */
  private opensMap(): boolean {
    const first = this.peek();
    if (this.is('}', first)) return true;
    if (first.kind === 'string' || first.kind === 'number' || first.kind === 'name' || first.kind === 'keyword') return this.is(':', this.peek(2));
    if (!this.is('(', first)) return false;
    const close = this.closing.get(this.index + 1);
    return close !== undefined && this.is(':', this.tokens[close + 1]);
  }

  private map(): MapLiteral {
    const { start } = this.next();
    const entries = this.list('}', 'the map', () => this.mapEntry(true));
    return this.node(start, { kind: 'map', entries });
  }

  private mapEntry(bareIsText: boolean): MapEntry {
    const { kind, text } = this.token;
    const bare = bareIsText && (kind === 'name' || kind === 'keyword') && this.is(':', this.peek());
    const key = bare ? this.literal(text) : this.expression();
    if (this.is('=')) this.fail('Write a : between a key and its value, not =.');
    this.expect(':', 'between a key and its value');
    return { key, value: this.expression(), ...(bare && { bare }) };
  }
}
