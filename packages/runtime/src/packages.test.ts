import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { edgeRefsType, observationType } from '@cadflow/contracts/geometry';
import type { MainToPage, PackageRequest, PageMessage, PlacedPanel } from '@cadflow/contracts/page';
import { Commands } from './commands.ts';
import { FakeHostProcess } from './host-fake.ts';
import { Keymap } from './keymap.ts';
import { onBehalfOf } from './on-behalf.ts';
import type { Asker } from './package-pages.ts';
import { Packages } from './packages.ts';
import { Settings } from './settings.ts';
import { memorySecrets } from './secrets-fake.ts';

const doc = 'https://cad.onshape.com/documents/0123456789abcdef01234567/w/0123456789abcdef01234567/e/0123456789abcdef01234567';

const views = {
  id: 'acme.views',
  name: 'Acme views',
  version: '1.0.0',
  developer: 'Acme',
  page: 'page.js',
  commands: [
    { id: 'acme.views.turn', title: 'Turn the view', places: ['partStudio', 'assembly'], keys: ['Alt+V'] },
    { id: 'acme.views.count', title: 'Count features', places: ['partStudio'] },
  ],
  settings: [
    {
      id: 'acme.views.view',
      title: 'View',
      type: 'choice',
      options: [
        { value: 'top', label: 'Top' },
        { value: 'front', label: 'Front' },
      ],
      default: 'top',
    },
  ],
};
const other = {
  id: 'acme.other',
  name: 'Acme other',
  version: '1.0.0',
  developer: 'Acme',
  page: 'page.js',
  settings: [{ id: 'acme.other.secret', title: 'Secret', type: 'text', default: 's' }],
};

function setUp(files: { packagesJson?: string; more?: Record<string, object>; ask?: Asker } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-user-'));
  for (const [name, manifest] of [['views', views], ['other', other], ...Object.entries(files.more ?? {})] as const) {
    mkdirSync(join(folder, 'packages', name), { recursive: true });
    writeFileSync(join(folder, 'packages', name, 'manifest.json'), JSON.stringify(manifest));
    writeFileSync(join(folder, 'packages', name, 'page.js'), `// ${name}`);
  }
  mkdirSync(join(folder, 'packages', 'broken'));
  writeFileSync(join(folder, 'packages', 'broken', 'manifest.json'), '{ "id": "acme.broken" }');
  if (files.packagesJson !== undefined) writeFileSync(join(folder, 'packages.json'), files.packagesJson);
  const commands = new Commands();
  const settings = new Settings([], join(folder, 'settings.json'), memorySecrets());
  settings.load();
  const keymap = new Keymap(commands, join(folder, 'keys.json'), 'win32');
  keymap.load();
  const logged: string[] = [];
  const levels: string[] = [];
  let changes = 0;
  // What packages reached of the desktop.
  // A page's tab is its id plus 100, until the page is gone.
  const desktop = { opened: [] as string[], closed: [] as number[], gone: [] as number[] };
  const packages = new Packages({
    userFolder: folder,
    commands,
    settings,
    keymap,
    log: (level, source, message) => {
      logged.push(`${source}: ${message}`);
      levels.push(level);
    },
    onChange: () => changes++,
    ...(files.ask ? { ask: files.ask } : {}),
    desktop: {
      openTab: async (url) => desktop.opened.push(url) + 10,
      openBrowser: async () => {},
      tabs: () => [...desktop.opened.map((_, index) => index + 11), 101, 102, 103].filter((tab) => !desktop.closed.includes(tab)),
      // A tab's page has another id, as in the app: tab 101 shows page 1. Tabs up to 100 have none yet.
      pageOf: (tab) => (tab > 100 ? tab - 100 : null),
      tabOf: (page) => (desktop.gone.includes(page) ? undefined : page + 100),
    },
  });
  packages.load();
  return { folder, commands, settings, keymap, packages, logged, levels, desktop, changes: () => changes };
}

function page(packages: Packages, id: number, url = doc) {
  const sent: MainToPage[] = [];
  const answering = new Map<number, (answer: MainToPage) => void>();
  let at = url;
  let going: string | null = null;
  // Each time the page was kept awake, or let go.
  const awake: boolean[] = [];
  // What the page's toolkit answers a call to one of its functions, when a test sets it.
  const toolkit: { answer?: (name: string, args: unknown) => unknown } = {};
  packages.pages.attach({
    id,
    url: () => at,
    going: () => going,
    send: (message) => {
      sent.push(message);
      if (message.type === 'answer') answering.get(message.call)?.(message);
      if (message.type === 'call' && message.function.startsWith('cadflow.') && toolkit.answer) {
        // A toolkit refusal is thrown as { code, message }.
        let answer: PageMessage;
        try {
          answer = { type: 'result', call: message.call, value: toolkit.answer(message.function, message.args) as never };
        } catch (error) {
          answer = { type: 'error', call: message.call, ...(error as { code: string; message: string }) } as PageMessage;
        }
        queueMicrotask(() => packages.pages.receive(id, answer));
      }
    },
    awake: (on) => awake.push(on),
  });
  return {
    sent,
    awake,
    toolkit,
    /** The answer to a call, once the page is sent it. */
    answer: (call: number) =>
      new Promise<MainToPage>((resolve) => {
        const found = sent.find((m) => m.type === 'answer' && m.call === call);
        if (found) resolve(found);
        else answering.set(call, resolve);
      }),
    /** The ids of the packages the page was last told to run. */
    running: () =>
      sent
        .filter((m): m is Extract<MainToPage, { type: 'packages' }> => m.type === 'packages')
        .at(-1)
        ?.packages.map((p) => p.id),
    last: <T extends MainToPage['type']>(type: T) => sent.filter((m): m is Extract<MainToPage, { type: T }> => m.type === type).at(-1),
    go: (next: string) => {
      at = next;
      packages.pages.navigated(id);
    },
    /** A load under way to another address, which has not replaced the page yet. */
    loading: (next: string | null) => {
      going = next;
    },
    load: (next: string) => {
      at = next;
      packages.pages.receive(id, { type: 'hello' });
    },
  };
}

