import type { JsonObject } from '@cadflow/contracts/page';

// The handlers packages register for events in one tab, and the chain a before-event runs through.
// The page runtime owns one; it holds no Onshape or Electron of its own.

type Filter = Record<string, unknown>;
// A handler comes from a package's world, so nothing about its shape can be trusted.
type Handler = (event: never, next: never) => unknown;

interface Listener {
  package: string;
  name: string;
  filter: Filter | null;
  handler: Handler;
  seq: number;
  /** Which run of its package's code added it: forget starts the next, as after a rebuild. */
  run: number;
}

/** What a skipped handler threw, if it threw, and the event it was handling. */
interface Failure {
  error?: unknown;
  event: object;
  /** Its own time before it was skipped, to a tenth of a millisecond. */
  ms: number;
}

/** What a before-event's chain ended with, and the package that stopped it, if one did. */
export interface Outcome {
  value: unknown;
  stoppedBy?: string;
}

/** One event a package listens for, with its filter: what a tab tells the main process. */
export interface Listening {
  name: string;
  filter: Filter | null;
}

/** Whether an event has every value a filter asks for. */
export const fits = (filter: Filter | null, event: object) =>
  filter === null || Object.entries(filter).every(([key, value]) => (event as Filter)[key] === value);

/** A plain object, from any world or realm: its prototype is an Object.prototype, or it has none. */
export const isJsonObject = (value: unknown): value is JsonObject => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === null || Object.getPrototypeOf(proto) === null;
};

/** A value as it travels between processes, as JSON, or undefined when it cannot. */
export function jsonCopy(value: unknown): unknown {
  try {
    return value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown);
  } catch {
    return undefined;
  }
}

const seconds = (ms: number) => (ms === 1000 ? '1 second' : `${ms / 1000} seconds`);
const tenths = (ms: number) => Math.max(0, Math.round(ms * 10) / 10);
const message = (error: unknown) => (typeof (error as { message?: unknown })?.message === 'string' ? (error as { message: string }).message : String(error));

/**
 * The listeners in one tab. A before-event runs through them as a chain, in the person's order of
 * packages and then the order each package registered. A handler that throws, or takes
 * longer than the limit of its own time, is skipped as if it had passed the event on unchanged, and
 * its package is named. Time spent waiting on the rest of the chain does not count.
 */
export class Listeners {
  readonly #order: () => readonly string[];
  readonly #limit: number;
  readonly #onFailure: (pkg: string, name: string, why: string, detail: Failure) => void;
  readonly #onAnswered: (pkg: string, name: string, ms: number) => void;
  readonly #onListening: (listening: Listening[]) => void;
  #list: Listener[] = [];
  #seq = 0;
  readonly #runs = new Map<string, number>();
  #names = '';
  // While the person decides on a change, a handler that waits on it is not running out its time.
  #holds = 0;
  readonly #timing = new Set<{ hold: () => void; release: () => void }>();

  constructor(options: {
    /** The packages, in the person's order. */
    order: () => readonly string[];
    /** How long a handler may take of its own time, in milliseconds. */
    limit: number;
    /** A handler that was skipped, with the error it threw, if it threw, and the event it was given. */
    onFailure: (pkg: string, name: string, why: string, detail: Failure) => void;
    /** A handler that answered in time, with its own time to a tenth of a millisecond. */
    onAnswered: (pkg: string, name: string, ms: number) => void;
    /** The events listened for, with their filters, each time that changes. */
    onListening: (listening: Listening[]) => void;
  }) {
    this.#order = options.order;
    this.#limit = options.limit;
    this.#onFailure = options.onFailure;
    this.#onAnswered = options.onAnswered;
    this.#onListening = options.onListening;
  }

  /**
   * Stops every handler's clock until the answer given is called, as while a change waits for the
   * person: a handler waiting on it would otherwise be skipped, and its change made out of turn.
   * Nothing tells which handler waits on it, so every one in the tab is held, and a handler that
   * hangs meanwhile is skipped only once the person has answered.
   */
  hold(): () => void {
    if (this.#holds++ === 0) for (const running of this.#timing) running.hold();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.#holds === 0) for (const running of this.#timing) running.release();
    };
  }

