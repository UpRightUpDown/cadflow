import type { WebContents } from 'electron';
import type { JsonObject } from '@cadflow/contracts/page';
import { keyboardLayout } from '@cadflow/contracts/shell';
import type { KeyDispatcher } from '@cadflow/runtime/bindings';
import { chordFromInput, type KeyboardLayout } from '@cadflow/runtime/keys';

// The person's way back, as in a browser: whatever keys these are bound to reach cadflow even
// while a package holds the keyboard.
const wayBack = ['tabs.close', 'tabs.reopen', 'app.quit'];

/**
 * Runs bindings from every page in the window: the shell's and each tab's. The main process sees
 * a key before the page does, so a bound key never reaches the page, and every other key reaches
 * it untouched.
 */
export class KeyInput {
  readonly #dispatcher: () => KeyDispatcher;
  readonly #run: (command: string, args?: JsonObject) => void;
  readonly #available: (command: string) => boolean;
  readonly #isShell: (contents: WebContents) => boolean;
  readonly #readLayout: () => Promise<unknown>;
  readonly #layoutChanged: () => void;
  #layout: KeyboardLayout | undefined;
  #reading = false;
  // Whether each page's focus is in a text box, as its preload last said.
  readonly #inText = new Map<number, boolean>();
  // The pages where a package holds the keyboard and pointer: their keys, Esc among them, reach the
  // page, all but the way back's.
  readonly #holding = new Map<number, boolean>();
  #recording = false;

  constructor(options: {
    dispatcher: () => KeyDispatcher;
    /** Runs a command, with its binding's preset if it has one. */
    run: (command: string, args?: JsonObject) => void;
    available: (command: string) => boolean;
    isShell: (contents: WebContents) => boolean;
    /** `navigator.keyboard.getLayoutMap()` as an object, read in one of cadflow's pages. */
    layout: () => Promise<unknown>;
    /** Called when a read finds a changed layout, so the shell's screens get it too. */
    layoutChanged: () => void;
  }) {
    this.#dispatcher = options.dispatcher;
    this.#run = options.run;
    this.#available = options.available;
    this.#isShell = options.isShell;
    this.#readLayout = options.layout;
    this.#layoutChanged = options.layoutChanged;
  }

  /**
   * What each key types in the person's layout, for a chord whose Shift or Alt changed the
   * character. The one copy in cadflow: the shell's screens name the keys they record with it too.
   */
  get layout(): KeyboardLayout | undefined {
    return this.#layout;
  }

  // Chromium says nothing when the person switches layouts, so the layout is read again whenever a
  // key types other than it said, and as a screen starts recording keys.
  #refreshLayout(): void {
    if (this.#reading) return;
    this.#reading = true;
    this.#readLayout().then(
      (entries) => {
        this.#reading = false;
        const parsed = keyboardLayout.safeParse(entries);
        // Some layouts fail the check on every press, as Turkish with Caps Lock on: an unchanged map is not sent again.
        if (!parsed.success || JSON.stringify(parsed.data) === JSON.stringify(this.#layout)) return;
        this.#layout = parsed.data;
        this.#layoutChanged();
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
    // The first key recorded may be one Shift changes, which says nothing of a layout switched since.
    if (on) this.#refreshLayout();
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
      const said = this.#layout?.[input.code];
      const changed = said !== undefined && input.key.length === 1 && !input.alt && !input.shift && said !== input.key.toLowerCase();
      if (!this.#layout || changed) this.#refreshLayout();
      // The keys screen is listening for keys to bind; they must not run anything.
      if (this.#recording && this.#isShell(contents)) return;
      const chord = chordFromInput({ code: input.code, key: input.key, ctrl: input.control, alt: input.alt, shift: input.shift, meta: input.meta }, this.#layout);
      if (!chord) return;
      // A package holds the keyboard: every other key goes to the page, where Esc gives it back.
      const holding = this.#holding.get(id) === true;
      const usable = holding ? (command: string) => wayBack.includes(command) && this.#available(command) : this.#available;
      const result = this.#dispatcher().press(chord, this.#inText.get(id) ?? false, Date.now(), usable);
      if (result.kind === 'pass') return;
      event.preventDefault();
      if (result.kind === 'run') this.#run(result.command, result.args);
    });
  }
}