describe('Packages', () => {
  it('lists every package off, with what it adds and can reach, and a broken one with its file and line', () => {
    const { packages } = setUp();
    const list = packages.list();
    expect(list.map((p) => [p.id, p.state])).toEqual([
      ['acme.broken', 'invalid'],
      ['acme.other', 'off'],
      ['acme.views', 'off'],
    ]);
    expect(list[2]).toMatchObject({
      name: 'Acme views',
      folder: 'packages/views',
      commands: [
        { id: 'acme.views.turn', keys: ['Alt+V'] },
        { id: 'acme.views.count', keys: [] },
      ],
    });
    expect(list[2]?.reaches.join(' ')).toContain('Onshape');
    expect(list[0]?.problem).toContain('packages/broken/manifest.json, line 1');
    expect(packages.problems[0]).toMatchObject({ file: 'packages/broken/manifest.json', line: 1, package: 'acme.broken' });
  });

  it("lists the packages that are on first, in the person's order, and moves one to another place in it", () => {
    const { folder, packages } = setUp({ packagesJson: '// Mine.\n{ "on": ["acme.views", "acme.other"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    expect(packages.list().map((p) => [p.id, p.on])).toEqual([
      ['acme.views', true],
      ['acme.other', true],
      ['acme.broken', false],
    ]);
    packages.move('acme.other', 0);
    expect(readFileSync(join(folder, 'packages.json'), 'utf8')).toContain('// Mine.');
    expect(packages.list().map((p) => p.id)).toEqual(['acme.other', 'acme.views', 'acme.broken']);
    // Every tab gets the new order at once; nothing restarts.
    expect(tab.last('packages')?.packages.map((p) => p.id)).toEqual(['acme.other', 'acme.views']);
    packages.move('acme.other', 99);
    expect(
      packages
        .list()
        .map((p) => p.id)
        .slice(0, 2),
    ).toEqual(['acme.views', 'acme.other']);
    expect(() => packages.move('acme.broken', 0)).toThrow(expect.objectContaining({ code: 'not-on' }));
    expect(() => packages.move('acme.none', 0)).toThrow(expect.objectContaining({ code: 'package-not-found' }));
  });

  it('turns a package on: saved to packages.json, with its commands, keys and settings; off takes them all away', () => {
    const { folder, commands, keymap, settings, packages } = setUp();
    packages.turnOn('acme.views');
    expect(JSON.parse(readFileSync(join(folder, 'packages.json'), 'utf8').replace(/\/\/.*\n/g, ''))).toEqual({ on: ['acme.views'] });
    expect(commands.has('acme.views.turn')).toBe(true);
    expect(keymap.bindings).toMatchObject([{ keys: 'Alt+V', command: 'acme.views.turn', package: 'acme.views' }]);
    expect(settings.list().map((s) => s.id)).toContain('acme.views.view');
    expect(packages.list().find((p) => p.id === 'acme.views')?.state).toBe('on');

    packages.turnOff('acme.views');
    expect(commands.has('acme.views.turn')).toBe(false);
    expect(keymap.bindings).toEqual([]);
    expect(settings.list().map((s) => s.id)).toContain('acme.views.view');
  });

  it("warns of a removal line that matches none of a package's suggestions, whether the package is on or off", () => {
    const { folder, keymap, packages } = setUp();
    writeFileSync(
      join(folder, 'keys.json'),
      '[\n  { "keys": "Alt+V", "command": "-acme.views.turn" },\n  { "keys": "Alt+X", "command": "-acme.views.turn" }\n]',
    );
    keymap.load();
    const warns = (line: number, keys: string, suggested: string) => [
      { file: 'keys.json', line, message: `${keys} takes nothing away: acme.views.turn is suggested on ${suggested}.` },
    ];
    expect(keymap.problems).toEqual(warns(3, 'Alt+X', 'Alt+V'));
    packages.turnOn('acme.views');
    expect(keymap.bindings).toEqual([]);
    expect(keymap.problems).toEqual(warns(3, 'Alt+X', 'Alt+V'));
    writeFileSync(join(folder, 'packages', 'views', 'manifest.json'), JSON.stringify({ ...views, commands: [{ ...views.commands[0], keys: ['Alt+X'] }] }));
    packages.load();
    expect(keymap.problems).toEqual(warns(2, 'Alt+V', 'Alt+X'));
    packages.turnOff('acme.views');
    expect(keymap.problems).toEqual(warns(2, 'Alt+V', 'Alt+X'));
  });

  it("takes a package's panel and tab keys away without a warning while the package is off", () => {
    const shown = {
      ...views,
      id: 'acme.shown',
      commands: [],
      settings: [],
      panels: [{ id: 'acme.shown.list', title: 'List', place: 'side', keys: ['Alt+L'] }],
      tabs: [{ id: 'acme.shown.board', title: 'Board', page: 'board.html', keys: ['Alt+B'] }],
    };
    const { folder, keymap, packages } = setUp({ more: { shown } });
    writeFileSync(join(folder, 'packages', 'shown', 'board.html'), '');
    packages.load();
    writeFileSync(
      join(folder, 'keys.json'),
      '[\n  { "keys": "Alt+L", "command": "-acme.shown.list.show" },\n  { "keys": "Alt+B", "command": "-acme.shown.board.show" }\n]',
    );
    keymap.load();
    expect(keymap.problems).toEqual([]);
  });

  it('refuses to turn on a package that cannot be used, or one that is not there', () => {
    const { packages } = setUp();
    expect(() => packages.turnOn('acme.broken')).toThrow(expect.objectContaining({ code: 'invalid' }));
    expect(() => packages.turnOn('acme.nothing')).toThrow(expect.objectContaining({ code: 'package-not-found' }));
  });

  it('follows a hand edit to packages.json, and names an id that is not installed', () => {
    const { folder, commands, packages } = setUp({ packagesJson: '{ "on": [] }' });
    writeFileSync(join(folder, 'packages.json'), '{\n  "on": ["acme.views",\n    "acme.gone"]\n}');
    packages.load();
    expect(commands.has('acme.views.turn')).toBe(true);
    expect(packages.problems).toContainEqual({ file: 'packages.json', line: 3, message: 'No folder in packages can be used for acme.gone.' });
  });

  it('sends an Onshape document page the packages that are on, each with only its own settings', () => {
    const { packages, settings } = setUp({ packagesJson: '{ "on": ["acme.views", "acme.other"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    const sent = tab.last('packages');
    expect(sent?.packages.map((p) => [p.id, p.file, p.settings])).toEqual([
      ['acme.views', 'packages/views/page.js', { 'acme.views.view': 'top' }],
      ['acme.other', 'packages/other/page.js', { 'acme.other.secret': 's' }],
    ]);
    settings.set('acme.views.view', 'front');
    expect(tab.last('settings')).toEqual({ type: 'settings', package: 'acme.views', values: { 'acme.views.view': 'front' } });
  });

  it('runs no package code on a page outside Onshape documents, and stops it in a document page that leaves for the sign-in page in place', () => {
    const { packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const plain = page(packages, 1, 'https://example.com/documents/x');
    packages.pages.receive(1, { type: 'hello' });
    expect(plain.last('packages')?.packages).toEqual([]);
    const tab = page(packages, 2);
    packages.pages.receive(2, { type: 'hello' });
    expect(tab.last('packages')?.packages).toHaveLength(1);
    tab.go('https://cad.onshape.com/signin');
    expect(tab.last('packages')).toMatchObject({ packages: [], onshape: false });
  });

  it('says how far the step running in the tab on screen has got, and stops it there', async () => {
    const { packages, commands } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const one = page(packages, 1);
    const two = page(packages, 2);
    let active = 1;
    packages.pages.setActive(() => active);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(2, { type: 'hello' });
    expect(packages.progress()).toBeNull();
    expect(commands.available('app.stop')).toBe(false);
    packages.pages.receive(1, { type: 'step', step: { package: 'acme.views', place: 'partStudio', done: 3, of: 12 } });
    expect(packages.progress()).toEqual({ text: 'Acme views is changing the Part Studio: 3 of 12', done: 0.25 });
    packages.pages.receive(2, { type: 'step', step: { package: 'outside', place: 'assembly', done: 0, of: 4 } });
    active = 2;
    expect(packages.progress()).toEqual({ text: 'An outside program is changing the Assembly: 0 of 4', done: 0 });
    await commands.run('app.stop', { source: 'shell' });
    expect(two.last('stopStep')).toEqual({ type: 'stopStep' });
    expect(one.last('stopStep')).toBeUndefined();
    // A program changes a tab out of sight, so the person hears of it and can stop it from any tab.
    active = 1;
    packages.pages.receive(1, { type: 'step', step: null });
    expect(packages.progress()).toEqual({ text: 'In another tab, an outside program is changing the Assembly: 0 of 4', done: 0 });
    await commands.run('app.stop', { source: 'shell' });
    expect(two.sent.filter(({ type }) => type === 'stopStep')).toHaveLength(2);
    // The person's own step elsewhere is not stopped by surprise.
    packages.pages.receive(1, { type: 'step', step: { package: 'acme.views', place: 'partStudio', done: 3, of: 12 } });
    active = 2;
    packages.pages.receive(2, { type: 'step', step: null });
    expect(packages.progress()).toBeNull();
    // A tab that loads again has no step running.
    active = 1;
    packages.pages.receive(1, { type: 'hello' });
    expect(packages.progress()).toBeNull();
  });

  it('turning a package off stops it in place in every page, and loads no page again', () => {
    const { packages } = setUp({ packagesJson: '{ "on": ["acme.views", "acme.other"] }' });
    const a = page(packages, 1);
    const b = page(packages, 2);
    const plain = page(packages, 3, 'https://example.com/');
    for (const id of [1, 2, 3]) packages.pages.receive(id, { type: 'hello' });
    packages.turnOff('acme.views');
    expect([a.running(), b.running(), plain.running()]).toEqual([['acme.other'], ['acme.other'], []]);
  });

  it('stops a package that broke while on in place, and lets it be turned off', () => {
    const { folder, packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    writeFileSync(join(folder, 'packages', 'views', 'page.js'), 'function (');
    packages.load();
    expect(tab.last('packages')?.packages).toEqual([]);
    expect(packages.list().find((p) => p.id === 'acme.views')).toMatchObject({ state: 'invalid', problem: expect.stringContaining('packages/views/page.js') });
    expect(packages.turnOff('acme.views')).toMatchObject({ on: false });
  });

  it('ends a command running in a page that loads again', async () => {
    const { commands, packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: tab.last('packages')!.packages[0]!.revision });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    const ran = commands.run('acme.views.turn', { source: 'key' });
    packages.pages.receive(1, { type: 'hello' });
    await expect(ran).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('loaded again') });
  });

  it('forgets what a package turned off showed and failed in a tab, so it starts afresh when turned on again', () => {
    const { packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    const revision = tab.last('packages')!.packages[0]!.revision;
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision });
    packages.pages.receive(1, { type: 'topRow', package: 'acme.views', item: { text: '3 parts' } });
    expect(packages.pages.topRow()).toEqual([expect.objectContaining({ package: 'acme.views' })]);
    packages.turnOff('acme.views');
    packages.turnOn('acme.views');
    // Turned on again, it runs as new code, under a revision of its own.
    const again = tab.last('packages')!.packages[0]!.revision;
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: again });
    expect(packages.pages.topRow()).toEqual([]);
    packages.pages.receive(1, { type: 'failed', package: 'acme.views', revision: again, message: 'x is not defined' });
    expect(packages.pages.failure('acme.views')).toBeDefined();
    packages.turnOff('acme.views');
    packages.turnOn('acme.views');
    expect(packages.pages.failure('acme.views')).toBeUndefined();
  });

  it('ends a command of a package turned off at once, as its code stops in place', async () => {
    const { commands, packages } = setUp({ packagesJson: '{ "on": ["acme.views", "acme.other"] }' });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: tab.last('packages')!.packages[0]!.revision });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    const ran = commands.run('acme.views.turn', { source: 'key' });
    packages.turnOff('acme.views');
    await expect(ran).rejects.toMatchObject({ code: 'package-off', message: expect.stringContaining('Acme views: its package stopped before it finished') });
    expect(tab.running()).toEqual(['acme.other']);
  });

  it('refuses two packages whose ids start the same way, since their names could clash', () => {
    const { folder, packages } = setUp();
    mkdirSync(join(folder, 'packages', 'acme'));
    writeFileSync(
      join(folder, 'packages', 'acme', 'manifest.json'),
      JSON.stringify({ id: 'acme', name: 'Acme', version: '1', developer: 'Acme', commands: [{ id: 'acme.views.turn', title: 'Turn' }] }),
    );
    packages.load();
    const states = Object.fromEntries(packages.list().map((p) => [p.id, p.state]));
    expect(states).toMatchObject({ acme: 'invalid', 'acme.views': 'invalid', 'acme.other': 'invalid' });
    expect(packages.list().find((p) => p.id === 'acme')?.problem).toContain('start the same way');
  });

  it('names the newest mistake after a broken manifest is edited and is still broken', () => {
    const { folder, packages } = setUp();
    writeFileSync(join(folder, 'packages', 'broken', 'manifest.json'), '{\n  "id": "acme.broken",\n  "name": \n}');
    packages.load();
    expect(packages.list().find((p) => p.folder === 'packages/broken')?.problem).toContain('line 4');
  });

  it('stops a package that is on in its tabs when its folder goes, and still lets it be turned off', () => {
    const { folder, packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    rmSync(join(folder, 'packages', 'views'), { recursive: true });
    packages.load();
    expect(tab.running()).toEqual([]);
    expect(packages.list().find((p) => p.id === 'acme.views')).toMatchObject({ on: true, state: 'invalid' });
    expect(packages.turnOff('acme.views')).toMatchObject({ on: false });
    expect(packages.list().map((p) => p.id)).not.toContain('acme.views');
  });

  it('stops a package that is on in its tabs when its manifest breaks past reading its id, and turns it off by id', () => {
    const { folder, packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    writeFileSync(join(folder, 'packages', 'views', 'manifest.json'), '{ "id": ');
    packages.load();
    expect(tab.running()).toEqual([]);
    expect(() => packages.turnOff('acme.views')).not.toThrow();
  });

  it('counts a folder whose manifest gives no id by its folder, not by its name', () => {
    const { folder, packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    mkdirSync(join(folder, 'packages', 'acme.views'));
    writeFileSync(join(folder, 'packages', 'acme.views', 'manifest.json'), '{ "id": ');
    packages.load();
    // The working package in packages/views is not taken for a twin of the folder named acme.views.
    expect(packages.list().find((p) => p.id === 'acme.views')).toMatchObject({ folder: 'packages/views', state: 'on' });
    expect(packages.list().find((p) => p.folder === 'packages/acme.views')).toMatchObject({ id: 'packages/acme.views', state: 'invalid' });
  });

  it('stops a package in its tabs when its folder is named for it and its manifest breaks', () => {
    const { folder, packages } = setUp();
    mkdirSync(join(folder, 'packages', 'acme.named'));
    writeFileSync(
      join(folder, 'packages', 'acme.named', 'manifest.json'),
      JSON.stringify({ id: 'acme.named', name: 'Named', version: '1', developer: 'Acme', page: 'page.js' }),
    );
    writeFileSync(join(folder, 'packages', 'acme.named', 'page.js'), '');
    packages.load();
    packages.turnOn('acme.named');
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    expect(tab.running()).toContain('acme.named');
    writeFileSync(join(folder, 'packages', 'acme.named', 'manifest.json'), '{ "id": ');
    packages.load();
    expect(tab.running()).not.toContain('acme.named');
  });

  it("refuses both folders that have the same id, so neither takes the other's place", () => {
    const { folder, packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    mkdirSync(join(folder, 'packages', 'a-copy'));
    writeFileSync(join(folder, 'packages', 'a-copy', 'manifest.json'), JSON.stringify(views));
    writeFileSync(join(folder, 'packages', 'a-copy', 'page.js'), '// a copy');
    packages.load();
    const twins = packages.list().filter((p) => p.folder === 'packages/views' || p.folder === 'packages/a-copy');
    expect(twins.map((p) => p.state)).toEqual(['invalid', 'invalid']);
    expect(twins[0]?.problem).toContain('packages/a-copy and packages/views have the same id');
  });

  it("keeps what each place's self-test found, so a piece found missing earlier stays listed", () => {
    const { packages } = setUp();
    page(packages, 1);
    packages.pages.receive(1, { type: 'checks', checks: [{ piece: 'featureList', ok: false, message: 'Not found.' }] });
    packages.pages.receive(1, { type: 'checks', checks: [{ piece: 'viewer', ok: true }] });
    expect(packages.pages.checks(1)?.checks).toEqual([
      { piece: 'featureList', ok: false, message: 'Not found.' },
      { piece: 'viewer', ok: true },
    ]);
  });

  it('restarts a rebuilt package in place, without reloading the page', () => {
    const { packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    const before = tab.last('packages')!.packages[0]!.revision;
    packages.reload('acme.views');
    expect(tab.last('packages')!.packages[0]!.revision).toBeGreaterThan(before);
  });

  it('closes the tabs of a package once, as it stops: turned off, broken or removed, and not when it is read again', () => {
    const { folder, packages } = setUp({ packagesJson: '{ "on": ["acme.views", "acme.other"] }' });
    const closed: string[] = [];
    packages.ownTabs = { ...packages.ownTabs, closeAll: (id) => closed.push(id) };
    packages.reload('acme.views');
    packages.load();
    expect(closed).toEqual([]);
    packages.turnOff('acme.views');
    packages.turnOff('acme.views');
    expect(closed).toEqual(['acme.views']);
    packages.turnOn('acme.views');
    writeFileSync(join(folder, 'packages', 'views', 'manifest.json'), '{ "id": "acme.views" }');
    packages.load();
    expect(closed).toEqual(['acme.views', 'acme.views']);
    rmSync(join(folder, 'packages', 'other'), { recursive: true });
    packages.load();
    expect(closed).toEqual(['acme.views', 'acme.views', 'acme.other']);
  });

  it('closes the tabs of a package that stops because a package it requires stopped', () => {
    const report = { id: 'initech.report', name: 'Initech report', version: '1.0.0', developer: 'Initech', page: 'page.js', needs: [{ id: 'acme.views' }] };
    const { packages } = setUp({ packagesJson: '{ "on": ["acme.views", "initech.report"] }', more: { report } });
    const closed: string[] = [];
    packages.ownTabs = { ...packages.ownTabs, closeAll: (id) => closed.push(id) };
    packages.turnOff('acme.views');
    expect(closed.sort()).toEqual(['acme.views', 'initech.report']);
  });

  it("offers a command only where its place matches the tab on screen, and runs it there with the page's answer", async () => {
    const { commands, packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    const available = (id: string) => commands.list([]).find((c) => c.id === id)?.available;
    expect(available('acme.views.turn')).toBe(false);
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: tab.last('packages')!.packages[0]!.revision });
    packages.pages.receive(1, { type: 'place', place: 'assembly' });
    expect(available('acme.views.turn')).toBe(true);
    expect(available('acme.views.count')).toBe(false);
    expect(commands.list([]).find((c) => c.id === 'acme.views.turn')?.package).toBe('acme.views');

    const ran = commands.run('acme.views.turn', { args: { view: 'top' }, source: 'outside' });
    const call = tab.last('run');
    expect(call).toMatchObject({ package: 'acme.views', command: 'acme.views.turn', args: { view: 'top' } });
    packages.pages.receive(1, { type: 'result', call: call!.call, value: { view: 'top' } });
    await expect(ran).resolves.toEqual({ value: { view: 'top' } });

    const failing = commands.run('acme.views.turn', { source: 'key' });
    packages.pages.receive(1, { type: 'error', call: tab.last('run')!.call, code: 'not-available', message: 'The view cannot be controlled.' });
    await expect(failing).rejects.toMatchObject({ code: 'failed', message: 'Acme views: The view cannot be controlled.' });
    // A change the person refused keeps saying so, though what the command did before it stays done.
    const refused = commands.run('acme.views.turn', { source: 'outside' });
    packages.pages.receive(1, { type: 'error', call: tab.last('run')!.call, code: 'refused', message: 'You refused this change.' });
    await expect(refused).rejects.toMatchObject({ code: 'refused', message: 'Acme views: You refused this change.' });
    await expect(commands.run('acme.views.count', { source: 'key' })).rejects.toMatchObject({
      code: 'wrong-place',
      message: 'Count features works in Part Studios, not in the active tab.',
    });
    // A document whose kind cadflow cannot tell yet is not the wrong place.
    packages.pages.receive(1, { type: 'place', place: 'none' });
    await expect(commands.run('acme.views.count', { source: 'key' })).rejects.toMatchObject({
      code: 'not-available',
      message: 'Count features cannot run yet: the document in the active tab has not opened.',
    });
    // Nor is one whose document model is there while its tab is still opening.
    packages.pages.receive(1, { type: 'place', place: 'onshape' });
    packages.pages.receive(1, { type: 'opening', waits: true });
    await expect(commands.run('acme.views.count', { source: 'key' })).rejects.toMatchObject({ code: 'not-available' });
    packages.pages.receive(1, { type: 'opening', waits: false });
    await expect(commands.run('acme.views.count', { source: 'key' })).rejects.toMatchObject({ code: 'wrong-place' });
    // A tab whose kind is known is the wrong place, however long its features take to load.
    packages.pages.receive(1, { type: 'place', place: 'assembly' });
    packages.pages.receive(1, { type: 'opening', waits: true });
    await expect(commands.run('acme.views.count', { source: 'key' })).rejects.toMatchObject({ code: 'wrong-place' });
  });

  it('gives each panel a command to show it and one to close it, offered as the tab on screen says it is shut or open', async () => {
    const paneled = {
      ...views,
      id: 'acme.panels',
      commands: [],
      settings: [],
      panels: [{ id: 'acme.panels.side', title: 'Acme', place: 'side', keys: ['Alt+A'] }],
    };
    const { commands, packages } = setUp({ packagesJson: '{ "on": ["acme.panels"] }', more: { panels: paneled } });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    const listed = (id: string) => commands.list([]).find((c) => c.id === id);
    expect(listed('acme.panels.side.show')).toMatchObject({ title: 'Show Acme', package: 'acme.panels', available: false });
    expect(packages.describeCommand('acme.panels.side.show')?.unavailable).toEqual({
      code: 'not-available',
      message: 'Show Acme cannot run yet: Acme views has not started in the active tab.',
    });
    expect(commands.suggested()).toContainEqual({ command: 'acme.panels.side.show', keys: 'Alt+A', package: 'acme.panels' });
    // The page counts them as the package's commands, for its toolbar, menu and top row.
    expect(tab.last('packages')!.packages[0]!.commands).toEqual([
      { id: 'acme.panels.side.show', title: 'Show Acme' },
      { id: 'acme.panels.side.close', title: 'Close Acme' },
    ]);
    packages.pages.receive(1, { type: 'started', package: 'acme.panels', revision: tab.last('packages')!.packages[0]!.revision });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    expect(listed('acme.panels.side.show')?.available).toBe(true);
    expect(listed('acme.panels.side.close')).toMatchObject({ title: 'Close Acme', available: false });
    expect(packages.describeCommand('acme.panels.side.close')?.unavailable).toEqual({
      code: 'not-available',
      message: 'Close Acme cannot run: the panel is not open.',
    });

    const shown = commands.run('acme.panels.side.show', { source: 'outside' });
    expect(tab.last('run')).toMatchObject({ package: 'acme.panels', command: 'acme.panels.side.show' });
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call });
    await shown;
    // The page says what is open; an id that is not one of the package's panels is not believed.
    packages.pages.receive(1, { type: 'panels', package: 'acme.panels', open: ['acme.panels.side', 'acme.views.other'] });
    expect(listed('acme.panels.side.show')?.available).toBe(false);
    expect(listed('acme.panels.side.close')?.available).toBe(true);
    packages.pages.receive(1, { type: 'panels', package: 'acme.panels', open: [] });
    expect(listed('acme.panels.side.close')?.available).toBe(false);
  });

  it('forgets a panel that closed while its package was broken, so it can be shown again once it is fixed', () => {
    const paneled = { ...views, id: 'acme.panels', commands: [], settings: [], panels: [{ id: 'acme.panels.side', title: 'Acme', place: 'side' }] };
    const { folder, commands, packages } = setUp({ packagesJson: '{ "on": ["acme.panels"] }', more: { panels: paneled } });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    packages.pages.receive(1, { type: 'panels', package: 'acme.panels', open: ['acme.panels.side'] });
    // A rebuild breaks it: the page stops it in place, and its panel goes.
    writeFileSync(join(folder, 'packages', 'panels', 'page.js'), 'function (');
    packages.load();
    packages.pages.receive(1, { type: 'panels', package: 'acme.panels', open: [] });
    writeFileSync(join(folder, 'packages', 'panels', 'page.js'), '// fixed');
    packages.load();
    packages.pages.receive(1, { type: 'started', package: 'acme.panels', revision: tab.last('packages')!.packages[0]!.revision });
    const available = (id: string) => commands.list([]).find((c) => c.id === id)?.available;
    expect(available('acme.panels.side.show')).toBe(true);
    expect(available('acme.panels.side.close')).toBe(false);
  });

  it('turns a package off in a page where its code failed, names the file and line, and lets a reload try again', () => {
    const { commands, packages, logged } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    const revision = tab.last('packages')!.packages[0]!.revision;
    packages.pages.receive(1, { type: 'failed', package: 'acme.views', revision, message: 'x is not defined', line: 3 });
    const info = packages.list().find((p) => p.id === 'acme.views');
    expect(info).toMatchObject({ state: 'failed', problem: 'packages/views/page.js, line 3: x is not defined' });
    expect(packages.problems).toContainEqual({
      file: 'packages/views/page.js',
      line: 3,
      message: 'Acme views was turned off: x is not defined',
      package: 'acme.views',
    });
    expect(commands.list([]).find((c) => c.id === 'acme.views.turn')?.available).toBe(false);
    expect(logged.join('\n')).toContain('acme.views: x is not defined');

    packages.reload('acme.views');
    const next = tab.last('packages')!.packages[0]!;
    expect(next.revision).toBeGreaterThan(revision);
    expect(packages.list().find((p) => p.id === 'acme.views')?.state).toBe('on');
  });

  it("logs an error nothing caught in page code, at its places in the developer's source, and only from the running code", () => {
    const { folder, packages, logged, levels } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const views = join(folder, 'packages', 'views');
    writeFileSync(join(views, 'page.js'), "setTimeout(() => {\n  throw new Error('late');\n});\n//# sourceMappingURL=page.js.map\n");
    // Each line of page.js from the same line of src/page.ts.
    writeFileSync(join(views, 'page.js.map'), JSON.stringify({ version: 3, sources: ['src/page.ts'], names: [], mappings: 'AAAA;AACA;AACA;AACA' }));
    packages.load();
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    const revision = tab.last('packages')!.packages[0]!.revision;
    const before = logged.length;
    packages.pages.receive(1, {
      type: 'uncaught',
      package: 'acme.views',
      revision,
      message: 'late',
      frames: [
        { line: 2, column: 9 },
        { line: 1, column: 12 },
      ],
    });
    packages.pages.receive(1, { type: 'uncaught', package: 'acme.views', revision, message: 'refused.', promise: true });
    packages.pages.receive(1, { type: 'uncaught', package: 'acme.views', revision: revision - 1, message: 'old code' });
    expect(logged.slice(before)).toEqual([
      expect.stringMatching(/^acme\.views: Nothing caught this error: late\. At src\/page\.ts:2:\d+, src\/page\.ts:1:\d+\.$/),
      'acme.views: Nothing handled this rejected promise: refused.',
    ]);
    expect(levels.slice(before)).toEqual(['error', 'error']);
    expect(packages.list().find((p) => p.id === 'acme.views')?.state).toBe('on');
  });

  it("says once that part of the toolkit is off, and keeps each page's findings for outside control", () => {
    const { packages, logged } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    page(packages, 1);
    page(packages, 2);
    const checks = [
      { piece: 'documentModel', ok: true },
      { piece: 'viewer', ok: false, message: 'Not found' },
    ];
    packages.pages.receive(1, { type: 'checks', checks });
    packages.pages.receive(2, { type: 'checks', checks });
    expect(packages.pages.checks(1)).toEqual({ place: 'none', tested: true, checks });
    expect(packages.notice?.text).toContain('viewer');
    expect(packages.notice?.text).toContain('Onshape itself is fine');
    expect(logged.filter((line) => line.includes('viewer'))).toHaveLength(1);
  });

  describe('events', () => {
    // A page on the scratch document, with acme.views started, in a Part Studio, listening for `names`.
    function listening(names: string[], id = 1, files: { packagesJson?: string } = { packagesJson: '{ "on": ["acme.views"] }' }) {
      const set = setUp(files);
      const tab = page(set.packages, id);
      set.packages.pages.setActive(() => id);
      set.packages.pages.receive(id, { type: 'hello' });
      const started = tab.last('packages')!.packages[0];
      if (started) set.packages.pages.receive(id, { type: 'started', package: started.id, revision: started.revision });
      set.packages.pages.receive(id, { type: 'place', place: 'partStudio' });
      set.packages.pages.receive(id, { type: 'listening', listeners: names.map((name) => ({ name, filter: null })) });
      return { ...set, tab };
    }
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    it("tells the tab which program's command set a chain off, and none for the person's", () => {
      const { commands, tab } = listening(['command.running']);
      void onBehalfOf(['p1'], () => commands.run('acme.views.turn', { source: 'outside' })).catch(() => {});
      expect(tab.last('chain')).toMatchObject({ name: 'command.running', outside: ['p1'] });
      void commands.run('acme.views.turn', { source: 'key' }).catch(() => {});
      expect(tab.last('chain')).not.toHaveProperty('outside');
    });

    it('runs a command through the chain in the tab on screen, with the arguments the chain passed on, and tells the tab it finished', async () => {
      const { commands, packages, tab } = listening(['command.running', 'command.finished']);
      const ran = commands.run('acme.views.turn', { source: 'key' });
      const chain = tab.last('chain')!;
      expect(chain).toMatchObject({ name: 'command.running', event: { command: 'acme.views.turn', args: {}, source: 'key' } });
      // Only the arguments can change: the command and who asked stay.
      packages.pages.receive(1, { type: 'proceed', chain: chain.chain, event: { command: 'tabs.close', args: { view: 'front' }, source: 'outside' } });
      expect(tab.last('run')).toMatchObject({ command: 'acme.views.turn', args: { view: 'front' } });
      packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: { view: 'front' } });
      await settle();
      expect(tab.last('proceeded')).toEqual({ type: 'proceeded', chain: chain.chain, value: { view: 'front' } });
      packages.pages.receive(1, { type: 'chained', chain: chain.chain, value: { view: 'front', by: 'globex' } });
      await expect(ran).resolves.toEqual({ value: { view: 'front', by: 'globex' } });
      expect(tab.last('event')).toEqual({
        type: 'event',
        name: 'command.finished',
        event: { command: 'acme.views.turn', args: {}, source: 'key', result: { view: 'front', by: 'globex' } },
      });
    });

    it('runs a command in the tab named, and its chain there, whichever tab is on screen', async () => {
      const { commands, packages, tab } = listening(['command.running']);
      const shown = page(packages, 2);
      packages.pages.receive(2, { type: 'hello' });
      packages.pages.setActive(() => 2);
      const available = (at?: number) => commands.list([], at).find((c) => c.id === 'acme.views.turn')?.available;
      // Not started in the tab on screen, but in the tab named, whose page is page 1.
      expect([available(), available(101), available(1)]).toEqual([false, true, false]);
      const ran = commands.run('acme.views.turn', { source: 'outside', tab: 101 });
      const chain = tab.last('chain')!;
      // The tab named is awake from its chain on, though out of sight; the tab on screen is left as it is.
      expect([tab.awake, shown.awake]).toEqual([[true], []]);
      packages.pages.receive(1, { type: 'proceed', chain: chain.chain, event: chain.event });
      expect(tab.last('run')).toMatchObject({ command: 'acme.views.turn' });
      expect(shown.sent.some((m) => m.type === 'chain' || m.type === 'run')).toBe(false);
      packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: 'turned' });
      await settle();
      packages.pages.receive(1, { type: 'chained', chain: chain.chain, value: 'turned' });
      await expect(ran).resolves.toEqual({ value: 'turned' });
      // And until the command finished there.
      expect(tab.awake).toEqual([true, false]);
      // Not where the person is either, with no tab on screen: never another tab.
      packages.pages.setActive(() => null);
      expect(available(101)).toBe(true);
      await expect(commands.run('acme.views.turn', { source: 'outside' })).rejects.toMatchObject({ code: 'not-available' });
      // A tab with no page yet, and one whose page is gone, are no page: never the tab on screen.
      await expect(commands.run('acme.views.turn', { source: 'outside', tab: 3 })).rejects.toMatchObject({ code: 'not-available' });
      await expect(commands.run('acme.views.turn', { source: 'outside', tab: 103 })).rejects.toMatchObject({ code: 'not-available' });
      // Why it cannot run is the tab named's: a Part Studio command in an Assembly there is in the wrong place.
      packages.pages.receive(1, { type: 'place', place: 'assembly' });
      await expect(commands.run('acme.views.count', { source: 'outside', tab: 101 })).rejects.toMatchObject({
        code: 'wrong-place',
        message: 'Count features works in Part Studios, not in the tab named.',
      });
    });

    it('keeps the tab named awake until the command finishes, though a handler answered without waiting for it', async () => {
      const { commands, packages, tab } = listening(['command.running']);
      let done = false;
      const ran = commands.run('acme.views.turn', { source: 'outside', tab: 101 }).finally(() => (done = true));
      const chain = tab.last('chain')!;
      packages.pages.receive(1, { type: 'proceed', chain: chain.chain, event: chain.event });
      packages.pages.receive(1, { type: 'chained', chain: chain.chain, value: 'early' });
      await settle();
      expect([done, tab.awake]).toEqual([false, [true]]);
      packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: 'turned' });
      await expect(ran).resolves.toEqual({ value: 'early' });
      expect(tab.awake).toEqual([true, false]);
    });

    it('says where a page is once it has said so, at once for a page that is no document, and nothing once its tab closed', async () => {
      const { packages } = setUp();
      page(packages, 3, 'https://example.com/');
      const shown = page(packages, 4);
      const where = packages.pages.placeOf(4);
      await expect(packages.pages.placeOf(3)).resolves.toBe('none');
      packages.pages.receive(4, { type: 'hello' });
      // While Onshape opens the document it reads onshape, which is not where the tab settles.
      packages.pages.receive(4, { type: 'opening', waits: true });
      packages.pages.receive(4, { type: 'place', place: 'onshape' });
      packages.pages.receive(4, { type: 'place', place: 'assembly' });
      expect(await Promise.race([where, Promise.resolve('waiting')])).toBe('waiting');
      packages.pages.receive(4, { type: 'opening', waits: false });
      await expect(where).resolves.toBe('assembly');
      // Loading again, it is nowhere until it says, even none; loading somewhere that is no document says none.
      shown.load(doc);
      const none = packages.pages.placeOf(4);
      packages.pages.receive(4, { type: 'place', place: 'none' });
      await expect(none).resolves.toBe('none');
      shown.load(doc);
      const left = packages.pages.placeOf(4);
      shown.load('https://cad.onshape.com/signin');
      await expect(left).resolves.toBe('none');
      // A crash ends the wait, and so does closing.
      shown.load(doc);
      const crashed = packages.pages.placeOf(4);
      packages.pages.gone(4);
      await expect(crashed).resolves.toBeNull();
      packages.pages.receive(4, { type: 'hello' });
      const closed = packages.pages.placeOf(4);
      packages.pages.detach(4);
      await expect(closed).resolves.toBeNull();
    });

    it('keeps a page awake while a step runs in it, and lets it go once the step ends or the page loads again', () => {
      const { tab, packages } = listening([]);
      const step = { package: 'acme.views', place: 'partStudio', done: 0, of: 2 } as const;
      packages.pages.receive(1, { type: 'step', step });
      packages.pages.receive(1, { type: 'step', step: { ...step, done: 1 } });
      packages.pages.receive(1, { type: 'step', step: null });
      expect(tab.awake).toEqual([true, false]);
      packages.pages.receive(1, { type: 'step', step });
      tab.load(doc);
      expect(tab.awake).toEqual([true, false, true, false]);
    });

    it("refuses to run a command's code where its tab moved to another element, or loaded again, after it was asked for", async () => {
      const { commands, packages, tab } = listening(['command.running']);
      const runs = () => tab.sent.filter((m) => m.type === 'run').length;
      const moved = commands.run('acme.views.turn', { source: 'key' });
      const chain = tab.last('chain')!;
      tab.go(doc.replace(/e\/[0-9a-f]+$/, `e/${'b'.repeat(24)}`));
      packages.pages.receive(1, { type: 'proceed', chain: chain.chain, event: chain.event });
      await settle();
      expect(runs()).toBe(0);
      // The handler's next threw, and the chain fails with it.
      expect(tab.last('proceeded')).toMatchObject({ error: { code: 'target-changed' } });
      packages.pages.receive(1, { type: 'chained', chain: chain.chain, error: { code: 'target-changed', message: 'moved' } });
      await expect(moved).rejects.toMatchObject({ code: 'target-changed' });
      // Named, and the tab loads again while its chain runs: the chain gives up, and the command does not run there.
      tab.go(doc);
      const reloaded = commands.run('acme.views.turn', { source: 'outside', tab: 101 });
      tab.load(doc);
      await expect(reloaded).rejects.toMatchObject({ code: 'target-changed', message: expect.stringContaining('loaded again') });
      expect(runs()).toBe(0);
    });

    it('runs a command that manages packages with no command.running chain, and still tells the tab it finished', async () => {
      const { commands, tab } = listening(['command.running', 'command.finished']);
      commands.register({ id: 'packages.turnOff', title: 'Turn a package off', unchained: true, run: () => 'off' });
      await expect(commands.run('packages.turnOff', { args: { id: 'acme.views' }, source: 'shell' })).resolves.toEqual({ value: 'off' });
      expect(tab.sent.some((m) => m.type === 'chain')).toBe(false);
      expect(tab.last('event')).toEqual({
        type: 'event',
        name: 'command.finished',
        event: { command: 'packages.turnOff', args: { id: 'acme.views' }, source: 'shell', result: 'off' },
      });
    });

    it("tells the tab a command failed inside cadflow as outside programs hear it, without cadflow's own message", async () => {
      const { commands, tab } = listening(['command.finished']);
      commands.register({ id: 'test.break', title: 'Break', run: () => (undefined as unknown as { view: string }).view });
      await expect(commands.run('test.break', { source: 'key' })).rejects.toThrow(TypeError);
      expect(tab.last('event')).toEqual({
        type: 'event',
        name: 'command.finished',
        event: { command: 'test.break', args: {}, source: 'key', error: { code: 'failed', message: 'test.break failed inside cadflow.' } },
      });
    });

    it('tells a tab which workspaces every tab has open, read from their addresses now, where they are loading and from the tab strip', () => {
      const { packages } = setUp({});
      const w = (id: string) => `https://cad.onshape.com/documents/0123456789abcdef01234567/w/${id}/e/0123456789abcdef01234567`;
      const asking = page(packages, 1, w('aaaaaaaaaaaaaaaaaaaaaaaa'));
      const other = page(packages, 2, w('bbbbbbbbbbbbbbbbbbbbbbbb'));
      page(packages, 3, w('bbbbbbbbbbbbbbbbbbbbbbbb'));
      page(packages, 4, 'https://example.com/w/cccccccccccccccccccccccc');
      packages.pages.receive(1, { type: 'workspacesOpen', call: 7 });
      expect(asking.last('workspacesOpen')).toEqual({ type: 'workspacesOpen', call: 7, workspaces: ['aaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbb'] });
      other.go(w('dddddddddddddddddddddddd'));
      // A restored tab not yet shown has no page, but the tab strip has its address.
      packages.pages.setAddresses(() => [w('eeeeeeeeeeeeeeeeeeeeeeee')]);
      packages.pages.receive(1, { type: 'workspacesOpen', call: 8 });
      expect(asking.last('workspacesOpen')).toEqual({
        type: 'workspacesOpen',
        call: 8,
        workspaces: ['aaaaaaaaaaaaaaaaaaaaaaaa', 'dddddddddddddddddddddddd', 'bbbbbbbbbbbbbbbbbbbbbbbb', 'eeeeeeeeeeeeeeeeeeeeeeee'],
      });
      // A tab loading another workspace counts both: it is still on one and about to open the other.
      other.loading(w('ffffffffffffffffffffffff'));
      packages.pages.receive(1, { type: 'workspacesOpen', call: 9 });
      expect(asking.last('workspacesOpen')?.workspaces).toContain('ffffffffffffffffffffffff');
      expect(asking.last('workspacesOpen')?.workspaces).toContain('dddddddddddddddddddddddd');
    });

    it("keeps where the person left a package's float panel, by its id, and tells every tab, the one that loads next first of all", () => {
      const paneled = {
        ...views,
        id: 'acme.panels',
        commands: [],
        settings: [],
        panels: [
          { id: 'acme.panels.timer', title: 'Timer', place: 'float' },
          { id: 'acme.panels.side', title: 'Side', place: 'side' },
        ],
      };
      const { packages } = setUp({ packagesJson: '{ "on": ["acme.panels"] }', more: { panels: paneled } });
      const tab = page(packages, 1);
      const other = page(packages, 2);
      for (const id of [1, 2]) packages.pages.receive(id, { type: 'hello' });
      const kept: PlacedPanel[] = [];
      packages.pages.setPanelPlaces({ list: () => kept, set: (panel) => kept.push(panel) });
      const place = { corner: 'top-right' as const, x: 12, y: 40 };
      packages.pages.receive(1, { type: 'panelPlaced', package: 'acme.panels', panel: 'acme.panels.timer', place });
      // Only a float panel the package itself declares.
      packages.pages.receive(1, { type: 'panelPlaced', package: 'acme.panels', panel: 'acme.panels.side', place });
      packages.pages.receive(1, { type: 'panelPlaced', package: 'acme.panels', panel: 'acme.views.timer', place });
      packages.pages.receive(1, { type: 'panelPlaced', package: 'globex.other', panel: 'acme.panels.timer', place });
      expect(kept).toEqual([{ panel: 'acme.panels.timer', place }]);
      expect(other.last('panelPlaces')).toEqual({ type: 'panelPlaces', panels: kept });
      tab.load(doc);
      const after = tab.sent.slice(tab.sent.findLastIndex((m) => m.type === 'panelPlaces'));
      expect(after[0]).toEqual({ type: 'panelPlaces', panels: kept });
      expect(after.some((m) => m.type === 'packages')).toBe(true);
      // A place that cannot be written is said, and no tab hears of it.
      const told = other.sent.length;
      packages.pages.setPanelPlaces({
        list: () => kept,
        set: () => {
          throw new Error('EPERM: the file is read-only');
        },
      });
      packages.pages.receive(1, { type: 'panelPlaced', package: 'acme.panels', panel: 'acme.panels.timer', place: { ...place, x: 30 } });
      expect(packages.pages.notice).toMatchObject({ tone: 'warning', text: expect.stringContaining('could not keep where you put Timer') });
      expect(other.sent.length).toBe(told);
    });

    it("copies a package's text only for a package the tab runs", () => {
      const { packages } = listening([]);
      // A second tab that was given no package's code: Acme views is on, but not running there.
      page(packages, 2);
      const copied: string[] = [];
      packages.pages.setClipboard((text) => copied.push(text));
      packages.pages.receive(1, { type: 'copy', package: 'acme.views', text: 'Debug info' });
      packages.pages.receive(2, { type: 'copy', package: 'acme.views', text: 'Not given' });
      packages.pages.receive(1, { type: 'copy', package: 'globex.other', text: 'Not installed' });
      expect(copied).toEqual(['Debug info']);
    });

    it('runs a command straight away when no package in the tab on screen listens', async () => {
      const { commands, tab } = listening(['place.changed']);
      commands.register({ id: 'test.go', title: 'Go', run: () => 'went' });
      await expect(commands.run('test.go', { source: 'shell' })).resolves.toEqual({ value: 'went' });
      expect(tab.last('chain')).toBeUndefined();
    });

    it('answers which package stopped a command, which never ran', async () => {
      const { commands, packages, tab } = listening(['command.running']);
      const ran = commands.run('acme.views.turn', { source: 'outside' });
      packages.pages.receive(1, { type: 'chained', chain: tab.last('chain')!.chain, value: { held: true }, stoppedBy: 'globex.watch' });
      await expect(ran).resolves.toEqual({ value: { held: true }, stoppedBy: 'globex.watch' });
      expect(tab.last('run')).toBeUndefined();
    });

    it('runs the command anyway, once, when the tab loads again in the middle of its chain', async () => {
      const { commands, packages, tab } = listening(['command.running']);
      let runs = 0;
      commands.register({ id: 'test.go', title: 'Go', run: () => ++runs });
      const ran = commands.run('test.go', { source: 'key' });
      const chain = tab.last('chain')!.chain;
      packages.pages.receive(1, { type: 'hello' });
      packages.pages.receive(1, { type: 'proceed', chain, event: { command: 'test.go', args: {}, source: 'key' } });
      await expect(ran).resolves.toEqual({ value: 1 });
      expect(runs).toBe(1);
    });

    it('runs the command anyway, and says so, when the tab does not answer in time', async () => {
      vi.useFakeTimers();
      try {
        const { commands, packages } = listening(['command.running']);
        commands.register({ id: 'test.go', title: 'Go', run: () => 'went' });
        const ran = commands.run('test.go', { source: 'key' });
        await vi.advanceTimersByTimeAsync(15_000);
        await expect(ran).resolves.toEqual({ value: 'went' });
        expect(packages.notice?.text).toBe('A package in this tab did not answer in time, so cadflow carried on without it.');
      } finally {
        vi.useRealTimers();
      }
    });

    it("counts an entry a tab's package clicks for the programs the tab says are at work there, after the person stopped the call", async () => {
      const { packages, tab } = listening(['command.running']);
      // The package's page code clicks its own entry, and the chain that sets off says whose it is.
      const clicked = (outside?: string[]) => {
        packages.pages.receive(1, { type: 'runCommand', package: 'acme.views', command: 'acme.views.turn', ...(outside ? { outside } : {}) });
        const chain = tab.last('chain')!;
        packages.pages.receive(1, { type: 'chained', chain: chain.chain, value: null });
        return chain;
      };
      const waited = onBehalfOf(['p1'], () => packages.pages.callFunction('acme.views.build', {})).catch((error: unknown) => error);
      expect(packages.pages.stopCall(tab.last('call')!.call)).toBe(true);
      expect(await waited).toMatchObject({ code: 'canceled' });
      // The function still runs in the tab, which says so.
      expect(clicked(['p1'])).toMatchObject({ outside: ['p1'] });
      expect(clicked()).not.toHaveProperty('outside');
    });

    it('names, in one notice, a package whose handler was skipped, and logs which event', () => {
      const { packages, logged } = listening(['command.running']);
      packages.pages.receive(1, { type: 'handlerFailed', package: 'acme.views', name: 'command.running', message: 'it failed: globex broke' });
      expect(packages.notice).toEqual({ text: 'Acme views was skipped because it failed: globex broke.', tone: 'warning' });
      expect(logged).toContain('acme.views: Its handler for command.running was skipped: it failed: globex broke.');
    });

    it('says one notice for a function that threw, not for one that answered an error its manifest lists, and drops a failure from code since replaced', () => {
      const { packages, tab } = listening([]);
      const revision = tab.last('packages')!.packages[0]!.revision;
      const failure = (code: string, message: string) => ({
        type: 'trace',
        entries: [{ package: 'acme.views', revision, kind: 'function', name: 'acme.views.count', ms: 1, error: { code, message } }],
      });
      packages.pages.receive(1, failure('no-parts', 'Nothing to count.'));
      expect(packages.notice).toBeNull();
      packages.pages.receive(1, failure('failed', 'x is not defined'));
      expect(packages.notice).toEqual({ text: 'Acme views: x is not defined', tone: 'warning' });
      packages.pages.receive(1, {
        type: 'handlerFailed',
        package: 'acme.views',
        revision: revision - 1,
        name: 'setting.changed',
        message: 'it failed: old code',
      });
      expect(packages.notice?.text).toBe('Acme views: x is not defined');
    });

    it("writes a command that failed with a code of its own to cadflow's log, with where but not its arguments", () => {
      const { packages, tab, logged } = listening([]);
      const revision = tab.last('packages')!.packages[0]!.revision;
      packages.pages.receive(1, {
        type: 'trace',
        entries: [
          {
            package: 'acme.views',
            revision,
            kind: 'command',
            name: 'acme.views.count',
            ms: 1,
            error: { code: 'no-items', message: 'Nothing selected.' },
            values: { parts: 2 },
          },
        ],
      });
      // A key's preset may be among a command's arguments, and a program that may only read reads this log.
      expect(logged).toContain('acme.views: Nothing selected, in acme.views.count.');
    });

    it('tells every listening tab when a document opens in a tab and when it leaves', () => {
      const { packages, tab } = listening(['document.opened', 'document.closed']);
      const other = page(packages, 2, doc.replace('/documents/0123456789abcdef01234567', '/documents/fedcba9876543210fedcba98'));
      packages.pages.receive(2, { type: 'hello' });
      packages.pages.receive(2, { type: 'listening', listeners: [{ name: 'document.opened', filter: null }] });
      packages.pages.receive(2, { type: 'place', place: 'assembly' });
      expect(other.last('event')).toEqual({ type: 'event', name: 'document.opened', event: { documentId: 'fedcba9876543210fedcba98', inThisTab: true } });
      expect(tab.last('event')).toEqual({ type: 'event', name: 'document.opened', event: { documentId: 'fedcba9876543210fedcba98', inThisTab: false } });
      packages.pages.detach(2);
      expect(tab.last('event')).toEqual({ type: 'event', name: 'document.closed', event: { documentId: 'fedcba9876543210fedcba98', inThisTab: false } });
    });

    it('tells only the closing tab that it is closing', () => {
      const { packages, tab } = listening(['tab.closing']);
      const other = page(packages, 2, doc);
      packages.pages.receive(2, { type: 'hello' });
      packages.pages.receive(2, { type: 'listening', listeners: [{ name: 'tab.closing', filter: null }] });
      packages.pages.tell(1, 'tab.closing', { tab: 7 });
      expect(tab.last('event')).toEqual({ type: 'event', name: 'tab.closing', event: { tab: 7 } });
      expect(other.last('event')).toBeUndefined();
    });

    it('tells listening tabs when a package is turned on or off, whoever did it, after a package turned off has stopped', () => {
      const { packages, tab, folder } = listening(['package.changed'], 1, { packagesJson: '{ "on": [] }' });
      writeFileSync(join(folder, 'packages.json'), '{ "on": ["acme.views"] }');
      packages.load();
      expect(tab.last('event')).toEqual({ type: 'event', name: 'package.changed', event: { package: 'acme.views', on: true } });
      packages.turnOff('acme.views');
      const stopped = tab.sent.findLastIndex((m) => m.type === 'packages');
      expect(tab.sent[stopped]).toMatchObject({ packages: [] });
      expect(tab.sent.slice(stopped).find((m) => m.type === 'event')).toEqual({
        type: 'event',
        name: 'package.changed',
        event: { package: 'acme.views', on: false },
      });
    });
    it("sends a command to the tab's chain only when some handler's filter fits it", async () => {
      const { commands, packages, tab } = listening([]);
      packages.pages.receive(1, { type: 'listening', listeners: [{ name: 'command.running', filter: { command: 'acme.views.turn' } }] });
      commands.register({ id: 'test.go', title: 'Go', run: () => 'went' });
      await expect(commands.run('test.go', { source: 'key' })).resolves.toEqual({ value: 'went' });
      expect(tab.last('chain')).toBeUndefined();
      const turned = commands.run('acme.views.turn', { source: 'key' });
      const chain = tab.last('chain')!;
      expect(chain.event).toMatchObject({ command: 'acme.views.turn' });
      packages.pages.receive(1, { type: 'chained', chain: chain.chain, value: 'turned' });
      await expect(turned).resolves.toEqual({ value: 'turned' });
    });

    it('waits on a chain that says it is still at work, and ends a late one in the tab', async () => {
      vi.useFakeTimers();
      try {
        const { commands, packages, tab } = listening(['command.running']);
        let runs = 0;
        commands.register({ id: 'test.go', title: 'Go', run: () => ++runs });
        const ran = commands.run('test.go', { source: 'key' });
        const chain = tab.last('chain')!.chain;
        for (let i = 0; i < 6; i++) {
          await vi.advanceTimersByTimeAsync(10_000);
          packages.pages.receive(1, { type: 'chainAlive', chain });
        }
        expect(runs).toBe(0);
        packages.pages.receive(1, { type: 'chained', chain, value: 'held', stoppedBy: 'acme.views' });
        await expect(ran).resolves.toEqual({ value: 'held', stoppedBy: 'acme.views' });
        expect(runs).toBe(0);
        packages.pages.receive(1, { type: 'proceed', chain: 999, event: {} });
        expect(tab.last('proceeded')).toMatchObject({ chain: 999, error: { code: 'failed' } });
      } finally {
        vi.useRealTimers();
      }
    });

    it('tells the person once about a handler that fails each time', () => {
      const { packages, logged } = listening(['pointer.moved']);
      for (let i = 0; i < 60; i++) packages.pages.receive(1, { type: 'handlerFailed', package: 'acme.views', name: 'pointer.moved', message: 'it failed: no' });
      expect(logged.filter((line) => line.includes('was skipped'))).toHaveLength(1);
    });

    it("runs a package's command in the tab it was asked for in, even if another is on screen once its chain is done", async () => {
      const { commands, packages, tab } = listening(['command.running']);
      let active = 1;
      packages.pages.setActive(() => active);
      const other = page(packages, 2);
      packages.pages.receive(2, { type: 'hello' });
      const ran = commands.run('acme.views.turn', { source: 'key' });
      const chain = tab.last('chain')!.chain;
      active = 2;
      packages.pages.receive(1, { type: 'proceed', chain, event: { command: 'acme.views.turn', args: {}, source: 'key' } });
      expect(tab.last('run')).toMatchObject({ command: 'acme.views.turn' });
      expect(other.last('run')).toBeUndefined();
      packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: 'turned' });
      packages.pages.receive(1, { type: 'chained', chain, value: 'turned' });
      await expect(ran).resolves.toEqual({ value: 'turned' });
    });
    it('tells the packages left in a tab about one turned off at once, with no reload to wait for', () => {
      const { packages, tab } = listening(['package.changed'], 1, { packagesJson: '{ "on": ["acme.views", "acme.other"] }' });
      packages.turnOff('acme.other');
      expect(tab.running()).toEqual(['acme.views']);
      expect(tab.last('event')).toEqual({ type: 'event', name: 'package.changed', event: { package: 'acme.other', on: false } });
    });

    it('keeps waiting on handlers that act on the answer after the command ran, while the tab says they are at work', async () => {
      vi.useFakeTimers();
      try {
        const { commands, packages, tab } = listening(['command.running']);
        commands.register({ id: 'test.go', title: 'Go', run: () => 'went' });
        const ran = commands.run('test.go', { source: 'key' });
        const chain = tab.last('chain')!.chain;
        packages.pages.receive(1, { type: 'proceed', chain, event: { command: 'test.go', args: {}, source: 'key' } });
        for (let i = 0; i < 4; i++) {
          await vi.advanceTimersByTimeAsync(10_000);
          packages.pages.receive(1, { type: 'chainAlive', chain });
        }
        packages.pages.receive(1, { type: 'chained', chain, value: 'went, and noted' });
        await expect(ran).resolves.toEqual({ value: 'went, and noted' });
      } finally {
        vi.useRealTimers();
      }
    });
    it("answers the tab's next when the command finishes, even after cadflow went ahead without a silent chain", async () => {
      vi.useFakeTimers();
      try {
        const { commands, packages, tab } = listening(['command.running']);
        commands.register({ id: 'test.go', title: 'Go', run: () => new Promise((resolve) => setTimeout(() => resolve('done'), 20_000)) });
        const ran = commands.run('test.go', { source: 'key' });
        const chain = tab.last('chain')!.chain;
        packages.pages.receive(1, { type: 'proceed', chain, event: { command: 'test.go', args: {}, source: 'key' } });
        packages.pages.receive(1, { type: 'chainAlive', chain });
        await vi.advanceTimersByTimeAsync(20_000);
        await expect(ran).resolves.toEqual({ value: 'done' });
        expect(tab.last('proceeded')).toEqual({ type: 'proceeded', chain, value: 'done' });
      } finally {
        vi.useRealTimers();
      }
    });

    it('leaves no earlier timer armed once the command answers', async () => {
      vi.useFakeTimers();
      try {
        const { commands, packages, tab } = listening(['command.running']);
        commands.register({ id: 'test.go', title: 'Go', run: () => new Promise((resolve) => setTimeout(() => resolve('went'), 12_000)) });
        const ran = commands.run('test.go', { source: 'key' });
        const chain = tab.last('chain')!.chain;
        packages.pages.receive(1, { type: 'proceed', chain, event: { command: 'test.go', args: {}, source: 'key' } });
        await vi.advanceTimersByTimeAsync(10_000);
        packages.pages.receive(1, { type: 'chainAlive', chain });
        // The command answers at 12 s; the heartbeat's timer would have ended the chain at 25 s.
        await vi.advanceTimersByTimeAsync(16_000);
        packages.pages.receive(1, { type: 'chained', chain, value: 'went, and noted' });
        await expect(ran).resolves.toEqual({ value: 'went, and noted' });
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe('Packages calling each other', () => {
  const offering = {
    ...views,
    functions: [{ id: 'acme.views.count', description: 'Counts.', errors: { 'no-parts': 'None.' } }],
    events: [{ id: 'acme.views.turned', kind: 'after', description: 'Turned.' }],
  };
  const report = { id: 'initech.report', name: 'Initech report', version: '1.0.0', developer: 'Initech', page: 'page.js', needs: [{ id: 'acme.views' }] };
  const lost = {
    id: 'initech.lost',
    name: 'Initech lost',
    version: '1.0.0',
    developer: 'Initech',
    page: 'page.js',
    needs: [{ id: 'initech.missing' }, { id: 'acme.views' }],
  };
  const optional = {
    id: 'globex.ask',
    name: 'Globex ask',
    version: '1.0.0',
    developer: 'Globex',
    page: 'page.js',
    needs: [{ id: 'initech.missing', optional: true }],
  };
  const more = { report, lost, optional };

  it('turns on a package that is on already without writing packages.json, even one with a mistake cadflow can read past', () => {
    const { packages, folder } = setUp({ packagesJson: '{ "on": ["acme.views"], } oops' });
    const before = readFileSync(join(folder, 'packages.json'), 'utf8');
    expect(packages.turnOn('acme.views').state).toBe('on');
    expect(readFileSync(join(folder, 'packages.json'), 'utf8')).toBe(before);
  });

  it('reads packages.json as it is now before deciding nothing needs writing, and checks every package it requires for a loop', () => {
    const { packages, folder } = setUp({ more: { report }, packagesJson: '{ "on": ["acme.views", "initech.report"] }' });
    // A hand edit turned Acme views off, and cadflow has not read it yet.
    writeFileSync(join(folder, 'packages.json'), '{ "on": ["initech.report"] }');
    packages.turnOn('initech.report');
    expect(readFileSync(join(folder, 'packages.json'), 'utf8')).toContain('acme.views');
    const views2 = { ...views, needs: [{ id: 'acme.other', optional: true }] };
    const other2 = { ...other, needs: [{ id: 'acme.views', optional: true }] };
    const looped = setUp({ more: { report, views: views2, other: other2 }, packagesJson: '{ "on": ["acme.views", "acme.other", "initech.report"] }' });
    expect(() => looped.packages.turnOn('initech.report')).toThrow(
      expect.objectContaining({ code: 'needs', message: expect.stringContaining('needs it back') }),
    );
  });

  it('answers with what packages.json says now when a hand edit already turned the package on', () => {
    const { packages, folder } = setUp({ more: { report } });
    // A hand edit turned both on, and cadflow has not read it yet.
    writeFileSync(join(folder, 'packages.json'), '{ "on": ["acme.views", "initech.report"] }');
    expect(packages.turnOn('initech.report').state).toBe('on');
    expect(
      packages
        .list()
        .filter((p) => p.on)
        .map((p) => p.id),
    ).toEqual(['acme.views', 'initech.report']);
  });

  it('answers with the order packages.json has now when a hand edit only reordered it', () => {
    const { packages, folder } = setUp({ packagesJson: '{ "on": ["acme.views", "acme.other"] }' });
    // A hand edit swapped the two, and cadflow has not read it yet.
    writeFileSync(join(folder, 'packages.json'), '{ "on": ["acme.other", "acme.views"] }');
    packages.turnOn('acme.views');
    expect(
      packages
        .list()
        .filter((p) => p.on)
        .map((p) => p.id),
    ).toEqual(['acme.other', 'acme.views']);
  });

  it('turns on the packages a package requires first, and refuses one whose required package is missing, naming it', () => {
    const { packages, folder } = setUp({ more });
    packages.turnOn('initech.report');
    expect(
      packages
        .list()
        .filter((p) => p.on)
        .map((p) => p.id),
    ).toEqual(['acme.views', 'initech.report']);
    expect(() => packages.turnOn('initech.lost')).toThrow(expect.objectContaining({ code: 'needs', message: expect.stringContaining('initech.missing') }));
    expect(readFileSync(join(folder, 'packages.json'), 'utf8')).not.toContain('initech.lost');
    // An optional package that is missing does not stop it.
    expect(packages.turnOn('globex.ask').state).toBe('on');
  });

  it('keeps a package from running while a package it requires is off, says which, and restarts it in place when that comes back', () => {
    const { packages } = setUp({ more: { ...more, views: offering }, packagesJson: '{ "on": ["acme.views", "initech.report"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    const sent = () => tab.last('packages')!.packages;
    expect(sent().map((p) => p.id)).toEqual(['acme.views', 'initech.report']);
    expect(sent()[0]).toMatchObject({ functions: offering.functions, events: offering.events, needs: [] });
    expect(sent()[1]?.needs).toEqual([{ id: 'acme.views', optional: false }]);
    const before = sent()[1]!.revision;

    packages.turnOff('acme.views');
    expect(packages.list().find((p) => p.id === 'initech.report')).toMatchObject({
      on: true,
      state: 'waiting',
      problem: 'It needs Acme views, which is off. It runs once Acme views does.',
    });
    packages.pages.receive(1, { type: 'hello' });
    expect(sent()).toEqual([]);

    packages.turnOn('acme.views');
    expect(sent().map((p) => p.id)).toEqual(['initech.report', 'acme.views']);
    expect(sent()[0]!.revision).toBeGreaterThan(before);
    expect(packages.list().find((p) => p.id === 'initech.report')?.state).toBe('on');
  });

  it('refuses packages that need each other, even optionally, and keeps them from running when packages.json turns them on', () => {
    const one = { ...report, id: 'aaa.one', name: 'One', needs: [{ id: 'bbb.two' }] };
    const two = { ...report, id: 'bbb.two', name: 'Two', needs: [{ id: 'aaa.one', optional: true }] };
    const { packages } = setUp({ more: { one, two } });
    // Turning on One would turn on Two, which needs One back.
    expect(() => packages.turnOn('aaa.one')).toThrow(expect.objectContaining({ code: 'needs', message: expect.stringContaining('needs it back') }));
    // Two alone runs: One is off, so nothing loops. Turning on One then closes the loop, and is refused.
    expect(packages.turnOn('bbb.two').state).toBe('on');
    expect(() => packages.turnOn('aaa.one')).toThrow(
      expect.objectContaining({
        code: 'needs',
        message: 'One needs Two, which needs it back, so neither can start first. Packages cannot need each other, even optionally.',
      }),
    );
    expect(packages.list().find((p) => p.id === 'bbb.two')?.state).toBe('on');
    // A change to packages.json that cadflow has not read yet is checked too: the file already holds One.
    const raced = setUp({ more: { one, two } });
    writeFileSync(join(raced.folder, 'packages.json'), '{ "on": ["aaa.one"] }');
    expect(() => raced.packages.turnOn('bbb.two')).toThrow(expect.objectContaining({ code: 'needs', message: expect.stringContaining('needs it back') }));
    // The refused turn-on changed nothing in cadflow: loading the edit still tells packages One came on.
    const racedTab = page(raced.packages, 1);
    raced.packages.pages.receive(1, { type: 'hello' });
    raced.packages.pages.receive(1, { type: 'listening', listeners: [{ name: 'package.changed', filter: null }] });
    raced.packages.load();
    expect(racedTab.sent.filter((m) => m.type === 'event')).toContainEqual({ type: 'event', name: 'package.changed', event: { package: 'aaa.one', on: true } });
    const edited = setUp({ more: { one, two }, packagesJson: '{ "on": ["aaa.one", "bbb.two"] }' });
    const tab = page(edited.packages, 1);
    edited.packages.pages.receive(1, { type: 'hello' });
    expect(tab.last('packages')!.packages).toEqual([]);
    expect(edited.packages.list().find((p) => p.id === 'aaa.one')).toMatchObject({
      state: 'waiting',
      problem: 'One needs Two, which needs it back, so neither can start first. Packages cannot need each other, even optionally.',
    });
  });

  it('restarts every package that requires, through others, a package that was read again', () => {
    const top = { ...report, id: 'aaa.top', needs: [{ id: 'initech.report' }] };
    const { packages } = setUp({ more: { report, top }, packagesJson: '{ "on": ["acme.views", "initech.report", "aaa.top"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    const revisionOf = (id: string) => tab.last('packages')!.packages.find((p) => p.id === id)!.revision;
    const before = revisionOf('aaa.top');
    packages.reload('acme.views');
    expect(revisionOf('initech.report')).toBeGreaterThan(before);
    expect(revisionOf('aaa.top')).toBeGreaterThan(before);
  });

  it('restarts a package when an optional package it needs restarts because one under it changed', () => {
    const asks = { ...optional, needs: [{ id: 'initech.report', optional: true }] };
    const { packages } = setUp({ more: { report, asks }, packagesJson: '{ "on": ["acme.views", "initech.report", "globex.ask"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    const revisionOf = (id: string) => tab.last('packages')!.packages.find((p) => p.id === id)!.revision;
    const before = revisionOf('globex.ask');
    packages.reload('acme.views');
    expect(revisionOf('globex.ask')).toBeGreaterThan(before);
  });

  it('restarts a package when a package it needs, even an optional one, starts running or changes', () => {
    const asks = { ...optional, needs: [{ id: 'acme.views', optional: true }] };
    const { packages } = setUp({ more: { asks }, packagesJson: '{ "on": ["globex.ask"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    const revisionOf = (id: string) => tab.last('packages')!.packages.find((p) => p.id === id)?.revision;
    const first = revisionOf('globex.ask')!;
    packages.turnOn('acme.views');
    const second = revisionOf('globex.ask')!;
    expect(second).toBeGreaterThan(first);
    packages.reload('acme.views');
    expect(revisionOf('globex.ask')).toBeGreaterThan(second);
  });

  it("lets outside programs call the toolkit's functions in the Onshape document on screen, with no package to allow", async () => {
    const { packages } = setUp({ packagesJson: '{ "on": [] }' });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    const info = packages.callFunction('cadflow.document.info', {});
    const call = tab.last('call')!;
    expect(call).toMatchObject({ function: 'cadflow.document.info', args: {} });
    expect(call).not.toHaveProperty('caller');
    packages.pages.receive(1, { type: 'result', call: call.call, value: { elementName: 'Part Studio 1' } });
    await expect(info).resolves.toEqual({ result: { elementName: 'Part Studio 1' } });
    // The toolkit's own errors come back as answers, as a package function's own do.
    const moved = packages.callFunction('cadflow.view.fit', {});
    packages.pages.receive(1, { type: 'error', call: tab.last('call')!.call, code: 'wrong-place', message: 'No 3D view.' });
    await expect(moved).resolves.toEqual({ error: { code: 'wrong-place', message: 'No 3D view.' } });
    tab.go('https://example.com/');
    await expect(packages.callFunction('cadflow.document.info', {})).rejects.toMatchObject({ code: 'not-available' });
  });

  it('calls a function in the tab the program named, whatever tab is on screen', async () => {
    const { packages } = setUp({ more: { views: offering }, packagesJson: '{ "on": ["acme.views"], "outside": ["acme.views"] }' });
    const tab = page(packages, 1);
    const shown = page(packages, 2);
    let active: number | null = 2;
    packages.pages.setActive(() => active);
    packages.pages.receive(2, { type: 'hello' });
    // It has not loaded cadflow's code yet: the call waits for it, awake, though the person goes to another tab.
    const early = packages.callFunction('cadflow.document.info', {}, 1);
    await vi.waitFor(() => expect(tab.awake).toEqual([true]));
    active = null;
    packages.pages.tabsChanged();
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    await vi.waitFor(() => expect(tab.last('call')).toMatchObject({ function: 'cadflow.document.info' }));
    packages.pages.receive(1, { type: 'result', call: tab.last('call')!.call, value: 'early' });
    await expect(early).resolves.toEqual({ result: 'early' });
    expect(tab.awake.at(-1)).toBe(false);
    // A package's own function too, once the package started there.
    const counted = packages.callFunction('acme.views.count', {}, 1);
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: tab.last('packages')!.packages[0]!.revision });
    await vi.waitFor(() => expect(tab.last('call')).toMatchObject({ function: 'acme.views.count' }));
    packages.pages.receive(1, { type: 'result', call: tab.last('call')!.call, value: 3 });
    await expect(counted).resolves.toEqual({ result: 3 });
    expect(shown.last('call')).toBeUndefined();
    // The named tab decides whether there is a document, not the one on screen.
    active = 1;
    shown.go('https://example.com/');
    await expect(packages.callFunction('cadflow.document.info', {}, 2)).rejects.toMatchObject({
      code: 'not-available',
      message: 'The tab you named is not an Onshape document.',
    });
    const info = packages.callFunction('cadflow.document.info', {}, 1);
    packages.pages.receive(1, { type: 'result', call: tab.last('call')!.call, value: { elementName: 'Part Studio 1' } });
    await expect(info).resolves.toEqual({ result: { elementName: 'Part Studio 1' } });
    // The toolkit's own not-allowed is its answer, not outside control's refusal of the same name.
    const versions = packages.callFunction('cadflow.documents.versions', { document: 'f'.repeat(24) }, 1);
    packages.pages.receive(1, {
      type: 'error',
      call: tab.last('call')!.call,
      code: 'not-allowed',
      message: 'The person cannot open that document, or it does not exist.',
    });
    await expect(versions).resolves.toEqual({ error: { code: 'not-allowed', message: 'The person cannot open that document, or it does not exist.' } });
  });

  it("holds a call into a tab just opened until its page has loaded cadflow's code, and fails it if the tab closes, crashes or leaves the screen first", async () => {
    const { packages } = setUp({ packagesJson: '{ "on": [] }' });
    const tab = page(packages, 1);
    let active = 1;
    packages.pages.setActive(() => active);
    const info = packages.callFunction('cadflow.document.info', {});
    await Promise.resolve();
    expect(tab.sent).toEqual([]);
    packages.pages.receive(1, { type: 'hello' });
    // The page is told its packages first, so its toolkit is there when the call comes.
    await vi.waitFor(() => expect(tab.sent.map((m) => m.type).slice(-2)).toEqual(['packages', 'call']));
    packages.pages.receive(1, { type: 'result', call: tab.last('call')!.call, value: { elementName: 'Part Studio 1' } });
    await expect(info).resolves.toEqual({ result: { elementName: 'Part Studio 1' } });

    page(packages, 2);
    active = 2;
    const closed = packages.callFunction('cadflow.document.info', {}, 2);
    packages.pages.detach(2);
    await expect(closed).rejects.toMatchObject({ code: 'failed', message: 'Nothing was called: the tab closed before the command finished.' });

    page(packages, 3);
    active = 3;
    const crashed = packages.callFunction('cadflow.document.info', {});
    packages.pages.gone(3);
    await expect(crashed).rejects.toMatchObject({ code: 'failed', message: 'Nothing was called: the tab stopped working before the command finished.' });

    const left = page(packages, 4);
    const other = page(packages, 5);
    active = 4;
    const switched = packages.callFunction('cadflow.document.info', {});
    active = 5;
    packages.pages.receive(4, { type: 'hello' });
    await expect(switched).rejects.toMatchObject({ code: 'not-on-screen' });
    expect(left.last('call')).toBeUndefined();
    expect(other.sent).toEqual([]);
  });

  it('keeps a named tab out of sight awake while a command waits for its package to start, and lets it go once the command ran', async () => {
    const { packages, commands } = setUp({ more: { views: offering }, packagesJson: '{ "on": ["acme.views"], "outside": ["acme.views"] }' });
    const tab = page(packages, 1);
    page(packages, 2);
    packages.pages.receive(2, { type: 'hello' });
    packages.pages.setActive(() => 2);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    const turned = commands.run('acme.views.turn', { source: 'outside', tab: 101 });
    // Out of sight, the page would start the package late: the wait keeps it awake.
    await vi.waitFor(() => expect(tab.awake).toEqual([true]));
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: tab.last('packages')!.packages[0]!.revision });
    await vi.waitFor(() => expect(tab.last('run')).toMatchObject({ command: 'acme.views.turn' }));
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: 'turned' });
    await expect(turned).resolves.toEqual({ value: 'turned' });
    expect(tab.awake.at(-1)).toBe(false);
  });

  it("holds a package's function, command or code until the package has started in the tab, and a command until Onshape has opened the document, or answers why it never will", async () => {
    const { packages, commands } = setUp({ more: { views: offering }, packagesJson: '{ "on": ["acme.views"], "outside": ["acme.views"] }' });
    const tab = page(packages, 1);
    let active = 1;
    packages.pages.setActive(() => active);
    const counted = packages.callFunction('acme.views.count', {});
    const turned = commands.run('acme.views.turn', { source: 'outside' });
    const evaluated = packages.evaluate('acme.views', 'return 1;', 1);
    packages.pages.receive(1, { type: 'hello' });
    const revision = tab.last('packages')!.packages[0]!.revision;
    packages.pages.receive(1, { type: 'opening', waits: true });
    await new Promise((resolve) => setTimeout(resolve));
    expect(tab.last('call')).toBeUndefined();
    expect(tab.last('eval')).toBeUndefined();
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision });
    await vi.waitFor(() => expect(tab.last('call')).toMatchObject({ function: 'acme.views.count' }));
    await vi.waitFor(() => expect(tab.last('eval')).toMatchObject({ package: 'acme.views' }));
    packages.pages.receive(1, { type: 'result', call: tab.last('eval')!.call, value: { result: 1 } });
    await expect(evaluated).resolves.toEqual({ result: 1 });
    packages.pages.receive(1, { type: 'result', call: tab.last('call')!.call, value: 3 });
    await expect(counted).resolves.toEqual({ result: 3 });
    // The command runs in a place, which the page knows once Onshape has opened the document.
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    await new Promise((resolve) => setTimeout(resolve));
    expect(tab.last('run')).toBeUndefined();
    packages.pages.receive(1, { type: 'opening', waits: false });
    await vi.waitFor(() => expect(tab.last('run')).toMatchObject({ command: 'acme.views.turn' }));
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call });
    await expect(turned).resolves.toEqual({ value: undefined });

    page(packages, 2);
    active = 2;
    const failing = packages.callFunction('acme.views.count', {});
    const failingCommand = commands.run('acme.views.turn', { source: 'outside' });
    packages.pages.receive(2, { type: 'hello' });
    packages.pages.receive(2, { type: 'failed', package: 'acme.views', revision, message: 'Boom.' });
    await expect(failing).rejects.toMatchObject({ code: 'package-off', message: 'Acme views did not start in this tab: Boom.' });
    await expect(failingCommand).rejects.toMatchObject({ code: 'not-available', message: 'Acme views did not start in this tab: Boom.' });

    const reloading = page(packages, 3);
    active = 3;
    reloading.load(doc);
    const reloaded = packages.callFunction('acme.views.count', {});
    reloading.load(doc);
    await expect(reloaded).rejects.toMatchObject({ code: 'failed', message: 'Nothing was called: the tab loaded again before the command finished.' });

    // Another tab coming on screen ends what waits for the tab on screen, though that tab never opens the document.
    const opening = page(packages, 4);
    active = 4;
    opening.load(doc);
    packages.pages.receive(4, { type: 'opening', waits: true });
    packages.pages.receive(4, { type: 'started', package: 'acme.views', revision });
    const unopened = commands.run('acme.views.turn', { source: 'outside' });
    const unstarted = page(packages, 5);
    unstarted.load(doc);
    active = 5;
    packages.pages.tabsChanged();
    await expect(unopened).rejects.toMatchObject({ code: 'not-available', message: 'Another tab came on screen before the call could run.' });
    const counting = packages.callFunction('acme.views.count', {});
    active = 3;
    packages.pages.tabsChanged();
    await expect(counting).rejects.toMatchObject({ code: 'not-on-screen' });
    active = 5;
    // The person stops letting programs call the package while a call waits: it is refused.
    const refused = packages.callFunction('acme.views.count', {});
    packages.allowOutside('acme.views', false);
    packages.pages.receive(5, { type: 'started', package: 'acme.views', revision });
    await expect(refused).rejects.toMatchObject({ code: 'not-allowed' });
    expect(unstarted.last('call')).toBeUndefined();
    active = 3;

    // A package turned off while its command waits takes the command with it.
    const off = commands.run('acme.views.turn', { source: 'outside' });
    packages.turnOff('acme.views');
    await expect(off).rejects.toMatchObject({ code: 'command-not-found' });
    expect(packages.describeCommand('acme.views.turn')).toMatchObject({ unavailable: { code: 'package-off' } });
    expect(reloading.last('run')).toBeUndefined();
  });

  it('runs the version of a command its package reloaded to while an outside call waited for it to start', async () => {
    const { folder, commands, packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    const revision = () => tab.last('packages')!.packages.find((p) => p.id === 'acme.views')!.revision;
    const before = revision();
    const turned = commands.run('acme.views.turn', { source: 'outside' });
    writeFileSync(join(folder, 'packages', 'views', 'page.js'), 'cadflow.log("again");');
    packages.load();
    expect(revision()).not.toBe(before);
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: revision() });
    await vi.waitFor(() => expect(tab.last('run')).toMatchObject({ command: 'acme.views.turn' }));
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: 'turned' });
    await expect(turned).resolves.toEqual({ value: 'turned' });
  });

  it('refuses a call that named a tab once the command it waited for runs in the app instead', async () => {
    const { folder, commands, packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    const turned = commands.run('acme.views.turn', { source: 'outside', tab: 101 });
    const files = join(folder, 'packages', 'views');
    writeFileSync(join(files, 'host.js'), '// host');
    writeFileSync(join(files, 'manifest.json'), JSON.stringify({ ...views, host: 'host.js', commands: [{ ...views.commands[0], places: ['app'] }] }));
    packages.load();
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: tab.last('packages')!.packages[0]!.revision });
    await expect(turned).rejects.toMatchObject({ code: 'not-in-tab' });
  });

  it('does not find a command whose manifest broke while an outside call waited for it to start', async () => {
    const { folder, commands, packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    const turned = commands.run('acme.views.turn', { source: 'outside' });
    writeFileSync(join(folder, 'packages', 'views', 'manifest.json'), '{ "id": "acme.views" }');
    packages.load();
    await expect(turned).rejects.toMatchObject({ code: 'command-not-found' });
    // What commands.run and a run answer from then on.
    expect(packages.unusableOwner('acme.views.turn')).toMatchObject({ code: 'package-off' });
  });

  it("lets outside programs call a package's functions only once the person allows it, in packages.json", async () => {
    const { packages, folder } = setUp({ more: { views: offering }, packagesJson: '{ "on": ["acme.views"] }' });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: tab.last('packages')!.packages[0]!.revision });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    await expect(packages.callFunction('acme.views.count', {})).rejects.toMatchObject({ code: 'not-allowed' });
    expect(packages.list()[0]?.outside).toBe(false);

    packages.allowOutside('acme.views', true);
    expect(readFileSync(join(folder, 'packages.json'), 'utf8')).toContain('"outside": [\n    "acme.views"\n  ]');
    expect(packages.list()[0]).toMatchObject({
      outside: true,
      functions: [{ id: 'acme.views.count', description: 'Counts.' }],
      events: [{ id: 'acme.views.turned', kind: 'after' }],
    });
    const answered = packages.callFunction('acme.views.count', { view: 'top' });
    const call = tab.last('call')!;
    expect(call).toMatchObject({ function: 'acme.views.count', args: { view: 'top' } });
    packages.pages.receive(1, { type: 'result', call: call.call, value: { count: 3 } });
    await expect(answered).resolves.toEqual({ result: { count: 3 } });

    // Its own listed error comes back as an answer; cadflow's come back as errors with their code.
    const own = packages.callFunction('acme.views.count', {});
    packages.pages.receive(1, { type: 'error', call: tab.last('call')!.call, code: 'no-parts', message: 'None.' });
    await expect(own).resolves.toEqual({ error: { code: 'no-parts', message: 'None.' } });
    const off = packages.callFunction('acme.views.count', {});
    packages.pages.receive(1, { type: 'error', call: tab.last('call')!.call, code: 'invalid-args', message: 'view: wrong.' });
    await expect(off).rejects.toMatchObject({ code: 'invalid-args', message: 'view: wrong.' });

    await expect(packages.callFunction('acme.views.nothing', {})).rejects.toMatchObject({ code: 'function-not-found' });
    await expect(packages.callFunction('initech.none.count', {})).rejects.toMatchObject({ code: 'package-not-found' });
    // Not in an Onshape document, no package runs there.
    tab.go('https://example.com/');
    await expect(packages.callFunction('acme.views.count', {})).rejects.toMatchObject({ code: 'not-available' });
    // A hand edit may list it twice: turning it off takes both.
    writeFileSync(join(folder, 'packages.json'), '{ "on": ["acme.views"], "outside": [7, "acme.views", "acme.other", "acme.views"] }');
    packages.load();
    expect(packages.allowOutside('acme.views', false).outside).toBe(false);
    expect(packages.list().find((p) => p.id === 'acme.other')?.outside).toBe(true);

    // A hand edit allowed it again, and cadflow has not read it yet: stopping it still takes it out of the file.
    writeFileSync(join(folder, 'packages.json'), '{ "on": ["acme.views"], "outside": ["acme.views"] }');
    expect(packages.allowOutside('acme.views', false).outside).toBe(false);
    expect(readFileSync(join(folder, 'packages.json'), 'utf8')).not.toContain('"acme.views" ]');
    packages.load();
    expect(packages.list()[0]?.outside).toBe(false);
    await expect(packages.callFunction('acme.views.count', {})).rejects.toMatchObject({ code: 'not-allowed' });
  });
});

