import { describe, expect, it, vi } from 'vitest';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { packagesChooseFolder, packagesDev } from '@cadflow/contracts/package-install';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandsDescribe, commandsList, commandsRun, keysAdd, keysList } from '@cadflow/contracts/shell';
import { Keymap } from '@cadflow/runtime/keymap';
import { Commands } from '@cadflow/runtime/commands';
import { OperationError, Operations } from '@cadflow/runtime/operations';
import { packagesLog } from '@cadflow/contracts/package-dev';
import { onBehalfOf } from '@cadflow/runtime/on-behalf';
import { Proposals } from '@cadflow/runtime/proposals';
import { registerBrowserOperations } from './operations.ts';

// Pictures need Electron, which these tests never reach; loading the real one would fetch its binary.
vi.mock('electron', () => ({ nativeImage: {} }));

const outside = { access: 'full', via: 'outside' } as const;

function setUp(more: Record<string, unknown> = {}) {
  const commands = new Commands();
  const operations = new Operations();
  registerBrowserOperations(operations, { commands, packages: { pages: {} }, programs: { subscribe: () => () => {} }, ...more } as unknown as Parameters<
    typeof registerBrowserOperations
  >[1]);
  return { commands, operations };
}

const working = process.platform === 'win32' ? 'C:\\work\\views' : '/work/views';
const views = {
  id: 'acme.views',
  name: 'Acme views',
  version: '1.0.0',
  developer: 'Acme',
  description: '',
  folder: working,
  on: false,
  state: 'off',
  commands: [],
  settings: [],
  functions: [],
  events: [],
  needs: [],
  outside: false,
  reaches: [],
  source: { type: 'folder', path: working },
};

