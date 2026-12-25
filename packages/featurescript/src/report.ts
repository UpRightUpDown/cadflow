// What every group of checks works with: the file, what its names mean, and where findings go.
import type { Expression, Reference } from './ast.ts';
import type { Position, Span } from './scanner.ts';
import { type Local, resolve, type Scopes } from './scopes.ts';
import { stdVersion } from './std.ts';
import { type Found, stdModule, type Studio } from './studio.ts';

export interface Finding extends Position {
  rule: string;
  /** An error is refused by Onshape, or cannot do what it says. A warning is likely a mistake. */
  level: 'error' | 'warning';
  /** Where it ends: the place just after its last character. */
  endLine: number;
  endColumn: number;
  /** What is wrong and what to do about it. */
  message: string;
}

export class Report {
  readonly studio: Studio;
  readonly scopes: Scopes;
  private readonly found = new Map<string, Finding>();
  /** The file asks for a newer std than the index holds, so what the index lacks may exist. */
  readonly newer: boolean;
  /** The file asks for an older one, which may lack what the index holds. */
  readonly older: boolean;
  /** How many letters may still be compared to find the names closest to misspelled ones. */
  private comparing = 10_000_000;

  constructor(studio: Studio) {
    this.studio = studio;
    const { program } = studio.source;
    this.scopes = resolve(program.declarations);
    // Another studio's version is an id, not a number.
    const std = studio.imports.filter((node) => stdModule(node) !== undefined);
    const versions = [program.version?.number, ...std.map(({ version }) => version)].map((version) => Number.parseFloat(version ?? ''));
    this.newer = versions.some((version) => version > stdVersion);
    this.older = versions.some((version) => version < stdVersion);
  }

  add(rule: string, at: Span, message: string, level: Finding['level'] = 'error'): void {
    const { line, column } = this.studio.source.position(at.start);
    const end = this.studio.source.position(at.end);
    // Two rules may meet at one place; one rule says a thing once, and as surely as it can.
    const key = `${rule} ${at.start} ${at.end}`;
    if (level === 'warning' && this.found.get(key)?.level === 'error') return;
    this.found.set(key, { rule, level, line, column, endLine: end.line, endColumn: end.column, message });
  }

  /** For what std seems not to have. */
  notInStd(rule: string, at: Span, message: string): void {
    if (this.newer) this.add(rule, at, `${message} cadflow checked against std ${stdVersion}, and this file uses a newer one, so make sure.`, 'warning');
    else this.add(rule, at, message);
  }

  get findings(): Finding[] {
    return [...this.found.values()].toSorted((a, b) => a.line - b.line || a.column - b.column);
  }

  line(at: Span): number {
    return this.studio.source.position(at.start).line;
  }

  text({ start, end }: Span): string {
    return this.studio.source.text.slice(start, end);
  }

  local(node: Reference): Local | undefined {
    return this.scopes.meaning.get(node);
  }

  /** What a reference to a top-level name means in the studio it is written in, or nothing for a local or a name from a namespace. */
  global(node: Expression, studio = this.studio): Found[] {
    if (node.kind !== 'reference' || node.namespace !== undefined || this.scopes.meaning.has(node)) return [];
    return studio.find(node.name);
  }

  /** The name closest to a misspelled one, if one is close. */
  closest(name: string, names: Iterable<string>): string | undefined {
    const wanted = name.toLowerCase();
    let limit = Math.max(1, Math.floor(name.length / 3));
    let near: string | undefined;
    if (this.comparing <= 0) return undefined;
    for (const other of names) {
      if (other === name || Math.abs(other.length - name.length) > limit) continue;
      this.comparing -= name.length * other.length;
      if (this.comparing <= 0) return near;
      const distance = edits(wanted, other.toLowerCase(), limit);
      if (distance > limit) continue;
      near = other;
      limit = distance - 1;
    }
    return near;
  }

  didYouMean(name: string, names: Iterable<string>): string {
    const near = this.closest(name, names);
    return near === undefined ? '' : ` Did you mean ${near}?`;
  }
}

/** How many letters to change, add, drop or swap to get from one to the other. Stops counting past `limit`. */
function edits(from: string, to: string, limit: number): number {
  let before: number[] = [];
  let row = Array.from({ length: to.length + 1 }, (_, index) => index);
  for (let i = 1; i <= from.length; i++) {
    const next = [i];
    for (let j = 1; j <= to.length; j++) {
      const same = from[i - 1] === to[j - 1];
      let least = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && from[i - 1] === to[j - 2] && from[i - 2] === to[j - 1]) least = Math.min(least, before[j - 2]! + 1);
      next.push(least);
    }
    if (Math.min(...next) > limit) return limit + 1;
    before = row;
    row = next;
  }
  return row.at(-1)!;
}
