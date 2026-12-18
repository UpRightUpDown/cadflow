import type { MenuItemConstructorOptions } from 'electron';
import type { CommandInfo, MenuPlace } from '@cadflow/contracts/shell';

// macOS's menus, each a list of sections that separators divide. A section holds macOS's own items
// and the groups of commands that name it as their place, each group in the order it was added.
type Group = MenuPlace['in'];
type Entry = Group | MenuItemConstructorOptions;
const menus: { label: string; role?: MenuItemConstructorOptions['role']; sections: Entry[][] }[] = [
  {
    // macOS names the first menu after the app whatever it is called here.
    label: 'cadflow',
    sections: [
      [{ role: 'about' }, 'app.updates'],
      ['app.screens'],
      ['app.path'],
      [{ role: 'services' }],
      [{ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }],
      ['app.quit'],
    ],
  },
  { label: 'File', sections: [['file.tabs'], ['file.close'], ['file.packages']] },
  {
    label: 'Edit',
    sections: [
      [{ role: 'undo' }, { role: 'redo' }],
      [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'delete' }, { role: 'selectAll' }],
    ],
  },
  {
    label: 'View',
    // Stop what is running sits by Stop loading, where Safari keeps Stop.
    sections: [['view.screens'], ['view.page', 'view.stop'], ['view.sidebar', 'view.bars', { role: 'togglefullscreen' }]],
  },
  { label: 'Go', sections: [['go.page'], ['go.tabs'], ['go.windows']] },
  { label: 'Layout', sections: [['layout.spaces'], ['layout.panes'], ['layout.zoom'], ['layout.arrange']] },
  { label: 'Window', role: 'windowMenu', sections: [] },
  { label: 'Help', role: 'help', sections: [['help.tour']] },
];

/** The first key that is a single press, as Electron writes it; a menu cannot show a sequence. */
function accelerator(keys: readonly string[]): string | undefined {
  return keys.find((text) => !/\s/.test(text.trim()))?.replace(/\bOption\b/, 'Alt');
}

function item(command: CommandInfo, run: (id: string) => void): MenuItemConstructorOptions {
  const key = accelerator(command.keys);
  return {
    label: command.title,
    enabled: command.available,
    ...(command.menu?.onlyWhenAvailable ? { visible: command.available } : {}),
    ...(key ? { accelerator: key } : {}),
    // The keymap runs keys, with its rules for text boxes and the keys screen; the menu only shows
    // them. macOS still hands the menu any key the keymap let through, which it leaves alone. With
    // no window, as after closing it, the keymap sees no key, so the menu runs it, as Cmd+Q.
    click: (_item, window, event) => {
      if (!event.triggeredByAccelerator || !window) run(command.id);
    },
  };
}

/**
 * The commands as the menu shows them with the window closed, as macOS allows: the rest act on a
 * tab or the window, and asking whether they can run would open it.
 */
export function withoutWindow(commands: readonly CommandInfo[]): CommandInfo[] {
  return commands.map((command) => ({ ...command, available: command.available && command.menu?.opensWindow === true }));
}

/**
 * macOS's menu bar: every command, in the place it names, each running through the same command
 * as the palette, keys and outside control, and macOS's own items around them. A package's
 * commands go under Packages, one menu for each package, named from `names` by package id.
 */
export function menuTemplate(
  commands: readonly CommandInfo[],
  run: (id: string) => void,
  names: ReadonlyMap<string, string> = new Map(),
): MenuItemConstructorOptions[] {
  const byGroup = Map.groupBy(
    commands.filter((command) => command.menu !== undefined),
    (command) => command.menu!.in,
  );
  const template: MenuItemConstructorOptions[] = menus.map(({ label, role, sections }) => {
    // The Window menu is macOS's own; giving it items would replace them.
    if (role === 'windowMenu') return { label, role };
    const filled = sections
      .map((section) => section.flatMap((entry) => (typeof entry === 'string' ? (byGroup.get(entry) ?? []).map((command) => item(command, run)) : [entry])))
      .filter((section) => section.length > 0);
    const submenu = filled.flatMap((section, index) => (index === 0 ? section : [{ type: 'separator' as const }, ...section]));
    return { label, ...(role ? { role } : {}), submenu };
  });
  // A menu item gives no arguments, so a command that must be given some is not one, as in the palette.
  const byPackage = Map.groupBy(
    commands.filter((command) => command.package !== undefined && !command.takes),
    (command) => command.package!,
  );
  if (byPackage.size > 0) {
    const submenu = [...byPackage].map(([id, own]) => ({ label: names.get(id) ?? id, submenu: own.map((command) => item(command, run)) }));
    // Before Window and Help, which macOS keeps last.
    template.splice(-2, 0, { label: 'Packages', submenu });
  }
  return template;
}
