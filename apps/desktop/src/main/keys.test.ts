import { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { KeyDispatcher, resolveBindings } from '@cadflow/runtime/bindings';
import { KeyInput } from './keys.ts';

let nextId = 1;
function page() {
  const contents = Object.assign(new EventEmitter(), { id: nextId++ });
  const press = (key: string, code: string, modifiers: { control?: boolean; shift?: boolean; alt?: boolean } = {}) => {
    const event = { preventDefault: vi.fn<() => void>() };
    const input = { type: 'keyDown', key, code, control: false, shift: false, alt: false, meta: false, ...modifiers };
    contents.emit('before-input-event', event, input);
    return event.preventDefault.mock.calls.length > 0;
  };
  return { contents: contents as unknown as WebContents & EventEmitter, press };
}

function keys(
  shell?: WebContents,
  available: (id: string) => boolean = () => true,
  layout: () => Promise<unknown> = () => Promise.resolve({}),
  layoutChanged: () => void = () => {},
) {
  const dispatcher = new KeyDispatcher();
  dispatcher.set(
    resolveBindings(
      [
        { command: 'tabs.new', keys: 'Mod+T' },
        { command: 'tabs.close', keys: 'Mod+W' },
        { command: 'tabs.reopen', keys: 'Alt+Z' },
        { command: 'palette.close', keys: 'Escape' },
      ],
      [
        { keys: 'N', command: 'tabs.new' },
        { keys: 'Ctrl+J', command: 'acme.find', args: { under: '0.5 mm' } },
      ],
      'win32',
      () => true,
      new Map(),
      (id) => id.startsWith('acme.'),
    ).bindings,
  );
  const ran: string[] = [];
  const given: unknown[] = [];
  const input = new KeyInput({
    dispatcher: () => dispatcher,
    run: (id, args) => (ran.push(id), given.push(args)),
    available,
    isShell: (c) => c === shell,
    layout,
    layoutChanged,
  });
  return { input, ran, given };
}

describe('KeyInput', () => {
  it("runs a preset's command with its arguments, and a plain binding's with none", () => {
    const { input, ran, given } = keys();
    const tab = page();
    input.attach(tab.contents);
    expect(tab.press('j', 'KeyJ', { control: true })).toBe(true);
    expect(tab.press('t', 'KeyT', { control: true })).toBe(true);
    expect(ran).toEqual(['acme.find', 'tabs.new']);
    expect(given).toEqual([{ under: '0.5 mm' }, undefined]);
  });

  it('lets every key reach a page where a package holds the keyboard, Esc among them, even when bound', () => {
    const { input, ran } = keys();
    const tab = page();
    input.attach(tab.contents);
    expect(tab.press('Escape', 'Escape')).toBe(true);
    input.holding(tab.contents.id, true);
    expect(tab.press('Escape', 'Escape')).toBe(false);
    expect(tab.press('t', 'KeyT', { control: true })).toBe(false);
    input.holding(tab.contents.id, false);
    expect(tab.press('Escape', 'Escape')).toBe(true);
    expect(ran).toEqual(['palette.close', 'palette.close']);
  });

  it('runs the keys bound to closing a tab and reopening one even where a package holds the keyboard', () => {
    const { input, ran } = keys();
    const tab = page();
    input.attach(tab.contents);
    input.holding(tab.contents.id, true);
    expect(tab.press('w', 'KeyW', { control: true })).toBe(true);
    // Reopening is bound to Alt+Z here, not cadflow's own Mod+Shift+T: the binding is what counts.
    expect(tab.press('z', 'KeyZ', { alt: true })).toBe(true);
    expect(tab.press('t', 'KeyT', { shift: true, control: true })).toBe(false);
    expect(ran).toEqual(['tabs.close', 'tabs.reopen']);
  });

  // Ctrl+W is cadflow's suggestion for Close tab, Ctrl+Q here for Quit, and G H a sequence of the person's.
  function held(own: { command: string; keys: string }[], fromPackage: { command: string; keys: string; package: string }[] = []) {
    const dispatcher = new KeyDispatcher();
    const suggested = [{ command: 'tabs.close', keys: 'Mod+W' }, { command: 'app.quit', keys: 'Mod+Q' }, ...fromPackage];
    dispatcher.set(
      resolveBindings(
        suggested,
        own.map((b, line) => ({ ...b, line })),
        'win32',
        () => true,
      ).bindings,
    );
    const ran: string[] = [];
    const input = new KeyInput({
      dispatcher: () => dispatcher,
      run: (id) => ran.push(id),
      available: () => true,
      isShell: () => false,
      layout: () => Promise.resolve({}),
      layoutChanged: () => {},
    });
    const tab = page();
    input.attach(tab.contents);
    return { input, ran, tab };
  }

  it("follows the person's own keys while a package holds the keyboard, and a package's suggestion cannot take the way back's", () => {
    const { input, ran, tab } = held(
      [
        { command: 'page.reload', keys: 'Ctrl+W' },
        { command: 'page.reload', keys: 'G H' },
      ],
      [{ command: 'acme.grab', keys: 'Mod+Q', package: 'acme' }],
    );
    expect(tab.press('g', 'KeyG')).toBe(true);
    input.holding(tab.contents.id, true);
    // The person gave Ctrl+W to reloading, so it reaches the page, as does G, whose H would reload.
    expect(tab.press('w', 'KeyW', { control: true })).toBe(false);
    expect(tab.press('g', 'KeyG')).toBe(false);
    expect(tab.press('h', 'KeyH')).toBe(false);
    // Acme suggests Ctrl+Q too, and while it holds the keyboard, Quit still has it.
    expect(tab.press('q', 'KeyQ', { control: true })).toBe(true);
    expect(ran).toEqual(['app.quit']);
  });

  it("runs a bound key from a tab's page and keeps it from the page", () => {
    const { input, ran } = keys();
    const tab = page();
    input.attach(tab.contents);
    expect(tab.press('t', 'KeyT', { control: true })).toBe(true);
    expect(ran).toEqual(['tabs.new']);
  });

  it("lets a bound key reach the page where its command cannot run, as a package's outside its place", () => {
    const { input, ran } = keys(undefined, () => false);
    const tab = page();
    input.attach(tab.contents);
    expect(tab.press('t', 'KeyT', { control: true })).toBe(false);
    expect(ran).toEqual([]);
  });

  it('lets an unbound key reach the page', () => {
    const { input, ran } = keys();
    const tab = page();
    input.attach(tab.contents);
    expect(tab.press('b', 'KeyB', { control: true })).toBe(false);
    expect(ran).toEqual([]);
  });

  it('lets a key that types text type it while the page says its focus is in a text box', () => {
    const { input, ran } = keys();
    const tab = page();
    input.attach(tab.contents);
    input.inText(tab.contents.id, true);
    expect(tab.press('n', 'KeyN')).toBe(false);
    input.inText(tab.contents.id, false);
    expect(tab.press('n', 'KeyN')).toBe(true);
    expect(ran).toEqual(['tabs.new']);
  });

  it('forgets that the focus was in a text box once the page has gone to a new document', () => {
    const { input, ran } = keys();
    const tab = page();
    input.attach(tab.contents);
    input.inText(tab.contents.id, true);
    tab.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(tab.press('n', 'KeyN')).toBe(false);
    tab.contents.emit('did-navigate', {}, 'https://example.com/next');
    expect(tab.press('n', 'KeyN')).toBe(true);
    expect(ran).toEqual(['tabs.new']);
  });

  it('runs a binding on the key that types its letter in the layout, so Ctrl+Z on AZERTY reaches the page', () => {
    const { input, ran } = keys();
    const tab = page();
    input.attach(tab.contents);
    expect(tab.press('z', 'KeyW', { control: true })).toBe(false);
    expect(tab.press('w', 'KeyZ', { control: true })).toBe(true);
    expect(ran).toEqual(['tabs.close']);
  });

  it('reads the layout for a chord whose Alt changed what the key types, and again once the layout changes', async () => {
    const azerty = { KeyW: 'z', KeyZ: 'w' };
    const qwerty = { KeyW: 'w', KeyZ: 'z' };
    let layout = azerty;
    const read = vi.fn<() => Promise<unknown>>(() => Promise.resolve(layout));
    const { input, ran } = keys(undefined, () => true, read);
    const tab = page();
    input.attach(tab.contents);
    tab.contents.emit('did-finish-load');
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    // Option on macOS: the key marked Z on AZERTY types another character.
    await vi.waitFor(() => expect(tab.press('Ω', 'KeyW', { alt: true })).toBe(true));
    // The person switches to QWERTY: a key that types other than the layout said reads it again.
    layout = qwerty;
    expect(tab.press('z', 'KeyZ')).toBe(false);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(tab.press('Ω', 'KeyZ', { alt: true })).toBe(true));
    expect(tab.press('w', 'KeyW')).toBe(false);
    expect(tab.press(' ', 'Space')).toBe(false);
    expect(tab.press('1', 'Numpad1')).toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
    expect(ran).toEqual(['tabs.reopen', 'tabs.reopen']);
  });

  it("runs nothing from the shell while the keys screen records, and leaves the tabs' keys alone", () => {
    const shell = page();
    const tab = page();
    const { input, ran } = keys(shell.contents);
    input.attach(shell.contents);
    input.attach(tab.contents);
    input.recording(true);
    expect(shell.press('t', 'KeyT', { control: true })).toBe(false);
    expect(tab.press('t', 'KeyT', { control: true })).toBe(true);
    input.recording(false);
    expect(shell.press('t', 'KeyT', { control: true })).toBe(true);
    expect(ran).toEqual(['tabs.new', 'tabs.new']);
  });

  it('reads the layout as the keys screen starts recording, and tells the shell when it has changed', async () => {
    let layout: Record<string, string> = { KeyW: 'z' };
    const read = vi.fn<() => Promise<unknown>>(() => Promise.resolve(layout));
    const told = vi.fn<() => void>();
    const shell = page();
    const { input } = keys(shell.contents, () => true, read, told);
    input.attach(shell.contents);
    input.recording(true);
    await vi.waitFor(() => expect(told).toHaveBeenCalledTimes(1));
    expect(input.layout).toEqual({ KeyW: 'z' });
    // The person switches layouts while the screen records: a key it hears reads the layout again.
    layout = { KeyW: 'w' };
    shell.press('w', 'KeyW');
    await vi.waitFor(() => expect(told).toHaveBeenCalledTimes(2));
    expect(input.layout).toEqual({ KeyW: 'w' });
  });
});
