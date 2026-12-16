import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import type { CommandInfo } from '@cadflow/contracts/shell';
import { Commands } from '@cadflow/runtime/commands';
import { Keymap } from '@cadflow/runtime/keymap';
import { Packages } from '@cadflow/runtime/packages';
import { memorySecrets } from '@cadflow/runtime/secrets-fake';
import { Settings } from '@cadflow/runtime/settings';
import { menuTemplate, withoutWindow } from './app-menu.ts';
import { registerBrowserCommands, type Browser } from './browser-commands.ts';

const command = (id: string, more: Partial<CommandInfo> = {}): CommandInfo => ({ id, title: `Title of ${id}`, keys: [], available: true, ...more });

function items(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return template.flatMap((item) => [item, ...items((item.submenu as MenuItemConstructorOptions[] | undefined) ?? [])]);
}
const find = (template: MenuItemConstructorOptions[], label: string) => items(template).find((item) => item.label === label);

describe('menuTemplate', () => {
  it('runs the named command when its item is chosen', () => {
    const ran: string[] = [];
    const template = menuTemplate([command('tabs.new')], (id) => ran.push(id));
    const item = find(template, 'Title of tabs.new');
    (item!.click as (...args: unknown[]) => void)({}, undefined, {});
    expect(ran).toEqual(['tabs.new']);
  });

  it('shows the key the person bound, but leaves pressing it to the keymap', () => {
    const ran: string[] = [];
    const template = menuTemplate([command('tabs.reopen', { keys: ['Cmd+Option+Shift+T'] })], (id) => ran.push(id));
    const item = find(template, 'Title of tabs.reopen');
    expect(item?.accelerator).toBe('Cmd+Alt+Shift+T');
    // The keymap passed this key on, as on the keys screen or in a text box, so the menu leaves it too.
    (item!.click as (...args: unknown[]) => void)({}, {}, { triggeredByAccelerator: true });
    expect(ran).toEqual([]);
  });

  it('runs a key with no window open, where the keymap cannot see it', () => {
    const ran: string[] = [];
    const item = find(menuTemplate([command('app.quit', { keys: ['Cmd+Q'] })], (id) => ran.push(id)), 'Title of app.quit');
    (item!.click as (...args: unknown[]) => void)({}, undefined, { triggeredByAccelerator: true });
    expect(ran).toEqual(['app.quit']);
  });

  it('with no window open, keeps only the commands that open it to do their work', () => {
    const left = withoutWindow([command('tabs.close'), command('page.back'), command('measure.distance', { package: 'measure' }), command('tabs.new'), command('app.quit'), command('settings.open', { available: false })]);
    expect(left.filter((c) => c.available).map((c) => c.id)).toEqual(['tabs.new', 'app.quit']);
  });

  it('shows no key for a sequence of presses, which a menu cannot', () => {
    const template = menuTemplate([command('tabs.new', { keys: ['Cmd+K Cmd+T'] })], () => {});
    expect(find(template, 'Title of tabs.new')?.accelerator).toBeUndefined();
  });

  it('grays out a command that cannot run now', () => {
    const template = menuTemplate([command('tabs.reopen', { available: false })], () => {});
    expect(find(template, 'Title of tabs.reopen')?.enabled).toBe(false);
  });

  it('shows only the one of hiding and showing the bars that can run', () => {
    const template = menuTemplate([command('bars.hide', { available: false }), command('bars.show')], () => {});
    expect(find(template, 'Title of bars.hide')?.visible).toBe(false);
    expect(find(template, 'Title of bars.show')?.visible).toBe(true);
  });

  it('leaves out a command cadflow does not have', () => {
    const template = menuTemplate([], () => {});
    expect(items(template).filter((item) => item.click)).toEqual([]);
  });

  it("keeps macOS's own items, so text boxes still copy and paste", () => {
    const roles = items(menuTemplate([], () => {})).map((item) => item.role);
    expect(roles).toEqual(expect.arrayContaining(['about', 'hide', 'hideOthers', 'unhide', 'cut', 'copy', 'paste', 'selectAll', 'undo', 'redo', 'windowMenu']));
  });

  it('quits through the command, so a package can see it', () => {
    const roles = items(menuTemplate([command('app.quit')], () => {})).map((item) => item.role);
    expect(roles).not.toContain('quit');
    expect(find(menuTemplate([command('app.quit')], () => {}), 'Title of app.quit')).toBeDefined();
  });

  it("has a place for every one of cadflow's own commands that needs nothing given", () => {
    // Registered as the app does: the browser's commands, then the package runtime's own.
    const commands = new Commands();
    const ids: string[] = [];
    const register = commands.register.bind(commands);
    // A command that must be given a package's id has nothing to run from a menu, as in the palette.
    commands.register = (spec: Parameters<Commands['register']>[0]) => (spec.takes || ids.push(spec.id), register(spec));
    registerBrowserCommands(commands, {} as Browser);
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-menu-'));
    try {
      const settings = new Settings([], join(folder, 'settings.json'), memorySecrets());
      const packages = new Packages({ userFolder: folder, commands, settings, keymap: new Keymap(commands, join(folder, 'keys.json'), 'darwin'), log: () => {}, onChange: () => {} });
      packages.closeWatchers();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    const ran: string[] = [];
    for (const item of items(menuTemplate(ids.map((id) => command(id)), (id) => ran.push(id)))) (item.click as ((...args: unknown[]) => void) | undefined)?.({}, undefined, {});
    expect(ran.toSorted()).toEqual(ids.toSorted());
  });

  it('offers Stop what is running only while something can be stopped', () => {
    const stop = (available: boolean) => find(menuTemplate([command('app.stop', { title: 'Stop what is running', available })], () => {}), 'Stop what is running');
    expect(stop(true)?.visible).toBe(true);
    expect(stop(false)?.visible).toBe(false);
    // As with every command that acts on a tab, the menu does not offer it with the window closed.
    expect(withoutWindow([command('app.stop')])[0]?.available).toBe(false);
  });

  it("puts each package's commands under its own name", () => {
    const template = menuTemplate([command('measure.distance', { package: 'acme.measure' }), command('tabs.new')], () => {}, new Map([['acme.measure', 'Measure']]));
    const packages = template.find((menu) => menu.label === 'Packages');
    expect(packages?.submenu).toMatchObject([{ label: 'Measure', submenu: [{ label: 'Title of measure.distance' }] }]);
    expect(template.at(-1)?.label).toBe('Help');
  });

  it('leaves out a package command that must be given arguments, as the palette does', () => {
    const template = menuTemplate([command('acme.short', { package: 'acme', takes: 'lengths' })], () => {});
    expect(template.map((menu) => menu.label)).not.toContain('Packages');
  });

  it('has no Packages menu when no package adds a command', () => {
    expect(menuTemplate([command('tabs.new')], () => {}).map((menu) => menu.label)).not.toContain('Packages');
  });
});