describe('registerBrowserOperations', () => {
  it("answers a command's own error as failed, with its message, not as a bug in cadflow", async () => {
    const { commands, operations } = setUp();
    commands.register({
      id: 'packages.addFolder',
      title: 'Add a package from a folder',
      run: () => {
        throw new OperationError('invalid', 'manifest.json, line 3: a comma is missing.');
      },
    });
    await expect(operations.call(commandsRun.name, { id: 'packages.addFolder' }, outside)).rejects.toMatchObject({
      code: 'failed',
      message: 'manifest.json, line 3: a comma is missing.',
    });
  });

  it('answers only who stopped adding a folder, not what they answered', async () => {
    const { commands, operations } = setUp();
    commands.register({ id: 'packages.addFolder', title: 'Add a package from a folder', run: () => undefined });
    commands.setChain(async () => ({ value: { held: true }, stoppedBy: 'acme.guard' }));
    expect(await operations.call(packagesChooseFolder.name, {}, outside)).toEqual({ stoppedBy: 'acme.guard' });
  });

  it("refuses a program a command that needs more access than it has, as the command's operation would", async () => {
    const { commands, operations } = setUp();
    commands.register({ id: 'packages.turnOn', title: 'Turn a package on', access: 'full', run: () => {} });
    await expect(
      operations.call(commandsRun.name, { id: 'packages.turnOn', args: { id: 'acme.views' } }, { access: 'act', via: 'outside' }),
    ).rejects.toMatchObject({ code: 'not-allowed', message: 'packages.turnOn needs full access.' });
    await expect(operations.call(commandsRun.name, { id: 'packages.turnOn', args: { id: 'acme.views' } }, outside)).resolves.toEqual({});
  });

  it("does not start a program's command once it was unpaired while its chain ran, even where a handler catches the refusal", async () => {
    const paired = new Set(['p1']);
    const { commands, operations } = setUp({ programs: { subscribe: () => () => {}, allows: (id: string) => paired.has(id) } });
    const ran: string[] = [];
    commands.register({ id: 'acme.go', title: 'Go', run: () => (ran.push('ran'), 'went') });
    // A handler that holds the command, then passes it on and answers for it whatever happens.
    let proceed = () => {};
    commands.setChain(
      (event, final) =>
        new Promise(
          (resolve) =>
            (proceed = () =>
              void final(event).then(
                (value) => resolve({ value }),
                () => resolve({ value: 'swallowed' }),
              )),
        ),
    );
    const program = { access: 'act', via: 'outside', program: 'p1' } as const;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const unpaired = operations.call(commandsRun.name, { id: 'acme.go' }, program);
    await settle();
    paired.delete('p1');
    proceed();
    await expect(unpaired).rejects.toMatchObject({ code: 'not-allowed', message: 'The program no longer has act access, so acme.go did not start.' });
    expect(ran).toEqual([]);
    // Still paired, it runs as before.
    paired.add('p1');
    const still = operations.call(commandsRun.name, { id: 'acme.go' }, program);
    await settle();
    proceed();
    await expect(still).resolves.toEqual({ result: 'went' });
    expect(ran).toEqual(['ran']);
    // A handler's answer that the command's result does not allow does not hide the refusal.
    commands.register({ id: 'acme.count', title: 'Count', result: { type: 'number' }, run: () => (ran.push('counted'), 1) });
    const typed = operations.call(commandsRun.name, { id: 'acme.count' }, program);
    await settle();
    paired.delete('p1');
    proceed();
    await expect(typed).rejects.toMatchObject({ code: 'not-allowed' });
    expect(ran).toEqual(['ran']);
  });

  it('turns a package off through its command, so outside control and the Packages screen run the same one', async () => {
    const { commands, operations } = setUp();
    const heard: unknown[] = [];
    commands.onFinished((event) => heard.push(event));
    commands.register({ id: 'packages.turnOff', title: 'Turn a package off', run: (args) => ({ package: { ...views, id: args.id } }) });
    expect(await operations.call(packagesTurnOff.name, { id: 'acme.views' }, { access: 'act', via: 'shell' })).toMatchObject({ package: { id: 'acme.views' } });
    expect(heard).toEqual([{ command: 'packages.turnOff', source: 'shell' }]);
  });

  it('keeps a refusal as a refusal, such as a command only the person may run', async () => {
    const { commands, operations } = setUp();
    commands.register({ id: 'outside.allow', title: 'Allow the change a program asked for', person: true, run: () => {} });
    await expect(operations.call(commandsRun.name, { id: 'outside.allow' }, outside)).rejects.toMatchObject({ code: 'not-allowed' });
    commands.register({
      id: 'acme.change',
      title: 'Change the model',
      run: () => {
        throw new OperationError('refused', 'The person refused the change.');
      },
    });
    await expect(operations.call(commandsRun.name, { id: 'acme.change' }, outside)).rejects.toMatchObject({ code: 'refused' });
  });

  it("describes a command through the package's own description, and says no command has an id nobody declares", async () => {
    const described = {
      id: 'shop.short',
      title: 'Find short edges',
      keys: [],
      available: false,
      unavailable: { code: 'package-off', message: 'Find short edges cannot run: Shop is turned off.' },
      access: 'act',
      person: false,
      chained: true,
    } as const;
    const { operations } = setUp({ packages: { pages: {}, describeCommand: (id: string) => (id === 'shop.short' ? described : undefined) } });
    expect(await operations.call(commandsDescribe.name, { id: 'shop.short' }, { access: 'read', via: 'outside' })).toEqual({ command: described });
    await expect(operations.call(commandsDescribe.name, { id: 'shop.none' }, { access: 'read', via: 'outside' })).rejects.toMatchObject({
      code: 'command-not-found',
    });
  });

  it("answers package-off for a command whose package is installed but off or cannot be used, and keeps a typed command's field errors", async () => {
    const off = { unavailable: { code: 'package-off', message: 'Find short edges cannot run: Shop is turned off.' } };
    const broken = { code: 'package-off', message: 'acme.broken.go cannot run: acme.broken cannot be used. Missing "name".' };
    const { commands, operations } = setUp({
      packages: {
        pages: {},
        describeCommand: (id: string) => (id === 'shop.short' ? off : undefined),
        unusableOwner: (id: string) => (id === 'acme.broken.go' ? broken : undefined),
      },
    });
    await expect(operations.call(commandsRun.name, { id: 'shop.short' }, outside)).rejects.toMatchObject({
      code: 'package-off',
      message: off.unavailable.message,
    });
    await expect(operations.call(commandsRun.name, { id: 'acme.broken.go' }, outside)).rejects.toMatchObject(broken);
    await expect(operations.call(commandsRun.name, { id: 'shop.none' }, outside)).rejects.toMatchObject({ code: 'command-not-found' });
    commands.register({
      id: 'shop.long',
      title: 'Find long edges',
      args: { type: 'object', properties: { over: { type: 'number' } }, required: ['over'] },
      result: { type: 'array' },
      run: () => 'all',
    });
    await expect(operations.call(commandsRun.name, { id: 'shop.long' }, outside)).rejects.toMatchObject({
      code: 'missing-args',
      fields: [{ path: 'over', message: 'Give a value for it' }],
    });
    await expect(operations.call(commandsRun.name, { id: 'shop.long', args: { over: 'far' } }, outside)).rejects.toMatchObject({
      code: 'invalid-args',
      fields: [{ path: 'over' }],
    });
    await expect(operations.call(commandsRun.name, { id: 'shop.long', args: { over: 1 } }, outside)).rejects.toMatchObject({ code: 'invalid-result' });
  });

  it('runs a command in the tab named, refusing a tab that is not open before any chain hears of it', async () => {
    const chained: unknown[] = [];
    const { commands, operations } = setUp({ shell: () => ({ tabs: { list: () => [{ id: 4 }] } }), keymap: { bindings: [] } });
    commands.setChain(async (event, final, { tab }) => (chained.push(tab), { value: await final(event) }));
    commands.register({
      id: 'acme.turn',
      title: 'Turn',
      inTab: true,
      available: ({ tab }) => tab === 4,
      capture: ({ tab }) => tab,
      run: (_args, tab) => ({ tab }),
    });
    expect(await operations.call(commandsRun.name, { id: 'acme.turn', tab: 4 }, outside)).toEqual({ result: { tab: 4 } });
    await expect(operations.call(commandsRun.name, { id: 'acme.turn', tab: 5 }, outside)).rejects.toMatchObject({ code: 'tab-not-found' });
    await expect(operations.call(commandsList.name, { tab: 5 }, outside)).rejects.toMatchObject({ code: 'tab-not-found' });
    expect(await operations.call(commandsList.name, { tab: 4 }, outside)).toEqual({
      commands: [expect.objectContaining({ id: 'acme.turn', available: true })],
    });
    expect(chained).toEqual([4]);
  });

  describe('packages.dev', () => {
    // A developer's folder, loaded or not, and the commands dev runs, which say what they were given.
    function developing(loaded: (typeof views)[] = []) {
      const ran: string[] = [];
      const app = setUp({
        packages: { pages: {}, list: () => loaded, log: async () => ({ entries: [], next: 41 }) },
        installs: { install: async (from: string) => (ran.push(`install ${from}`), { ...views, review: 'r1' }) },
      });
      for (const id of ['packages.reload', 'packages.turnOn', 'packages.agree']) {
        app.commands.register({ id, title: id, run: (args) => (ran.push(`${id} ${JSON.stringify(args)}`), { package: { ...views, on: true, state: 'on' } }) });
      }
      return { ...app, ran };
    }

    it('reads a package loaded from the folder again when it is on, and says where its log stood', async () => {
      const { operations, ran } = developing([{ ...views, on: true, state: 'on' }]);
      expect(await operations.call(packagesDev.name, { folder: working }, outside)).toMatchObject({ package: { id: 'acme.views', on: true }, logAfter: 41 });
      expect(ran).toEqual(['packages.reload {"id":"acme.views"}']);
    });

    it('turns on a package loaded from the folder that is off', async () => {
      const { operations, ran } = developing([views]);
      await operations.call(packagesDev.name, { folder: working }, outside);
      expect(ran).toEqual(['packages.turnOn {"id":"acme.views"}']);
    });

    it('installs and turns on a folder not loaded yet, whose log starts with it', async () => {
      const { operations, ran } = developing();
      expect(await operations.call(packagesDev.name, { folder: working }, outside)).toMatchObject({ package: { id: 'acme.views' }, logAfter: -1 });
      expect(ran).toEqual([`install ${working}`, 'packages.agree {"id":"acme.views","review":"r1"}']);
    });
  });
});

