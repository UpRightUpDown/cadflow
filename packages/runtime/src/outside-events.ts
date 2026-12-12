import type { z } from 'zod';
import { heardOnDemand, type eventsRead, type HeardOnDemand, type OutsideEvent, type OutsideEventName } from '@cadflow/contracts/events';

type ReadArgs = z.output<typeof eventsRead.args>;

const kept = 1000;
const longestWait = 25_000;
// A program following events asks again soon after each answer, so tabs keep watching between.
const watchFor = 30_000;

/**
 * What happened in cadflow, kept in memory for outside control to read and follow, as the log is.
 * The model, the selection and the person going idle are watched only while a program reads them.
 */
export class OutsideEvents {
  readonly #onWatch: (names: HeardOnDemand[]) => void;
  readonly #now: () => Date;
  #events: OutsideEvent[] = [];
  #seq = 0;
  #waiters = new Set<() => void>();
  #closed = false;
  readonly #asked = new Map<HeardOnDemand, NodeJS.Timeout>();

  constructor(options: { onWatch: (names: HeardOnDemand[]) => void; now?: () => Date }) {
    this.#onWatch = options.onWatch;
    this.#now = options.now ?? (() => new Date());
  }

  add(name: OutsideEventName, data: OutsideEvent['data'], tab?: number): void {
    if (this.#closed) return;
    this.#events.push({ seq: this.#seq++, time: this.#now().toISOString(), name, ...(tab === undefined ? {} : { tab }), data });
    if (this.#events.length > kept) this.#events.splice(0, this.#events.length - kept);
    for (const wake of this.#waiters) wake();
  }

  /** The events looked for on demand that some program read lately. */
  watching(): HeardOnDemand[] {
    return heardOnDemand.filter((name) => this.#asked.has(name));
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
    // Counted again from the answer, so a program that takes a while before reading again still hears.
    this.#ask(args.names);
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
    for (const name of heardOnDemand) {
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

  #match({ after: asked, names, limit }: ReadArgs): { events: OutsideEvent[]; next: number } {
    const latest = this.#seq - 1;
    // A number past the latest comes from before cadflow started again, when the numbers began anew.
    const after = asked !== undefined && asked > latest ? -1 : asked;
    const found = this.#events.filter((event) => (after === undefined || event.seq > after) && (names === undefined || names.includes(event.name)));
    if (after === undefined) return { events: found.slice(-limit), next: latest };
    const events = found.slice(0, limit);
    return { events, next: found.length > limit ? (events.at(-1)?.seq ?? latest) : latest };
  }
}
