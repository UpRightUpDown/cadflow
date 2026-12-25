// Long enough for an agent that thinks, or waits for its person, between two calls.
const idle = 15 * 60_000;

/**
 * Closes a cadflow that a program started off screen once no program has used it for a while, so it
 * does not run on unseen. Once a person opens it, it is theirs to close.
 */
export class Background {
  readonly #close: () => void;
  #timer: NodeJS.Timeout | undefined;
  #ended = false;

  constructor(close: () => void) {
    this.#close = close;
    this.use(false);
  }

  use(inUse: boolean): void {
    clearTimeout(this.#timer);
    if (!inUse && !this.#ended) this.#timer = setTimeout(this.#close, idle);
  }

  end(): void {
    this.#ended = true;
    clearTimeout(this.#timer);
  }
}