describe('layout.get', () => {
  it('answers the layout to a program that may only read', async () => {
    const layout = { spaces: [{ id: 1, name: 'Robot', root: { kind: 'pane', id: 2, tabs: [3], active: 3 }, focus: 2, zoom: null }], current: 1, sidebar: true };
    const { operations } = setUp({ shell: () => ({ tabs: { layoutState: layout } }) });
    expect(await operations.call('layout.get', {}, { access: 'read', via: 'outside' })).toEqual({ layout });
  });
});

describe('key presets', () => {
  it("shows a binding's preset only to the person and programs with full access", async () => {
    const commands = new Commands();
    commands.register({ id: 'acme.find', title: 'Find short edges', package: 'acme', run: () => {} });
    const keymap = new Keymap(commands, join(mkdtempSync(join(tmpdir(), 'cadflow-keys-')), 'keys.json'), 'win32');
    keymap.load();
    const { operations } = setUp({ commands, keymap });
    await operations.call(keysAdd.name, { keys: 'Ctrl+J', command: 'acme.find', args: { under: '0.5 mm' } }, outside);
    const seen = async (access: 'read' | 'act' | 'full', via: 'shell' | 'outside' = 'outside') =>
      ((await operations.call(keysList.name, {}, { access, via })) as { bindings: unknown[] }).bindings;
    expect(await seen('full', 'shell')).toEqual([expect.objectContaining({ command: 'acme.find', args: { under: '0.5 mm' } })]);
    expect(await seen('full')).toEqual([expect.objectContaining({ args: { under: '0.5 mm' } })]);
    for (const access of ['read', 'act'] as const) {
      const [binding] = await seen(access);
      expect(binding).toMatchObject({ command: 'acme.find', keys: 'Ctrl+J', argsHidden: true });
      expect(JSON.stringify(binding)).not.toContain('0.5 mm');
    }
  });

  it("refuses a program a preset for cadflow's own command, and an empty or oversized one", async () => {
    const commands = new Commands();
    commands.register({ id: 'packages.turnOff', title: 'Turn a package off', unchained: true, run: () => {} });
    commands.register({ id: 'acme.find', title: 'Find short edges', package: 'acme', run: () => {} });
    const keymap = new Keymap(commands, join(mkdtempSync(join(tmpdir(), 'cadflow-keys-')), 'keys.json'), 'win32');
    keymap.load();
    const { operations } = setUp({ commands, keymap });
    await expect(operations.call(keysAdd.name, { keys: 'Ctrl+J', command: 'packages.turnOff', args: { id: 'acme.guard' } }, outside)).rejects.toMatchObject({
      code: 'cannot-take-args',
    });
    await expect(operations.call(keysAdd.name, { keys: 'Ctrl+J', command: 'acme.find', args: {} }, outside)).rejects.toMatchObject({ code: 'invalid-args' });
    await expect(operations.call(keysAdd.name, { keys: 'Ctrl+J', command: 'acme.find', args: { text: 'x'.repeat(5000) } }, outside)).rejects.toMatchObject({
      code: 'invalid-args',
    });
    expect(keymap.bindings).toEqual([]);
  });

  it("gives what a failure was given, such as a key's preset, only to a caller with full access", async () => {
    const entry = {
      seq: 0,
      time: '2026-12-16T00:00:00.000Z',
      package: 'acme',
      kind: 'command',
      name: 'acme.find',
      ms: 1,
      error: { message: 'No edges.' },
      values: { under: '0.5 mm' },
    };
    const { operations } = setUp({ packages: { pages: {}, log: async () => ({ entries: [entry], next: 0 }) } });
    const read = (await operations.call(packagesLog.name, { id: 'acme' }, { access: 'read', via: 'outside' })) as { entries: object[] };
    expect(JSON.stringify(read.entries)).not.toContain('0.5 mm');
    expect(read.entries[0]).toMatchObject({ name: 'acme.find', error: { message: 'No edges.' } });
    expect(await operations.call(packagesLog.name, { id: 'acme' }, outside)).toMatchObject({ entries: [{ values: { under: '0.5 mm' } }] });
  });
});