  add(pkg: string, name: string, filter: Filter | null, handler: Handler): () => void {
    const listener: Listener = { package: pkg, name, filter, handler, seq: this.#seq++, run: this.#runs.get(pkg) ?? 0 };
    this.#list.push(listener);
    this.#changed();
    return () => {
      this.#list = this.#list.filter((l) => l !== listener);
      this.#changed();
    };
  }

  /** Drops every handler of a package, as when its code stops. */
  forget(pkg: string): void {
    this.#runs.set(pkg, (this.#runs.get(pkg) ?? 0) + 1);
    this.#list = this.#list.filter((l) => l.package !== pkg);
    this.#changed();
  }

  listens(name: string): boolean {
    return this.#list.some((l) => l.name === name);
  }

  /** Tells every matching handler of an after-event, or only those of one package. */
  emit(name: string, event: object, only?: string): void {
    for (const listener of this.#matching(name, event)) {
      if (only !== undefined && listener.package !== only) continue;
      const begun = performance.now();
      try {
        const returned = (listener.handler as (event: unknown) => unknown)(structuredClone(event));
        Promise.resolve(returned).then(
          () => this.#answered(listener, name, performance.now() - begun),
          (error: unknown) => this.#fail(listener, name, `it failed: ${message(error)}`, { error, event, ms: performance.now() - begun }),
        );
      } catch (error) {
        this.#fail(listener, name, `it failed: ${message(error)}`, { error, event, ms: performance.now() - begun });
      }
    }
  }

  /**
   * Runs a before-event through its chain. The last link is `final`, the thing the event is about,
   * such as running the command. `accept` turns what a handler passed on into the event the rest of
   * the chain gets, and throws for a change it cannot take.
   */
  chain<E extends object>(
    name: string,
    event: E,
    final: (event: E) => Promise<unknown>,
    accept: (event: E, changed: unknown) => E = (_event, changed) => changed as E,
  ): Promise<Outcome> {
    const handlers = this.#matching(name, event);
    const step = (index: number, current: E): Promise<Outcome> => {
      const listener = handlers[index];
      if (!listener) return final(current).then((value) => ({ value }));
      return this.#invoke(listener, name, current, (changed) => step(index + 1, changed === undefined ? current : accept(current, changed)));
    };
    return step(0, event);
  }

  #invoke<E extends object>(listener: Listener, name: string, event: E, rest: (changed: unknown) => Promise<Outcome>): Promise<Outcome> {
    return new Promise((resolve, reject) => {
      let passed: Promise<Outcome> | null = null;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let left = this.#limit;
      let since = 0;
      let timing = false;
      let held = false;
      // The handler's own time so far: the time it waited on the rest of the chain, or on the
      // person, is not counted.
      const own = () => this.#limit - left + (timing ? performance.now() - since : 0);
      const resume = () => {
        if (settled) return;
        if (this.#holds > 0) {
          held = true;
          return;
        }
        since = performance.now();
        timing = true;
        timer = setTimeout(() => skip(`it took longer than ${seconds(this.#limit)}`, undefined, this.#limit), left);
      };
      const pause = () => {
        held = false;
        if (!timing) return;
        clearTimeout(timer);
        left -= performance.now() - since;
        timing = false;
      };
      const clock = {
        hold: () => {
          if (!timing) return;
          pause();
          held = true;
        },
        release: () => {
          if (!held) return;
          held = false;
          resume();
        },
      };
      this.#timing.add(clock);
      const finish = (then: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.#timing.delete(clock);
        then();
      };
      // Skipped: the event carries on as if the handler had passed it on unchanged.
      const skip = (why: string, error: unknown, ms = own()) =>
        finish(() => {
          this.#fail(listener, name, why, { event, ...(error === undefined ? {} : { error }), ms });
          (passed ??= rest(undefined)).then(resolve, reject);
        });
      const next = (changed?: unknown): Promise<unknown> => {
        // A handler that already stopped the event, or was skipped, cannot start the rest later.
        if (!passed && settled) return Promise.reject(new Error('This event already ended: call next before your handler answers.'));
        if (!passed) {
          if (!settled) pause();
          try {
            passed = rest(changed);
          } catch (error) {
            passed = null;
            if (!settled) resume();
            return Promise.reject(error instanceof Error ? error : new Error(message(error)));
          }
          passed.then(resume, resume);
        }
        return passed.then((outcome) => outcome.value);
      };
      resume();
      let returned: unknown;
      try {
        returned = (listener.handler as (event: unknown, next: (changed?: unknown) => Promise<unknown>) => unknown)(structuredClone(event), next);
      } catch (error) {
        return skip(`it failed: ${message(error)}`, error);
      }
      // A handler is recorded once: as answered here, or as skipped, never both, even when it
      // answers after it was skipped.
      Promise.resolve(returned).then(
        (value) => {
          const ms = own();
          finish(() => {
            this.#answered(listener, name, ms);
            if (!passed) return resolve({ value, stoppedBy: listener.package });
            // A handler that passed the event on and answered nothing keeps the answer, or the
            // failure, it got. One that answered something answers that, even after a failure.
            passed.then(
              (outcome) => resolve(value === undefined ? outcome : { ...outcome, value }),
              (failure: unknown) => (value === undefined ? reject(failure) : resolve({ value })),
            );
          });
        },
        (error: unknown) => {
          const ms = own();
          if (!passed) return skip(`it failed: ${message(error)}`, error, ms);
          // A handler that lets the rest of the chain's failure through is not itself failing.
          passed.then(
            () => skip(`it failed: ${message(error)}`, error, ms),
            (failure: unknown) =>
              failure === error
                ? finish(() => {
                    this.#answered(listener, name, ms);
                    reject(error);
                  })
                : skip(`it failed: ${message(error)}`, error, ms),
          );
        },
      );
    });
  }

  // A handler of code since stopped, as after a rebuild, fails or runs out of time unheard: its
  // package's new code is not to blame, and its places are not in the new code's source map.
  #fail(listener: Listener, name: string, why: string, detail: Failure): void {
    // Also a handler that took itself off before then: it belongs to the code that added it.
    if (listener.run === (this.#runs.get(listener.package) ?? 0)) this.#onFailure(listener.package, name, why, { ...detail, ms: tenths(detail.ms) });
  }

  #answered(listener: Listener, name: string, ms: number): void {
    if (listener.run === (this.#runs.get(listener.package) ?? 0)) this.#onAnswered(listener.package, name, tenths(ms));
  }

  #matching(name: string, event: object): Listener[] {
    const order = this.#order();
    const rank = (pkg: string) => {
      const at = order.indexOf(pkg);
      return at === -1 ? order.length : at;
    };
    return this.#list.filter((l) => l.name === name && fits(l.filter, event)).toSorted((a, b) => rank(a.package) - rank(b.package) || a.seq - b.seq);
  }

  #changed(): void {
    const unique = new Map(this.#list.map((l) => [JSON.stringify([l.name, l.filter]), { name: l.name, filter: l.filter }]));
    const keys = [...unique.keys()].toSorted();
    const key = keys.join('\n');
    if (key === this.#names) return;
    this.#names = key;
    this.#onListening(keys.map((k) => unique.get(k)!));
  }
}
