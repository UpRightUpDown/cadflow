import type { WebContents } from 'electron';
import { z } from 'zod';
import type { KeyDispatcher } from '@cadflow/runtime/bindings';
import { chordFromInput, type KeyboardLayout } from '@cadflow/runtime/keys';

const layoutEntries = z.array(z.tuple([z.string(), z.string()]));

/**
 * Runs bindings from every page in the window: the shell's and each tab's. The main process sees
 * a key before the page does, so a bound key never reaches the page, and every other key reaches
 * it untouched.
 */
export class KeyInput {
  readonly #dispatcher: () => KeyDispatcher;
  readonly #run: (command: string) => void;
  readonly #available: (command: string) => boolean;
  readonly #isShell: (contents: WebContents) => boolean;
  readonly #readLayout: () => Promise<unknown>;
  // What each key types in the person's layout, for a chord whose Shift or Alt changed the character.
  #layout: KeyboardLayout | undefined;
  #reading = false;
  // Whether each page's focus is in a text box, as its preload last said.
  readonly #inText = new Map<number, boolean>();
  // The pages where a package holds the keyboard and pointer: their keys, Esc among them, all reach the page.
  readonly #holding = new Map<number, boolean>();
  #recording = false;

  constructor(options: {
    dispatcher: () => KeyDispatcher;
    run: (command: string) => void;
    available: (command: string) => boolean;
    isShell: (contents: WebContents) => boolean;
    /** The entries of `navigator.keyboard.getLayoutMap()`, read in one of cadflow's pages. */
    layout: () => Promise<unknown>;
  }) {
    this.#dispatcher = options.dispatcher;
    this.#run = options.run;
    this.#available = options.available;
    this.#isShell = options.isShell;
    this.#readLayout = options.layout;
  }

  // Chromium says nothing when the person switches layouts, so the layout is read again whenever a
  // key types other than it said.
  #refreshLayout(): void {
    if (this.#reading) return;
    this.#reading = true;
    this.#readLayout().then(
      (entries) => {
        this.#reading = false;
        const parsed = layoutEntries.safeParse(entries);
        if (parsed.success) this.#layout = new Map(parsed.data);
      },
      () => (this.#reading = false),
    );
  }

  // What the pages' preloads say, once the main process has checked who sent it.

  /** Whether a page's focus is in a text box now. */
  inText(page: number, on: boolean): void {
    this.#inText.set(page, on);
  }

  /** Whether a package holds a page's keyboard and pointer now. */
  holding(page: number, on: boolean): void {
    this.#holding.set(page, on);
  }

  /** Whether the keys screen is listening for keys to bind. */
  recording(on: boolean): void {
    this.#recording = on;
  }

  attach(contents: WebContents): void {
    const id = contents.id;
    contents.on('destroyed', () => {
      this.#inText.delete(id);
      this.#holding.delete(id);
    });
    // A new document starts with nothing focused, and its preload only reports changes. This
    // fires when the main frame commits to another document, not before, so a navigation that is
    // canceled or still loading leaves the old page's state alone.
    contents.on('did-navigate', () => {
      this.#inText.set(id, false);
      this.#holding.set(id, false);
    });
    contents.on('did-finish-load', () => {
      if (!this.#layout) this.#refreshLayout();
    });
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      // The keys screen is listening for keys to bind; they must not run anything.
      if (this.#recording && this.#isShell(contents)) return;
      // A package holds the keyboard: every key goes to the page, where Esc gives it back.
      if (this.#holding.get(id)) return;
      const said = this.#layout?.get(input.code);
      const changed = said !== undefined && input.key.length === 1 && !input.alt && !input.shift && said !== input.key.toLowerCase();
      if (!this.#layout || changed) this.#refreshLayout();
      const chord = chordFromInput({ code: input.code, key: input.key, ctrl: input.control, alt: input.alt, shift: input.shift, meta: input.meta }, this.#layout);
      if (!chord) return;
      const result = this.#dispatcher().press(chord, this.#inText.get(id) ?? false, Date.now(), this.#available);
      if (result.kind === 'pass') return;
      event.preventDefault();
      if (result.kind === 'run') this.#run(result.command);
    });
  }
}