describe('Packages with hosts', () => {
  const parts = {
    id: 'acme.parts',
    name: 'Acme parts',
    version: '1.0.0',
    developer: 'Acme',
    page: 'page.js',
    host: 'host.js',
    asks: { data: true },
    commands: [
      { id: 'acme.parts.tally', title: 'Tally the parts', places: ['app'] },
      { id: 'acme.parts.mark', title: 'Mark the part', places: ['app'] },
    ],
    functions: [
      {
        id: 'acme.parts.read',
        description: 'Reads a file in the parts folder.',
        host: true,
        args: { type: 'object', properties: { file: { type: 'string' } }, required: ['file'] },
        result: { type: 'string' },
        errors: { 'no-file': 'There is no such file.' },
      },
      { id: 'acme.parts.stock', description: 'Asks acme.stock.', host: true },
      { id: 'acme.parts.key', description: 'Reads a secret.', host: true },
      { id: 'acme.parts.label', description: 'Labels the part in the tab.' },
      { id: 'acme.parts.relabel', description: 'Labels the part again, from the host.', host: true },
    ],
    settings: [
      { id: 'acme.parts.folder', title: 'Parts folder', type: 'folder' },
      { id: 'acme.parts.token', title: 'Token', type: 'secret' },
    ],
    needs: [{ id: 'acme.stock' }],
  };
  const partsHost = `
    const folder = () => cadflow.settings.get('acme.parts.folder');
    cadflow.functions.handle('acme.parts.read', async (args) => {
      if (args.file === 'number') return 5;
      if (args.file === 'pick') return cadflow.files.read(await cadflow.files.pick());
      if (args.file === 'count') return new Promise((resolve) => {
        const note = cadflow.screen.progress('Counting', { onCancel: () => resolve('canceled') });
        note.update('Counting 1 of 3', 1 / 3);
      });
      if (args.file === 'none' || args.file === 'odd') { const e = new Error('Not there.'); e.code = args.file === 'none' ? 'no-file' : 'odd'; throw e; }
      return cadflow.files.read(folder() + '/' + args.file);
    });
    cadflow.functions.handle('acme.parts.stock', () => cadflow.functions.call('acme.stock.count'));
    cadflow.functions.handle('acme.parts.key', async () => {
      const before = await cadflow.secrets.get('acme.parts.token');
      await cadflow.secrets.set('acme.parts.token', 'tk-' + before);
      let seen = 'nothing';
      try { cadflow.settings.get('acme.parts.token'); } catch (e) { seen = e.code; }
      return { before, after: await cadflow.secrets.get('acme.parts.token'), seen };
    });
    cadflow.commands.handle('acme.parts.tally', async () => (await cadflow.files.list(folder())).length);
    cadflow.commands.handle('acme.parts.mark', () => cadflow.functions.call('acme.parts.label', {}));
    cadflow.functions.handle('acme.parts.relabel', () => cadflow.functions.call('acme.parts.label', {}));`;
  const stock = {
    id: 'acme.stock',
    name: 'Acme stock',
    version: '1.0.0',
    developer: 'Acme',
    page: 'page.js',
    host: 'host.js',
    functions: [{ id: 'acme.stock.count', description: 'Counts.', host: true }],
  };
  const reader = { id: 'initech.reader', name: 'Initech reader', version: '1.0.0', developer: 'Initech', page: 'page.js', needs: [{ id: 'acme.parts' }] };

  function withHosts(
    packagesJson = '{ "on": ["acme.stock", "acme.parts", "initech.reader"] }',
    picks: (folder: string) => string | Promise<string> = () => '',
  ) {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-user-'));
    for (const [name, manifest, host] of [
      ['parts', parts, partsHost],
      ['stock', stock, "cadflow.functions.handle('acme.stock.count', () => 12);"],
      ['reader', reader, ''],
    ] as const) {
      mkdirSync(join(folder, 'packages', name), { recursive: true });
      writeFileSync(join(folder, 'packages', name, 'manifest.json'), JSON.stringify(manifest));
      writeFileSync(join(folder, 'packages', name, 'page.js'), '');
      writeFileSync(join(folder, 'packages', name, 'host.js'), host);
    }
    writeFileSync(join(folder, 'packages.json'), packagesJson);
    const chosen = mkdtempSync(join(tmpdir(), 'cadflow-parts-'));
    writeFileSync(join(chosen, 'bolts.csv'), 'bolt,4');
    const commands = new Commands();
    const settings = new Settings([], join(folder, 'settings.json'), memorySecrets());
    settings.load();
    const keymap = new Keymap(commands, join(folder, 'keys.json'), 'win32');
    keymap.load();
    const made: FakeHostProcess[] = [];
    const packages = new Packages({
      userFolder: folder,
      commands,
      settings,
      keymap,
      log: () => {},
      onChange: () => {},
      hosts: {
        spawn: () => {
          const fake = new FakeHostProcess();
          made.push(fake);
          return fake;
        },
        pick: async () => picks(folder),
      },
    });
    packages.load();
    return { folder, chosen, commands, settings, packages, made };
  }

  it('lists what a host asks for, and its host, which waits until something needs it', () => {
    const { packages } = withHosts('{ "on": ["acme.stock", "acme.parts"] }');
    expect(packages.info('acme.parts').reaches).toEqual([
      expect.stringContaining('Onshape document tabs'),
      expect.stringContaining('A process of its own'),
      expect.stringContaining('data/acme.parts'),
      expect.stringContaining('Parts folder'),
    ]);
    expect(packages.info('acme.parts').host).toEqual({ state: 'stopped' });
    expect(packages.info('initech.reader').host).toBeUndefined();
  });

  it('runs a command in the app place in the host, with no tab open', async () => {
    const { packages, commands, settings, chosen, made } = withHosts();
    settings.set('acme.parts.folder', chosen);
    expect(commands.available('acme.parts.tally')).toBe(true);
    expect(await commands.run('acme.parts.tally', { source: 'outside' })).toEqual({ value: 1 });
    expect(packages.info('acme.parts').host).toEqual({ state: 'running', pid: made[0]!.pid });
  });

  it('answers a host function to page code in a tab, checked as a call between packages', async () => {
    const { packages, settings, chosen } = withHosts();
    settings.set('acme.parts.folder', chosen);
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    expect(tab.last('packages')?.hosts.map((h) => h.id)).toEqual(['acme.stock', 'acme.parts']);
    const ask = (call: number, from: string, file: string) => {
      packages.pages.receive(1, { type: 'hostCall', call, package: from, function: 'acme.parts.read', args: { file } });
      return tab.answer(call);
    };
    expect(await ask(1, 'initech.reader', 'bolts.csv')).toEqual({ type: 'answer', call: 1, value: 'bolt,4' });
    expect(await ask(2, 'acme.parts', 'none')).toEqual({ type: 'answer', call: 2, error: { code: 'no-file', message: 'Not there.' } });
    expect(await ask(3, 'initech.reader', 'odd')).toEqual({ type: 'answer', call: 3, error: { code: 'failed', message: 'Not there.' } });
    expect(await ask(4, 'initech.reader', 'number')).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('manifest does not allow') } });
    expect(await ask(5, 'acme.stock', 'bolts.csv')).toMatchObject({ error: { code: 'not-needed' } });
    packages.pages.receive(1, { type: 'hostCall', call: 6, package: 'initech.reader', function: 'acme.parts.read', args: {} });
    expect(await tab.answer(6)).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('lets host code read and set its own secret, which host settings never carry', async () => {
    const { packages, settings } = withHosts();
    settings.set('acme.parts.token', 'one');
    packages.allowOutside('acme.parts', true);
    expect(await packages.callFunction('acme.parts.key', {})).toEqual({ result: { before: 'one', after: 'tk-one', seen: 'not-available' } });
    expect(settings.secret('acme.parts.token')).toBe('tk-one');
  });

  it("says which program a host's call into a tab is for, and none once the program's call is over", async () => {
    const { packages, commands } = withHosts();
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.setActive(() => 1);
    const labels = () => tab.sent.filter((m): m is Extract<MainToPage, { type: 'call' }> => m.type === 'call' && m.function === 'acme.parts.label');
    // The program's command starts the host, whose call into the tab is the program's.
    const marked = onBehalfOf(['p1'], () => commands.run('acme.parts.mark', { source: 'outside' }));
    const first = await vi.waitUntil(() => labels()[0]);
    expect(first).toMatchObject({ outside: ['p1'] });
    packages.pages.receive(1, { type: 'result', call: first.call, value: 'marked' });
    expect(await marked).toEqual({ value: 'marked' });
    // The person's own command, through the host the program started, is nobody else's.
    void commands.run('acme.parts.mark', { source: 'key' }).catch(() => {});
    expect(await vi.waitUntil(() => labels()[1])).not.toHaveProperty('outside');
  });

  it("counts a tab's host call for the program whose call runs in the tab, wherever the host's call goes next", async () => {
    const { packages } = withHosts();
    const first = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    const second = page(packages, 2);
    packages.pages.receive(2, { type: 'hello' });
    let active = 1;
    packages.pages.setActive(() => active);
    const labels = (tab: typeof first) =>
      tab.sent.filter((m): m is Extract<MainToPage, { type: 'call' }> => m.type === 'call' && m.function === 'acme.parts.label');
    // A program calls page code in the first tab, which calls the host; the program then switches tabs.
    packages.allowOutside('acme.parts', true);
    packages.pages.receive(1, {
      type: 'started',
      package: 'acme.parts',
      revision: first.last('packages')!.packages.find((p) => p.id === 'acme.parts')!.revision,
    });
    void onBehalfOf(['p1'], () => packages.callFunction('acme.parts.label', {})).catch(() => {});
    expect(labels(first)[0]).toMatchObject({ outside: ['p1'] });
    active = 2;
    packages.pages.receive(1, { type: 'hostCall', call: 1, package: 'acme.parts', function: 'acme.parts.relabel', args: {} });
    const relabel = await vi.waitUntil(() => labels(second)[0]);
    expect(relabel).toMatchObject({ outside: ['p1'] });
    packages.pages.receive(2, { type: 'result', call: relabel.call, value: null });
    await vi.waitUntil(() => first.sent.find((m) => m.type === 'answer' && m.call === 1));
    // Once that host call is over, one with no program's call running in its tab is the person's.
    packages.pages.receive(2, { type: 'hostCall', call: 2, package: 'acme.parts', function: 'acme.parts.relabel', args: {} });
    expect(await vi.waitUntil(() => labels(second)[1])).not.toHaveProperty('outside');
    // Unless the tab says a program's work still runs there, as after cadflow stopped waiting on it.
    packages.pages.receive(2, { type: 'hostCall', call: 3, package: 'acme.parts', function: 'acme.parts.relabel', args: {}, outside: ['p2'] });
    expect(await vi.waitUntil(() => labels(second)[2])).toMatchObject({ outside: ['p2'] });
  });

  it("logs a host function that threw at its place in the developer's source, through the host file's source map", async () => {
    const { folder, packages } = withHosts();
    const stock = join(folder, 'packages', 'stock');
    writeFileSync(
      join(stock, 'host.js'),
      "cadflow.functions.handle('acme.stock.count', () => count());\nfunction count() {\n  throw new Error('No stock.');\n}\n//# sourceMappingURL=host.js.map\n",
    );
    // Each line of host.js from the same line of src/host.ts.
    writeFileSync(join(stock, 'host.js.map'), JSON.stringify({ version: 3, sources: ['src/host.ts'], names: [], mappings: 'AAAA;AACA;AACA;AACA' }));
    packages.reload('acme.stock');
    packages.allowOutside('acme.stock', true);
    await expect(packages.callFunction('acme.stock.count', {})).rejects.toMatchObject({ code: 'failed', message: 'No stock.' });
    const { entries } = await packages.log('acme.stock', { limit: 10, wait: false });
    expect(entries.find((e) => e.kind === 'function')).toMatchObject({
      name: 'acme.stock.count',
      error: { code: 'failed', message: 'No stock.', at: expect.stringMatching(/^src\/host\.ts:3:\d+$/) },
    });
  });

  it('calls a host function of a package it needs from host code', async () => {
    const { packages } = withHosts();
    packages.allowOutside('acme.parts', true);
    expect(await packages.callFunction('acme.parts.stock', {})).toEqual({ result: 12 });
  });

  it('lets an outside program call a host function with no tab open, once the person allows it', async () => {
    const { packages, settings, chosen } = withHosts();
    settings.set('acme.parts.folder', chosen);
    await expect(packages.callFunction('acme.parts.read', { file: 'bolts.csv' })).rejects.toMatchObject({ code: 'not-allowed' });
    packages.allowOutside('acme.parts', true);
    expect(await packages.callFunction('acme.parts.read', { file: 'bolts.csv' })).toEqual({ result: 'bolt,4' });
    expect(await packages.callFunction('acme.parts.read', { file: 'none' })).toEqual({ error: { code: 'no-file', message: 'Not there.' } });
  });

  it('grants the folder the person chose, starts afresh when it changes, and stops the host when the package is turned off', async () => {
    const { packages, settings, chosen, made } = withHosts();
    packages.allowOutside('acme.parts', true);
    await expect(packages.callFunction('acme.parts.read', { file: 'bolts.csv' })).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringContaining('outside the folders it was given'),
    });
    settings.set('acme.parts.folder', chosen);
    expect(made[0]!.alive).toBe(false);
    expect(await packages.callFunction('acme.parts.read', { file: 'bolts.csv' })).toEqual({ result: 'bolt,4' });
    packages.turnOff('acme.parts');
    expect(made[1]!.alive).toBe(false);
    expect(packages.info('acme.parts').host).toBeUndefined();
  });

  it('starts the host afresh with the new code when a folder loaded in place rebuilds its host code', async () => {
    const { packages } = withHosts('{ "on": [] }');
    const working = mkdtempSync(join(tmpdir(), 'cadflow-working-'));
    const answer = (n: number) => `cadflow.functions.handle('globex.count.get', () => ${n});`;
    writeFileSync(
      join(working, 'manifest.json'),
      JSON.stringify({
        id: 'globex.count',
        name: 'Globex count',
        version: '1.0.0',
        developer: 'Globex',
        host: 'host.js',
        functions: [{ id: 'globex.count.get', description: 'Answers a number.', host: true }],
      }),
    );
    writeFileSync(join(working, 'host.js'), answer(1));
    packages.addFolder(working);
    packages.turnOn('globex.count');
    packages.allowOutside('globex.count', true);
    expect(await packages.callFunction('globex.count.get', {})).toEqual({ result: 1 });
    packages.watch(() => {});
    try {
      writeFileSync(
        join(working, 'host.js'),
        `${answer(2)}
`,
      );
      await vi.waitFor(async () => expect(await packages.callFunction('globex.count.get', {})).toEqual({ result: 2 }), { timeout: 2000 });
    } finally {
      packages.closeWatchers();
    }
  });

  it('refuses a chosen folder that holds the user folder, or is inside its packages or data', () => {
    const { settings, folder } = withHosts();
    for (const path of [folder, dirname(folder), join(folder, 'packages', 'parts'), join(folder, 'data')]) {
      expect(() => settings.set('acme.parts.folder', path)).toThrow(expect.objectContaining({ code: 'invalid-value' }));
    }
    settings.set('acme.parts.folder', join(folder, 'parts'));
  });

  it("shows a host's progress note in each tab, named for its package, and cancels it from the tab, the palette or outside control", async () => {
    const { packages, commands, made } = withHosts();
    packages.allowOutside('acme.parts', true);
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    expect(commands.available('app.stop')).toBe(false);
    await expect(commands.run('app.stop', { source: 'outside' })).rejects.toMatchObject({ code: 'not-available' });
    const count = () => packages.callFunction('acme.parts.read', { file: 'count' });
    let counting = count();
    await vi.waitUntil(() => tab.last('hostTasks')?.tasks[0]?.done !== undefined);
    expect(tab.last('hostTasks')).toEqual({
      type: 'hostTasks',
      tasks: [{ id: 'acme.parts/1', text: 'Acme parts: Counting 1 of 3', done: 1 / 3, cancelable: true }],
    });
    expect(commands.available('app.stop')).toBe(true);
    // The note's own Cancel, in the tab.
    packages.pages.receive(1, { type: 'cancelHostTask', id: 'acme.parts/1' });
    expect(await counting).toEqual({ result: 'canceled' });
    await vi.waitUntil(() => tab.last('hostTasks')?.tasks.length === 0);
    // The palette, a key and outside control all run the command.
    for (const source of ['shell', 'key', 'outside'] as const) {
      counting = count();
      await vi.waitUntil(() => commands.available('app.stop'));
      await commands.run('app.stop', { source });
      expect(await counting).toEqual({ result: 'canceled' });
    }
    expect(commands.available('app.stop')).toBe(false);
    // A host that stops takes its note from the tab.
    const stopping = count().catch((error: unknown) => error);
    await vi.waitUntil(() => packages.hosts.tasks().length === 1);
    const id = packages.hosts.tasks()[0]!.id;
    await vi.waitUntil(() => tab.last('hostTasks')?.tasks[0]?.id === id);
    made.at(-1)!.kill();
    await vi.waitUntil(() => tab.last('hostTasks')?.tasks.length === 0);
    expect(await stopping).toMatchObject({ message: expect.stringContaining('quit unexpectedly') });
  });

  it('stops the step in the tab on screen before a host task, and the host task once no step runs', async () => {
    const { packages, commands } = withHosts();
    packages.allowOutside('acme.parts', true);
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    const counting = packages.callFunction('acme.parts.read', { file: 'count' });
    await vi.waitUntil(() => commands.available('app.stop'));
    packages.pages.receive(1, { type: 'step', step: { package: 'acme.parts', place: 'partStudio', done: 1, of: 3 } });
    await commands.run('app.stop', { source: 'shell' });
    expect(tab.last('stopStep')).toEqual({ type: 'stopStep' });
    expect(packages.hosts.tasks()).toHaveLength(1);
    packages.pages.receive(1, { type: 'step', step: null });
    await commands.run('app.stop', { source: 'shell' });
    expect(await counting).toEqual({ result: 'canceled' });
  });

  // Canceling the task lets the package's own code end the command it serves; ending a call leaves its code running.
  it('cancels a host task before it ends a call in the tab on screen', async () => {
    const { packages, commands } = withHosts();
    packages.allowOutside('acme.parts', true);
    page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    const call = packages.pages.callFunction('cadflow.document.info', {}).catch((error: unknown) => error);
    const counting = packages.callFunction('acme.parts.read', { file: 'count' });
    // Both can be stopped before the first Stop.
    await vi.waitUntil(() => packages.hosts.tasks().length === 1 && packages.pages.newestCall(false) !== null, { timeout: 3000 });
    await commands.run('app.stop', { source: 'shell' });
    expect(await counting).toEqual({ result: 'canceled' });
    expect(packages.pages.newestCall(false)).not.toBeNull();
    await commands.run('app.stop', { source: 'shell' });
    expect(await call).toMatchObject({ code: 'canceled' });
  });

  it("refuses a file the person picked inside cadflow's own user folder, and reads one outside it", async () => {
    const outside = join(mkdtempSync(join(tmpdir(), 'cadflow-picked-')), 'bolts.csv');
    writeFileSync(outside, 'bolt,9');
    let pick = (folder: string) => join(folder, 'packages.json');
    const { packages } = withHosts(undefined, (folder) => pick(folder));
    packages.allowOutside('acme.parts', true);
    await expect(packages.callFunction('acme.parts.read', { file: 'pick' })).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringContaining('your user folder'),
    });
    pick = () => outside;
    expect(await packages.callFunction('acme.parts.read', { file: 'pick' })).toEqual({ result: 'bolt,9' });
  });

  it("lets a page command wait as long as the person takes in its host's file dialog", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const outside = join(mkdtempSync(join(tmpdir(), 'cadflow-picked-')), 'bolts.csv');
      writeFileSync(outside, 'bolt,9');
      let choose: (path: string) => void = () => {};
      const { packages } = withHosts(undefined, () => new Promise((resolve) => (choose = resolve)));
      const tab = page(packages, 1);
      packages.pages.receive(1, { type: 'hello' });
      let done = false;
      const run = packages.pages.run('acme.parts', 'acme.parts.save', {}, packages.pages.target(1)).finally(() => (done = true));
      run.catch(() => {});
      // Its page code saves through its host, which asks the person where.
      packages.pages.receive(1, { type: 'hostCall', call: 1, package: 'acme.parts', function: 'acme.parts.read', args: { file: 'pick' } });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(done).toBe(false);
      choose(outside);
      expect(await tab.answer(1)).toEqual({ type: 'answer', call: 1, value: 'bolt,9' });
      packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: 'saved' });
      expect(await run).toBe('saved');
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a new file picked to save behind a folder link into the user folder', async () => {
    const links = mkdtempSync(join(tmpdir(), 'cadflow-links-'));
    try {
      const { packages } = withHosts(undefined, (folder) => {
        symlinkSync(folder, join(links, 'into'), 'junction');
        return join(links, 'into', 'new.csv');
      });
      packages.allowOutside('acme.parts', true);
      await expect(packages.callFunction('acme.parts.read', { file: 'pick' })).rejects.toMatchObject({ message: expect.stringContaining('your user folder') });
    } finally {
      rmSync(links, { recursive: true, force: true });
    }
  });

  it('refuses a file picked to save that is a link to what is not yet in the user folder', async () => {
    const links = mkdtempSync(join(tmpdir(), 'cadflow-links-'));
    try {
      const { packages } = withHosts(undefined, (folder) => {
        symlinkSync(join(folder, 'not-yet'), join(links, 'into'), 'junction');
        return join(links, 'into');
      });
      packages.allowOutside('acme.parts', true);
      await expect(packages.callFunction('acme.parts.read', { file: 'pick' })).rejects.toMatchObject({ message: expect.stringContaining('your user folder') });
    } finally {
      rmSync(links, { recursive: true, force: true });
    }
  });
});

