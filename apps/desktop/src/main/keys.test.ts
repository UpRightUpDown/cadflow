import { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { KeyDispatcher, resolveBindings } from '@cadflow/runtime/bindings';

const ipc = new EventEmitter();
vi.mock('electron', () => ({ ipcMain: ipc }));
const { KeyInput } = await import('./keys.ts');

let nextId = 1;
function page() {
  const contents = Object.assign(new EventEmitter(), { id: nextId++ });
  const press = (key: string, code: string, modifiers: { control?: boolean; shift?: boolean } = {}) => {
    const event = { preventDefault: vi.fn<() => void>() };
    const input = { type: 'keyDown', key, code, control: false, shift: false, alt: false, meta: false, ...modifiers };
    contents.emit('before-input-event', event, input);
    return event.preventDefault.mock.calls.length > 0;
  };
  return { contents: contents as unknown as WebContents & EventEmitter, press };
}

function keys(shell?: WebContents, available: (id: string) => boolean = () => true) {
  const dispatcher = new KeyDispatcher();
  dispatcher.set(
    resolveBindings([{ command: 'tabs.new', keys: 'Mod+T' }, { command: 'palette.close', keys: 'Escape' }], [{ keys: 'N', command: 'tabs.new' }], 'win32', () => true).bindings,
  );
  const ran: string[] = [];
  const input = new KeyInput({ dispatcher: () => dispatcher, run: (id) => ran.push(id), available, isShell: (c) => c === shell });
  return { input, ran };
}

describe('KeyInput', () => {
  it('lets every key reach a page where a package holds the keyboard, Esc among them, even when bound', () => {
    const { input, ran } = keys();
    const tab = page();
    input.attach(tab.contents);
    expect(tab.press('Escape', 'Escape')).toBe(true);
    ipc.emit('cadflow:holding', { sender: tab.contents }, true);
    expect(tab.press('Escape', 'Escape')).toBe(false);
    expect(tab.press('t', 'KeyT', { control: true })).toBe(false);
    ipc.emit('cadflow:holding', { sender: tab.contents }, false);
    expect(tab.press('Escape', 'Escape')).toBe(true);
    expect(ran).toEqual(['palette.close', 'palette.close']);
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
    ipc.emit('cadflow:editable', { sender: tab.contents }, true);
    expect(tab.press('n', 'KeyN')).toBe(false);
    ipc.emit('cadflow:editable', { sender: tab.contents }, false);
    expect(tab.press('n', 'KeyN')).toBe(true);
    expect(ran).toEqual(['tabs.new']);
  });

  it('forgets that the focus was in a text box once the page has gone to a new document', () => {
    const { input, ran } = keys();
    const tab = page();
    input.attach(tab.contents);
    ipc.emit('cadflow:editable', { sender: tab.contents }, true);
    tab.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(tab.press('n', 'KeyN')).toBe(false);
    tab.contents.emit('did-navigate', {}, 'https://example.com/next');
    expect(tab.press('n', 'KeyN')).toBe(true);
    expect(ran).toEqual(['tabs.new']);
  });

  it('runs nothing from the shell while the keys screen records, and only the shell can say so', () => {
    const shell = page();
    const tab = page();
    const { input, ran } = keys(shell.contents);
    input.attach(shell.contents);
    input.attach(tab.contents);
    ipc.emit('cadflow:recording', { sender: tab.contents }, true);
    expect(shell.press('t', 'KeyT', { control: true })).toBe(true);
    ipc.emit('cadflow:recording', { sender: shell.contents }, true);
    expect(shell.press('t', 'KeyT', { control: true })).toBe(false);
    expect(ran).toEqual(['tabs.new']);
  });
});
