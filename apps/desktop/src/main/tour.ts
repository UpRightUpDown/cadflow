import { tourSteps, type Screen, type TourStep } from '@cadflow/contracts/shell';

/** What the tour looks at to tell whether a step is done: the tabs open and the screen on show. */
export interface Seen {
  tabs: number[];
  screen: Screen | null;
}

/**
 * The first-run tour (PRD B25). Each step is done by the person in the real interface, by mouse,
 * key or outside control alike, so the tour only watches the shell and moves on when it sees the
 * step done. It never acts for the person.
 */
export class Tour {
  #step: TourStep | null = null;
  // The tabs open when the tour began, so only a tab opened since counts as opening one.
  #tabs = new Set<number>();
  readonly #onChange: () => void;

  /** `onChange` hears the tour start and end; a step seen done is drawn with the change that did it. */
  constructor(onChange: () => void) {
    this.#onChange = onChange;
  }

  get step(): TourStep | null {
    return this.#step;
  }

  start(tabs: number[]): void {
    this.#step = 'tabs';
    this.#tabs = new Set(tabs);
    this.#onChange();
  }

  end(): void {
    this.#step = null;
    this.#onChange();
  }

  /** Moves on past every step the shell shows done. */
  see(seen: Seen): void {
    while (this.#step !== null && this.#done(this.#step, seen)) this.#step = tourSteps[tourSteps.indexOf(this.#step) + 1]!;
  }

  #done(step: TourStep, { tabs, screen }: Seen): boolean {
    if (step === 'tabs') return tabs.some((id) => !this.#tabs.has(id));
    if (step === 'done') return false;
    return screen === step;
  }
}