describe('Packages with tabs of their own', () => {
  const tabbed = {
    id: 'acme.tabs',
    name: 'Acme tabs',
    version: '1.0.0',
    developer: 'Acme',
    page: 'page.js',
    settings: [
      { id: 'acme.tabs.title', title: 'Title', type: 'text', default: 'Parts' },
      { id: 'acme.tabs.token', title: 'Token', type: 'secret' },
    ],
    tabs: [{ id: 'acme.tabs.parts', title: 'Parts browser', page: 'tabs/parts.html', keys: ['Alt+Shift+P'] }],
  };
  function withTab() {
    const set = setUp({ more: { tabs: tabbed } });
    mkdirSync(join(set.folder, 'packages', 'tabs', 'tabs'));
    writeFileSync(join(set.folder, 'packages', 'tabs', 'tabs', 'parts.html'), '<title>Parts</title>');
    writeFileSync(join(set.folder, 'packages', 'tabs', 'tabs', 'parts.css'), 'body {}');
    writeFileSync(join(set.folder, 'packages', 'secret.txt'), "not the package's");
    set.packages.load();
    return set;
  }

  it('names a tab whose page is missing as a problem with the manifest', () => {
    const { packages } = setUp({ more: { tabs: tabbed } });
    expect(packages.list().find((p) => p.id === 'acme.tabs')?.problem).toContain('tabs/parts.html is not in the package folder');
  });

  it('names a tab whose page links to a file outside the package folder as a problem with the manifest', () => {
    const { packages, folder } = setUp({ more: { tabs: tabbed } });
    // A folder link, which Windows makes without an administrator, as a junction.
    mkdirSync(join(folder, 'outside'));
    writeFileSync(join(folder, 'outside', 'parts.html'), '<title>Outside</title>');
    symlinkSync(join(folder, 'outside'), join(folder, 'packages', 'tabs', 'tabs'), 'junction');
    packages.load();
    expect(packages.list().find((p) => p.id === 'acme.tabs')?.problem).toContain('tabs/parts.html is not in the package folder');
  });

  it('names a tab whose page is a folder as a problem with the manifest', () => {
    const { packages, folder } = setUp({ more: { tabs: tabbed } });
    mkdirSync(join(folder, 'packages', 'tabs', 'tabs', 'parts.html'), { recursive: true });
    packages.load();
    expect(packages.list().find((p) => p.id === 'acme.tabs')?.problem).toContain('tabs/parts.html is not in the package folder');
  });

  it('gives each tab a command to show it and one to close it, only while the package is on', async () => {
    const { commands, packages } = withTab();
    const open = new Set<string>();
    packages.ownTabs = {
      show: async (url) => void open.add(url),
      close: async (url) => void open.delete(url),
      isOpen: (url) => open.has(url),
      closeAll: (id) => open.forEach((url) => url.startsWith(`cadflow-package://${id}/`) && open.delete(url)),
    };
    expect(commands.has('acme.tabs.parts.show')).toBe(false);
    packages.turnOn('acme.tabs');
    const listed = () => commands.list([]).filter((c) => c.id.startsWith('acme.tabs.parts.'));
    expect(listed()).toMatchObject([
      { id: 'acme.tabs.parts.show', title: 'Show Parts browser', package: 'acme.tabs', available: true },
      { id: 'acme.tabs.parts.close', title: 'Close Parts browser', package: 'acme.tabs', available: false },
    ]);
    await commands.run('acme.tabs.parts.show', { source: 'outside' });
    expect([...open]).toEqual(['cadflow-package://acme.tabs/tabs/parts.html']);
    expect(listed()[1]?.available).toBe(true);
    await commands.run('acme.tabs.parts.close', { source: 'outside' });
    expect(open.size).toBe(0);
    // Listed with its package's commands, so its page code can offer them, as on a top-row button.
    expect(packages.list().find((p) => p.id === 'acme.tabs')?.commands).toContainEqual({
      id: 'acme.tabs.parts.show',
      title: 'Show Parts browser',
      places: ['app'],
      keys: ['Alt+Shift+P'],
    });
    expect(packages.list().find((p) => p.id === 'acme.tabs')?.commands).toContainEqual({
      id: 'acme.tabs.parts.close',
      title: 'Close Parts browser',
      places: ['app'],
      keys: [],
    });
    const tab = page(packages, 1);
    tab.load(doc);
    expect(tab.last('packages')?.packages.find((p) => p.id === 'acme.tabs')?.commands).toContainEqual({
      id: 'acme.tabs.parts.show',
      title: 'Show Parts browser',
    });
    await commands.run('acme.tabs.parts.show', { source: 'outside' });
    packages.turnOff('acme.tabs');
    expect(commands.has('acme.tabs.parts.show')).toBe(false);
    expect(open.size).toBe(0);
  });

  it('serves the files of a package that runs from its own folder, and nothing outside it', () => {
    const { folder, packages } = withTab();
    expect(packages.tabFile('acme.tabs', 'tabs/parts.html')).toBeNull();
    packages.turnOn('acme.tabs');
    expect(packages.tabFile('acme.tabs', 'tabs/parts.css')).toBe(join(folder, 'packages', 'tabs', 'tabs', 'parts.css'));
    expect(packages.tabFile('acme.tabs', '../secret.txt')).toBeNull();
    expect(packages.tabFile('acme.tabs', 'tabs/../../secret.txt')).toBeNull();
    expect(packages.tabFile('acme.tabs', 'tabs/missing.css')).toBeNull();
    expect(packages.tabFile('acme.views', 'page.js')).toBeNull();
  });

  it("answers a tab's calls as its package: its own settings, the log, and functions it may call", async () => {
    const { packages, logged } = withTab();
    packages.turnOn('acme.tabs');
    expect(await packages.tabCall('acme.tabs', { type: 'setting', id: 'acme.tabs.title' })).toEqual({ value: 'Parts' });
    expect(await packages.tabCall('acme.tabs', { type: 'setting', id: 'acme.other.secret' })).toMatchObject({ error: { code: 'setting-not-found' } });
    expect(await packages.tabCall('acme.tabs', { type: 'setting', id: 'acme.tabs.token' })).toMatchObject({ error: { code: 'not-available' } });
    expect(await packages.tabCall('acme.tabs', { type: 'call', function: 'acme.other.read', args: {} })).toMatchObject({ error: { code: 'not-needed' } });
    await packages.tabCall('acme.tabs', { type: 'log', level: 'info', text: 'opened' });
    expect(logged).toContain('acme.tabs: opened');
    packages.turnOff('acme.tabs');
    expect(await packages.tabCall('acme.tabs', { type: 'setting', id: 'acme.tabs.title' })).toMatchObject({ error: { code: 'package-off' } });
    // Its own commands.run names its own package being off as revoked, as page and host code do.
    expect(await packages.tabCall('acme.tabs', { type: 'command', id: 'acme.tabs.parts.show', args: {} })).toMatchObject({ error: { code: 'revoked' } });
  });

  it("runs its package's own commands for a tab, and no other", async () => {
    const { commands, packages } = withTab();
    const opened: string[] = [];
    packages.ownTabs = { show: async (url) => (opened.push(url), 'opened'), close: async () => {}, isOpen: () => false, closeAll: () => {} };
    let ranOther = false;
    commands.register({ id: 'tabs.new', title: 'New tab', run: () => void (ranOther = true) });
    packages.turnOn('acme.tabs');
    expect(await packages.tabCall('acme.tabs', { type: 'command', id: 'acme.tabs.parts.show', args: {} })).toEqual({ value: { result: 'opened' } });
    expect(opened).toEqual(['cadflow-package://acme.tabs/tabs/parts.html']);
    // A tab of its own handles no command, so it is never part of a loop: two calls at once both run.
    const both = [
      packages.tabCall('acme.tabs', { type: 'command', id: 'acme.tabs.parts.show', args: {} }),
      packages.tabCall('acme.tabs', { type: 'command', id: 'acme.tabs.parts.show', args: {} }),
    ];
    expect(await Promise.all(both)).toEqual([{ value: { result: 'opened' } }, { value: { result: 'opened' } }]);
    expect(await packages.tabCall('acme.tabs', { type: 'command', id: 'tabs.new', args: {} })).toMatchObject({ error: { code: 'protected' } });
    // The tab it names reaches the command, which runs anywhere, so it says it takes none.
    expect(await packages.tabCall('acme.tabs', { type: 'command', id: 'acme.tabs.parts.show', args: {}, tab: 101 })).toMatchObject({
      error: { code: 'not-in-tab' },
    });
    expect(await packages.tabCall('acme.tabs', { type: 'command', id: 'acme.tabs.none', args: {} })).toMatchObject({ error: { code: 'command-not-found' } });
    expect(ranOther).toBe(false);
  });
});

