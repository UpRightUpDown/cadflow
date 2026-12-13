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
