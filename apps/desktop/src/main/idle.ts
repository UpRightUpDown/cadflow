/**
 * Notices the person going idle, with no input anywhere on the computer for a set time, and
 * coming back. It looks every few seconds, and only while a package listens or an outside program
 * reads it, so nothing runs when nobody cares.
 */
export class IdleWatch {
  readonly #options: { idleSeconds: () => number; after: number; every: number; emit: (name: 'person.idle' | 'person.active') => void };
  #timer: NodeJS.Timeout | undefined;
  #idle = false;

  constructor(options: {
    /** Seconds since the last input on this computer. */
    idleSeconds: () => number;
    /** Seconds with no input before the person counts as idle. */
    after: number;
    /** Milliseconds between looks. */
    every: number;
    emit: (name: 'person.idle' | 'person.active') => void;
  }) {
    this.#options = options;
  }

  update(listening: boolean): void {
    if (!listening) {
      clearInterval(this.#timer);
      this.#timer = undefined;
      return;
    }
    if (this.#timer) return;
    this.#timer = setInterval(() => this.#look(), this.#options.every);
    this.#timer.unref?.();
  }

  #look(): void {
    const idle = this.#options.idleSeconds() >= this.#options.after;
    if (idle === this.#idle) return;
    this.#idle = idle;
    this.#options.emit(idle ? 'person.idle' : 'person.active');
  }
}
