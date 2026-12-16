import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Commands } from './commands.ts';
import { Keymap } from './keymap.ts';

function keymapIn(text?: string) {
  const path = join(mkdtempSync(join(tmpdir(), 'cadflow-keys-')), 'keys.json');
  if (text !== undefined) writeFileSync(path, text);
  const commands = new Commands();
  commands.register({ id: 'tabs.new', title: 'New tab', keys: ['Mod+T'], run: () => {} });
  commands.register({ id: 'keys.open', title: 'Open keys', run: () => {} });
  const keymap = new Keymap(commands, path, 'win32');
  keymap.load();
  return { keymap, path };
}

describe('Keymap', () => {
  it("adds the person's binding to keys.json and shows it", () => {
    const { keymap, path } = keymapIn();
    keymap.add('ctrl+k ctrl+s', 'keys.open');
    expect(keymap.bindings.find((b) => b.command === 'keys.open')).toMatchObject({ keys: 'Ctrl+K Ctrl+S', source: 'you' });
    expect(JSON.parse(readFileSync(path, 'utf8').replace(/^\/\/.*$/gm, ''))).toEqual([{ keys: 'Ctrl+K Ctrl+S', command: 'keys.open' }]);
  });

  it("removes the person's own binding, and takes away a suggested one with a - entry", () => {
    const { keymap, path } = keymapIn('// mine\n[\n  { "keys": "Ctrl+J", "command": "keys.open" }\n]\n');
    keymap.remove('Ctrl+J', 'keys.open');
    keymap.remove('Ctrl+T', 'tabs.new');
    expect(keymap.bindings).toEqual([]);
    const text = readFileSync(path, 'utf8');
    expect(text).toContain('// mine');
    expect(text).toContain('"command": "-tabs.new"');
  });

  it('refuses keys it cannot read, an unknown command and a binding that is not there', () => {
    const { keymap } = keymapIn();
    expect(() => keymap.add('Ctrl+Nope', 'keys.open')).toThrow(expect.objectContaining({ code: 'invalid-keys' }));
    expect(() => keymap.add('Ctrl+J', 'no.such')).toThrow(expect.objectContaining({ code: 'command-not-found' }));
    expect(() => keymap.remove('Ctrl+J', 'keys.open')).toThrow(expect.objectContaining({ code: 'binding-not-found' }));
  });

  it('skips an entry that is not a binding and names its line', () => {
    const { keymap } = keymapIn('[\n  { "keys": "Ctrl+J", "command": "keys.open" },\n  { "keys": 5 }\n]');
    expect(keymap.bindings.map((b) => b.command)).toEqual(['tabs.new', 'keys.open']);
    expect(keymap.problems).toEqual([
      { file: 'keys.json', line: 3, message: 'Each entry needs "keys" and "command", such as { "keys": "Ctrl+T", "command": "tabs.new" }.' },
    ]);
  });

  it('removes the right entry after a hand edit it has not read yet', () => {
    const { keymap, path } = keymapIn('[\n  { "keys": "Ctrl+K", "command": "keys.open" }\n]');
    writeFileSync(path, '[\n  { "keys": "Ctrl+J", "command": "tabs.new" },\n  { "keys": "Ctrl+K", "command": "keys.open" }\n]');
    keymap.remove('Ctrl+K', 'keys.open');
    expect(keymap.bindings.map((b) => `${b.keys} ${b.command}`)).toEqual(['Ctrl+T tabs.new', 'Ctrl+J tabs.new']);
  });

  it('removes and adds the right entry when an entry it cannot read comes first', () => {
    const { keymap, path } = keymapIn('[\n  { "keys": "Ctrl+J" },\n  { "keys": "Ctrl+K", "command": "keys.open" }\n]');
    keymap.remove('Ctrl+K', 'keys.open');
    expect(keymap.bindings.some((b) => b.command === 'keys.open')).toBe(false);
    expect(readFileSync(path, 'utf8')).toContain('"Ctrl+J"');
    keymap.add('Ctrl+T', 'keys.open');
    expect(keymap.bindings.find((b) => b.command === 'keys.open')).toMatchObject({ keys: 'Ctrl+T', runs: true });
  });

  it('changes the keys of your binding in place, keeping whether it runs in text boxes', () => {
    const { keymap, path } = keymapIn('[\n  { "keys": "Ctrl+J", "command": "keys.open", "inText": true }\n]');
    keymap.change('keys.open', 'Ctrl+J', 'Ctrl+M', 'you');
    expect(JSON.parse(readFileSync(path, 'utf8').replace(/^\/\/.*$/gm, ''))).toEqual([{ keys: 'Ctrl+M', command: 'keys.open', inText: true }]);
  });

  it("changes cadflow's suggested keys by taking them away and adding yours, in one save", () => {
    const { keymap } = keymapIn();
    keymap.change('tabs.new', 'Ctrl+T', 'Ctrl+N', 'cadflow');
    expect(keymap.bindings.map((b) => `${b.keys} ${b.command} ${b.source}`)).toEqual(['Ctrl+N tabs.new you']);
  });

  it('changes nothing when the new keys cannot be read or the binding is not there', () => {
    const { keymap, path } = keymapIn('[\n  { "keys": "Ctrl+J", "command": "keys.open" }\n]');
    expect(() => keymap.change('keys.open', 'Ctrl+J', 'Ctrl+Nope', 'you')).toThrow(expect.objectContaining({ code: 'invalid-keys' }));
    expect(() => keymap.change('keys.open', 'Ctrl+Q', 'Ctrl+M', 'you')).toThrow(expect.objectContaining({ code: 'binding-not-found' }));
    expect(readFileSync(path, 'utf8')).toContain('"Ctrl+J"');
  });

  it("changes the row you picked when your binding and cadflow's have the same keys", () => {
    const { keymap } = keymapIn('[\n  { "keys": "Ctrl+T", "command": "tabs.new" }\n]');
    keymap.change('tabs.new', 'Ctrl+T', 'Ctrl+N', 'cadflow');
    expect(keymap.bindings.map((b) => `${b.keys} ${b.source}`).toSorted()).toEqual(['Ctrl+N you', 'Ctrl+T you']);
  });

  it('keeps the comments inside the binding it changes', () => {
    const { keymap, path } = keymapIn('[\n  { "keys": "Ctrl+J", /* mine */ "command": "keys.open", "inText": false }\n]');
    keymap.change('keys.open', 'Ctrl+J', 'Ctrl+K', 'you');
    const text = readFileSync(path, 'utf8');
    expect(text).toContain('/* mine */');
    expect(text).toContain('"inText": false');
    expect(text).toContain('"Ctrl+K"');
  });

  it('changes and removes the one of two identical bindings you picked, by its place in keys.json', () => {
    const twins = '[\n  { "keys": "Ctrl+J", "command": "keys.open" },\n  { "keys": "Ctrl+J", "command": "keys.open", "inText": true }\n]';
    const { keymap, path } = keymapIn(twins);
    expect(keymap.bindings.filter((b) => b.source === 'you').map((b) => b.entry)).toEqual([0, 1]);
    keymap.change('keys.open', 'Ctrl+J', 'Ctrl+M', 'you', { entry: 1, inText: true });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual([
      { keys: 'Ctrl+J', command: 'keys.open' },
      { keys: 'Ctrl+M', command: 'keys.open', inText: true },
    ]);
    keymap.remove('Ctrl+M', 'keys.open', 'you', { entry: 1, inText: true });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual([{ keys: 'Ctrl+J', command: 'keys.open' }]);
  });

  it('removes the last binding of a list written on one line and leaves valid JSON', () => {
    for (const text of [
      '[{"keys":"Ctrl+J","command":"keys.open"},{"keys":"Ctrl+K","command":"keys.open"}]',
      '[\n  {"keys":"Ctrl+J","command":"keys.open"},\n  {"keys":"Ctrl+K","command":"keys.open"}]',
      '[{"keys":"Ctrl+K","command":"keys.open"}]',
      '[{"keys":"Ctrl+K","command":"keys.open"},]',
    ]) {
      const { keymap, path } = keymapIn(text);
      keymap.remove('Ctrl+K', 'keys.open', 'you');
      const left = JSON.parse(readFileSync(path, 'utf8')) as { keys: string }[];
      expect(left.map((b) => b.keys)).toEqual(text.includes('Ctrl+J') ? ['Ctrl+J'] : []);
    }
  });

  it('refuses a picked binding whose place now holds a different one, even with the same keys', () => {
    const { keymap } = keymapIn('[\n  { "keys": "Ctrl+J", "command": "keys.open", "inText": true }\n]');
    expect(() => keymap.remove('Ctrl+J', 'keys.open', 'you', { entry: 0, inText: false })).toThrow(expect.objectContaining({ code: 'binding-not-found' }));
    expect(() => keymap.change('keys.open', 'Ctrl+J', 'Ctrl+M', 'you', { entry: 0, inText: false })).toThrow(expect.objectContaining({ code: 'binding-not-found' }));
  });

  it('refuses to change a binding whose place in keys.json now holds another', () => {
    const { keymap } = keymapIn('[\n  { "keys": "Ctrl+J", "command": "keys.open" }\n]');
    expect(() => keymap.change('keys.open', 'Ctrl+J', 'Ctrl+M', 'you', { entry: 3, inText: false })).toThrow(expect.objectContaining({ code: 'binding-not-found' }));
    expect(() => keymap.remove('Ctrl+K', 'keys.open', 'you', { entry: 0, inText: false })).toThrow(expect.objectContaining({ code: 'binding-not-found' }));
  });

  it("removes the row you picked when your binding and cadflow's have the same keys", () => {
    const { keymap } = keymapIn('[\n  { "keys": "Ctrl+T", "command": "tabs.new" }\n]');
    keymap.remove('Ctrl+T', 'tabs.new', 'cadflow');
    expect(keymap.bindings.map((b) => `${b.keys} ${b.source}`)).toEqual(['Ctrl+T you']);
  });

  it('leaves no warning when it takes a suggested binding away, by remove or by change', () => {
    const removed = keymapIn();
    removed.keymap.remove('Ctrl+T', 'tabs.new');
    expect(removed.keymap.problems).toEqual([]);
    const changed = keymapIn();
    changed.keymap.change('tabs.new', 'Ctrl+T', 'Ctrl+N', 'cadflow');
    expect(changed.keymap.problems).toEqual([]);
  });
});