describe('outside control', () => {
  const docId = '0123456789abcdef01234567';

  it('hears the place, documents opening and closing and the events cadflow sends, with no package listening', () => {
    const { packages } = setUp();
    const heard: [string, unknown, number | undefined][] = [];
    packages.pages.setOutside((name, event, page) => heard.push([name, event, page]));
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    packages.pages.emit('package.changed', { package: 'acme.views', on: true });
    tab.go('https://cad.onshape.com/documents/fedcba9876543210fedcba98/w/0123456789abcdef01234567/e/0123456789abcdef01234567');
    packages.pages.detach(1);
    expect(heard).toEqual([
      ['place.changed', { place: 'partStudio' }, 1],
      ['document.opened', { documentId: docId }, 1],
      ['package.changed', { package: 'acme.views', on: true }, undefined],
      ['document.closed', { documentId: docId }, 1],
      ['document.opened', { documentId: 'fedcba9876543210fedcba98' }, 1],
      ['document.closed', { documentId: 'fedcba9876543210fedcba98' }, 1],
    ]);
  });

  it('hears the place go to none when a tab loads a page anew, and not when it was nowhere', () => {
    const { packages } = setUp();
    const heard: [string, unknown, number | undefined][] = [];
    packages.pages.setOutside((name, event, page) => heard.push([name, event, page]));
    page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'hello' });
    expect(heard.filter(([name]) => name === 'place.changed')).toEqual([
      ['place.changed', { place: 'partStudio' }, 1],
      ['place.changed', { place: 'none' }, 1],
    ]);
  });

  it('asks every tab to watch the model and selection while a program reads them, and hears what each sends back', () => {
    const { packages } = setUp();
    const heard: [string, unknown, number | undefined][] = [];
    packages.pages.setOutside((name, event, page) => heard.push([name, event, page]));
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.watchOutside(['model.changed']);
    expect(tab.last('outside')).toEqual({ type: 'outside', events: ['model.changed'], packages: [] });
    // A tab that loads again is asked again.
    tab.load(doc);
    expect(tab.sent.filter((m) => m.type === 'outside')).toHaveLength(2);
    packages.pages.receive(1, { type: 'watched', name: 'model.changed', event: { elementId: 'e1' } });
    // Only what was asked for, in the shape it has.
    packages.pages.receive(1, { type: 'watched', name: 'selection.changed', event: { ids: ['a'] } });
    packages.pages.receive(1, { type: 'watched', name: 'model.changed', event: { elementId: 3 } });
    expect(heard.filter(([name]) => name === 'model.changed' || name === 'selection.changed')).toEqual([['model.changed', { elementId: 'e1' }, 1]]);
    packages.pages.watchOutside([]);
    expect(tab.last('outside')).toEqual({ type: 'outside', events: [], packages: [] });
  });

  it("hears a package's own events only from the packages outside programs may hear, and only those it declares", () => {
    const sending = { ...views, events: [{ id: 'acme.views.turned', kind: 'after', description: 'Turned.' }] };
    const { packages } = setUp({ more: { views: sending }, packagesJson: '{ "on": ["acme.views"], "outside": ["acme.views"] }' });
    const heard: [string, unknown, number | undefined][] = [];
    packages.pages.setOutside((name, event, page) => heard.push([name, event, page]));
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    expect(packages.outsideIds()).toEqual(['acme.views']);
    const event = (name: string, pkg = 'acme.views') => packages.pages.receive(1, { type: 'packageEvent', package: pkg, name, event: { view: 'top' } });
    event('acme.views.turned');
    expect(heard).toEqual([]);
    packages.pages.watchOutside([], packages.outsideIds());
    expect(tab.last('outside')).toEqual({ type: 'outside', events: [], packages: ['acme.views'] });
    event('acme.views.turned');
    event('acme.views.nothing');
    event('acme.other.turned', 'acme.other');
    expect(heard).toEqual([['acme.views.turned', { view: 'top' }, 1]]);
    // The person stopped it.
    packages.allowOutside('acme.views', false);
    expect(packages.outsideIds()).toEqual([]);
  });
});