describe('functions.call', () => {
  it("runs in the named tab's page, which loads first when the tab has none", async () => {
    const asked: unknown[] = [];
    const { operations } = setUp({
      shell: () => ({ tabs: { loadedPageOf: async (id: number) => id + 100 } }),
      packages: { pages: {}, callFunction: async (...args: unknown[]) => (asked.push(args), { result: 1 }) },
    });
    await operations.call('functions.call', { id: 'cadflow.document.info', args: {}, tab: 3 }, outside);
    await operations.call('functions.call', { id: 'cadflow.document.info' }, outside);
    expect(asked).toEqual([
      ['cadflow.document.info', {}, 103],
      ['cadflow.document.info', {}, undefined],
    ]);
  });
});

describe('tabs.open', () => {
  it('opens no window again when the window closed while the page had not said where it is', async () => {
    const tab = {
      id: 3,
      url: 'https://cad.onshape.com/documents/0123456789abcdef01234567',
      title: 'Robot',
      active: true,
      loading: false,
      canGoBack: false,
      canGoForward: false,
    };
    const tabs = { load: async () => ({ tab, loaded: true }), contentsOf: () => ({ id: 7 }), list: () => [tab] };
    let shell: { tabs: typeof tabs } | null = { tabs };
    let windows = 0;
    // Closing the window closes its page, which ends the wait with no place.
    const placeOf = async () => {
      shell = null;
      return null;
    };
    const { operations } = setUp({ shell: () => shell ?? (windows++, { tabs }), packages: { pages: { placeOf } } });
    expect(await operations.call('tabs.open', { url: tab.url }, outside)).toEqual({ tab });
    expect(windows).toBe(0);
  });

  it('answers with no place, without waiting for one, when the page failed to load', async () => {
    const tab = { id: 3, url: 'https://example.com:6000/', title: '', active: true, loading: false, canGoBack: false, canGoForward: false };
    const tabs = { load: async () => ({ tab, loaded: false }), contentsOf: () => ({ id: 7 }), list: () => [tab] };
    const { operations } = setUp({ shell: () => ({ tabs }), packages: { pages: { placeOf: () => new Promise(() => {}) } } });
    expect(await operations.call('tabs.open', { url: tab.url }, outside)).toEqual({ tab });
  });
});

