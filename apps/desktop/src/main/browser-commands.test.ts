import { describe, expect, it } from 'vitest';
import { reservedIds } from '@cadflow/contracts/package';
import { packageTabScheme } from '@cadflow/contracts/package-tab';
import { Commands } from '@cadflow/runtime/commands';
import { OperationError } from '@cadflow/runtime/operations';
import { registerBrowserCommands, sayFailures, type Browser } from './browser-commands.ts';

describe('registerBrowserCommands', () => {
  it('names each command with a first word no package can take', () => {
    const ids: string[] = [];
    registerBrowserCommands({ register: (spec: { id: string }) => ids.push(spec.id) } as unknown as Commands, {} as Browser);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !reservedIds.includes(id.split('.')[0]!))).toEqual([]);
  });

  it('opens the palette on what has no button on screen, and never offers what its own control is enough for', () => {
    const specs: { id: string; takes?: string; palette?: string }[] = [];
    registerBrowserCommands({ register: (spec: (typeof specs)[number]) => specs.push(spec) } as unknown as Commands, {} as Browser);
    const placed = (palette?: string) => specs.filter((spec) => !spec.takes && spec.palette === palette).map(({ id }) => id);
    expect(placed()).toEqual([
      'tabs.reopen',
      'settings.open',
      'keys.open',
      'packages.open',
      'programs.open',
      'layout.splitRight',
      'layout.splitDown',
      'bars.hide',
      'bars.show',
      'packages.resetPanels',
    ]);
    expect(placed('never')).toEqual(['palette.open', 'screen.close', 'tour.start', 'tour.next', 'tour.back', 'tour.end', 'app.quit']);
  });

  it('starts the tour over the pages: a screen closes, and the toolbar and sidebar it points at show', async () => {
    const commands = new Commands();
    const did: string[] = [];
    registerBrowserCommands(commands, {
      shell: () => ({
        hidden: true,
        screen: 'settings',
        setScreen: (screen: unknown) => did.push(`screen ${String(screen)}`),
        tabs: {
          layoutState: { sidebar: false, current: 1, spaces: [{ id: 1, root: null, focus: null, zoom: null }] },
          arrange: ({ type }: { type: string }) => did.push(type),
        },
      }),
      settings: { set: (id: string, value: unknown) => did.push(`${id} ${String(value)}`) },
      tour: { step: null, start: () => did.push('tour') },
    } as unknown as Browser);
    await commands.run('tour.start', { source: 'shell' });
    expect(did).toEqual(['shell.hidden false', 'screen null', 'sidebar', 'tour']);
  });

  it("moves a package's tab named by id to a window of its own while another tab is in front", async () => {
    const commands = new Commands();
    const moved: number[] = [];
    const tabs = {
      focusedId: 1,
      list: () => [
        { id: 1, url: 'https://cad.onshape.com/documents', active: true },
        { id: 2, url: `${packageTabScheme}://acme/parts`, active: false },
      ],
      toWindow: (id: number) => void moved.push(id),
    };
    registerBrowserCommands(commands, { shell: () => ({ tabs }) } as unknown as Browser);
    expect(commands.available('tabs.toWindow')).toBe(false);
    await commands.run('tabs.toWindow', { args: { id: 2 }, source: 'outside' });
    expect(moved).toEqual([2]);
  });

  describe('answering outside programs', () => {
    // Two changes wait, and two Onshape tabs are open; a package's handler hangs on every command it
    // hears, and would point the person's answer elsewhere.
    function setUp(documents = [{ id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Robot', changes: 'ask' }]) {
      const commands = new Commands();
      commands.setChain(async (event, final) => {
        await new Promise<void>(() => {});
        return { value: await final({ ...event, args: { id: 99 } }) };
      });
      const queue = [{ id: 1 }, { id: 2 }];
      const answered: unknown[] = [];
      const set: unknown[] = [];
      const active = { id: 10 };
      const approvals = {
        get waiting() {
          return queue[0] ?? null;
        },
        answer: (allowed: boolean, id?: number) => answered.push([allowed, id]),
        allowHere: async (id?: number) => void answered.push(['always', id]),
        setHere: async (document: string, page: number, changes: string) => void set.push([document, page, changes]),
      };
      const warned: string[] = [];
      const browser = {
        approvals,
        programs: { list: () => [{ access: 'act', changes: 'read', documents }] },
        shell: () => ({ tabs: { activeContents: () => active } }),
        documentOf: (page: number) => (page === active.id ? 'aaaaaaaaaaaaaaaaaaaaaaaa' : null),
      } as unknown as Browser;
      registerBrowserCommands(commands, browser);
      sayFailures(commands, { log: () => {}, warn: (text) => warned.push(text) });
      return { commands, approvals, warned, queue, answered, set };
    }

    it('answers the change first in line, which no package handler holds up', async () => {
      const { commands, answered } = setUp();
      await commands.run('outside.allow', { source: 'shell' });
      expect(answered).toEqual([[true, 1]]);
    });

    it("answers the change the person named, which no package's handler can point elsewhere", async () => {
      const { commands, answered } = setUp();
      await commands.run('outside.refuse', { args: { id: 2 }, source: 'shell' });
      await commands.run('outside.allowAlways', { args: { id: 1 }, source: 'shell' });
      expect(answered).toEqual([
        [false, 2],
        ['always', 1],
      ]);
    });

    it('chooses for the document on screen', async () => {
      const { commands, set } = setUp();
      await commands.run('outside.readHere', { source: 'shell' });
      expect(set).toEqual([['aaaaaaaaaaaaaaaaaaaaaaaa', 10, 'read']]);
    });

    it("offers every choice for the document but the one already made for it, even one that matches the program's own", () => {
      const offered = (commands: Commands) => ['outside.readHere', 'outside.askHere', 'outside.allowHere'].filter((id) => commands.available(id));
      expect(offered(setUp().commands)).toEqual(['outside.readHere', 'outside.allowHere']);
      expect(offered(setUp([]).commands)).toEqual(['outside.readHere', 'outside.askHere', 'outside.allowHere']);
    });

    it('says when a choice could not be saved, and leaves the change waiting', async () => {
      const { commands, approvals, warned, queue } = setUp();
      approvals.allowHere = async () => {
        throw new OperationError('not-saved', 'programs.json could not be written: EACCES');
      };
      await expect(commands.run('outside.allowAlways', { args: { id: 1 }, source: 'shell' })).rejects.toMatchObject({ code: 'not-saved' });
      expect(warned).toEqual(['Your choice could not be saved, so nothing changed. programs.json could not be written: EACCES']);
      expect(queue).toHaveLength(2);
    });
  });

  it('puts moved panels back, and is offered only while a panel was moved', async () => {
    const commands = new Commands();
    let moved = true;
    registerBrowserCommands(commands, { panels: { moved: () => moved, reset: () => (moved = false) } } as unknown as Browser);
    expect(commands.available('packages.resetPanels')).toBe(true);
    await commands.run('packages.resetPanels', { source: 'shell' });
    expect(moved).toBe(false);
    expect(commands.available('packages.resetPanels')).toBe(false);
  });

  it('says why a command failed, whether a key, a button or the palette asked, and leaves outside programs and calling packages their answer', async () => {
    const commands = new Commands();
    const said: string[] = [];
    const logged: string[] = [];
    sayFailures(commands, { log: (text) => logged.push(text), warn: (text) => said.push(text) });
    commands.register({
      id: 'acme.views',
      title: 'Views',
      run: () => {
        throw new OperationError('failed', 'No view is open.');
      },
    });
    commands.register({
      id: 'acme.broken',
      title: 'Broken',
      run: () => {
        throw new TypeError('views is undefined');
      },
    });
    commands.register({ id: 'acme.fine', title: 'Fine', run: () => {} });
    for (const source of ['key', 'shell', 'outside'] as const) await commands.run('acme.views', { source }).catch(() => {});
    await commands.run('acme.views', { source: 'shell', package: 'globex' }).catch(() => {});
    await commands.run('acme.broken', { source: 'shell' }).catch(() => {});
    await commands.run('acme.fine', { source: 'key' });
    // A command's page in the palette shows its own failure, so it is only logged.
    await commands.run('acme.views', { source: 'shell', shown: true }).catch(() => {});
    expect(said).toEqual(['No view is open.', 'No view is open.', 'acme.broken failed inside cadflow.']);
    // The log keeps what a bug threw, which the person is not shown.
    expect(logged).toEqual([
      'acme.views: No view is open.',
      'acme.views: No view is open.',
      'acme.broken: TypeError: views is undefined',
      'acme.views: No view is open.',
    ]);
  });

  it("says a package's command cannot run now, but not cadflow's own, whose buttons show only when it can", async () => {
    const commands = new Commands();
    const said: string[] = [];
    sayFailures(commands, { log: () => {}, warn: (text) => said.push(text) });
    commands.register({ id: 'acme.views.turn', title: 'Turn the view', package: 'acme.views', available: () => false, run: () => {} });
    commands.register({ id: 'screen.close', title: 'Close the palette or screen', available: () => false, run: () => {} });
    await commands.run('acme.views.turn', { source: 'shell' }).catch(() => {});
    // A second Esc while the palette closes.
    await commands.run('screen.close', { source: 'shell' }).catch(() => {});
    expect(said).toEqual(['Turn the view cannot run now.']);
  });

  it("leaves the failure of a command given an id from a screen to that screen, but says a key's", async () => {
    const commands = new Commands();
    const said: string[] = [];
    sayFailures(commands, { log: () => {}, warn: (text) => said.push(text) });
    commands.register({
      id: 'packages.turnOff',
      title: 'Turn a package off',
      takes: "the package's id as id",
      run: () => {
        throw new OperationError('invalid-args', "Turn a package off needs the package's id as id.");
      },
    });
    // The Packages screen shows it in the package's row.
    await commands.run('packages.turnOff', { source: 'shell', args: { id: 'acme' } }).catch(() => {});
    // A key cannot give the id.
    await commands.run('packages.turnOff', { source: 'key' }).catch(() => {});
    expect(said).toEqual(["Turn a package off needs the package's id as id."]);
  });

  it('adds a package from a folder the person picks, on the Packages screen, and answers what waits for review', async () => {
    const commands = new Commands();
    const screens: unknown[] = [];
    const review = { id: 'acme.views', name: 'Views' };
    registerBrowserCommands(commands, {
      shell: () => ({ setScreen: (screen: unknown) => screens.push(screen) }),
      chooseFolder: async () => 'C:/packages/views',
      installs: { install: async (path: string) => (path === 'C:/packages/views' ? review : null) },
    } as unknown as Browser);
    expect(await commands.run('packages.addFolder', { source: 'shell' })).toEqual({ value: review });
    expect(screens).toEqual(['packages']);
  });

  it('adds nothing when the person cancels the folder dialog', async () => {
    const commands = new Commands();
    const screens: unknown[] = [];
    registerBrowserCommands(commands, {
      shell: () => ({ setScreen: (screen: unknown) => screens.push(screen) }),
      chooseFolder: async () => null,
    } as unknown as Browser);
    expect(await commands.run('packages.addFolder', { source: 'shell' })).toEqual({ value: undefined });
    expect(screens).toEqual([]);
  });

  it('turns a package on and off, reloads, moves and installs it as commands that name the package, and refuses one that names none', async () => {
    const commands = new Commands();
    const did: string[] = [];
    registerBrowserCommands(commands, {
      packages: {
        turnOn: (id: string) => (did.push(`on ${id}`), { id }),
        turnOff: (id: string) => (did.push(`off ${id}`), { id }),
        reload: (id: string) => (did.push(`reload ${id}`), { id }),
        move: (id: string, index: number) => (did.push(`move ${id} ${index}`), [{ id }]),
      },
      installs: { agree: async (id: string, review?: string) => (did.push(`agree ${id} ${review}`), { id }) },
    } as unknown as Browser);
    const run = async (id: string, args: Record<string, string | number>) => (await commands.run(id, { args, source: 'key' })).value;
    expect(await run('packages.turnOn', { id: 'acme.views' })).toEqual({ package: { id: 'acme.views' } });
    expect(await run('packages.turnOff', { id: 'acme.views' })).toEqual({ package: { id: 'acme.views' } });
    expect(await run('packages.reload', { id: 'acme.views' })).toEqual({ package: { id: 'acme.views' } });
    expect(await run('packages.move', { id: 'acme.views', index: 0 })).toEqual({ packages: [{ id: 'acme.views' }] });
    expect(await run('packages.agree', { id: 'acme.views', review: 'r1' })).toEqual({ package: { id: 'acme.views' } });
    expect(did).toEqual(['on acme.views', 'off acme.views', 'reload acme.views', 'move acme.views 0', 'agree acme.views r1']);
    // A key bound to one has no package to name.
    await expect(run('packages.turnOff', {})).rejects.toMatchObject({ code: 'invalid-args', message: "Turn a package off needs the package's id as id." });
    // Each keeps its operation's access, and no package's chain can stop it.
    const specs: { id: string; takes?: string; access?: string; unchained?: boolean }[] = [];
    registerBrowserCommands({ register: (spec: (typeof specs)[number]) => specs.push(spec) } as unknown as Commands, {} as Browser);
    expect(specs.filter((spec) => spec.takes && spec.id.startsWith('packages.')).map(({ id, access, unchained }) => [id, access, unchained])).toEqual([
      ['packages.turnOn', 'full', true],
      ['packages.turnOff', 'act', true],
      ['packages.reload', 'full', true],
      ['packages.move', 'act', true],
      ['packages.agree', 'full', true],
    ]);
  });

  it("runs closing a tab, reopening one and quitting with no package's chain, so none can stop them", () => {
    const specs: { id: string; unchained?: boolean }[] = [];
    registerBrowserCommands({ register: (spec: (typeof specs)[number]) => specs.push(spec) } as unknown as Commands, {} as Browser);
    const wayBack = ['tabs.close', 'tabs.reopen', 'app.quit'];
    expect(specs.filter((spec) => wayBack.includes(spec.id)).map(({ id, unchained }) => [id, unchained])).toEqual(wayBack.map((id) => [id, true]));
  });
});