describe('changes outside programs ask for', () => {
  const docId = '0123456789abcdef01234567';
  const ready = (packages: Packages) => {
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.setActive(() => 1);
    return tab;
  };

  it("says which programs a call is for as it reaches a tab, and nothing for the person's own", () => {
    const { packages } = setUp();
    const tab = ready(packages);
    void onBehalfOf(['p1'], () => packages.pages.callFunction('cadflow.document.addVariableStudio', {})).catch(() => {});
    expect(tab.last('call')).toMatchObject({ function: 'cadflow.document.addVariableStudio', outside: ['p1'] });
    void packages.pages.callFunction('cadflow.document.info', {}).catch(() => {});
    expect(tab.last('call')).not.toHaveProperty('outside');
  });

  it('asks the person about a change a tab holds, with its document, and tells the tab the answer', async () => {
    const asked: unknown[] = [];
    const { packages } = setUp({ ask: async (request) => (asked.push(request), { allowed: false, reason: 'No.' }) });
    const tab = ready(packages);
    packages.pages.receive(1, { type: 'ask', ask: 7, programs: ['p1'], what: ['Undo'], name: 'Robot Arm' });
    await vi.waitFor(() => expect(tab.last('answered')).toEqual({ type: 'answered', ask: 7, allowed: false, reason: 'No.' }));
    expect(asked).toEqual([{ page: 1, document: docId, name: 'Robot Arm', programs: ['p1'], what: ['Undo'] }]);
  });

  it('refuses every change when nothing can ask the person', async () => {
    const { packages } = setUp();
    const tab = ready(packages);
    packages.pages.receive(1, { type: 'ask', ask: 1, programs: ['p1'], what: ['Undo'] });
    await vi.waitFor(() => expect(tab.last('answered')).toMatchObject({ ask: 1, allowed: false }));
  });

  // A package's page code can click its own toolbar entry while it works for a program.
  it("counts a command a tab's package runs from its own entry for the program whose call runs in the tab", async () => {
    const { packages } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = ready(packages);
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: tab.last('packages')!.packages[0]!.revision });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    const runs = () => tab.sent.filter((m): m is Extract<MainToPage, { type: 'run' }> => m.type === 'run' && m.command === 'acme.views.turn');
    void onBehalfOf(['p1'], () => packages.pages.callFunction('cadflow.document.addVariableStudio', {})).catch(() => {});
    packages.pages.receive(1, { type: 'runCommand', package: 'acme.views', command: 'acme.views.turn' });
    expect(await vi.waitUntil(() => runs()[0])).toMatchObject({ outside: ['p1'] });
    const call = tab.last('call')!;
    packages.pages.receive(1, { type: 'result', call: call.call, value: null });
    packages.pages.receive(1, { type: 'result', call: runs()[0]!.call, value: null });
    // With no program's call running in the tab, it is the person's.
    packages.pages.receive(1, { type: 'runCommand', package: 'acme.views', command: 'acme.views.turn' });
    expect(await vi.waitUntil(() => runs()[1])).not.toHaveProperty('outside');
  });

  // No caller waits for a command a package's screen runs, so its failure goes in the package's log.
  it('logs under the package a command its screen runs that cannot run now', async () => {
    const { packages, logged } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = ready(packages);
    packages.pages.receive(1, { type: 'started', package: 'acme.views', revision: tab.last('packages')!.packages[0]!.revision });
    packages.pages.receive(1, { type: 'place', place: 'assembly' });
    packages.pages.receive(1, { type: 'runCommand', package: 'acme.views', command: 'acme.views.count' });
    expect(await vi.waitUntil(() => logged.find((line) => line.startsWith('acme.views: acme.views.count')))).toBeDefined();
  });

  it('ends what waits for the person when its tab closes or loads again', () => {
    const signals: AbortSignal[] = [];
    const { packages } = setUp({ ask: (_request, ended) => (signals.push(ended), new Promise(() => {})) });
    ready(packages);
    packages.pages.receive(1, { type: 'ask', ask: 1, programs: ['p1'], what: ['Undo'] });
    packages.pages.receive(1, { type: 'hello' });
    expect(signals[0]?.aborted).toBe(true);
    packages.pages.receive(1, { type: 'ask', ask: 2, programs: ['p1'], what: ['Undo'] });
    packages.pages.detach(1);
    expect(signals[1]?.aborted).toBe(true);
  });
});

describe('how long a call into a tab runs', () => {
  const failure = (call: Promise<unknown>) =>
    call.then(
      (value) => ({ value }),
      (error: unknown) => error,
    );
  const settled = async (outcome: Promise<unknown>) => {
    let done = false;
    void outcome.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    return done;
  };
  const ready = (packages: Packages) => {
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    return tab;
  };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('lets a command run as long as it takes, then answers', async () => {
    const { packages } = setUp();
    const tab = ready(packages);
    const run = failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1)));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(await settled(run)).toBe(false);
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: 'Replace bolts' });
    expect(await run).toEqual({ value: 'Replace bolts' });
  });

  it('ends the newest call in the tab on screen with canceled when the person runs Stop, from the palette, a key or outside control', async () => {
    const { packages, commands } = setUp();
    ready(packages);
    expect(commands.available('app.stop')).toBe(false);
    const calls = ['shell', 'key', 'outside'].map(() => failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1))));
    expect(commands.available('app.stop')).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(commands.available('app.stop')).toBe(true);
    for (const [i, source] of (['shell', 'key', 'outside'] as const).entries()) {
      await commands.run('app.stop', { source });
      expect(await calls[2 - i]).toMatchObject({ code: 'canceled', message: 'Acme views: Stop what is running ended it before it finished.' });
      for (const waiting of calls.slice(0, 2 - i)) expect(await settled(waiting)).toBe(false);
    }
    expect(commands.available('app.stop')).toBe(false);
    await expect(commands.run('app.stop', { source: 'shell' })).rejects.toMatchObject({ code: 'not-available' });
  });

  it('tells the shell of a call only once it has run a second, and of its end only then', async () => {
    const { packages, commands, changes } = setUp();
    const tab = ready(packages);
    const before = changes();
    const quick = failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1)));
    // Whatever else tells the shell meanwhile, it does not offer Stop for the short call.
    expect(commands.available('app.stop')).toBe(false);
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: 'quick' });
    expect(await quick).toEqual({ value: 'quick' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(changes()).toBe(before);
    const slow = failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1)));
    await vi.advanceTimersByTimeAsync(1000);
    expect(changes()).toBe(before + 1);
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: 'slow' });
    expect(await slow).toEqual({ value: 'slow' });
    expect(changes()).toBe(before + 2);
  });

  it("stops a call though a package's command.running handler hangs in the tab", async () => {
    const { packages, commands } = setUp({ packagesJson: '{ "on": ["acme.views"] }' });
    const tab = ready(packages);
    const started = tab.last('packages')!.packages[0]!;
    packages.pages.receive(1, { type: 'started', package: started.id, revision: started.revision });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    packages.pages.receive(1, { type: 'listening', listeners: [{ name: 'command.running', filter: null }] });
    const run = failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1)));
    await vi.advanceTimersByTimeAsync(1000);
    await commands.run('app.stop', { source: 'shell' });
    expect(await run).toMatchObject({ code: 'canceled' });
    expect(tab.last('chain')).toBeUndefined();
  });

  it('stops only a call running in the tab on screen, and drops what the page answers for it later', async () => {
    const { packages, commands } = setUp();
    const tab = ready(packages);
    page(packages, 2);
    packages.pages.receive(2, { type: 'hello' });
    const elsewhere = failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(2)));
    await vi.advanceTimersByTimeAsync(1000);
    expect(commands.available('app.stop')).toBe(false);
    const here = failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1)));
    await vi.advanceTimersByTimeAsync(1000);
    await commands.run('app.stop', { source: 'shell' });
    expect(await here).toMatchObject({ code: 'canceled' });
    // The tab stays awake only while a call waits in it.
    expect(tab.awake.at(-1)).toBe(false);
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: 'late' });
    expect(await settled(elsewhere)).toBe(false);
  });

  it("stops a program's change in a tab out of sight only after a call that hangs in the tab on screen, and shows only what it stops", async () => {
    const { packages, commands } = setUp();
    ready(packages);
    const other = page(packages, 2);
    packages.pages.receive(2, { type: 'hello' });
    const here = failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1)));
    await vi.advanceTimersByTimeAsync(1000);
    packages.pages.receive(2, { type: 'step', step: { package: 'outside', place: 'partStudio', done: 1, of: 2 } });
    expect(packages.progress()).toBeNull();
    await commands.run('app.stop', { source: 'shell' });
    expect(await here).toMatchObject({ code: 'canceled' });
    expect(other.last('stopStep')).toBeUndefined();
    expect(packages.progress()).toEqual({ text: 'In another tab, an outside program is changing the Part Studio: 1 of 2', done: 0.5 });
    await commands.run('app.stop', { source: 'shell' });
    expect(other.last('stopStep')).toEqual({ type: 'stopStep' });
  });

  it("stops an outside program's call in a tab out of sight, after what runs in the tab on screen", async () => {
    const { packages, commands } = setUp();
    ready(packages);
    page(packages, 2);
    packages.pages.receive(2, { type: 'hello' });
    const here = failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1)));
    const elsewhere = onBehalfOf(['p1'], () => packages.callFunction('cadflow.document.info', {}, 2));
    await vi.advanceTimersByTimeAsync(1000);
    await commands.run('app.stop', { source: 'shell' });
    expect(await here).toMatchObject({ code: 'canceled' });
    expect(await settled(elsewhere)).toBe(false);
    await commands.run('app.stop', { source: 'shell' });
    expect(await elsewhere).toMatchObject({ error: { code: 'canceled' } });
  });

  it('tells the tab of a call it stops, on screen or not, so a change of it that waits for the person is taken back', async () => {
    const { packages, commands } = setUp();
    const tabs = [ready(packages), page(packages, 2)];
    packages.pages.receive(2, { type: 'hello' });
    const calls = [1, 2].map((tab) => onBehalfOf(['p1'], () => packages.callFunction('cadflow.partStudio.change', { changes: [] }, tab)));
    await vi.advanceTimersByTimeAsync(1000);
    for (const [i, tab] of tabs.entries()) {
      await commands.run('app.stop', { source: 'shell' });
      expect(tab.last('stopCall')).toEqual({ type: 'stopCall', call: tab.last('call')!.call });
      expect(await calls[i]).toMatchObject({ error: { code: 'canceled' } });
    }
  });

  it("stops the step of a package's command or function that a program runs in a tab out of sight, before it ends the call", async () => {
    const { packages, commands } = setUp();
    ready(packages);
    const other = page(packages, 2);
    packages.pages.receive(2, { type: 'hello' });
    const step = { package: 'acme.views', place: 'partStudio', done: 1, of: 2 };
    const run = failure(onBehalfOf(['p1'], () => packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(2))));
    packages.pages.receive(2, { type: 'step', step: { ...step, outside: ['p1'] } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(packages.progress()).toEqual({ text: 'In another tab, Acme views is changing the Part Studio: 1 of 2', done: 0.5 });
    await commands.run('app.stop', { source: 'shell' });
    expect(other.last('stopStep')).toEqual({ type: 'stopStep' });
    expect(await settled(run)).toBe(false);
    packages.pages.receive(2, { type: 'step', step: null });
    await commands.run('app.stop', { source: 'shell' });
    expect(await run).toMatchObject({ code: 'canceled' });
    // A step of the person's own is not a program's, also while one reads that tab.
    packages.pages.receive(2, { type: 'step', step });
    expect(commands.available('app.stop')).toBe(false);
    void onBehalfOf(['p1'], () => packages.callFunction('cadflow.document.info', {}, 2)).catch(() => {});
    expect(packages.progress()).toBeNull();
  });

  it("fails a command with failed when its tab's process goes, also while the tab waits for Onshape", async () => {
    const { packages } = setUp();
    ready(packages);
    const run = failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1)));
    packages.pages.receive(1, { type: 'opening', waits: true });
    packages.pages.gone(1);
    expect(await run).toMatchObject({ code: 'failed', message: expect.stringContaining('the tab stopped working') });
    expect(packages.pages.opened(1)).toBe(false);
    await expect(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1))).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringContaining('the tab stopped working'),
    });
    packages.pages.receive(1, { type: 'hello' });
    const again = failure(packages.pages.run('acme.views', 'acme.views.turn', {}, packages.pages.target(1)));
    expect(await settled(again)).toBe(false);
  });

  it('says a document is open in a tab once the tab tested it and no longer waits for Onshape, until it loads again', () => {
    const { packages } = setUp();
    ready(packages);
    expect(packages.pages.opened(1)).toBe(false);
    packages.pages.receive(1, { type: 'opening', waits: true });
    packages.pages.receive(1, { type: 'checks', checks: [] });
    expect(packages.pages.opened(1)).toBe(false);
    packages.pages.receive(1, { type: 'opening', waits: false });
    expect(packages.pages.opened(1)).toBe(true);
    packages.pages.receive(1, { type: 'opening', waits: true });
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'checks', checks: [] });
    expect(packages.pages.opened(1)).toBe(true);
  });
});

