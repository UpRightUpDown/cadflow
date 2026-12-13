import { describe, expect, it } from 'vitest';
import { reservedIds } from '@cadflow/contracts/package';
import { Commands } from '@cadflow/runtime/commands';
import { OperationError } from '@cadflow/runtime/operations';
import { registerBrowserCommands, sayFailures, type Browser } from './browser-commands.ts';

describe('registerBrowserCommands', () => {
  it("names each command with a first word no package can take", () => {
    const ids: string[] = [];
    registerBrowserCommands({ register: (spec: { id: string }) => ids.push(spec.id) } as unknown as Commands, {} as Browser);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !reservedIds.includes(id.split('.')[0]!))).toEqual([]);
  });

  it('forgets the saved Onshape login, and is offered only while one is saved', async () => {
    const commands = new Commands();
    let saved = true;
    registerBrowserCommands(commands, { signBackIn: { get saved() { return saved; }, forget: () => (saved = false) } } as unknown as Browser);
    expect(commands.available('app.forgetOnshapeLogin')).toBe(true);
    await commands.run('app.forgetOnshapeLogin', { source: 'shell' });
    expect(saved).toBe(false);
    expect(commands.available('app.forgetOnshapeLogin')).toBe(false);
  });

  it('signs in to GitHub on the Packages screen, and is offered only while the GitHub CLI is signed out', async () => {
    const commands = new Commands();
    let screen: string | null = null;
    const gh = { state: { cli: 'signed-out', code: null } as { cli: string }, signIn: async () => void (gh.state = { cli: 'signed-in' }) };
    registerBrowserCommands(commands, { gh, shell: () => ({ setScreen: (s: string) => (screen = s) }) } as unknown as Browser);
    expect(commands.available('packages.signInToGitHub')).toBe(true);
    // The code it shows signs gh in for the whole computer, so a program that saw it could sign the person in as someone else.
    await expect(commands.run('packages.signInToGitHub', { source: 'outside' })).rejects.toMatchObject({ code: 'not-allowed' });
    expect(screen).toBeNull();
    await commands.run('packages.signInToGitHub', { source: 'shell' });
    expect(screen).toBe('packages');
    expect(commands.available('packages.signInToGitHub')).toBe(false);
    gh.state = { cli: 'missing' };
    expect(commands.available('packages.signInToGitHub')).toBe(false);
  });

  describe('answering outside programs', () => {
    // Two changes wait, and two Onshape tabs are open; a package's handler hangs on every command it
    // hears, and would point the person's answer elsewhere.
    function setUp() {
      const commands = new Commands();
      commands.setChain(async (event, final) => {
        await new Promise<void>(() => {});
        return { value: await final({ ...event, args: { id: 99 } }) };
      });
      const queue = [{ id: 1 }, { id: 2 }];
      const answered: unknown[] = [];
      const set: unknown[] = [];
      const url = (doc: string) => `https://cad.onshape.com/documents/${doc}/w/0123456789abcdef01234567/e/0123456789abcdef01234567`;
      const active = { id: 10, getURL: () => url('aaaaaaaaaaaaaaaaaaaaaaaa') };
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
        programs: { list: () => [{ access: 'act' }] },
        shell: () => ({ tabs: { activeContents: () => active } }),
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
      expect(answered).toEqual([[false, 2], ['always', 1]]);
    });

    it('chooses for the document on screen', async () => {
      const { commands, set } = setUp();
      await commands.run('outside.readHere', { source: 'shell' });
      expect(set).toEqual([['aaaaaaaaaaaaaaaaaaaaaaaa', 10, 'read']]);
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

  it('says why a command failed, whether a key, a button or the palette asked, and leaves outside programs their answer', async () => {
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
    await commands.run('acme.broken', { source: 'shell' }).catch(() => {});
    await commands.run('acme.fine', { source: 'key' });
    expect(said).toEqual(['No view is open.', 'No view is open.', 'acme.broken failed inside cadflow.']);
    // The log keeps what a bug threw, which the person is not shown.
    expect(logged).toEqual(['acme.views: No view is open.', 'acme.views: No view is open.', 'acme.broken: TypeError: views is undefined']);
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
    registerBrowserCommands(commands, { shell: () => ({ setScreen: (screen: unknown) => screens.push(screen) }), chooseFolder: async () => null } as unknown as Browser);
    expect(await commands.run('packages.addFolder', { source: 'shell' })).toEqual({ value: undefined });
    expect(screens).toEqual([]);
  });
});
