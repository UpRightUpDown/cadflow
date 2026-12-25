// A Feature Studio and what it can see: its own names, those of the studios it imports, and std's.
import type { ConstantDeclaration, Declaration, EnumDeclaration, FunctionDeclaration, ImportDeclaration } from './ast.ts';
import { parse, type Source } from './parse.ts';
import { isStdModule, lookup, namesFrom, type StdSymbol, visibleFrom } from './std.ts';

/**
 * The text of the other Feature Studios a file imports, by the path its import gives. Without them,
 * cadflow cannot know what those imports bring, so it stays silent about names it does not find.
 */
export type Studios = ReadonlyMap<string, string>;

export type NamedDeclaration = Exclude<Declaration, ImportDeclaration>;

/** What a name stands for: a declaration in a studio, or an entry of std. */
export type Found = { studio: Studio; declaration: NamedDeclaration } | { std: StdSymbol };

const stdPrefix = 'onshape/std/';

/** The std file an import names, or undefined when it names something else. */
export function stdModule({ path }: ImportDeclaration): string | undefined {
  return path.startsWith(stdPrefix) ? path.slice(stdPrefix.length) : undefined;
}

/** What importing a studio brings. */
interface Offer {
  names: Map<string, Found[]>;
  std: Set<string>;
  /** What imports are called, as in `name::import(...)`. */
  namespaces: Set<string>;
  /** False when a studio it passes on is not at hand. */
  complete: boolean;
}

/** How many names and imports all the studios of one file may take in from others. Real ones take under a thousand. */
const mostTaken = 200_000;

export class Studio {
  readonly source: Source;
  /** The declarations here that have a name of their own, by it. Operators have none. */
  readonly own = new Map<string, NamedDeclaration[]>();
  readonly imports: ImportDeclaration[] = [];
  /** The other studios read so far, for this one or for one it imports, by path. */
  readonly opened: ReadonlyMap<string, Studio>;
  private readonly others: (path: string) => Studio | undefined;
  /** What the file and its studios may still take in, which they share: each asked for a name takes in all it can see. */
  private readonly room: { left: number };
  private visible: Offer | undefined;
  private readonly found = new Map<string, Found[]>();

  private constructor(text: string, opened: ReadonlyMap<string, Studio>, others: (path: string) => Studio | undefined, room: { left: number }) {
    this.opened = opened;
    this.room = room;
    this.source = parse(text);
    this.others = others;
    for (const node of this.source.program.declarations) {
      if (node.kind === 'import') this.imports.push(node);
      else if (node.kind !== 'operator') {
        const same = this.own.get(node.name.text);
        if (same === undefined) this.own.set(node.name.text, [node]);
        else same.push(node);
      }
    }
  }

  static open(text: string, studios: Studios = new Map()): Studio {
    const opened = new Map<string, Studio>();
    const room = { left: mostTaken };
    const open = (path: string): Studio | undefined => {
      const known = opened.get(path);
      const other = studios.get(path);
      if (known !== undefined || other === undefined) return known;
      const studio = new Studio(other, opened, open, room);
      opened.set(path, studio);
      return studio;
    };
    return new Studio(text, opened, open, room);
  }

  /** Everything its imports bring, before its own names. */
  private get imported(): Offer {
    if (this.visible === undefined) {
      this.visible = { names: new Map(), std: new Set(), namespaces: new Set(), complete: true };
      // One set for all, so a studio imported many times is read once.
      const seen = new Set<Studio>([this]);
      this.take(this.imports, this.visible, seen);
    }
    return this.visible;
  }

  /** Adds what imports bring. The ones still to read are a list, as studios that pass each other on may be thousands deep. */
  private take(imports: readonly ImportDeclaration[], into: Offer, seen: Set<Studio>): void {
    const left = imports.map((node) => ({ node, from: this as Studio })).toReversed();
    for (let next = left.pop(); next !== undefined; next = left.pop()) {
      const { node, from } = next;
      if (node.namespace !== undefined) {
        into.namespaces.add(node.namespace.text);
        continue;
      }
      const module = stdModule(node);
      if (module !== undefined) {
        // A std file newer than the index may hold anything.
        if (!isStdModule(module)) into.complete = false;
        // One already in sight has brought all it passes on.
        if (!into.std.has(module)) for (const name of visibleFrom(module)) into.std.add(name);
        continue;
      }
      const other = from.others(node.path);
      if (other === undefined) {
        into.complete = false;
        continue;
      }
      if (seen.has(other)) continue;
      seen.add(other);
      this.room.left -= 1 + other.own.size + other.imports.length;
      if (this.room.left < 0) {
        into.complete = false;
        return;
      }
      if (other.source.lost !== undefined) into.complete = false;
      for (const [name, declarations] of other.own) {
        const offered = declarations.filter(({ exported }) => exported).map((declaration) => ({ studio: other, declaration }));
        const known = into.names.get(name);
        if (known !== undefined) for (const each of offered) known.push(each);
        else if (offered.length > 0) into.names.set(name, offered);
      }
      for (const passed of other.imports.toReversed()) if (passed.exported) left.push({ node: passed, from: other });
    }
  }