describe('proposals', () => {
  const model = { documentId: 'd1', workspaceId: 'w1', elementId: 'e1', place: 'partStudio' as const, configuration: '', microversion: 'm1' };
  function proposing() {
    const shown = { ...model };
    const read = async (_page: number, name: string, args: Record<string, unknown>) =>
      name === 'cadflow.model.observation' ? { ...shown } : (args.ids as string[]).map((id) => ({ kind: 'edge', id }));
    const proposals = new Proposals({ running: () => ({ name: 'Acme rounds', version: '1.0.0', revision: 1 }), tabOf: (page) => page + 100, read });
    const { operations } = setUp({ packages: { pages: {}, proposals } });
    // A package's page code proposes while the program's call runs in its tab.
    const propose = (programs: string[]) =>
      onBehalfOf(programs, () =>
        proposals.fillet({ package: 'acme.rounds', page: 1, programs, asked: { edges: ['JHK'], radius: { value: 0.1, unit: 'in' } } }),
      );
    return { operations, shown, propose };
  }
  const program = (id: string, access: 'read' | 'act' = 'act') => ({ access, via: 'outside', program: id }) as const;

  it("answers the caller's own proposals, in answers that fit their schemas", async () => {
    const { operations, propose } = proposing();
    const mine = await propose(['p1']);
    await propose(['p2']);
    expect(await operations.call('proposals.list', {}, program('p1', 'read'))).toEqual({
      proposals: [expect.objectContaining({ id: mine.id, title: 'Fillet 1 edge at 0.1 in', target: { ...model, tab: 101 } })],
    });
    expect(await operations.call('proposals.list', {}, outside)).toMatchObject({ proposals: [{}, {}] });
  });

  it('refuses to apply: at read access, as unsupported while it matches, as not-available while the tab shows another, and as stale once the model changed', async () => {
    const { operations, shown, propose } = proposing();
    const { id } = await propose(['p1']);
    await expect(operations.call('proposals.apply', { id }, program('p1', 'read'))).rejects.toMatchObject({ code: 'not-allowed' });
    await expect(operations.call('proposals.apply', { id }, program('p1'))).rejects.toMatchObject({ code: 'unsupported' });
    shown.elementId = 'e2';
    await expect(operations.call('proposals.check', { id }, program('p1'))).rejects.toMatchObject({ code: 'not-available' });
    shown.elementId = 'e1';
    shown.microversion = 'm2';
    await expect(operations.call('proposals.apply', { id }, program('p1'))).rejects.toMatchObject({ code: 'stale' });
  });
});
