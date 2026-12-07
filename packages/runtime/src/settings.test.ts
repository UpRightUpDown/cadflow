import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Settings, type SettingDefinition } from './settings.ts';

const definitions: SettingDefinition[] = [
  { id: 'tabs.restore', title: 'Reopen tabs', description: '', group: 'Tabs', type: 'boolean', default: true },
  {
    id: 'updates.mode',
    title: 'Updates',
    description: '',
    group: 'Updates',
    type: 'choice',
    options: [
      { value: 'automatic', label: 'Automatic' },
      { value: 'off', label: 'Off' },
    ],
    default: 'automatic',
  },
];

function settingsIn(text?: string) {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-settings-'));
  const path = join(folder, 'settings.json');
  if (text !== undefined) writeFileSync(path, text);
  const settings = new Settings(definitions, path);
  settings.load();
  return { settings, path };
}

describe('Settings', () => {
  it('uses the defaults when there is no file', () => {
    const { settings } = settingsIn();
    expect(settings.get('tabs.restore')).toBe(true);
    expect(settings.problems).toEqual([]);
  });

  it('reads a file with comments and trailing commas', () => {
    const { settings } = settingsIn('{\n  // keep my tabs to myself\n  "tabs.restore": false,\n}');
    expect(settings.get('tabs.restore')).toBe(false);
    expect(settings.list().find((s) => s.id === 'tabs.restore')).toMatchObject({ value: false, default: true, changed: true });
  });

  it('ignores a bad value, uses the rest, and names the line', () => {
    const { settings } = settingsIn('{\n  "tabs.restore": false,\n  "updates.mode": "sometimes",\n  "tabs.such": 1\n}');
    expect(settings.get('tabs.restore')).toBe(false);
    expect(settings.get('updates.mode')).toBe('automatic');
    expect(settings.problems).toEqual([
      { file: 'settings.json', line: 3, message: '"sometimes" is not a value updates.mode takes. Its default is in use.' },
      { file: 'settings.json', line: 4, message: 'cadflow has no setting named tabs.such.' },
    ]);
  });

  it('reads what it can around a syntax error, and names its line', () => {
    const { settings } = settingsIn('{\n  "tabs.restore": false\n  "updates.mode": "off"\n}');
    expect(settings.get('tabs.restore')).toBe(false);
    expect(settings.get('updates.mode')).toBe('off');
    expect(settings.problems).toEqual([
      { file: 'settings.json', line: 3, message: 'On this line a comma is missing. The rest of the file is in use.' },
    ]);
  });

  it('names a setting written twice, uses the last, and changes it only once one is gone', () => {
    const { settings, path } = settingsIn('{\n  "updates.mode": "automatic",\n  "updates.mode": "off"\n}');
    expect(settings.get('updates.mode')).toBe('off');
    expect(settings.problems).toEqual([
      { file: 'settings.json', line: 3, message: 'updates.mode is set more than once. The last one that fits is in use.' },
    ]);
    expect(() => settings.set('updates.mode', 'automatic')).toThrow(expect.objectContaining({ code: 'not-saved' }));
    expect(() => settings.reset('updates.mode')).toThrow(expect.objectContaining({ code: 'not-saved' }));
    expect(readFileSync(path, 'utf8')).toContain('"updates.mode": "off"');
  });

  it('names a setting written twice without claiming which copy is in use when one does not fit', () => {
    const { settings } = settingsIn('{\n  "updates.mode": "off",\n  "updates.mode": 42\n}');
    expect(settings.get('updates.mode')).toBe('off');
    expect(settings.problems.map((p) => p.message)).toEqual([
      'updates.mode is set more than once. The last one that fits is in use.',
      '42 is not a value updates.mode takes. It is ignored.',
    ]);
  });

  it('names a setting written twice on one line, and claims a copy in use only when one fits', () => {
    expect(settingsIn('{"updates.mode":"automatic","updates.mode":"off"}').settings.problems.map((p) => p.message)).toEqual([
      'updates.mode is set more than once. The last one that fits is in use.',
    ]);
    expect(settingsIn('{\n  "updates.mode": 1,\n  "updates.mode": 2\n}').settings.problems.map((p) => p.message)).toEqual([
      '1 is not a value updates.mode takes. Its default is in use.',
      'updates.mode is set more than once.',
      '2 is not a value updates.mode takes. Its default is in use.',
    ]);
    expect(settingsIn('{\n  "nope": 1,\n  "nope": 2\n}').settings.problems.map((p) => p.message)).toEqual([
      'cadflow has no setting named nope.',
      'nope is set more than once.',
      'cadflow has no setting named nope.',
    ]);
  });

  it('counts lines ended by a lone carriage return', () => {
    const { settings } = settingsIn('{\r  "tabs.restore": 5,\r  "tabs.such": 1\r}');
    expect(settings.problems.map((p) => p.line)).toEqual([2, 3]);
  });

  it('resets a setting written with a trailing comma, keeping the comments around it', () => {
    for (const [text, left] of [
      ['{"updates.mode":"off",}', '{}'],
      ['{\n  // mine\n  "updates.mode": "off", // why\n  "tabs.restore": false\n}\n', '{\n  // mine\n  // why\n  "tabs.restore": false\n}\n'],
    ]) {
      const { settings, path } = settingsIn(text);
      settings.reset('updates.mode');
      expect(settings.get('updates.mode')).toBe('automatic');
      expect(readFileSync(path, 'utf8')).toBe(left);
    }
  });

  it('saves a change and keeps the comments, and a reset takes the line away', () => {
    const { settings, path } = settingsIn('{\n  // mine\n  "updates.mode": "automatic"\n}\n');
    settings.set('updates.mode', 'off');
    expect(readFileSync(path, 'utf8')).toBe('{\n  // mine\n  "updates.mode": "off"\n}\n');
    expect(settings.get('updates.mode')).toBe('off');
    settings.reset('updates.mode');
    expect(settings.get('updates.mode')).toBe('automatic');
    expect(readFileSync(path, 'utf8')).not.toContain('updates.mode');
  });

  it('refuses a value that does not fit, and an unknown setting', () => {
    const { settings } = settingsIn();
    expect(() => settings.set('updates.mode', 'sometimes')).toThrow(expect.objectContaining({ code: 'invalid-value' }));
    expect(() => settings.set('tabs.restore', 'yes')).toThrow(expect.objectContaining({ code: 'invalid-value' }));
    expect(() => settings.set('no.such', true)).toThrow(expect.objectContaining({ code: 'setting-not-found' }));
  });

  it('tells listeners which settings a hand edit changed', () => {
    const { settings, path } = settingsIn('{}');
    const heard: string[][] = [];
    settings.onChange((ids) => heard.push(ids));
    writeFileSync(path, '{ "tabs.restore": false }');
    settings.load();
    settings.load();
    expect(heard).toEqual([['tabs.restore']]);
  });

  it("takes a package's settings while it is installed: the file's values apply, and they go with it", () => {
    const { settings } = settingsIn('{ "acme.views.view": "top" }');
    const heard: string[][] = [];
    settings.onChange((ids) => heard.push(ids));
    const remove = settings.define([
      { id: 'acme.views.view', title: 'View', description: '', group: 'Acme views', package: 'acme.views', type: 'choice', options: [{ value: 'top', label: 'Top' }, { value: 'front', label: 'Front' }], default: 'front' },
    ]);
    expect(settings.get('acme.views.view')).toBe('top');
    expect(settings.problems).toEqual([]);
    expect(settings.list().find((s) => s.id === 'acme.views.view')).toMatchObject({ package: 'acme.views', group: 'Acme views', changed: true });
    expect(heard).toEqual([['acme.views.view']]);
    remove();
    expect(settings.list().map((s) => s.id)).not.toContain('acme.views.view');
    expect(() => settings.get('acme.views.view')).toThrow(expect.objectContaining({ code: 'setting-not-found' }));
  });

  it('refuses a second definition of a setting that exists', () => {
    const { settings } = settingsIn();
    expect(() => settings.define([{ id: 'tabs.restore', title: 'Mine', description: '', group: 'X', type: 'boolean', default: false }])).toThrow('already');
  });

  it('keeps quiet about a value for a package that is not installed, and names one an installed package does not have', () => {
    const { settings } = settingsIn(`{
  "acme.notes.view": "top",
  "tabs.such": 1,
  "acme.views.veiw": 1
}`);
    expect(settings.problems.map((p) => p.message)).toEqual(['cadflow has no setting named tabs.such.']);
    settings.define([{ id: 'acme.views.view', title: 'View', description: '', group: 'Acme views', package: 'acme.views', type: 'boolean', default: true }]);
    expect(settings.problems.map((p) => p.message)).toEqual(['cadflow has no setting named tabs.such.', 'cadflow has no setting named acme.views.veiw.']);
  });

  const renamed: SettingDefinition = {
    id: 'acme.notes.view',
    was: 'acme.notes.side',
    title: 'View',
    description: '',
    group: 'Acme notes',
    package: 'acme.notes',
    type: 'choice',
    options: [
      { value: 'top', label: 'Top' },
      { value: 'front', label: 'Front' },
    ],
    default: 'front',
  };

  it("moves the person's value from a setting's old id to its new one, when it fits (PRD D7)", () => {
    const { settings, path } = settingsIn(`{
  // mine
  "acme.notes.side": "top",
  "tabs.restore": false
}`);
    settings.define([renamed]);
    expect(settings.get('acme.notes.view')).toBe('top');
    expect(JSON.parse(readFileSync(path, 'utf8').replace('// mine', ''))).toEqual({ 'tabs.restore': false, 'acme.notes.view': 'top' });
    expect(readFileSync(path, 'utf8')).toContain('// mine');
  });

  it("leaves a value that does not fit the renamed setting, and one the new id already has", () => {
    const misfit = settingsIn('{ "acme.notes.side": "left" }');
    misfit.settings.define([renamed]);
    expect(misfit.settings.get('acme.notes.view')).toBe('front');
    expect(readFileSync(misfit.path, 'utf8')).toContain('"acme.notes.side": "left"');
    const both = settingsIn('{ "acme.notes.side": "top", "acme.notes.view": "front" }');
    both.settings.define([renamed]);
    expect(both.settings.get('acme.notes.view')).toBe('front');
    expect(readFileSync(both.path, 'utf8')).toContain('"acme.notes.side": "top"');
  });

  it("forgets every value of the settings it is given, and only those (PRD D9)", () => {
    const { settings, path } = settingsIn(`{
  // mine
  "acme.notes.view": "top",
  "acme.notesy.view": 1,
  "tabs.restore": false,
  "acme.notes.view": "front",
  "acme.notes.old": 2
}`);
    settings.forget(['acme.notes.view', 'acme.notes.old']);
    expect(JSON.parse(readFileSync(path, 'utf8').replace('// mine', ''))).toEqual({ 'acme.notesy.view': 1, 'tabs.restore': false });
    expect(settings.get('tabs.restore')).toBe(false);
  });
});
