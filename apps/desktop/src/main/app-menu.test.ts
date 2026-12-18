import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import type { CommandInfo, MenuPlace } from '@cadflow/contracts/shell';
import { Commands } from '@cadflow/runtime/commands';
import { Keymap } from '@cadflow/runtime/keymap';
import { Packages } from '@cadflow/runtime/packages';
import { memorySecrets } from '@cadflow/runtime/secrets-fake';
import { Settings } from '@cadflow/runtime/settings';
import { menuTemplate, withoutWindow } from './app-menu.ts';
import { registerBrowserCommands, type Browser } from './browser-commands.ts';

const command = (id: string, more: Partial<CommandInfo> = {}): CommandInfo => ({ id, title: `Title of ${id}`, keys: [], available: true, ...more });
// A command placed in a group of the menu bar, as cadflow's own are.
const placed = (id: string, place: MenuPlace['in'], more: Partial<CommandInfo> = {}): CommandInfo => command(id, { menu: { in: place }, ...more });

function items(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return template.flatMap((item) => [item, ...items((item.submenu as MenuItemConstructorOptions[] | undefined) ?? [])]);
}
const find = (template: MenuItemConstructorOptions[], label: string) => items(template).find((item) => item.label === label);

describe('menuTemplate', () => {
  it('runs the named command when its item is chosen', () => {
    const ran: string[] = [];
    const template = menuTemplate([placed('tabs.new', 'file.tabs')], (id) => ran.push(id));
    const item = find(template, 'Title of tabs.new');
    (item!.click as (...args: unknown[]) => void)({}, undefined, {});
    expect(ran).toEqual(['tabs.new']);
  });

  it('shows the key the person bound, but leaves pressing it to the keymap', () => {
    const ran: string[] = [];
    const template = menuTemplate([placed('tabs.reopen', 'file.tabs', { keys: ['Cmd+Option+Shift+T'] })], (id) => ran.push(id));
    const item = find(template, 'Title of tabs.reopen');
    expect(item?.accelerator).toBe('Cmd+Alt+Shift+T');
    // The keymap passed this key on, as on the keys screen or in a text box, so the menu leaves it too.
    (item!.click as (...args: unknown[]) => void)({}, {}, { triggeredByAccelerator: true });
    expect(ran).toEqual([]);
  });

  it('runs a key with no window open, where the keymap cannot see it', () => {
    const ran: string[] = [];
    const item = find(
      menuTemplate([placed('app.quit', 'app.quit', { keys: ['Cmd+Q'] })], (id) => ran.push(id)),
      'Title of app.quit',
    );
    (item!.click as (...args: unknown[]) => void)({}, undefined, { triggeredByAccelerator: true });
    expect(ran).toEqual(['app.quit']);
  });

  it('with no window open, keeps only the commands that open it to do their work', () => {
    const opens = { in: 'file.tabs', opensWindow: true } as const;
    const left = withoutWindow([
      placed('tabs.close', 'file.close'),
      placed('page.back', 'go.page'),
      command('measure.distance', { package: 'measure' }),
      command('tabs.new', { menu: opens }),
      command('app.quit', { menu: opens }),
      command('settings.open', { menu: opens, available: false }),
    ]);
    expect(left.filter((c) => c.available).map((c) => c.id)).toEqual(['tabs.new', 'app.quit']);
  });

  it('shows no key for a sequence of presses, which a menu cannot', () => {
    const template = menuTemplate([placed('tabs.new', 'file.tabs', { keys: ['Cmd+K Cmd+T'] })], () => {});
    expect(find(template, 'Title of tabs.new')?.accelerator).toBeUndefined();
  });

  it('grays out a command that cannot run now', () => {
    const template = menuTemplate([placed('tabs.reopen', 'file.tabs', { available: false })], () => {});
    expect(find(template, 'Title of tabs.reopen')?.enabled).toBe(false);
  });

  it('shows only the one of hiding and showing the bars that can run', () => {
    const turns = { in: 'view.bars', onlyWhenAvailable: true } as const;
    const template = menuTemplate([command('bars.hide', { menu: turns, available: false }), command('bars.show', { menu: turns })], () => {});
    expect(find(template, 'Title of bars.hide')?.visible).toBe(false);
    expect(find(template, 'Title of bars.show')?.visible).toBe(true);
  });

  it('leaves out a command cadflow does not have', () => {
    const template = menuTemplate([], () => {});
    expect(items(template).filter((item) => item.click)).toEqual([]);
  });

  it('puts a group of commands where it belongs, in the order they were added, with no separator left over', () => {
    const file = menuTemplate(
      [placed('packages.addFolder', 'file.packages'), placed('tabs.reopen', 'file.tabs'), placed('tabs.new', 'file.tabs')],
      () => {},
    ).find((menu) => menu.label === 'File');
    expect((file!.submenu as MenuItemConstructorOptions[]).map((item) => item.label ?? item.type)).toEqual([
      'Title of tabs.reopen',
      'Title of tabs.new',
      'separator',
      'Title of packages.addFolder',
    ]);
  });

  it('leaves out a command with no place, as one only outside control runs', () => {
    expect(
      find(
        menuTemplate([command('tabs.new')], () => {}),
        'Title of tabs.new',
      ),
    ).toBeUndefined();
  });

  it("keeps macOS's own items, so text boxes still copy and paste", () => {
    const roles = items(menuTemplate([], () => {})).map((item) => item.role);
    expect(roles).toEqual(expect.arrayContaining(['about', 'hide', 'hideOthers', 'unhide', 'cut', 'copy', 'paste', 'selectAll', 'undo', 'redo', 'windowMenu']));
  });

  it('quits through the command, so a package can see it', () => {
    const roles = items(menuTemplate([placed('app.quit', 'app.quit')], () => {})).map((item) => item.role);
    expect(roles).not.toContain('quit');
    expect(
      find(
        menuTemplate([placed('app.quit', 'app.quit')], () => {}),
        'Title of app.quit',
      ),
    ).toBeDefined();
  });

  it("has a place for every one of cadflow's own commands that needs nothing given", () => {
    // Registered as the app does: the package runtime's own, then the browser's commands. Each is
    // listed as it was registered, since asking whether it can run needs the window.
    const commands = new Commands();
    const all: CommandInfo[] = [];
    const register = commands.register.bind(commands);
    commands.register = (spec: Parameters<Commands['register']>[0]) => {
      all.push(command(spec.id, { ...(spec.menu ? { menu: spec.menu } : {}), ...(spec.takes ? { takes: spec.takes } : {}) }));
      return register(spec);
    };
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-menu-'));
    try {
      const settings = new Settings([], join(folder, 'settings.json'), memorySecrets());
      const packages = new Packages({
        userFolder: folder,
        commands,
        settings,
        keymap: new Keymap(commands, join(folder, 'keys.json'), 'darwin'),
        log: () => {},
        onChange: () => {},
      });
      packages.closeWatchers();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    registerBrowserCommands(commands, {} as Browser);
    // A command that must be given a package's id has nothing to run from a menu, as in the palette.
    const ids = all.filter((c) => !c.takes).map((c) => c.id);
    const ran: string[] = [];
    for (const item of items(menuTemplate(all, (id) => ran.push(id)))) (item.click as ((...args: unknown[]) => void) | undefined)?.({}, undefined, {});
    expect(ran.toSorted()).toEqual(ids.toSorted());
    // With the window closed the menu still quits and opens a tab, but offers nothing that acts on one.
    const closed = new Map(withoutWindow(all).map((c) => [c.id, c.available]));
    expect([closed.get('app.quit'), closed.get('tabs.new'), closed.get('tabs.close'), closed.get('app.stop')]).toEqual([true, true, false, false]);
    // Stop what is running shows only while something can be stopped.
    expect(all.find((c) => c.id === 'app.stop')?.menu?.onlyWhenAvailable).toBe(true);
  });

  it('offers Stop what is running only while something can be stopped', () => {
    const stop = (available: boolean) =>
      find(
        menuTemplate([command('app.stop', { title: 'Stop what is running', menu: { in: 'view.stop', onlyWhenAvailable: true }, available })], () => {}),
        'Stop what is running',
      );
    expect(stop(true)?.visible).toBe(true);
    expect(stop(false)?.visible).toBe(false);
    // As with every command that acts on a tab, the menu does not offer it with the window closed.
    expect(withoutWindow([command('app.stop')])[0]?.available).toBe(false);
  });

  it("puts each package's commands under its own name", () => {
    const template = menuTemplate(
      [command('measure.distance', { package: 'acme.measure' }), placed('tabs.new', 'file.tabs')],
      () => {},
      new Map([['acme.measure', 'Measure']]),
    );
    const packages = template.find((menu) => menu.label === 'Packages');
    expect(packages?.submenu).toMatchObject([{ label: 'Measure', submenu: [{ label: 'Title of measure.distance' }] }]);
    expect(template.at(-1)?.label).toBe('Help');
  });

  it('leaves out a package command that must be given arguments, as the palette does', () => {
    const template = menuTemplate([command('acme.short', { package: 'acme', takes: 'lengths' })], () => {});
    expect(template.map((menu) => menu.label)).not.toContain('Packages');
  });

  it('has no Packages menu when no package adds a command', () => {
    expect(menuTemplate([placed('tabs.new', 'file.tabs')], () => {}).map((menu) => menu.label)).not.toContain('Packages');
  });
});
