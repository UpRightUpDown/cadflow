// What Onshape's standard library ("std") holds: every name it exports, with its parameters and doc
// comment. `scripts/featurescript-std.ts` makes std.json from std's own source.
import index from './std.json' with { type: 'json' };

/** A key of the map a parameter takes, from the doc comment's `@field` lines. */
interface StdField {
  name: string;
  type?: string;
  optional?: true;
  /** Used by std itself, but not in the doc comment. */
  undocumented?: true;
}

export interface StdParameter {
  name: string;
  type?: string;
  fields?: StdField[];
}

export interface StdSymbol {
  kind: 'function' | 'predicate' | 'feature' | 'constant' | 'type' | 'enum';
  name: string;
  /** The std file that exports it, such as "geomOperations.fs". */
  module: string;
  doc?: string;
  /** For Onshape's own use, or not documented. */
  internal?: true;
  parameters?: StdParameter[];
  returns?: string;
  /** A function that is a constant, so code can pass it on as well as call it. */
  value?: true;
  /** For an enum, its values. */
  members?: StdMember[];
  /** For a predicate, all of it. For a constant, its value, unless that is long. */
  source?: string;
  /** For a predicate, the constants it uses that its file keeps to itself, with their values. */
  uses?: Record<string, string>;
}

interface StdMember {
  name: string;
  /** What a dialog shows for it. */
  label?: string;
  hidden?: true;
}

export interface StdIndex {
  /** The version of std the index is made from. */
  version: number;
  /** The files each file passes on, so that importing it brings their names too. */
  passesOn: Record<string, string[]>;
  symbols: StdSymbol[];
}

const std = index as StdIndex;
export const stdVersion = std.version;

const byName = Map.groupBy(std.symbols, (symbol) => symbol.name);

/** Everything std exports under a name. A function has one entry for each set of parameters it takes. */
export function lookup(name: string): readonly StdSymbol[] {
  return byName.get(name) ?? [];
}

/** The names that best match some words, such as "extrude depth": in the name first, then in the doc comment. */
export function search(words: string, limit = 20): StdSymbol[] {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return [];
  const score = ({ name, doc = '', internal }: StdSymbol) => {
    const inName = name.toLowerCase();
    const inDoc = doc.toLowerCase();
    let total = internal ? -1 : 0;
    for (const word of wanted) {
      if (inName === word) total += 20;
      else if (inName.includes(word)) total += 10;
      else if (inDoc.includes(word)) total += 2;
      else return -Infinity;
    }
    return total - name.length / 100;
  };
  return std.symbols
    .map((symbol) => ({ symbol, score: score(symbol) }))
    .filter((found) => found.score > -Infinity)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((found) => found.symbol);
}

/** The std files whose names a file sees when it imports `module`: that one, and those it passes on. */
export function visibleFrom(module: string): Set<string> {
  const seen = new Set<string>();
  const waiting = [module];
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    waiting.push(...(isStdModule(next) ? std.passesOn[next]! : []));
  }
  return seen;
}

const byModule = Map.groupBy(std.symbols, ({ module }) => module);

/** The names one std file declares and exports. */
export function namesFrom(module: string): string[] {
  return (byModule.get(module) ?? []).map(({ name }) => name);
}

export function isStdModule(module: string): boolean {
  return Object.hasOwn(std.passesOn, module);
}
