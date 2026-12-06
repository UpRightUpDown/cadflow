import { createWriteStream, mkdirSync, readdirSync, rmSync, type WriteStream } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import type { LogLine, logsRead } from '@cadflow/contracts/operations';

type ReadArgs = z.output<typeof logsRead.args>;
type Level = LogLine['level'];

// Lines kept in memory for logs.read. The day files keep everything.
const kept = 10_000;
const longestWait = 25_000;
const dayFile = /^cadflow-(\d{4}-\d{2}-\d{2})\.log$/;

/**
 * cadflow's log (PRD B24): one file a day in `<user folder>/logs/`, deleted after `keepDays`, and
 * the lines of this run in memory so outside control can read and follow them. Never write a
 * secret to it.
 */
export class Log {
  readonly #dir: string | null;
  readonly #now: () => Date;
  readonly #keepDays: number;
  #lines: LogLine[] = [];
  #seq = 0;
  #day = '';
  #file: WriteStream | null = null;
  #waiters = new Set<() => void>();
  #closed = false;
  #cleaning: Promise<void> = Promise.resolve();

  private constructor(dir: string | null, now: () => Date, keepDays: number) {
    this.#dir = dir;
    this.#now = now;
    this.#keepDays = keepDays;
  }

  static open(dir: string, options: { keepDays: number; now?: () => Date }): Log {
    const now = options.now ?? (() => new Date());
    try {
      mkdirSync(dir, { recursive: true });
      const log = new Log(dir, now, options.keepDays);
      log.#deleteOld();
      return log;
    } catch {
      // A folder that cannot be written must not stop cadflow: the lines stay in memory.
      return new Log(null, now, options.keepDays);
    }
  }

  write(level: Level, source: string, message: string): void {
    if (this.#closed) return;
    const time = this.#now().toISOString();
    const line: LogLine = { seq: this.#seq++, time, level, source, message };
    this.#lines.push(line);
    if (this.#lines.length > kept) this.#lines.splice(0, this.#lines.length - kept);

    const day = time.slice(0, 10);
    if (this.#dir !== null && (day !== this.#day || !this.#file)) {
      // A new day: once yesterday's file is closed (Windows cannot delete an open one), delete
      // the files older than the log keeps.
      const previous = this.#file;
      if (previous) this.#cleaning = new Promise((resolve) => previous.end(() => resolve(this.#deleteOld())));
      this.#day = day;
      this.#file = createWriteStream(join(this.#dir, `cadflow-${day}.log`), { flags: 'a' });
      this.#file.on('error', () => {});
    }
    this.#file?.write(`${time} ${level} ${source}: ${message.replaceAll('\n', '\n    ')}\n`);

    for (const wake of this.#waiters) wake();
  }

  async read(args: ReadArgs): Promise<{ lines: LogLine[]; next: number }> {
    const answer = this.#match(args);
    if (answer.lines.length > 0 || !args.wait) return answer;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#waiters.delete(check);
        resolve();
      };
      const check = () => {
        if (this.#closed || this.#match(args).lines.length > 0) done();
      };
      const timer = setTimeout(done, longestWait);
      this.#waiters.add(check);
    });
    return this.#match(args);
  }

  async close(): Promise<void> {
    this.#closed = true;
    for (const wake of this.#waiters) wake();
    const file = this.#file;
    this.#file = null;
    if (file) await new Promise<void>((resolve) => file.end(resolve));
    await this.#cleaning;
  }

  #deleteOld(): void {
    if (this.#dir === null) return;
    const oldest = new Date(this.#now().getTime() - this.#keepDays * 86_400_000).toISOString().slice(0, 10);
    try {
      for (const name of readdirSync(this.#dir)) {
        const day = dayFile.exec(name)?.[1];
        if (day !== undefined && day < oldest) rmSync(join(this.#dir, name), { force: true });
      }
    } catch {
      // Old files stay until the next try.
    }
  }

  #match({ after, grep, limit }: ReadArgs): { lines: LogLine[]; next: number } {
    const needle = grep?.toLowerCase();
    const found = this.#lines.filter(
      (line) =>
        (after === undefined || line.seq > after) &&
        (needle === undefined || `${line.source}: ${line.message}`.toLowerCase().includes(needle)),
    );
    const latest = this.#seq - 1;
    if (after === undefined) return { lines: found.slice(-limit), next: latest };
    const lines = found.slice(0, limit);
    return { lines, next: found.length > limit ? (lines.at(-1)?.seq ?? latest) : latest };
  }
}
