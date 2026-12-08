import { ipcMain, type WebContents } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import type { KeyDispatcher } from '@cadflow/runtime/bindings';
import { chordFromInput } from '@cadflow/runtime/keys';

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
  }) {
    this.#dispatcher = options.dispatcher;
    this.#run = options.run;
    this.#available = options.available;
    this.#isShell = options.isShell;
    ipcMain.on(channels.editable, (event, inText: unknown) => this.#inText.set(event.sender.id, inText === true));
    ipcMain.on(channels.holding, (event, holding: unknown) => this.#holding.set(event.sender.id, holding === true));
    ipcMain.on(channels.recording, (event, recording: unknown) => {
      if (this.#isShell(event.sender)) this.#recording = recording === true;
    });
  }

  attach(contents: WebContents): void {
    const id = contents.id;
    contents.on('destroyed', () => {
      this.#inText.delete(id);
      this.#holding.delete(id);
    });
    // A new document starts with nothing focused, and its preload only reports changes. This
    // fires when the main frame commits to another document, not before, so a navigation that is
    // cancelled or still loading leaves the old page's state alone.
    contents.on('did-navigate', () => {
      this.#inText.set(id, false);
      this.#holding.set(id, false);
    });
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      // The keys screen is listening for keys to bind; they must not run anything.
      if (this.#recording && this.#isShell(contents)) return;
      // A package holds the keyboard: every key goes to the page, where Esc gives it back.
      if (this.#holding.get(id)) return;
      const chord = chordFromInput({ code: input.code, key: input.key, ctrl: input.control, alt: input.alt, shift: input.shift, meta: input.meta });
      if (!chord) return;
      const result = this.#dispatcher().press(chord, this.#inText.get(id) ?? false, Date.now(), this.#available);
      if (result.kind === 'pass') return;
      event.preventDefault();
      if (result.kind === 'run') this.#run(result.command);
    });
  }
}
