import type { CheckResult } from './updates.ts';

export type UpdateMode = 'automatic' | 'start' | 'manual' | 'off';

const afterStart = 30_000;
const every = 3_600_000;
const afterWaking = 15_000;
const retryAfter = 120_000;

/**
 * When cadflow looks for an update: 30 seconds after start, every hour and 15 seconds after the
 * computer wakes when automatic, once after start when set to check at start, and never by itself
 * otherwise. A check that fails is tried once more two minutes later. A change of mode applies at
 * once; the check after start happens at most once a run.
 */
export class UpdateSchedule {
  readonly #check: () => Promise<CheckResult>;
  readonly #started = Date.now();
  #mode: UpdateMode = 'off';
  #startCheckDone = false;
  #timers: NodeJS.Timeout[] = [];

  constructor(check: () => Promise<CheckResult>) {
    this.#check = check;
  }

  setMode(mode: UpdateMode): void {
    this.stop();
    this.#mode = mode;
    if (mode === 'manual' || mode === 'off') return;
    if (!this.#startCheckDone) {
      const wait = Math.max(0, this.#started + afterStart - Date.now());
      this.#timers.push(setTimeout(() => this.#run(true), wait));
    }
    if (mode === 'automatic') this.#timers.push(setInterval(() => this.#run(false), every));
  }

  /** The computer woke from sleep. */
  woke(): void {
    if (this.#mode === 'automatic') this.#timers.push(setTimeout(() => this.#run(false), afterWaking));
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
        if (result === 'failed' && retry && this.#mode !== 'manual' && this.#mode !== 'off') this.#timers.push(setTimeout(() => this.#run(false, false), retryAfter));
      },
      () => {},
    );
  }
}
