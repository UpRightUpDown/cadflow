import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ValueType } from '@cadflow/contracts/value-type';
import { Commands } from './commands.ts';
import { Keymap } from './keymap.ts';

function keymapIn(text?: string, more?: (commands: Commands) => void) {
  const path = join(mkdtempSync(join(tmpdir(), 'cadflow-keys-')), 'keys.json');
  if (text !== undefined) writeFileSync(path, text);
  const commands = new Commands();
  commands.register({ id: 'tabs.new', title: 'New tab', keys: ['Mod+T'], run: () => {} });
  commands.register({ id: 'keys.open', title: 'Open keys', run: () => {} });
  more?.(commands);
  const keymap = new Keymap(commands, path, 'win32');
  keymap.load();
  return { keymap, path, commands };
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
    keymap.change('keys.open', 'Ctrl+J', 'Ctrl+M', 'you', 1);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual([
      { keys: 'Ctrl+J', command: 'keys.open' },
      { keys: 'Ctrl+M', command: 'keys.open', inText: true },
    ]);
    keymap.remove('Ctrl+M', 'keys.open', 'you', 1);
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

  it('refuses to change a binding whose place in keys.json now holds another', () => {
    const { keymap } = keymapIn('[\n  { "keys": "Ctrl+J", "command": "keys.open" }\n]');
    expect(() => keymap.change('keys.open', 'Ctrl+J', 'Ctrl+M', 'you', 3)).toThrow(expect.objectContaining({ code: 'binding-not-found' }));
    expect(() => keymap.remove('Ctrl+K', 'keys.open', 'you', 0)).toThrow(expect.objectContaining({ code: 'binding-not-found' }));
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

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8').replace(/^\s*\/\/.*$/gm, '')) as unknown;
const withPackage = (text?: string) =>
  keymapIn(text, (commands) => commands.register({ id: 'acme.find', title: 'Find short edges', package: 'acme', keys: ['Mod+Shift+F'], run: () => {} }));

describe('Keymap presets', () => {
  it('saves a preset as a command with its arguments, which an older cadflow skips instead of running the plain command', () => {
    const { keymap, path } = withPackage();
    keymap.add('Ctrl+J', 'acme.find', false, { under: 0.5 });
    expect(read(path)).toEqual([{ keys: 'Ctrl+J', command: { id: 'acme.find', args: { under: 0.5 } } }]);
    expect(keymap.bindings.find((b) => b.source === 'you')).toMatchObject({ keys: 'Ctrl+J', command: 'acme.find', args: { under: 0.5 } });
  });

  it("refuses a preset for cadflow's own command and leaves keys.json alone", () => {
    const { keymap, path } = withPackage('[]');
    const before = readFileSync(path, 'utf8');
    expect(() => keymap.add('Ctrl+J', 'keys.open', false, { id: 'x' })).toThrow(expect.objectContaining({ code: 'cannot-take-args' }));
    expect(() => keymap.change('tabs.new', 'Ctrl+T', undefined, 'cadflow', undefined, { a: 1 })).toThrow(expect.objectContaining({ code: 'cannot-take-args' }));
    expect(() => keymap.change('acme.gone', 'Ctrl+T', 'Ctrl+K', 'you', undefined, { a: 1 })).toThrow(expect.objectContaining({ code: 'command-not-found' }));
    expect(() => keymap.change('tabs.new', 'Ctrl+T', undefined, 'cadflow', undefined, null)).toThrow(expect.objectContaining({ code: 'invalid-args' }));
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it("checks what a key will run its command with against the command's types when it is saved, naming each field", () => {
    const short = {
      type: 'object' as const,
      properties: { lengths: { type: 'array' as const, items: { type: 'number' as const } }, under: { type: 'number' as const } },
      required: ['lengths', 'under'],
    };
    const { keymap, path } = keymapIn('[]', (commands) =>
      commands.register({ id: 'acme.short', title: 'Find short edges', package: 'acme', args: short, defaults: { under: 2 }, run: () => {} }),
    );
    expect(() => keymap.add('Ctrl+J', 'acme.short')).toThrow(
      expect.objectContaining({ code: 'missing-args', fields: [{ path: 'lengths', message: 'Give a value for it' }] }),
    );
    expect(() => keymap.add('Ctrl+J', 'acme.short', false, { lengths: [1, 'x'] })).toThrow(
      expect.objectContaining({ code: 'invalid-args', fields: [expect.objectContaining({ path: 'lengths.1' })] }),
    );
    expect(() => keymap.add('Ctrl+J', 'acme.short', false, { lengths: [1], extra: 1 })).toThrow(expect.objectContaining({ code: 'invalid-args' }));
    expect(read(path)).toEqual([]);
    keymap.add('Ctrl+J', 'acme.short', false, { lengths: [1] });
    expect(() => keymap.change('acme.short', 'Ctrl+J', undefined, 'you', 0, null)).toThrow(expect.objectContaining({ code: 'missing-args' }));
    expect(() => keymap.change('acme.short', 'Ctrl+J', undefined, 'you', 0, { under: 1 })).toThrow(expect.objectContaining({ code: 'missing-args' }));
    keymap.change('acme.short', 'Ctrl+J', 'Ctrl+K', 'you', 0);
    expect(read(path)).toEqual([{ keys: 'Ctrl+K', command: { id: 'acme.short', args: { lengths: [1] } } }]);
  });

  it('changes a preset while its package is off', () => {
    const { keymap, path } = keymapIn('[\n  { "keys": "Ctrl+J", "command": { "id": "acme.find", "args": { "under": 2 } } }\n]');
    keymap.refresh(new Map([['acme.find', []]]));
    keymap.change('acme.find', 'Ctrl+J', undefined, 'you', 0, { under: 0.5 });
    expect(read(path)).toEqual([{ keys: 'Ctrl+J', command: { id: 'acme.find', args: { under: 0.5 } } }]);
  });

  it("checks a preset against the command's manifest while its package is off", () => {
    const { keymap, path } = keymapIn('[\n  { "keys": "Ctrl+J", "command": { "id": "acme.find", "args": { "under": 2 } } }\n]');
    const args: ValueType = { type: 'object', properties: { under: { type: 'number' } }, required: ['under'] };
    keymap.refresh(new Map([['acme.find', []]]), new Map([['acme.find', { title: 'Find short edges', args }]]));
    expect(() => keymap.change('acme.find', 'Ctrl+J', undefined, 'you', 0, { under: 'two' })).toThrow(expect.objectContaining({ code: 'invalid-args' }));
    expect(() => keymap.change('acme.find', 'Ctrl+J', undefined, 'you', 0, null)).toThrow(expect.objectContaining({ code: 'missing-args' }));
    expect(read(path)).toEqual([{ keys: 'Ctrl+J', command: { id: 'acme.find', args: { under: 2 } } }]);
  });

  it("checks a preset against a running package's command, not an off one's of the same id", () => {
    const under: ValueType = { type: 'object', properties: { under: { type: 'number' } }, required: ['under'] };
    const name: ValueType = { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] };
    const { keymap, path } = keymapIn(undefined, (commands) =>
      commands.register({ id: 'acme.typed.short', title: 'Find short edges', package: 'acme.typed', args: under, run: () => {} }),
    );
    keymap.refresh(new Map([['acme.typed.short', []]]), new Map([['acme.typed.short', { title: 'Name it', args: name }]]));
    expect(() => keymap.add('Ctrl+J', 'acme.typed.short', false, { name: 'x' })).toThrow(expect.objectContaining({ code: 'missing-args' }));
    keymap.add('Ctrl+J', 'acme.typed.short', false, { under: 1 });
    expect(read(path)).toEqual([{ keys: 'Ctrl+J', command: { id: 'acme.typed.short', args: { under: 1 } } }]);
  });

  it('changes a preset in place, keeping comments and the text-box choice, and takes it away with null', () => {
    const { keymap, path } = withPackage(
      '[\n  // short edges\n  { "keys": "Ctrl+J", "command": { "id": "acme.find", "args": { "under": 2 } }, "inText": true }\n]\n',
    );
    keymap.change('acme.find', 'Ctrl+J', undefined, 'you', 0, { under: 0.5 });
    expect(readFileSync(path, 'utf8')).toContain('// short edges');
    expect(read(path)).toEqual([{ keys: 'Ctrl+J', command: { id: 'acme.find', args: { under: 0.5 } }, inText: true }]);
    keymap.change('acme.find', 'Ctrl+J', 'Ctrl+K', 'you', 0);
    expect(read(path)).toEqual([{ keys: 'Ctrl+K', command: { id: 'acme.find', args: { under: 0.5 } }, inText: true }]);
    keymap.change('acme.find', 'Ctrl+K', undefined, 'you', 0, null);
    expect(read(path)).toEqual([{ keys: 'Ctrl+K', command: 'acme.find', inText: true }]);
  });

  it('gives a suggested binding a preset by taking it away and adding yours', () => {
    const { keymap, path } = withPackage();
    keymap.change('acme.find', 'Ctrl+Shift+F', undefined, 'cadflow', undefined, { under: 1 });
    expect(read(path)).toEqual([
      { keys: 'Ctrl+Shift+F', command: '-acme.find' },
      { keys: 'Ctrl+Shift+F', command: { id: 'acme.find', args: { under: 1 } } },
    ]);
  });

  it('skips a preset it cannot read and names its line', () => {
    const { keymap } = withPackage(
      '[\n  { "keys": "Ctrl+J", "command": { "id": "acme.find", "args": {} } },\n  { "keys": "Ctrl+K", "command": { "id": "acme.find", "args": 5 } },\n  { "keys": "Ctrl+L", "command": { "id": "acme.find", "args": { "a": 1 } }, "inText": "yes" }\n]',
    );
    expect(keymap.bindings.some((b) => b.source === 'you')).toBe(false);
    const presetHelp =
      'A preset is written "command": { "id": "shop.short-edges", "args": { "under": "0.5 mm" } }, with at least one argument and at most 4 KB of them.';
    expect(keymap.problems.map((p) => [p.line, p.message])).toEqual([
      [2, presetHelp],
      [3, presetHelp],
      [4, 'Each entry needs "keys" and "command", such as { "keys": "Ctrl+T", "command": "tabs.new" }.'],
    ]);
  });

  it("lists a preset's key apart from its command's own keys, so the palette and menus never show it", () => {
    const { keymap, commands } = withPackage('[\n  { "keys": "Ctrl+J", "command": { "id": "acme.find", "args": { "under": 2 } } }\n]');
    expect(commands.list(keymap.bindings).find((c) => c.id === 'acme.find')?.keys).toEqual(['Ctrl+Shift+F']);
  });
});
