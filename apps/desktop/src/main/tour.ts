import { tourSteps, type Screen, type TourStep } from '@cadflow/contracts/shell';

/** What the tour looks at to tell whether a step is done: the tabs open and the screen on show. */
export interface Seen {
  tabs: number[];
  screen: Screen | null;
}

/**
 * The first-run tour. Each step is done by the person in the real interface, by mouse, key or
 * outside control alike, so the tour only watches the shell and moves on when it sees the step
 * done. It never acts for the person; Next and Back only move the tour.
 */
export class Tour {
  #step: TourStep | null = null;
  #seen: Seen = { tabs: [], screen: null };
  // The tabs open when the tabs step began, so only a tab opened since counts as opening one.
  #tabs = new Set<number>();
  readonly #onChange: () => void;

  /** `onChange` hears every move the person makes; a step seen done is drawn with the change that did it. */
  constructor(onChange: () => void) {
    this.#onChange = onChange;
  }

  get step(): TourStep | null {
    return this.#step;
  }

  start(): void {
    this.#go('welcome');
  }

  end(): void {
    this.#step = null;
    this.#onChange();
  }

  next(): void {
    if (this.#step === null) return;
    this.#go(tourSteps[tourSteps.indexOf(this.#step) + 1] ?? null);
  }

  back(): void {
    if (this.#step === null || this.#step === 'welcome') return;
    this.#go(tourSteps[tourSteps.indexOf(this.#step) - 1]!);
  }

  /** Moves on past a step the shell shows done since the last look. */
  see(seen: Seen): void {
    const before = this.#seen;
    this.#seen = seen;
    if (this.#step === 'tabs' && seen.tabs.some((id) => !this.#tabs.has(id))) this.#go('palette', false);
    // A screen counts when it opens on its own step, so a step gone back to waits for it to open again.
    if (this.#step !== null && seen.screen === this.#step && before.screen !== this.#step) this.#go(tourSteps[tourSteps.indexOf(this.#step) + 1]!, false);
  }

  #go(step: TourStep | null, tell = true): void {
    this.#step = step;
    if (step === 'tabs') this.#tabs = new Set(this.#seen.tabs);
    if (tell) this.#onChange();
  }
}
