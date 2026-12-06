export const updateModes = ['automatic', 'start', 'manual', 'off'] as const;
export type UpdateMode = (typeof updateModes)[number];

const afterStart = 30_000;
const every = 3_600_000;

/**
 * When cadflow looks for an update (PRD B26, B27): 30 seconds after start and every hour when
 * automatic, once after start when set to check at start, and never by itself otherwise. A change
 * of mode applies at once; the check after start happens at most once a run.
 */
export class UpdateSchedule {
  readonly #check: () => Promise<void>;
  readonly #started = Date.now();
  #startCheckDone = false;
  #timers: NodeJS.Timeout[] = [];

  constructor(check: () => Promise<void>) {
    this.#check = check;
  }

  setMode(mode: UpdateMode): void {
    this.stop();
    if (mode === 'manual' || mode === 'off') return;
    if (!this.#startCheckDone) {
      const wait = Math.max(0, this.#started + afterStart - Date.now());
      this.#timers.push(setTimeout(() => this.#run(true), wait));
    }
    if (mode === 'automatic') this.#timers.push(setInterval(() => this.#run(false), every));
  }

  stop(): void {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
  }

  #run(atStart: boolean): void {
    if (atStart) this.#startCheckDone = true;
    // A failed check is reported by the checker; the schedule carries on.
    void this.#check().catch(() => {});
  }
}
