import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acmeManifest, manifest } from '@cadflow/contracts/package';
import { Settings, type SettingDefinition } from './settings.ts';
import { memorySecrets } from './secrets-fake.ts';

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

  it("moves the person's value from a setting's old id to its new one, when it fits", () => {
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

  it("forgets every value of the settings it is given, and only those", () => {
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
  describe('the types a package can declare', () => {
    const common = { description: '', group: 'Acme', package: 'acme' };
    const kinds: SettingDefinition[] = [
      { ...common, id: 'acme.clearance', title: 'Clearance', type: 'number', default: 0.2, min: 0, max: 5 },
      { ...common, id: 'acme.standards', title: 'Standards', type: 'choices', options: [{ value: 'iso', label: 'ISO' }, { value: 'din', label: 'DIN' }], default: ['iso'] },
      { ...common, id: 'acme.insert', title: 'Insert', type: 'key', default: '' },
      { ...common, id: 'acme.highlight', title: 'Highlight', type: 'colour', default: '#e0792f' },
      { ...common, id: 'acme.prefixes', title: 'Prefixes', type: 'list', default: ['BP-'] },
    ];
    const defined = () => {
      const { settings } = settingsIn();
      settings.define(kinds);
      return settings;
    };

    it('takes a value of each type that fits and saves it', () => {
      const settings = defined();
      for (const [id, value] of [
        ['acme.clearance', 1.5],
        ['acme.standards', ['iso', 'din']],
        ['acme.insert', 'Alt+Shift+I'],
        ['acme.highlight', '#00ff88'],
        ['acme.prefixes', ['BP-', 'VND_']],
      ] as const) {
        settings.set(id, value as never);
        expect(settings.get(id)).toEqual(value);
      }
    });

    it('refuses a value that does not fit', () => {
      const settings = defined();
      for (const [id, value] of [
        ['acme.clearance', 6],
        ['acme.clearance', '1'],
        ['acme.standards', ['ansi']],
        ['acme.standards', ['iso', 'iso']],
        ['acme.insert', 'Hyper+Q'],
        ['acme.highlight', 'orange'],
        ['acme.prefixes', ['']],
        ['acme.prefixes', 'BP-'],
      ] as const) {
        expect(() => settings.set(id, value as never), `${id} ${JSON.stringify(value)}`).toThrow(/is not a value/);
      }
    });

    it("takes as the person's value just what a manifest takes as a default", () => {
      const options = [{ value: 'iso', label: 'ISO' }, { value: 'din', label: 'DIN' }];
      const cases: [object, unknown][] = [
        [{ type: 'boolean' }, true],
        [{ type: 'boolean' }, 'yes'],
        [{ type: 'choice', options }, 'iso'],
        [{ type: 'choice', options }, 'ansi'],
        [{ type: 'choices', options }, ['din', 'iso']],
        [{ type: 'choices', options }, ['iso', 'iso']],
        [{ type: 'choices', options }, ['ansi']],
        [{ type: 'number', min: 0, max: 5 }, 5],
        [{ type: 'number', min: 0, max: 5 }, 5.01],
        [{ type: 'number' }, Infinity],
        [{ type: 'number' }, Number.NaN],
        [{ type: 'text' }, 'x'.repeat(2000)],
        [{ type: 'text' }, 'x'.repeat(2001)],
        [{ type: 'key' }, ''],
        [{ type: 'key' }, 'Alt+Shift+I'],
        [{ type: 'colour' }, '#e0792f'],
        [{ type: 'colour' }, '#E0792F'],
        [{ type: 'list' }, Array.from({ length: 200 }, () => 'x'.repeat(500))],
        [{ type: 'list' }, Array.from({ length: 201 }, () => 'x')],
        [{ type: 'list' }, ['x'.repeat(501)]],
        [{ type: 'list' }, ['']],
      ];
      const fine: Record<string, unknown> = { boolean: false, choice: 'iso', choices: [], number: 0, text: '', key: '', colour: '#000000', list: [] };
      for (const [shape, value] of cases) {
        const declared = { id: 'acme.s', title: 'S', ...shape };
        const asDefault = manifest.safeParse({ ...acmeManifest, settings: [{ ...declared, default: value }] }).success;
        const { settings } = settingsIn();
        const setting = manifest.parse({ ...acmeManifest, settings: [{ ...declared, default: fine[(shape as { type: string }).type] }] }).settings[0]!;
        settings.define([{ ...setting, group: 'Acme', package: 'acme' }]);
        let asValue = true;
        try {
          settings.set('acme.s', value as never);
        } catch {
          asValue = false;
        }
        expect(asValue, `${JSON.stringify(shape)} ${JSON.stringify(value)?.slice(0, 40)}`).toBe(asDefault);
      }
    });

    it('answers keys as the Keys screen writes them, and several choices in the order of the options', () => {
      const settings = defined();
      settings.set('acme.insert', '  alt+shift+i ');
      expect(settings.get('acme.insert')).toBe(process.platform === 'darwin' ? 'Option+Shift+I' : 'Alt+Shift+I');
      settings.set('acme.standards', ['din', 'iso']);
      expect(settings.get('acme.standards')).toEqual(['iso', 'din']);
      settings.set('acme.standards', ['iso']);
      expect(settings.list().find((s) => s.id === 'acme.standards')?.changed).toBe(false);
    });

    it('writes the keys a setting waits on as it writes the keys themselves', () => {
      const { settings } = settingsIn();
      const when = { setting: 'acme.insert', is: 'mod+k' };
      settings.define([...kinds, { ...common, id: 'acme.panel', title: 'Panel', type: 'text', default: '', when }, { ...common, id: 'acme.panelkey', title: 'Panel key', type: 'secret', when }]);
      settings.set('acme.insert', 'Mod+K');
      expect(settings.list().find((s) => s.id === 'acme.panel')?.when?.is).toBe(settings.get('acme.insert'));
      expect(settings.list().find((s) => s.id === 'acme.panelkey')?.when?.is).toBe(settings.get('acme.insert'));
    });

    it('takes keys three presses long, however long their text', () => {
      const settings = defined();
      settings.set('acme.insert', 'Ctrl+Alt+Shift+PageDown Ctrl+Alt+Shift+PageDown Ctrl+Alt+Shift+PageDown');
      expect(String(settings.get('acme.insert')).split(' ')).toHaveLength(3);
      settings.set('acme.insert', Array.from({ length: 3 }, () => 'control+option+shift+command+backspace').join(' '));
      expect(String(settings.get('acme.insert')).split(' ')).toHaveLength(3);
    });

    it('refuses a package whose default does not fit its own setting', () => {
      const { settings } = settingsIn();
      expect(() => settings.define([{ ...common, id: 'acme.k', title: 'K', type: 'key', default: 'Hyper+Q' }])).toThrow(/acme\.k/);
      expect(() => settings.get('acme.k')).toThrow(/no setting named acme\.k/);
    });

    it('sees a list that holds what the default holds as unchanged, and tells listeners only of a real change', () => {
      const settings = defined();
      const heard: string[][] = [];
      settings.onChange((ids) => heard.push(ids));
      settings.set('acme.prefixes', ['BP-']);
      expect(settings.list().find((s) => s.id === 'acme.prefixes')?.changed).toBe(false);
      expect(heard).toEqual([]);
      settings.set('acme.prefixes', ['BP-', 'X']);
      expect(heard).toEqual([['acme.prefixes']]);
      expect(settings.list().find((s) => s.id === 'acme.prefixes')?.changed).toBe(true);
    });
  });

  describe('secrets', () => {
    const store = memorySecrets;
    const secret: SettingDefinition = { id: 'acme.key', title: 'API key', description: '', group: 'Acme', package: 'acme', type: 'secret' };
    function withSecret(text?: string, secrets = store()) {
      const folder = mkdtempSync(join(tmpdir(), 'cadflow-settings-'));
      const path = join(folder, 'settings.json');
      if (text !== undefined) writeFileSync(path, text);
      const settings = new Settings([...definitions, secret], path, secrets);
      settings.load();
      return { settings, path, secrets };
    }

    it('seals a token kept as plain text under its old id, and takes it out of settings.json', () => {
      const { settings, path } = withSecret('{ "acme.oldkey": "sk-plain" }');
      settings.define([{ ...secret, id: 'acme.token', was: 'acme.oldkey' }]);
      expect(settings.secret('acme.token')).toBe('sk-plain');
      expect(readFileSync(path, 'utf8')).not.toContain('sk-plain');
      expect(settings.problems).toEqual([]);
    });

    it('seals the newer token when settings.json changes while it is sealed', () => {
      const secrets = store();
      const { write } = secrets;
      let saved = false;
      const { settings, path } = withSecret('{ "acme.oldkey": "sk-A" }', secrets);
      // As an editor saving in between: the file changes after the first token is sealed.
      secrets.write = (id, value, owner) => {
        write(id, value, owner);
        if (!saved) writeFileSync(path, '{ "acme.oldkey": "sk-B" }');
        saved = true;
      };
      settings.define([{ ...secret, id: 'acme.token', was: 'acme.oldkey' }]);
      expect(settings.secret('acme.token')).toBe('sk-B');
      expect(readFileSync(path, 'utf8')).not.toContain('sk-');
    });

    it('moves a renamed secret whole, even where the store cannot take one out', () => {
      const { settings, secrets } = withSecret();
      settings.set('acme.key', 'sk-old');
      const { write } = secrets;
      secrets.write = (id, value, owner) => {
        if (value === null) throw new Error('Cannot remove.');
        write(id, value, owner);
      };
      settings.define([{ ...secret, id: 'acme.token', was: 'acme.key' }]);
      expect(settings.secret('acme.token')).toBe('sk-old');
      expect(secrets.has('acme.key')).toBe(false);
    });

    it('names a token left as plain text under its old id when settings.json cannot be saved after sealing it', () => {
      const secrets = store();
      let saves = 0;
      const { settings, path } = withSecret('{ "acme.oldkey": "sk-plain" }', {
        ...secrets,
        // An editor saving the file each time the token is sealed, so cadflow's save never lands.
        write(id, value, owner) {
          secrets.write(id, value, owner);
          writeFileSync(path, `{ "acme.oldkey": "sk-plain", "elsewhere.n": ${++saves} }`);
        },
      });
      settings.define([{ ...secret, id: 'acme.token', was: 'acme.oldkey' }]);
      expect(settings.secret('acme.token')).toBe('sk-plain');
      expect(readFileSync(path, 'utf8')).toContain('sk-plain');
      expect(settings.problems.map((p) => p.message)).toContainEqual(expect.stringMatching(/^acme\.oldkey is the old name of the secret acme\.token\b.*take it out of this file/));
    });

    it("reads a secret only for the package it was given to, after a restart too", () => {
      // What a removal whose clear failed leaves behind: acme.x's token, still in the store.
      const secrets = store();
      secrets.write('acme.x.token', 'sk-x', 'acme.x');
      const other = withSecret(undefined, secrets).settings;
      other.define([{ ...secret, id: 'acme.x.token', package: 'acme' }]);
      expect(other.secret('acme.x.token')).toBeNull();
      expect(other.list().find((s) => s.id === 'acme.x.token')).toMatchObject({ changed: false });
      const owner = withSecret(undefined, secrets).settings;
      owner.define([{ ...secret, id: 'acme.x.token', package: 'acme.x' }]);
      expect(owner.secret('acme.x.token')).toBe('sk-x');
    });

    it('moves a renamed secret to its new id in the key store, once, and never into settings.json', () => {
      const { settings, path, secrets } = withSecret();
      settings.set('acme.key', 'sk-old');
      settings.define([{ ...secret, id: 'acme.token', was: 'acme.key' }]);
      expect(settings.secret('acme.token')).toBe('sk-old');
      expect(secrets.has('acme.key')).toBe(false);
      expect(existsSync(path) ? readFileSync(path, 'utf8') : '').not.toContain('sk-old');
    });

    it('keeps a secret in the key store, never in settings.json, and shows only that one is set', () => {
      const { settings, path, secrets } = withSecret();
      const heard: string[][] = [];
      settings.onChange((ids) => heard.push(ids));
      const info = settings.set('acme.key', 'sk-123');
      expect(secrets.kept.get('acme.key')).toEqual({ value: 'sk-123', owner: 'acme' });
      expect(existsSync(path) ? readFileSync(path, 'utf8') : '').not.toContain('sk-123');
      expect(info).toMatchObject({ type: 'secret', value: '', changed: true });
      expect(settings.get('acme.key')).toBe('');
      expect(settings.secret('acme.key')).toBe('sk-123');
      expect(heard).toEqual([['acme.key']]);
    });

    it('clears a secret with an empty value or a reset', () => {
      const { settings, secrets } = withSecret();
      settings.set('acme.key', 'sk-123');
      expect(settings.set('acme.key', '').changed).toBe(false);
      settings.set('acme.key', 'sk-456');
      expect(settings.reset('acme.key').changed).toBe(false);
      expect(secrets.kept.size).toBe(0);
      expect(settings.secret('acme.key')).toBeNull();
    });

    it("forgets every secret kept for a package, and none of a package whose id starts with its", () => {
      const { settings, secrets } = withSecret();
      settings.define([{ ...secret, id: 'acme.notes.key', package: 'acme.notes' }]);
      settings.set('acme.key', 'sk-123');
      settings.set('acme.notes.key', 'sk-notes');
      settings.forgetSecretsOf('acme');
      expect([...secrets.kept.keys()]).toEqual(['acme.notes.key']);
    });

    it("never moves another package's secret to a renamed one", () => {
      const { settings, secrets } = withSecret();
      settings.define([{ ...secret, id: 'acme.parts.token', package: 'acme.parts' }]);
      settings.set('acme.parts.token', 'sk-parts');
      settings.define([{ ...secret, id: 'acme.x', was: 'acme.parts.token' }]);
      expect(settings.secret('acme.x')).toBeNull();
      expect(secrets.kept.get('acme.parts.token')?.value).toBe('sk-parts');
    });

    it('ignores a secret written in settings.json, and says where it belongs', () => {
      const { settings } = withSecret('{ "acme.key": "sk-123" }');
      expect(settings.secret('acme.key')).toBeNull();
      expect(settings.problems).toEqual([{ file: 'settings.json', line: 1, message: expect.stringContaining('Settings screen') }]);
    });

    it('says when the system cannot keep a secret, and keeps nothing', () => {
      const { settings, path } = withSecret(undefined, store(false));
      expect(() => settings.set('acme.key', 'sk-123')).toThrow(expect.objectContaining({ code: 'not-saved' }));
      expect(existsSync(path) ? readFileSync(path, 'utf8') : '').not.toContain('sk-123');
    });

    it('reads only secrets as secrets', () => {
      const { settings } = withSecret();
      expect(() => settings.secret('tabs.restore')).toThrow(expect.objectContaining({ code: 'setting-not-found' }));
    });
  });
});