describe('packages asking cadflow for its services', () => {
  const switches = {
    id: 'acme.switches',
    name: 'Acme switches',
    version: '1.0.0',
    developer: 'Acme',
    page: 'page.js',
    settings: [
      { id: 'acme.switches.on', title: 'On', type: 'boolean', default: false },
      { id: 'acme.switches.where', title: 'Where', type: 'folder' },
      { id: 'acme.switches.key', title: 'Key', type: 'secret' },
    ],
  };
  function running() {
    const set = setUp({ packagesJson: '{ "on": ["acme.switches", "acme.views"] }', more: { switches } });
    const tab = page(set.packages, 1);
    set.packages.pages.receive(1, { type: 'hello' });
    const ask = (call: number, from: string, request: PackageRequest) => {
      const revision = tab.last('packages')!.packages.find((p) => p.id === from)!.revision;
      set.packages.pages.receive(1, { type: 'service', call, package: from, revision, request });
      return tab.answer(call);
    };
    return { ...set, tab, ask };
  }

  it("changes a package's own setting, which every tab hears before the answer", async () => {
    const { settings, tab, ask } = running();
    expect(await ask(1, 'acme.switches', { name: 'settings.set', id: 'acme.switches.on', value: true })).toEqual({ type: 'answer', call: 1, value: true });
    expect(settings.get('acme.switches.on')).toBe(true);
    const pushed = tab.sent.findIndex((m) => m.type === 'settings' && m.package === 'acme.switches' && m.values['acme.switches.on'] === true);
    expect(pushed).toBeGreaterThan(-1);
    expect(pushed).toBeLessThan(tab.sent.findIndex((m) => m.type === 'answer'));
  });

  // A page still running code a reload replaced asks as the package that replaced it would not.
  it('refuses what code since replaced asks, as code that was stopped', () => {
    const { packages, settings, tab } = running();
    const old = tab.last('packages')!.packages.find((p) => p.id === 'acme.switches')!.revision;
    packages.reload('acme.switches');
    packages.pages.receive(1, {
      type: 'service',
      call: 1,
      package: 'acme.switches',
      revision: old,
      request: { name: 'settings.set', id: 'acme.switches.on', value: true },
    });
    expect(settings.get('acme.switches.on')).toBe(false);
    expect(tab.sent.filter((m) => m.type === 'answer')).toEqual([{ type: 'answer', call: 1, error: { code: 'off', message: expect.any(String) } }]);
  });

  it("refuses another package's setting, a folder setting, and a value the setting does not take", async () => {
    const { settings, ask } = running();
    expect(await ask(1, 'acme.views', { name: 'settings.set', id: 'acme.switches.on', value: true })).toMatchObject({ error: { code: 'setting-not-found' } });
    expect(await ask(2, 'acme.switches', { name: 'settings.set', id: 'acme.switches.where', value: tmpdir() })).toMatchObject({
      error: { code: 'not-allowed' },
    });
    expect(await ask(3, 'acme.switches', { name: 'settings.set', id: 'acme.switches.on', value: 'yes' })).toMatchObject({ error: { code: 'invalid-value' } });
    expect(settings.get('acme.switches.on')).toBe(false);
    expect(settings.get('acme.switches.where')).toBe('');
  });

  it("keeps a package's own secret from page code, which may only clear it, and sends it to no tab", async () => {
    const { settings, tab, ask } = running();
    // Anything typed in a tab, Onshape's code and every package's can hear.
    expect(await ask(1, 'acme.switches', { name: 'secrets.set', id: 'acme.switches.key', value: 'sk-0' })).toMatchObject({
      type: 'answer',
      call: 1,
      error: { code: 'not-allowed' },
    });
    expect(settings.secret('acme.switches.key')).toBeNull();
    settings.set('acme.switches.key', 'sk-1');
    expect(JSON.stringify(tab.sent)).not.toContain('sk-1');
    expect(tab.last('packages')?.packages.find((p) => p.id === 'acme.switches')?.settings).not.toHaveProperty('acme.switches.key');
    expect(await ask(2, 'acme.switches', { name: 'secrets.get', id: 'acme.switches.key' })).toMatchObject({ error: { code: 'not-available' } });
    expect(await ask(3, 'acme.views', { name: 'secrets.set', id: 'acme.switches.key', value: 'x' })).toMatchObject({ error: { code: 'setting-not-found' } });
    expect(await ask(4, 'acme.switches', { name: 'secrets.set', id: 'acme.switches.on', value: 'x' })).toMatchObject({ error: { code: 'setting-not-found' } });
    expect(await ask(5, 'acme.switches', { name: 'settings.set', id: 'acme.switches.key', value: 'x' })).toMatchObject({ error: { code: 'not-allowed' } });
    expect(settings.secret('acme.switches.key')).toBe('sk-1');
    await ask(6, 'acme.switches', { name: 'secrets.set', id: 'acme.switches.key', value: null });
    expect(settings.secret('acme.switches.key')).toBeNull();
  });

  it('opens an HTTP or HTTPS address in a new tab and answers its id, and refuses any other', async () => {
    const { desktop, ask } = running();
    expect(await ask(1, 'acme.switches', { name: 'tabs.open', url: 'https://example.com/quote' })).toEqual({ type: 'answer', call: 1, value: 11 });
    expect(await ask(2, 'acme.switches', { name: 'tabs.open', url: 'file:///C:/Windows/win.ini' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await ask(3, 'acme.switches', { name: 'tabs.open', url: 'not an address' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(desktop.opened).toEqual(['https://example.com/quote']);
  });

  // A package that opens a document as it starts starts again in that tab and opens another, one
  // tab at a time however slowly each loads, so what counts is how many it has open.
  it('refuses a package another tab while ten it opened are still open', async () => {
    const { desktop, ask } = running();
    const open = (call: number, from = 'acme.switches') => ask(call, from, { name: 'tabs.open', url: 'https://example.com/' });
    for (let call = 1; call <= 10; call++) expect(await open(call)).toMatchObject({ value: 10 + call });
    expect(await open(11)).toMatchObject({ error: { code: 'not-allowed' } });
    expect(await open(12, 'acme.views')).toMatchObject({ value: 21 });
    desktop.closed.push(11);
    expect(await open(13)).toMatchObject({ value: 22 });
    expect(await open(14)).toMatchObject({ error: { code: 'not-allowed' } });
    expect(desktop.opened).toHaveLength(12);
  });

  it('counts tabs still opening, so many asked at once open no more than ten', async () => {
    const { desktop, ask } = running();
    const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => ask(i + 1, 'acme.switches', { name: 'tabs.open', url: 'https://example.com/' })));
    expect(answers.filter((a) => 'error' in a)).toHaveLength(2);
    expect(desktop.opened).toHaveLength(10);
  });

  it("shows a package's notice in the shell, after its name", () => {
    const { packages } = running();
    packages.pages.receive(1, { type: 'notice', package: 'acme.switches', text: 'Done.' });
    expect(packages.notice).toEqual({ text: 'Acme switches: Done.', tone: 'info' });
  });
});

describe("a package's typed command", () => {
  const shop = {
    id: 'shop',
    name: 'Shop',
    version: '1.2.0',
    developer: 'Shop',
    page: 'page.js',
    commands: [
      {
        id: 'shop.short',
        title: 'Find short edges',
        places: ['partStudio'],
        args: { type: 'object', properties: { under: { type: 'number', minimum: 0 }, strict: { type: 'boolean' } }, required: ['under', 'strict'] },
        defaults: { strict: true },
        result: { type: 'array', items: { type: 'number' } },
      },
    ],
    panels: [{ id: 'shop.side', title: 'Shop', place: 'side' }],
  };

  it('tells an outside program which arguments a key or the palette picks, so it knows to send them', () => {
    const args = { type: 'object', properties: { edges: edgeRefsType, observation: observationType } };
    const picking = { ...shop, commands: [{ id: 'shop.short', title: 'Find short edges', places: ['partStudio'], args, picks: { edges: 'edges' } }] };
    const { packages } = setUp({ more: { shop: picking } });
    expect(packages.describeCommand('shop.short')).toMatchObject({ args, picks: { edges: 'edges' } });
  });

  it('belongs to a package that cannot be used, when its id starts with that package', () => {
    const { packages } = setUp();
    expect(packages.unusableOwner('acme.broken.go')).toEqual({
      code: 'package-off',
      message: expect.stringMatching(/^acme\.broken\.go cannot run: acme\.broken cannot be used\. .+/),
    });
    expect(packages.unusableOwner('acme.views.none')).toBeUndefined();
    expect(packages.unusableOwner('globex.go')).toBeUndefined();
  });

  it('belongs to a usable package before a broken one whose id starts the same way', () => {
    // A broken manifest declares no id, so nothing refuses a usable package nested in its id.
    const { packages } = setUp({ more: { fine: { ...shop, id: 'acme.broken.fine', name: 'Fine', commands: [], panels: [] } } });
    expect(packages.list().find((p) => p.id === 'acme.broken.fine')?.problem).toBeUndefined();
    expect(packages.unusableOwner('acme.broken.fine.none')).toBeUndefined();
  });

  it('is described from its manifest while its package is off, which starts nothing', () => {
    const { packages } = setUp({ more: { shop } });
    expect(packages.describeCommand('shop.short')).toEqual({
      id: 'shop.short',
      title: 'Find short edges',
      keys: [],
      available: false,
      unavailable: { code: 'package-off', message: 'Find short edges cannot run: Shop is turned off.' },
      package: { id: 'shop', name: 'Shop', version: '1.2.0', state: 'off', reaches: expect.any(Array) },
      places: ['partStudio'],
      args: shop.commands[0]!.args,
      defaults: { strict: true },
      result: shop.commands[0]!.result,
      takes: 'under',
      access: 'act',
      person: false,
      chained: true,
    });
    expect(packages.describeCommand('shop.side.show')).toMatchObject({ title: 'Show Shop', places: ['onshape'], unavailable: { code: 'package-off' } });
    expect(packages.describeCommand('shop.none')).toBeUndefined();
    expect(packages.hosts.tasks()).toEqual([]);
  });

  it('runs in the tab with its defaults filled in and its answer checked, and says why it cannot run elsewhere', async () => {
    const { commands, packages } = setUp({ packagesJson: '{ "on": ["shop"] }', more: { shop } });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    expect(packages.describeCommand('shop.short')).toMatchObject({
      available: false,
      unavailable: { code: 'not-available', message: 'Find short edges cannot run yet: Shop has not started in the active tab.' },
      package: { state: 'on' },
    });
    packages.pages.receive(1, { type: 'started', package: 'shop', revision: tab.last('packages')!.packages.find((p) => p.id === 'shop')!.revision });
    packages.pages.receive(1, { type: 'place', place: 'assembly' });
    expect(packages.describeCommand('shop.short')).toMatchObject({ available: false, unavailable: { code: 'wrong-place' } });
    await expect(commands.run('shop.short', { args: { under: 2 }, source: 'outside' })).rejects.toMatchObject({ code: 'wrong-place' });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    expect(packages.describeCommand('shop.short')).toMatchObject({ available: true });
    expect(packages.describeCommand('shop.short')).not.toHaveProperty('unavailable');

    await expect(commands.run('shop.short', { source: 'outside' })).rejects.toMatchObject({ code: 'missing-args', fields: [{ path: 'under' }] });
    const ran = commands.run('shop.short', { args: { under: 2 }, source: 'outside' });
    expect(tab.last('run')).toMatchObject({ command: 'shop.short', args: { under: 2, strict: true } });
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: [0.31, 0.5, 1.9] });
    await expect(ran).resolves.toEqual({ value: [0.31, 0.5, 1.9] });

    const wrong = commands.run('shop.short', { args: { under: 2 }, source: 'outside' });
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: ['0.31'] });
    await expect(wrong).rejects.toMatchObject({ code: 'invalid-result', fields: [{ path: '0' }] });

    const canceled = commands.run('shop.short', { args: { under: 2 }, source: 'outside' });
    packages.pages.receive(1, { type: 'error', call: tab.last('run')!.call, code: 'canceled', message: 'Stopped before the first change.' });
    await expect(canceled).rejects.toMatchObject({ code: 'canceled', message: 'Shop: Stopped before the first change.' });
  });

  it("tells its packages only an answer it may give, when the chain replaced the command's", async () => {
    const { commands, packages } = setUp({ packagesJson: '{ "on": ["shop"] }', more: { shop } });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'started', package: 'shop', revision: tab.last('packages')!.packages.find((p) => p.id === 'shop')!.revision });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    packages.pages.receive(1, { type: 'listening', listeners: ['command.running', 'command.finished'].map((name) => ({ name, filter: null })) });
    const ran = commands.run('shop.short', { args: { under: 2 }, source: 'outside' });
    const chain = tab.last('chain')!;
    packages.pages.receive(1, { type: 'proceed', chain: chain.chain, event: chain.event });
    packages.pages.receive(1, { type: 'result', call: tab.last('run')!.call, value: [0.31] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    packages.pages.receive(1, { type: 'chained', chain: chain.chain, value: 'none short' });
    await expect(ran).rejects.toMatchObject({ code: 'invalid-result' });
    expect(tab.last('event')).toMatchObject({ name: 'command.finished', event: { command: 'shop.short', error: { code: 'invalid-result' } } });
    expect(tab.last('event')!.event).not.toHaveProperty('result');
  });

  it('does not run a version that came back while its chain ran', async () => {
    const { commands, packages } = setUp({ packagesJson: '{ "on": ["shop"] }', more: { shop } });
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'started', package: 'shop', revision: tab.last('packages')!.packages.find((p) => p.id === 'shop')!.revision });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    packages.pages.receive(1, { type: 'listening', listeners: [{ name: 'command.running', filter: null }] });
    const ran = commands.run('shop.short', { args: { under: 2 }, source: 'outside' });
    const chain = tab.last('chain')!;
    // Turning it off and on again registers it anew while its chain still waits in the tab.
    packages.turnOff('shop');
    packages.turnOn('shop');
    packages.pages.receive(1, { type: 'proceed', chain: chain.chain, event: chain.event });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const proceeded = tab.last('proceeded')!;
    expect(proceeded.error).toMatchObject({ code: 'command-changed' });
    packages.pages.receive(1, { type: 'chained', chain: chain.chain, error: proceeded.error });
    await expect(ran).rejects.toMatchObject({ code: 'command-changed' });
    expect(tab.sent.filter((m) => m.type === 'run')).toEqual([]);
  });

  it('says it failed only in the tab where it failed', () => {
    const { packages } = setUp({ packagesJson: '{ "on": ["shop"] }', more: { shop } });
    const first = page(packages, 1);
    page(packages, 2);
    let active = 1;
    packages.pages.setActive(() => active);
    for (const id of [1, 2]) packages.pages.receive(id, { type: 'hello' });
    const revision = first.last('packages')!.packages.find((p) => p.id === 'shop')!.revision;
    packages.pages.receive(1, { type: 'started', package: 'shop', revision });
    packages.pages.receive(1, { type: 'place', place: 'assembly' });
    packages.pages.receive(2, { type: 'failed', package: 'shop', revision, message: 'x is not defined' });
    expect(packages.describeCommand('shop.short')).toMatchObject({ unavailable: { code: 'wrong-place' } });
    active = 2;
    expect(packages.describeCommand('shop.short')).toMatchObject({
      unavailable: { code: 'not-available', message: 'Find short edges cannot run: Shop failed as it started in the active tab.' },
    });
  });

  it('says its package waits, rather than blaming the tab, while a package it requires is off', async () => {
    const { commands, packages } = setUp({ packagesJson: '{ "on": ["acme.views", "shop"] }', more: { shop: { ...shop, needs: [{ id: 'acme.views' }] } } });
    packages.turnOff('acme.views');
    const why = { code: 'not-available', message: 'Find short edges cannot run: Shop waits for a package it requires.' };
    expect(packages.describeCommand('shop.short')).toMatchObject({ available: false, unavailable: why, package: { state: 'waiting' } });
    await expect(commands.run('shop.short', { args: { under: 2 }, source: 'outside' })).rejects.toMatchObject(why);
  });
});

describe("a package running another package's command", () => {
  const shop = {
    id: 'shop',
    name: 'Shop',
    version: '1.0.0',
    developer: 'Shop',
    page: 'page.js',
    commands: [
      {
        id: 'shop.short',
        title: 'Find short edges',
        places: ['partStudio'],
        args: { type: 'object', properties: { under: { type: 'number', minimum: 0 } }, required: ['under'] },
        result: { type: 'array', items: { type: 'number' } },
      },
      { id: 'shop.other', title: 'Other', places: ['partStudio'] },
    ],
  };
  const scout = {
    id: 'scout',
    name: 'Scout',
    version: '1.0.0',
    developer: 'Scout',
    page: 'page.js',
    needs: [
      { id: 'shop', optional: true, commands: ['shop.short', 'shop.gone'] },
      { id: 'acme.other', optional: true },
    ],
  };

  // Shop and Scout run in two tabs; the second is on screen.
  function running(packagesJson = '{ "on": ["acme.other", "shop", "scout", "acme.views"] }') {
    const set = setUp({ packagesJson, more: { shop, scout } });
    const finished: { command: string; source: string; package?: string; error?: { code: string } }[] = [];
    set.commands.onFinished((event) => finished.push(event));
    const tabs = [page(set.packages, 1), page(set.packages, 2)];
    let active = 2;
    set.packages.pages.setActive(() => active);
    for (const [index, tab] of tabs.entries()) {
      set.packages.pages.receive(index + 1, { type: 'hello' });
      for (const p of tab.last('packages')!.packages) set.packages.pages.receive(index + 1, { type: 'started', package: p.id, revision: p.revision });
      set.packages.pages.receive(index + 1, { type: 'place', place: 'partStudio' });
    }
    const revision = (id: string) => tabs[0]!.last('packages')!.packages.find((p) => p.id === id)!.revision;
    // Scout's page code in the first tab asks for a command, unless another package's or tab's does.
    const ask = (
      call: number,
      command: string,
      args: Record<string, unknown> = {},
      more: { outside?: string[]; revision?: number; from?: string; page?: number } = {},
    ) => {
      const from = more.from ?? 'scout';
      const at = more.page ?? 1;
      set.packages.pages.receive(at, {
        type: 'commandCall',
        call,
        package: from,
        revision: more.revision ?? revision(from),
        command,
        args: args as never,
        ...(more.outside ? { outside: more.outside } : {}),
      });
      return tabs[at - 1]!.answer(call);
    };
    const runs = () => tabs[0]!.sent.filter((m): m is Extract<MainToPage, { type: 'run' }> => m.type === 'run');
    return { ...set, tabs, ask, runs, revision, finished, show: (tab: number) => (active = tab) };
  }

  it('runs one its manifest lists in its own tab, not the tab on screen, with arguments and answer checked, naming the caller', async () => {
    const { ask, runs, tabs, packages, finished } = running();
    const asked = ask(1, 'shop.short', { under: 2 });
    const run = await vi.waitUntil(() => runs()[0]);
    expect(run).toMatchObject({ package: 'shop', command: 'shop.short', args: { under: 2 }, from: 'scout' });
    expect(tabs[1]!.sent.filter((m) => m.type === 'run')).toEqual([]);
    packages.pages.receive(1, { type: 'result', call: run.call, value: [0.31] });
    expect(await asked).toEqual({ type: 'answer', call: 1, value: { result: [0.31] } });
    expect(finished.at(-1)).toMatchObject({ command: 'shop.short', source: 'shell', package: 'scout' });

    expect(await ask(2, 'shop.short', { under: -1 })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await ask(3, 'shop.short', {})).toMatchObject({ error: { code: 'missing-args' } });
    const wrong = ask(4, 'shop.short', { under: 2 });
    packages.pages.receive(1, { type: 'result', call: (await vi.waitUntil(() => runs()[1])).call, value: ['short'] });
    expect(await wrong).toMatchObject({ error: { code: 'invalid-result' } });
  });

  it("runs for the program whose work asked, and answers the chain's answer when a package stopped it", async () => {
    const { ask, runs, tabs, packages, finished } = running();
    packages.pages.receive(1, { type: 'listening', listeners: [{ name: 'command.running', filter: null }] });
    const asked = ask(1, 'shop.short', { under: 2 }, { outside: ['p1'] });
    const chain = await vi.waitUntil(() => tabs[0]!.last('chain'));
    expect(chain.event).toMatchObject({ command: 'shop.short', source: 'outside', package: 'scout' });
    packages.pages.receive(1, { type: 'chained', chain: chain.chain, value: [], stoppedBy: 'acme.views' });
    expect(await asked).toMatchObject({ value: { result: [], stoppedBy: 'acme.views' } });
    expect(runs()).toEqual([]);
    expect(finished.at(-1)).toMatchObject({ source: 'outside', package: 'scout', stoppedBy: 'acme.views' });
  });

  it('refuses a command its manifest does not list, one no package offers, one that is off, and one no package may run', async () => {
    const { ask, commands, runs } = running();
    expect(await ask(1, 'shop.other')).toMatchObject({ error: { code: 'not-needed' } });
    // A package's own command needs no listing.
    void ask(10, 'shop.other', {}, { from: 'shop' });
    expect(await vi.waitUntil(() => runs()[0])).toMatchObject({ command: 'shop.other', from: 'shop' });
    expect(await ask(2, 'acme.views.turn')).toMatchObject({ error: { code: 'not-needed' } });
    expect(await ask(3, 'shop.gone')).toMatchObject({ error: { code: 'package-off' } });
    // cadflow's own, which no manifest can list.
    commands.register({ id: 'tabs.new', title: 'New tab', run: () => {} });
    expect(await ask(4, 'tabs.new')).toMatchObject({ error: { code: 'protected' } });
    // Scout runs without Shop, which it needs only if it is there.
    expect(await running('{ "on": ["scout"] }').ask(1, 'shop.short', { under: 2 })).toMatchObject({ error: { code: 'package-off' } });
  });

  it('refuses a package asking again from where its call still runs, as a loop does, but runs it meanwhile for another package or tab', async () => {
    const { ask, runs, tabs, packages } = running();
    const first = ask(1, 'shop.short', { under: 2 });
    const run = await vi.waitUntil(() => runs()[0]);
    // As when its own code, or its handler in the command's chain, asks for it again.
    expect(await ask(2, 'shop.short', { under: 2 })).toMatchObject({ error: { code: 'cycle' } });
    const byShop = ask(3, 'shop.short', { under: 1 }, { from: 'shop' });
    const inTab2 = ask(4, 'shop.short', { under: 1 }, { page: 2 });
    packages.pages.receive(1, { type: 'result', call: (await vi.waitUntil(() => runs()[1])).call, value: [0.5] });
    const second = await vi.waitUntil(() => tabs[1]!.last('run'));
    packages.pages.receive(2, { type: 'result', call: second.call, value: [0.7] });
    expect([await byShop, await inTab2]).toMatchObject([{ value: { result: [0.5] } }, { value: { result: [0.7] } }]);
    packages.pages.receive(1, { type: 'result', call: run.call, value: [] });
    expect(await first).toMatchObject({ value: { result: [] } });
    // Once it ended, it runs again.
    const again = ask(5, 'shop.short', { under: 2 });
    packages.pages.receive(1, { type: 'result', call: (await vi.waitUntil(() => runs()[2])).call, value: [1] });
    expect(await again).toMatchObject({ value: { result: [1] } });
  });

  it("waits with a program's call until the command's package starts in the tab, refusing the same call again meanwhile, then runs it for the caller", async () => {
    const { ask, runs, packages, revision } = running();
    packages.reload('shop');
    const asked = ask(1, 'shop.short', { under: 2 }, { outside: ['p1'] });
    await new Promise((resolve) => setTimeout(resolve));
    expect(runs()).toEqual([]);
    expect(await ask(2, 'shop.short', { under: 2 }, { outside: ['p1'] })).toMatchObject({ error: { code: 'cycle' } });
    packages.pages.receive(1, { type: 'started', package: 'shop', revision: revision('shop') });
    const run = await vi.waitUntil(() => runs()[0]);
    expect(run).toMatchObject({ command: 'shop.short', from: 'scout' });
    packages.pages.receive(1, { type: 'result', call: run.call, value: [0.3] });
    expect(await asked).toMatchObject({ value: { result: [0.3] } });
  });

  it("refuses a program's call that waited for the command's package once either package goes off meanwhile", async () => {
    for (const [off, code] of [
      ['scout', 'revoked'],
      ['shop', 'package-off'],
    ] as const) {
      const { ask, runs, packages, revision } = running();
      packages.reload('shop');
      const asked = ask(1, 'shop.short', { under: 2 }, { outside: ['p1'] });
      await new Promise((resolve) => setTimeout(resolve));
      const started = revision('shop');
      packages.turnOff(off);
      packages.pages.receive(1, { type: 'started', package: 'shop', revision: started });
      expect(await asked).toMatchObject({ error: { code } });
      expect(runs()).toEqual([]);
    }
  });

  it('runs a command again for a caller turned off and on while its earlier call of it still runs', async () => {
    const { ask, runs, packages, revision } = running();
    void ask(1, 'shop.short', { under: 2 });
    await vi.waitUntil(() => runs()[0]);
    packages.turnOff('scout');
    packages.turnOn('scout');
    packages.pages.receive(1, { type: 'started', package: 'scout', revision: revision('scout') });
    const again = ask(2, 'shop.short', { under: 2 });
    const run = await vi.waitUntil(() => runs()[1]);
    packages.pages.receive(1, { type: 'result', call: run.call, value: [1] });
    expect(await again).toMatchObject({ value: { result: [1] } });
  });

  it('refuses a caller that started again, as a package it needs reloaded, or was turned off and on, while the command waited on its chain', async () => {
    for (const [restart, caught] of [
      [(p: Packages) => p.reload('acme.other'), []],
      [(p: Packages) => (p.turnOff('scout'), p.turnOn('scout')), 'none short'],
    ] as const) {
      const { ask, tabs, packages } = running();
      packages.pages.receive(1, { type: 'listening', listeners: [{ name: 'command.running', filter: null }] });
      const asked = ask(1, 'shop.short', { under: 2 });
      const chain = await vi.waitUntil(() => tabs[0]!.last('chain'));
      restart(packages);
      packages.pages.receive(1, { type: 'proceed', chain: chain.chain, event: chain.event });
      expect(await vi.waitUntil(() => tabs[0]!.last('proceeded'))).toMatchObject({ chain: chain.chain, error: { code: 'revoked' } });
      expect(tabs[0]!.sent.filter((m) => m.type === 'run')).toEqual([]);
      // A handler that catches the refusal and answers does not turn it into the command's result,
      // nor, when its answer does not fit, into that answer's failure.
      packages.pages.receive(1, { type: 'chained', chain: chain.chain, value: caught as never });
      expect(await asked).toMatchObject({ error: { code: 'revoked' } });
    }
  });

  it('refuses code since replaced, and a caller turned off while the command waited on its chain', async () => {
    const { ask, tabs, packages, revision } = running();
    expect(await ask(1, 'shop.short', { under: 2 }, { revision: revision('scout') + 100 })).toMatchObject({ error: { code: 'revoked' } });
    packages.pages.receive(1, { type: 'listening', listeners: [{ name: 'command.running', filter: null }] });
    void ask(2, 'shop.short', { under: 2 });
    const chain = await vi.waitUntil(() => tabs[0]!.last('chain'));
    packages.turnOff('scout');
    packages.pages.receive(1, { type: 'proceed', chain: chain.chain, event: chain.event });
    // Its chain hears why, and the command's own code never starts.
    expect(await vi.waitUntil(() => tabs[0]!.last('proceeded'))).toMatchObject({ chain: chain.chain, error: { code: 'revoked' } });
    expect(tabs[0]!.sent.filter((m) => m.type === 'run')).toEqual([]);
  });

  // Shop's host answers its app command, and Scout's host code runs Shop's commands.
  function withHosts() {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-user-'));
    const shopped = {
      ...shop,
      host: 'host.js',
      commands: [
        ...shop.commands,
        {
          id: 'shop.tally',
          title: 'Tally',
          places: ['app'],
          args: { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] },
          result: { type: 'number' },
        },
      ],
    };
    const scouting = {
      ...scout,
      host: 'host.js',
      needs: [{ id: 'shop', commands: ['shop.short', 'shop.tally'] }],
      commands: [{ id: 'scout.go', title: 'Go', places: ['app'] }],
    };
    const code = {
      shop: "cadflow.commands.handle('shop.tally', (args, info) => args.n * (info.package === 'scout' ? 10 : 1));",
      scout: `cadflow.commands.handle('scout.go', async (args) => {
        const answers = [];
        for (const [id, given, options] of args.runs) {
          try { answers.push(await cadflow.commands.run(id, given, options)); } catch (e) { answers.push({ code: e.code }); }
        }
        return answers;
      });`,
    };
    for (const [name, manifest] of [
      ['shop', shopped],
      ['scout', scouting],
    ] as const) {
      mkdirSync(join(folder, 'packages', name), { recursive: true });
      writeFileSync(join(folder, 'packages', name, 'manifest.json'), JSON.stringify(manifest));
      writeFileSync(join(folder, 'packages', name, 'page.js'), '');
      writeFileSync(join(folder, 'packages', name, 'host.js'), code[name]);
    }
    writeFileSync(join(folder, 'packages.json'), '{ "on": ["shop", "scout"] }');
    const commands = new Commands();
    const settings = new Settings([], join(folder, 'settings.json'), memorySecrets());
    settings.load();
    const keymap = new Keymap(commands, join(folder, 'keys.json'), 'win32');
    keymap.load();
    const packages = new Packages({
      userFolder: folder,
      commands,
      settings,
      keymap,
      log: () => {},
      onChange: () => {},
      hosts: { spawn: () => new FakeHostProcess() },
      desktop: { openTab: async () => 0, openBrowser: async () => {}, tabs: () => [101, 102], pageOf: (tab) => tab - 100, tabOf: (page) => page + 100 },
    });
    packages.load();
    return { commands, packages };
  }

  it('runs one from host code: in the app place, and in the tab it names rather than the tab on screen', async () => {
    const { commands, packages } = withHosts();
    const tabs = [page(packages, 1), page(packages, 2)];
    packages.pages.setActive(() => 2);
    for (const [index, tab] of tabs.entries()) {
      packages.pages.receive(index + 1, { type: 'hello' });
      for (const p of tab.last('packages')!.packages) packages.pages.receive(index + 1, { type: 'started', package: p.id, revision: p.revision });
      packages.pages.receive(index + 1, { type: 'place', place: 'partStudio' });
    }
    const runs = [
      ['shop.tally', { n: 2 }],
      ['shop.tally', {}],
      ['shop.other', {}],
      ['shop.short', { under: 1 }, { tab: 101 }],
    ];
    const went = commands.run('scout.go', { args: { runs } as never, source: 'shell' });
    const run = await vi.waitUntil(() => tabs[0]!.last('run'));
    expect(run).toMatchObject({ command: 'shop.short', args: { under: 1 }, from: 'scout' });
    expect(tabs[1]!.last('run')).toBeUndefined();
    packages.pages.receive(1, { type: 'result', call: run.call, value: [0.5] });
    expect(await went).toEqual({ value: [{ result: 20 }, { code: 'missing-args' }, { code: 'not-needed' }, { result: [0.5] }] });
  });

  it("runs one from the package's own tab for the program whose call its host is working on", async () => {
    const { commands, packages } = withHosts();
    const tab = page(packages, 1);
    packages.pages.setActive(() => 1);
    packages.pages.receive(1, { type: 'hello' });
    for (const p of tab.last('packages')!.packages) packages.pages.receive(1, { type: 'started', package: p.id, revision: p.revision });
    packages.pages.receive(1, { type: 'place', place: 'partStudio' });
    const sources: string[] = [];
    commands.onFinished((event) => event.command === 'shop.tally' && sources.push(event.source));
    // A program's call keeps Scout's host working while Scout's own tab runs a command.
    const went = onBehalfOf(['p1'], () =>
      commands.run('scout.go', { args: { runs: [['shop.short', { under: 1 }, { tab: 101 }]] } as never, source: 'outside' }),
    );
    const run = await vi.waitUntil(() => tab.last('run'));
    expect(await packages.tabCall('scout', { type: 'command', id: 'shop.tally', args: { n: 2 } })).toEqual({ value: { result: 20 } });
    packages.pages.receive(1, { type: 'result', call: run.call, value: [0.5] });
    await went;
    // Once that call is over, what the tab runs is the person's.
    await packages.tabCall('scout', { type: 'command', id: 'shop.tally', args: { n: 2 } });
    expect(sources).toEqual(['outside', 'shell']);
  });
});

