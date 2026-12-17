import type { z } from 'zod';
import type { PackageLogEntry, packagesLog } from '@cadflow/contracts/package-dev';

type ReadArgs = Omit<z.output<typeof packagesLog.args>, 'id'>;

// Entries kept per package, in memory: a pointer handler can run every frame, so this is a window,
// not a history. Failures also go to cadflow's log, which keeps them.
const keptPerPackage = 500;
const longestWait = 25_000;
// A value longer than this as JSON is kept as the start of its text.
const longestValue = 4000;

/**
 * Each package's log: what it handled, how long each took, what it called and what
 * failed, for developers to read through outside control.
 */
export class PackageLog {
  readonly #entries = new Map<string, PackageLogEntry[]>();
  readonly #waiters = new Set<() => void>();
  #seq = 0;

  add(entry: Omit<PackageLogEntry, 'seq' | 'time'>): PackageLogEntry {
    const kept: PackageLogEntry = { seq: this.#seq++, time: new Date().toISOString(), ...entry, ...(entry.values === undefined ? {} : { values: shortened(entry.values) }) };
    const list = this.#entries.get(entry.package) ?? [];
    list.push(kept);
    if (list.length > keptPerPackage) list.splice(0, list.length - keptPerPackage);
    this.#entries.set(entry.package, list);
    for (const wake of this.#waiters) wake();
    return kept;
  }

  /** Drops a removed package's entries, so the same id installed again starts its log afresh. */
  forget(pkg: string): void {
    this.#entries.delete(pkg);
  }

  async read(pkg: string, args: ReadArgs): Promise<{ entries: PackageLogEntry[]; next: number }> {
    const answer = this.#match(pkg, args);
    if (answer.entries.length > 0 || !args.wait) return answer;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#waiters.delete(check);
        resolve();
      };
      const check = () => {
        if (this.#match(pkg, args).entries.length > 0) done();
      };
      const timer = setTimeout(done, longestWait);
      this.#waiters.add(check);
    });
    return this.#match(pkg, args);
  }

  #match(pkg: string, { after, limit }: ReadArgs): { entries: PackageLogEntry[]; next: number } {
    const all = this.#entries.get(pkg) ?? [];
    const latest = this.#seq - 1;
    if (after === undefined) return { entries: all.slice(-limit), next: latest };
    const found = all.filter((entry) => entry.seq > after);
    const entries = found.slice(0, limit);
    return { entries, next: found.length > limit ? (entries.at(-1)?.seq ?? latest) : latest };
  }
}

function shortened(value: z.core.util.JSONType): z.core.util.JSONType {
  const text = JSON.stringify(value);
  return text.length <= longestValue ? value : `${text.slice(0, longestValue)}…`;
}

/** A place in a package's code file, in the developer's own source where its source map says. */
export interface Located {
  at: string;
  file: string;
  line: number;
}

/** An error as the package log keeps it, with its places in the developer's source. */
export function loggedError(error: { code?: string; message: string }, places: readonly Located[]): NonNullable<PackageLogEntry['error']> {
  return { ...(error.code ? { code: error.code } : {}), message: error.message, ...(places[0] ? { at: places[0].at, stack: places.map((place) => place.at) } : {}) };
}

/**
 * Whether a failure in the package log also goes in cadflow's log, with one quiet notice naming the
 * package: a command that failed, with whatever code, and a function that threw something other
 * than an error its manifest lists. A call that got an error back is the package's to handle, and
 * stays in its log.
 */
export function isFault(entry: PackageLogEntry): boolean {
  return entry.error !== undefined && (entry.kind === 'command' || (entry.kind === 'function' && entry.error.code === 'failed'));
}

/**
 * One line of cadflow's log for a failure in the package log: what failed, where, and the event or
 * function call it was handling. A command's arguments stay out: a key's preset may be among them,
 * and a program that may only read reads this log.
 */
export function failureLine(entry: PackageLogEntry): string {
  // A handler's failure is named with its event by the line that says it was skipped.
  const what = entry.kind === 'started' ? ', as it started' : entry.kind === 'event' ? '' : `, in ${entry.name}`;
  const at = entry.error?.at ? ` at ${entry.error.at}` : '';
  const values = entry.values === undefined || entry.kind === 'command' ? '' : ` It was given: ${shortLine(JSON.stringify(entry.values))}`;
  return `${(entry.error?.message ?? '').replace(/\.+$/, '')}${at}${what}.${values}`;
}

const shortLine = (text: string) => (text.length > 500 ? `${text.slice(0, 500)}…` : text);
