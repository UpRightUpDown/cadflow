import type { CheckResult } from './updates.ts';

const afterStart = 15_000;
const every = 3_600_000;
const afterWaking = 15_000;
const retryAfter = 120_000;

/**
 * When cadflow looks for an update by itself, as T3 Code does: 15 seconds after start, every hour
 * and 15 seconds after the computer wakes. A check that fails, as one can before the network is
 * back, is tried once more two minutes later. Turning it off stops it at once; the check after
 * start happens at most once a run.
 */
export class UpdateSchedule {
  readonly #check: () => Promise<CheckResult>;
  readonly #started = Date.now();
  #on = false;
  #startCheckDone = false;
  #timers: NodeJS.Timeout[] = [];

  constructor(check: () => Promise<CheckResult>) {
    this.#check = check;
  }

  turn(on: boolean): void {
    this.stop();
    this.#on = on;
    if (!on) return;
    if (!this.#startCheckDone) {
      const wait = Math.max(0, this.#started + afterStart - Date.now());
      this.#timers.push(setTimeout(() => this.#run(true), wait));
    }
    this.#timers.push(setInterval(() => this.#run(false), every));
  }

  /** The computer woke from sleep. */
  woke(): void {
    if (this.#on) this.#timers.push(setTimeout(() => this.#run(false), afterWaking));
  }

  stop(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
  }

  #run(atStart: boolean, retry = true): void {
    if (atStart) this.#startCheckDone = true;
    // A failed check is reported by the checker; the schedule carries on.
    void this.#check().then(
      (result) => {
        if (result === 'failed' && retry && this.#on) this.#timers.push(setTimeout(() => this.#run(false, false), retryAfter));
      },
      () => {},
    );
  }
}