describe('proposals', () => {
  const rounds = { id: 'acme.rounds', name: 'Acme rounds', version: '1.0.0', developer: 'Acme', page: 'page.js', proposes: ['fillet'] };
  const model = { documentId: 'd1', workspaceId: 'w1', elementId: 'e1', place: 'partStudio' as const, configuration: '', microversion: 'm1' };
  const fillet = { edges: ['JHK', 'JHO'], radius: { value: 2, unit: 'mm' as const } };
  function running() {
    const set = setUp({ packagesJson: '{ "on": ["acme.rounds", "acme.views"] }', more: { rounds } });
    const tab = page(set.packages, 1);
    set.packages.pages.receive(1, { type: 'hello' });
    // The model the page shows now, what each id is there, and what happens as the edges are read.
    const shown: Record<string, unknown> = { ...model };
    const kinds: Record<string, string> = { F1: 'face' };
    const world = { shown, kinds, duringGeometry: () => {}, refuse: null as null | { code: string; message: string } };
    tab.toolkit.answer = (name, args) => {
      if (world.refuse) throw world.refuse;
      if (name === 'cadflow.model.observation') return { ...shown };
      world.duringGeometry();
      return (args as { ids: string[] }).ids.map((id) => ({ kind: kinds[id] ?? 'edge', id }));
    };
    let call = 0;
    // The package asks through the page's service, as page code can with any edges.
    const propose = async (from = 'acme.rounds', outside?: string[], edges = fillet.edges) => {
      call++;
      const revision = tab.last('packages')!.packages.find((p) => p.id === from)!.revision;
      set.packages.pages.receive(1, {
        type: 'service',
        call,
        package: from,
        revision,
        request: { name: 'proposals.fillet', edges: [...edges], radius: fillet.radius },
        ...(outside ? { outside } : {}),
      });
      return tab.answer(call);
    };
    return { ...set, tab, world, propose };
  }
  const idOf = (answer: MainToPage) => (answer as { value: { id: string } }).value.id;
  const calls = (tab: ReturnType<typeof page>) => tab.sent.filter((m) => m.type === 'call').map((m) => (m as { function: string }).function);

  it('reads the model, checks the edges and reads it again before it keeps a fillet, and sends nothing that changes the model', async () => {
    const { packages, tab, propose } = running();
    const answer = await propose();
    expect(answer).toMatchObject({
      value: {
        kind: 'fillet',
        title: 'Fillet 2 edges at 2 mm',
        package: { id: 'acme.rounds', name: 'Acme rounds', version: '1.0.0' },
        target: { ...model, tab: 101 },
        fillet,
        state: 'proposed',
      },
    });
    expect(packages.proposals.list(undefined).map((p) => p.id)).toEqual([idOf(answer)]);
    expect(calls(tab)).toEqual(['cadflow.model.observation', 'cadflow.partStudio.geometry', 'cadflow.model.observation']);
  });

  it('refuses a package without fillet in proposes, an id that is not an edge, an Assembly, and a model that moved while the edges were read', async () => {
    const { packages, world, propose } = running();
    expect(await propose('acme.views')).toMatchObject({ error: { code: 'not-allowed', message: expect.stringContaining('proposes') } });
    expect(await propose('acme.rounds', undefined, ['JHK', 'F1'])).toMatchObject({
      error: { code: 'invalid-args', message: 'propose.fillet: edges.1: F1 is not an edge of a part in this Part Studio.' },
    });
    world.shown.place = 'assembly';
    expect(await propose()).toMatchObject({ error: { code: 'wrong-place' } });
    world.shown.place = 'partStudio';
    world.duringGeometry = () => (world.shown.microversion = 'm2');
    expect(await propose()).toMatchObject({ error: { code: 'stale', message: expect.stringContaining('changed') } });
    expect(packages.proposals.list(undefined)).toEqual([]);
  });

  it('keeps a fillet only against the observation its edges were named in, when it is given one', async () => {
    const { packages, tab, world } = running();
    const ask = async (call: number, observation: object) => {
      const revision = tab.last('packages')!.packages.find((p) => p.id === 'acme.rounds')!.revision;
      packages.pages.receive(1, { type: 'service', call, package: 'acme.rounds', revision, request: { name: 'proposals.fillet', ...fillet, observation } });
      return tab.answer(call);
    };
    expect(await ask(901, model)).toMatchObject({ value: { state: 'proposed', target: { microversion: 'm1' } } });
    world.shown.microversion = 'm2';
    expect(await ask(902, model)).toMatchObject({
      error: { code: 'stale', message: 'The model changed since the observation the edges were named in. Read it again.' },
    });
    // Another configuration of the same tab is the same target, changed.
    expect(await ask(905, { ...model, microversion: 'm2', configuration: 'size=2' })).toMatchObject({ error: { code: 'stale' } });
    expect(await ask(903, { ...model, microversion: 'm2', elementId: 'e9' })).toMatchObject({
      error: { code: 'wrong-target', message: 'The tab on screen is not the one the observation is of: The tab shows another tab of the document now.' },
    });
    // With an Assembly on screen, the Part Studio the edges were named in is the wrong target.
    Object.assign(world.shown, { place: 'assembly', elementId: 'e9' });
    expect(await ask(904, { ...model, microversion: 'm2' })).toMatchObject({ error: { code: 'wrong-target' } });
    // A version or a Drawing on screen has no model to read: the edges' tab is not on screen.
    world.refuse = { code: 'wrong-place', message: 'The tab on screen shows a version.' };
    expect(await ask(906, { ...model, microversion: 'm2' })).toMatchObject({ error: { code: 'wrong-target' } });
    const revision = tab.last('packages')!.packages.find((p) => p.id === 'acme.rounds')!.revision;
    packages.pages.receive(1, { type: 'service', call: 907, package: 'acme.rounds', revision, request: { name: 'proposals.fillet', ...fillet } });
    expect(await tab.answer(907)).toMatchObject({ error: { code: 'wrong-place' } });
    // The tab moving while cadflow checks named edges is the wrong target too, not a changed model.
    world.refuse = null;
    Object.assign(world.shown, { place: 'partStudio', elementId: 'e1' });
    world.duringGeometry = () => Object.assign(world.shown, { elementId: 'e7' });
    expect(await ask(908, { ...model, microversion: 'm2' })).toMatchObject({ error: { code: 'wrong-target' } });
    Object.assign(world.shown, { elementId: 'e1' });
    world.duringGeometry = () => {
      world.refuse = { code: 'wrong-place', message: 'The tab on screen is a Drawing.' };
    };
    expect(await ask(909, { ...model, microversion: 'm2' })).toMatchObject({ error: { code: 'wrong-target' } });
    // The geometry read itself meets the move: a Drawing it cannot read, an edge the new tab lacks, or
    // a read cut short. Each is the wrong target once the tab is seen elsewhere.
    world.refuse = null;
    world.duringGeometry = () => {
      throw { code: 'wrong-place', message: 'The tab on screen is a Drawing.' };
    };
    expect(await ask(910, { ...model, microversion: 'm2' })).toMatchObject({ error: { code: 'wrong-target' } });
    world.duringGeometry = () => {
      Object.assign(world.shown, { elementId: 'e7' });
      world.kinds.JHK = 'face';
    };
    expect(await ask(911, { ...model, microversion: 'm2' })).toMatchObject({ error: { code: 'wrong-target' } });
    Object.assign(world.shown, { elementId: 'e1' });
    world.duringGeometry = () => {
      Object.assign(world.shown, { elementId: 'e7' });
      throw { code: 'failed', message: 'The tab on screen changed while cadflow read its geometry.' };
    };
    expect(await ask(912, { ...model, microversion: 'm2' })).toMatchObject({ error: { code: 'wrong-target' } });
    // In the same tab, an edge that is not one is still the caller's mistake.
    Object.assign(world.shown, { elementId: 'e1' });
    world.duringGeometry = () => {};
    expect(await ask(913, { ...model, microversion: 'm2' })).toMatchObject({ error: { code: 'invalid-args' } });
    // An edit in the same tab during the read that removed a named edge is a changed model.
    world.duringGeometry = () => Object.assign(world.shown, { microversion: 'm3' });
    expect(await ask(914, { ...model, microversion: 'm2' })).toMatchObject({ error: { code: 'stale' } });
    delete world.kinds.JHK;
    expect(packages.proposals.list(undefined)).toHaveLength(1);
  });

  it('shows a program only the proposals made while its own calls ran, and the person all of them', async () => {
    const { packages, propose } = running();
    const mine = idOf(await propose('acme.rounds', ['p1']));
    const persons = idOf(await propose());
    expect(packages.proposals.list('p1').map((p) => p.id)).toEqual([mine]);
    expect(packages.proposals.list('p2')).toEqual([]);
    expect(() => packages.proposals.get(mine, 'p2')).toThrow(expect.objectContaining({ code: 'proposal-not-found' }));
    expect(() => packages.proposals.get(persons, 'p1')).toThrow(expect.objectContaining({ code: 'proposal-not-found' }));
    expect(packages.proposals.list(undefined).map((p) => p.id)).toEqual([persons, mine]);
  });

  it('cannot check a proposal while its tab shows something else, and goes stale for good once the model changes or the tab closes', async () => {
    const { packages, world, desktop, propose } = running();
    const id = idOf(await propose());
    world.shown.configuration = '{"size":"large"}';
    await expect(packages.proposals.check(id, undefined)).rejects.toMatchObject({
      code: 'not-available',
      message: expect.stringContaining('another configuration'),
    });
    world.shown.configuration = '';
    world.shown.elementId = 'e2';
    await expect(packages.proposals.apply(id, undefined)).rejects.toMatchObject({ code: 'not-available', message: expect.stringContaining('another tab') });
    world.shown.elementId = 'e1';
    world.refuse = { code: 'wrong-place', message: 'The tab on screen is a Drawing.' };
    await expect(packages.proposals.check(id, undefined)).rejects.toMatchObject({ code: 'not-available', message: expect.stringContaining('Drawing') });
    world.refuse = null;
    expect(await packages.proposals.check(id, undefined)).toMatchObject({ state: 'proposed' });
    world.shown.microversion = 'm2';
    expect(await packages.proposals.check(id, undefined)).toMatchObject({
      state: 'stale',
      reason: 'The document changed since it was proposed, in this tab or another.',
    });
    world.shown.microversion = 'm1';
    expect(await packages.proposals.check(id, undefined)).toMatchObject({ state: 'stale' });

    const closed = idOf(await propose());
    desktop.gone.push(1);
    expect(await packages.proposals.check(closed, undefined)).toMatchObject({ state: 'stale', reason: 'Its tab closed.' });
  });

  it('cannot check a proposal while its tab is off the document, and asks that page for nothing', async () => {
    const { packages, tab, propose } = running();
    const id = idOf(await propose());
    tab.go('https://cad.onshape.com/documents');
    const asked = calls(tab).length;
    await expect(packages.proposals.check(id, undefined)).rejects.toMatchObject({ code: 'not-available' });
    expect(calls(tab).length).toBe(asked);
  });

  it('says the person stopped a check, and leaves the proposal as it was', async () => {
    const { packages, tab, propose } = running();
    const id = idOf(await propose());
    tab.toolkit.answer = undefined;
    const checked = packages.proposals.check(id, undefined).catch((error: unknown) => error);
    expect(packages.pages.stopCall(tab.last('call')!.call)).toBe(true);
    expect(await checked).toMatchObject({ code: 'canceled' });
    expect(packages.proposals.get(id, undefined)).toMatchObject({ state: 'proposed' });
  });

  it("gives a program none of the person's proposals made while it checks its own", async () => {
    const { packages, tab, propose } = running();
    const mine = idOf(await propose('acme.rounds', ['p1']));
    const answer = tab.toolkit.answer!;
    let persons: Promise<MainToPage> | undefined;
    let proposing = false;
    tab.toolkit.answer = (name, args) => {
      // The person proposes in the tab while p1's check reads its model.
      if (!proposing) {
        proposing = true;
        persons = propose();
      }
      return answer(name, args);
    };
    expect(await onBehalfOf(['p1'], () => packages.proposals.check(mine, 'p1'))).toMatchObject({ state: 'proposed' });
    const made = idOf(await persons!);
    expect(packages.proposals.list('p1').map((p) => p.id)).toEqual([mine]);
    expect(packages.proposals.list(undefined).map((p) => p.id)).toContain(made);
  });

  it('keeps no fillet whose package went off while its edges were checked, even if it is back on by then', async () => {
    const { packages, world, propose } = running();
    world.duringGeometry = () => {
      packages.turnOff('acme.rounds');
      packages.turnOn('acme.rounds');
    };
    await propose();
    expect(packages.proposals.list(undefined)).toEqual([]);
  });

  it('goes stale as its package goes off, even if it is back on before anyone checks', async () => {
    const { packages, propose } = running();
    const id = idOf(await propose());
    packages.turnOff('acme.rounds');
    packages.turnOn('acme.rounds');
    expect(await packages.proposals.check(id, undefined)).toMatchObject({ state: 'stale', reason: 'Acme rounds went off or broke since it was proposed.' });
    expect(packages.proposals.discard(id, undefined)).toMatchObject({ state: 'discarded', reason: 'You discarded it.' });
  });

  it('refuses to apply a proposal, saying why, and sends nothing to Onshape', async () => {
    const { packages, tab, propose } = running();
    const id = idOf(await propose());
    await expect(packages.proposals.apply(id, undefined)).rejects.toMatchObject({ code: 'unsupported', message: expect.stringContaining('nothing was sent') });
    expect(packages.proposals.discard(id, undefined)).toMatchObject({ state: 'discarded' });
    await expect(packages.proposals.apply(id, undefined)).rejects.toMatchObject({ code: 'stale' });
    expect(new Set(calls(tab))).toEqual(new Set(['cadflow.model.observation', 'cadflow.partStudio.geometry']));
  });

  it('keeps the latest hundred proposals', async () => {
    const { packages, propose } = running();
    const first = idOf(await propose());
    for (let n = 0; n < 100; n++) await propose();
    expect(packages.proposals.list(undefined)).toHaveLength(100);
    expect(() => packages.proposals.get(first, undefined)).toThrow(expect.objectContaining({ code: 'proposal-not-found' }));
  });
});

describe("the person's browser, for host code", () => {
  function setUpSigner() {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-user-'));
    mkdirSync(join(folder, 'packages', 'signer'), { recursive: true });
    const signer = {
      id: 'signer',
      name: 'Signer',
      version: '1.0.0',
      developer: 'Acme',
      page: 'page.js',
      host: 'host.js',
      asks: { browser: ['login.acme.example'] },
      commands: [{ id: 'signer.ask', title: 'Ask', places: ['app'] }],
    };
    writeFileSync(join(folder, 'packages', 'signer', 'manifest.json'), JSON.stringify(signer));
    writeFileSync(join(folder, 'packages', 'signer', 'page.js'), '');
    writeFileSync(
      join(folder, 'packages', 'signer', 'host.js'),
      `cadflow.commands.handle('signer.ask', async ({ how, url }) => {
        try { return await cadflow.browser[how](url); } catch (e) { return { code: e.code, ...(e.code === 'failed' ? { message: e.message } : {}) }; }
      });`,
    );
    writeFileSync(join(folder, 'packages.json'), '{ "on": ["signer"] }');
    const commands = new Commands();
    const settings = new Settings([], join(folder, 'settings.json'), memorySecrets());
    settings.load();
    const keymap = new Keymap(commands, join(folder, 'keys.json'), 'win32');
    keymap.load();
    const opened: URL[] = [];
    const packages = new Packages({
      userFolder: folder,
      commands,
      settings,
      keymap,
      log: () => {},
      onChange: () => {},
      hosts: { spawn: () => new FakeHostProcess() },
      desktop: {
        openTab: async () => 0,
        openBrowser: async (url) => {
          if (url.includes('no-browser')) throw new Error('No program opens it.');
          opened.push(new URL(url));
        },
        tabs: () => [101],
        pageOf: (tab) => tab - 100,
        tabOf: (id) => id + 100,
      },
    });
    packages.load();
    const ask = (how: 'open' | 'signIn', url = 'https://login.acme.example/authorize') =>
      commands.run('signer.ask', { args: { how, url }, source: 'shell' }).then(({ value }) => value);
    const next = (count: number) => vi.waitUntil(() => opened[count - 1]);
    // Goes back to cadflow as the site does, once the person has answered it.
    const answer = (page: URL, given: Record<string, string>) =>
      fetch(`${page.searchParams.get('redirect_uri')}?${new URLSearchParams({ ...given, state: page.searchParams.get('state')! }).toString()}`);
    return { packages, ask, opened, next, answer };
  }

  it('opens a page and signs the person in at a site the manifest names, and no other', async () => {
    const { ask, opened, next, answer } = setUpSigner();
    expect(await ask('open', 'https://login.acme.example/orders/12')).toBeNull();
    expect(opened.map(String)).toEqual(['https://login.acme.example/orders/12']);
    const signedIn = ask('signIn');
    await answer(await next(2), { code: 'abc' });
    expect(await signedIn).toMatchObject({ code: 'abc', codeVerifier: expect.any(String), redirectUri: expect.stringMatching(/^http:\/\/127\.0\.0\.1:/) });
    for (const how of ['open', 'signIn'] as const) {
      expect(await ask(how, 'https://acme.example/')).toEqual({ code: 'not-allowed' });
      const failed = { code: 'failed', message: 'The browser could not open: No program opens it.' };
      expect(await ask(how, 'https://login.acme.example/no-browser')).toEqual(failed);
    }
    expect(opened).toHaveLength(2);
  });

  it('ends a sign-in when its package begins another or stops', async () => {
    const { packages, ask, next, answer } = setUpSigner();
    const first = ask('signIn');
    const page = await next(1);
    const second = ask('signIn');
    expect(await first).toEqual({ code: 'canceled' });
    await expect(answer(page, { code: 'late' })).rejects.toThrow('fetch failed');
    const last = await next(2);
    packages.turnOff('signer');
    await expect(second).rejects.toThrow(/stopped/);
    await vi.waitUntil(() =>
      answer(last, { code: 'late' }).then(
        () => false,
        () => true,
      ),
    );
  });

  it('opens ten pages a minute at most, and none for page code', async () => {
    const { packages, ask, opened } = setUpSigner();
    for (let n = 0; n < 10; n++) expect(await ask('open')).toBeNull();
    expect(await ask('open')).toEqual({ code: 'not-allowed' });
    expect(opened).toHaveLength(10);
    const tab = page(packages, 1);
    packages.pages.receive(1, { type: 'hello' });
    const [sent] = tab.last('packages')!.packages;
    packages.pages.receive(1, {
      type: 'service',
      call: 1,
      package: 'signer',
      revision: sent!.revision,
      request: { name: 'browser.open', url: 'https://login.acme.example/' },
    });
    expect(await vi.waitUntil(() => tab.last('answer'))).toMatchObject({ error: { code: 'not-available' } });
  });
});