  /** Whether every name this file can see is known. */
  get complete(): boolean {
    return this.imported.complete;
  }

  /** What a name written at the top level of this file stands for. */
  find(name: string): Found[] {
    let found = this.found.get(name);
    if (found === undefined) {
      found = [...(this.own.get(name) ?? []).map((declaration) => ({ studio: this, declaration })), ...this.findImported(name)];
      this.found.set(name, found);
    }
    return found;
  }

  findImported(name: string): Found[] {
    return [
      ...(this.imported.names.get(name) ?? []),
      ...lookup(name)
        .filter(({ module }) => this.imported.std.has(module))
        .map((std) => ({ std })),
    ];
  }

  /** The names this file itself passes on to a file that imports it. */
  passesOn(name: string): boolean {
    if ((this.own.get(name) ?? []).some(({ exported }) => exported)) return true;
    const offer: Offer = { names: new Map(), std: new Set(), namespaces: new Set(), complete: true };
    const seen = new Set<Studio>([this]);
    this.take(
      this.imports.filter(({ exported }) => exported),
      offer,
      seen,
    );
    return !offer.complete || offer.names.has(name) || lookup(name).some(({ module }) => offer.std.has(module));
  }

  hasNamespace(name: string): boolean {
    return this.imported.namespaces.has(name);
  }

  /** Every name this file can see. */
  names(): string[] {
    const std = [...this.imported.std];
    return [...this.own.keys(), ...this.imported.names.keys(), ...std.flatMap(namesFrom)];
  }

  // What reading a precondition needs. `Names` below says why these are apart from `find`.

  predicate(name: string, args: number): Predicate | undefined {
    for (const found of this.find(name)) {
      if ('std' in found) return stdNames.predicate(name, args);
      const { declaration: node, studio: names } = found;
      if (node.kind === 'predicate' && node.parameters.length === args) return { node, names, text: names.source.text };
    }
    return undefined;
  }

  constant(name: string): { node: ConstantDeclaration; names: Names } | undefined {
    for (const found of this.find(name)) {
      if ('std' in found) return stdNames.constant(name);
      if (found.declaration.kind === 'constant') return { node: found.declaration, names: found.studio };
    }
    return undefined;
  }

  enumeration(name: string): Enumeration | undefined {
    for (const found of this.find(name)) {
      if ('std' in found) return stdNames.enumeration(name);
      if (found.declaration.kind === 'enum') return { name, node: found.declaration, names: found.studio };
    }
    return undefined;
  }
}

/** An enum, from a studio or from std, which lists its values with their labels. */
export type Enumeration = { name: string } & ({ node: EnumDeclaration; names: Names } | { members: NonNullable<StdSymbol['members']> });

export interface Predicate {
  node: FunctionDeclaration;
  /** What the names inside it mean. */
  names: Names;
  /** The text its places count in. */
  text: string;
}

/** Looks up what a precondition uses. A predicate from std is read with std's names, not with the file's that calls it. */
export type Names = Pick<Studio, 'predicate' | 'constant' | 'enumeration'>;

const parsed = new Map<StdSymbol, Declaration | undefined>();
function stdDeclaration(symbol: StdSymbol | undefined): Declaration | undefined {
  if (symbol?.source === undefined) return undefined;
  if (!parsed.has(symbol)) {
    const text = symbol.kind === 'constant' ? `const ${symbol.name} = ${symbol.source};` : symbol.source;
    parsed.set(symbol, parse(text).program.declarations[0]);
  }
  return parsed.get(symbol);
}

const kept = new Map<StdSymbol, Names>();
/** What the names in a predicate from std mean: the constants its file keeps to itself, then what std exports. */
function namesIn(symbol: StdSymbol): Names {
  let names = kept.get(symbol);
  if (names === undefined) {
    const own = Object.entries(symbol.uses ?? {}).map(([name, source]) => stdDeclaration({ kind: 'constant', name, module: symbol.module, source }));
    const constants = new Map(own.flatMap((node) => (node?.kind === 'constant' ? [[node.name.text, { node, names: stdNames }]] : [])));
    names = { ...stdNames, constant: (name) => constants.get(name) ?? stdNames.constant(name) };
    kept.set(symbol, names);
  }
  return names;
}

const stdNames: Names = {
  predicate(name, args) {
    const symbol = lookup(name).find(({ kind, parameters }) => kind === 'predicate' && parameters?.length === args);
    const node = stdDeclaration(symbol);
    return node?.kind === 'predicate' ? { node, names: namesIn(symbol!), text: symbol!.source! } : undefined;
  },
  constant(name) {
    const node = stdDeclaration(lookup(name).find(({ kind }) => kind === 'constant'));
    return node?.kind === 'constant' ? { node, names: stdNames } : undefined;
  },
  enumeration(name) {
    const symbol = lookup(name).find(({ kind }) => kind === 'enum');
    return symbol && { name, members: symbol.members! };
  },
};
