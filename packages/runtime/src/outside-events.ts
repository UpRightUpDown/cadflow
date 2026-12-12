import type { z } from 'zod';
import { watchedOutside, type eventsRead, type OutsideEvent, type OutsideEventName, type WatchedOutside } from '@cadflow/contracts/events';

type ReadArgs = z.output<typeof eventsRead.args>;

const kept = 1000;
const longestWait = 25_000;
// A program following events asks again at least every 25 seconds, so tabs keep watching between.
const watchFor = 30_000;

/**
 * What happened in cadflow, kept in memory for outside control to read and follow, as the log is.
 * The model and the selection are watched in a tab only while a program reads them.
 */
export class OutsideEvents {
  readonly #onWatch: (names: WatchedOutside[]) => void;
  readonly #now: () => Date;
  #events: OutsideEvent[] = [];
  #seq = 0;
  #waiters = new Set<() => void>();
  #closed = false;
  readonly #asked = new Map<WatchedOutside, NodeJS.Timeout>();

  constructor(options: { onWatch: (names: WatchedOutside[]) => void; now?: () => Date }) {
    this.#onWatch = options.onWatch;
    this.#now = options.now ?? (() => new Date());
  }

  add(name: OutsideEventName, data: OutsideEvent['data'], tab?: number): void {
    if (this.#closed) return;
    this.#events.push({ seq: this.#seq++, time: this.#now().toISOString(), name, ...(tab === undefined ? {} : { tab }), data });
    if (this.#events.length > kept) this.#events.splice(0, this.#events.length - kept);
    for (const wake of this.#waiters) wake();
  }

  /** The watched events some program read lately, which tabs send out. */
  watching(): WatchedOutside[] {
    return watchedOutside.filter((name) => this.#asked.has(name));
  }

  async read(args: ReadArgs): Promise<{ events: OutsideEvent[]; next: number }> {
    this.#ask(args.names);
    const answer = this.#match(args);
    if (answer.events.length > 0 || !args.wait) return answer;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#waiters.delete(check);
        resolve();
      };
      const check = () => {
        if (this.#closed || this.#match(args).events.length > 0) done();
      };
      const timer = setTimeout(done, longestWait);
      this.#waiters.add(check);
    });
    return this.#match(args);
  }

  close(): void {
    this.#closed = true;
    for (const timer of this.#asked.values()) clearTimeout(timer);
    this.#asked.clear();
    for (const wake of this.#waiters) wake();
  }

  #ask(names: readonly OutsideEventName[] | undefined): void {
    if (this.#closed) return;
    const before = this.watching().join();
    for (const name of watchedOutside) {
      if (names && !names.includes(name)) continue;
      clearTimeout(this.#asked.get(name));
      this.#asked.set(
        name,
        setTimeout(() => {
          this.#asked.delete(name);
          this.#onWatch(this.watching());
        }, watchFor),
      );
    }
    if (this.watching().join() !== before) this.#onWatch(this.watching());
  }

  #match({ after, names, limit }: ReadArgs): { events: OutsideEvent[]; next: number } {
    const found = this.#events.filter((event) => (after === undefined || event.seq > after) && (names === undefined || names.includes(event.name)));
    const latest = this.#seq - 1;
    if (after === undefined) return { events: found.slice(-limit), next: latest };
    const events = found.slice(0, limit);
    return { events, next: found.length > limit ? (events.at(-1)?.seq ?? latest) : latest };
  }
}
