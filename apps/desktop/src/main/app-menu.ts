import type { MenuItemConstructorOptions } from 'electron';
import type { CommandInfo } from '@cadflow/contracts/shell';

// Where each command sits. A string names a command; anything else is one of macOS's own items.
type Entry = string | MenuItemConstructorOptions;
const separator: Entry = { type: 'separator' };
const layout: { label: string; role?: MenuItemConstructorOptions['role']; entries: Entry[] }[] = [
  {
    // macOS names the first menu after the app whatever it is called here.
    label: 'cadflow',
    entries: [
      { role: 'about' },
      'updates.check',
      'updates.restart',
      'updates.download',
      separator,
      'settings.open',
      'keys.open',
      'packages.open',
      'programs.open',
      'outside.allow',
      'outside.refuse',
      'outside.allowAlways',
      'outside.readHere',
      'outside.askHere',
      'outside.allowHere',
      separator,
      'app.addToPath',
      'app.removeFromPath',
      separator,
      { role: 'services' },
      separator,
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      separator,
      'app.quit',
    ],
  },
  { label: 'File', entries: ['tabs.new', 'tabs.reopen', separator, 'tabs.close', separator, 'packages.addFolder'] },
  {
    label: 'Edit',
    entries: [
      { role: 'undo' },
      { role: 'redo' },
      separator,
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'pasteAndMatchStyle' },
      { role: 'delete' },
      { role: 'selectAll' },
    ],
  },
  {
    label: 'View',
    // Stop what is running sits by Stop loading, where Safari keeps Stop.
    entries: ['palette.open', 'screen.close', separator, 'page.reload', 'page.stop', 'app.stop', separator, 'layout.sidebar', 'bars.hide', 'bars.show', 'packages.resetPanels', { role: 'togglefullscreen' }],
  },
  {
    label: 'Go',
    entries: ['page.back', 'page.forward', 'address.focus', separator, 'tabs.next', 'tabs.previous', 'tabs.moveLeft', 'tabs.moveRight', separator, 'tabs.toWindow', 'tabs.toStrip'],
  },
  {
    label: 'Layout',
    entries: [
      'layout.create',
      'layout.rename',
      'layout.remove',
      'layout.nextSpace',
      'layout.previousSpace',
      'layout.send',
      separator,
      'layout.splitRight',
      'layout.splitDown',
      'layout.merge',
      'layout.nextPane',
      'layout.previousPane',
      separator,
      'layout.zoom',
      'layout.out',
      separator,
      'layout.reset',
      'layout.balance',
    ],
  },
  { label: 'Window', role: 'windowMenu', entries: [] },
  { label: 'Help', role: 'help', entries: ['tour.start', 'tour.next', 'tour.back', 'tour.end'] },
];

// Items that only make sense one at a time are shown only when they can run, not grayed out.
const onlyWhenAvailable = new Set(['updates.restart', 'updates.download', 'bars.hide', 'bars.show', 'screen.close', 'tour.next', 'tour.back', 'tour.end', 'outside.allow', 'outside.refuse', 'outside.allowAlways', 'app.stop']);

/** The first key that is a single press, as Electron writes it; a menu cannot show a sequence. */
function accelerator(keys: readonly string[]): string | undefined {
  return keys.find((text) => !/\s/.test(text.trim()))?.replace(/\bOption\b/, 'Alt');
}

function item(command: CommandInfo, run: (id: string) => void): MenuItemConstructorOptions {
  const key = accelerator(command.keys);
  return {
    label: command.title,
    enabled: command.available,
    ...(onlyWhenAvailable.has(command.id) ? { visible: command.available } : {}),
    ...(key ? { accelerator: key } : {}),
    // The keymap runs keys, with its rules for text boxes and the keys screen; the menu only shows
    // them. macOS still hands the menu any key the keymap let through, which it leaves alone. With
    // no window, as after closing it, the keymap sees no key, so the menu runs it, as Cmd+Q.
    click: (_item, window, event) => {
      if (!event.triggeredByAccelerator || !window) run(command.id);
    },
  };
}

// The commands that open the window to do their work, which can run with it closed.
const opensWindow = new Set(['tabs.new', 'palette.open', 'settings.open', 'keys.open', 'packages.open', 'programs.open', 'packages.addFolder', 'updates.check', 'updates.restart', 'updates.download', 'app.quit']);

/**
 * The commands as the menu shows them with the window closed, as macOS allows: the rest act on a
 * tab or the window, and asking whether they can run would open it.
 */
export function withoutWindow(commands: readonly CommandInfo[]): CommandInfo[] {
  return commands.map((command) => ({ ...command, available: command.available && opensWindow.has(command.id) }));
}

// A command left out can leave two separators together, or one at an end.
function tidy(entries: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return entries.filter((entry, index, all) => entry.type !== 'separator' || (index > 0 && index < all.length - 1 && all[index + 1]?.type !== 'separator'));
}

/**
 * macOS's menu bar: every command, where a Mac app puts it, each running through the same command
 * as the palette, keys and outside control, and macOS's own items around them. A package's
 * commands go under Packages, one menu for each package, named from `names` by package id.
 */
export function menuTemplate(
  commands: readonly CommandInfo[],
  run: (id: string) => void,
  names: ReadonlyMap<string, string> = new Map(),
): MenuItemConstructorOptions[] {
  const byId = new Map(commands.map((command) => [command.id, command]));
  const menus: MenuItemConstructorOptions[] = layout.map(({ label, role, entries }) => {
    const submenu = tidy(
      entries.flatMap((entry) => {
        if (typeof entry !== 'string') return [entry];
        const command = byId.get(entry);
        return command ? [item(command, run)] : [];
      }),
    );
    // The Window menu is macOS's own; giving it items would replace them.
    return role === 'windowMenu' ? { label, role } : { label, ...(role ? { role } : {}), submenu };
  });
  // A menu item gives no arguments, so a command that must be given some is not one, as in the palette.
  const byPackage = Map.groupBy(
    commands.filter((command) => command.package !== undefined && !command.takes),
    (command) => command.package!,
  );
  if (byPackage.size > 0) {
    const submenu = [...byPackage].map(([id, own]) => ({ label: names.get(id) ?? id, submenu: own.map((command) => item(command, run)) }));
    // Before Window and Help, which macOS keeps last.
    menus.splice(-2, 0, { label: 'Packages', submenu });
  }
  return menus;
}
