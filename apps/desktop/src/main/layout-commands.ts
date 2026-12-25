import { currentSpace, findNode, layoutAction, panes, type Layout, type LayoutAction, type Pane } from '@cadflow/contracts/layout';
import type { JsonObject } from '@cadflow/contracts/page';
import type { MenuPlace, PalettePlace } from '@cadflow/contracts/shell';
import type { Commands } from '@cadflow/runtime/commands';
import { OperationError } from '@cadflow/runtime/operations';
import type { Browser } from './browser-commands.ts';

/** The pane that receives commands in the space on screen, if the space has one. */
export function focusedPane(layout: Layout): Pane | undefined {
  const space = currentSpace(layout);
  const node = findNode(space.root, space.focus);
  return node?.kind === 'pane' ? node : undefined;
}

type Type = LayoutAction['type'];

// The space after this one, round to the first.
function nextSpace(layout: Layout, from: number): number {
  const at = layout.spaces.findIndex((space) => space.id === from);
  return layout.spaces[(at + 1) % layout.spaces.length]!.id;
}

interface Spec {
  title: string;
  keys?: string[];
  takes?: string;
  accepts?: string;
  menu?: MenuPlace;
  palette?: PalettePlace;
  available?: (asked: { args: JsonObject }) => boolean;
  // A command that acts on the space on screen or its focused pane refuses to run once that changed
  // while a package's chain held it: its action names no space or pane to act on instead.
  on?: 'space' | 'pane';
}

/**
 * Each layout action as a command named `layout.` and its type, which takes the action's other
 * fields as its arguments and answers the layout after it. None has a key that Onshape uses.
 */
export function registerLayoutCommands(commands: Commands, browser: Pick<Browser, 'shell' | 'settings'>): void {
  const tabs = () => browser.shell().tabs;
  const state = () => tabs().layoutState;
  const space = () => currentSpace(state());
  const pane = () => focusedPane(state());
  const count = () => panes(space().root).length;
  const spaces = () => state().spaces.length > 1;
  // The space that holds a tab, so the next space for a named tab counts from its own.
  const spaceOf = (tab: unknown) => state().spaces.find((each) => panes(each.root).some((pane) => pane.tabs.includes(tab as number)))?.id;
  // What a command was asked from, so it acts on that even after the person moves on.
  const here = () => ({ space: space().id, pane: pane()?.id ?? null, tab: pane()?.active ?? null });
  type Here = ReturnType<typeof here>;

  const id = 'from layout.get';
  const specs: Record<Type, Spec> = {
    create: { title: 'New space', menu: { in: 'layout.spaces' }, palette: 'typed', accepts: 'a name as name' },
    // Without a name, the palette and keys open the sidebar's box for it; the sidebar goes with a zoom.
    rename: {
      title: 'Rename the space',
      menu: { in: 'layout.spaces' },
      palette: 'typed',
      accepts: `the new name as name, and another space's id ${id} as space`,
      available: ({ args }) => Object.keys(args).length > 0 || (!browser.shell().hidden && space().zoom === null),
    },
    remove: {
      title: 'Remove the space and keep its tabs',
      menu: { in: 'layout.spaces' },
      palette: 'typed',
      accepts: `another space's id ${id} as space`,
      available: spaces,
    },
    select: { title: 'Go to a space', takes: `the space's id ${id} as space` },
    nextSpace: { title: 'Next space', menu: { in: 'layout.spaces' }, palette: 'typed', available: spaces, on: 'space' },
    previousSpace: { title: 'Previous space', menu: { in: 'layout.spaces' }, palette: 'typed', available: spaces, on: 'space' },
    // Without a space, to the next one, so the palette and keys can run it too.
    send: {
      title: 'Move the tab to the next space',
      menu: { in: 'layout.spaces' },
      palette: 'typed',
      accepts: `another space's id ${id} as space, and another tab's id as tab`,
      available: ({ args }) => spaces() && (args.tab !== undefined || pane() !== undefined),
    },
    sidebar: {
      title: 'Show or hide the sidebar',
      menu: { in: 'view.sidebar' },
      palette: 'typed',
      keys: ['Mod+Shift+B'],
      available: () => !browser.shell().hidden && space().zoom === null,
    },
    dock: {
      title: 'Dock a tab',
      takes: `the tab's id as tab, the id of the pane or split ${id} to put it by as target, and edge: left, top, right, bottom or center`,
    },
    resize: { title: 'Resize a split', takes: `the split's id ${id} as split, and the share its first side gets, from 0.1 to 0.9, as ratio` },
    splitRight: { title: 'Split right', menu: { in: 'layout.panes' }, available: () => pane() !== undefined, on: 'pane' },
    splitDown: { title: 'Split down', menu: { in: 'layout.panes' }, available: () => pane() !== undefined, on: 'pane' },
    merge: {
      title: 'Merge the pane into the one beside it',
      menu: { in: 'layout.panes' },
      palette: 'typed',
      available: () => pane() !== undefined && count() > 1,
      on: 'pane',
    },
    nextPane: { title: 'Next pane', menu: { in: 'layout.panes' }, palette: 'typed', available: () => count() > 1, on: 'pane' },
    previousPane: { title: 'Previous pane', menu: { in: 'layout.panes' }, palette: 'typed', available: () => count() > 1, on: 'pane' },
    zoom: {
      title: 'Zoom the pane, or show every pane',
      menu: { in: 'layout.zoom' },
      palette: 'typed',
      keys: ['Mod+Shift+Enter'],
      available: () => count() > 1 || space().zoom !== null,
      on: 'pane',
    },
    out: {
      title: 'Zoom out one level',
      menu: { in: 'layout.zoom' },
      palette: 'typed',
      keys: ['Mod+Shift+Backspace'],
      available: () => space().zoom !== null,
      on: 'pane',
    },
    reset: { title: 'Stack every tab in one pane', menu: { in: 'layout.arrange' }, palette: 'typed', available: () => count() > 1, on: 'space' },
    balance: { title: 'Even out the panes', menu: { in: 'layout.arrange' }, palette: 'typed', available: () => space().root?.kind === 'split', on: 'space' },
  };

  const arrange = (action: LayoutAction): Layout => {
    tabs().arrange(action);
    return state();
  };

  // A pane's one tab stays where it is: the home page opens beside it, ready for an address.
  const split = async (type: 'splitRight' | 'splitDown'): Promise<Layout> => {
    const at = pane()!;
    if (at.tabs.length > 1) return arrange({ type });
    const tab = await tabs().open(String(browser.settings.get('tabs.home')), { background: true });
    tabs().arrange({ type: 'dock', tab: tab.id, target: at.id, edge: type === 'splitRight' ? 'right' : 'bottom' });
    tabs().switch(tab.id);
    if (!browser.shell().hidden) browser.shell().focusAddress();
    return state();
  };

  for (const [type, spec] of Object.entries(specs) as [Type, Spec][]) {
    commands.register({
      id: `layout.${type}`,
      title: spec.title,
      ...(spec.keys ? { keys: spec.keys } : {}),
      ...(spec.takes ? { takes: spec.takes } : {}),
      ...(spec.accepts ? { accepts: spec.accepts } : {}),
      ...(spec.menu ? { menu: spec.menu } : {}),
      ...(spec.palette ? { palette: spec.palette } : {}),
      ...(spec.available ? { available: spec.available } : {}),
      capture: here,
      run: (args: JsonObject, captured: unknown) => {
        const at = captured as Here;
        if (spec.on) {
          const now = here();
          if ((type === 'splitRight' || type === 'splitDown') && now.pane === at.pane && now.tab !== at.tab)
            throw new OperationError('not-available', 'The tab to split changed before the command ran.');
          if (now.space !== at.space || (spec.on === 'pane' && now.pane !== at.pane))
            throw new OperationError(
              'not-available',
              `${spec.title} did nothing: the ${spec.on === 'pane' ? 'focused pane' : 'space on screen'} changed before it ran.`,
            );
        }
        if (type === 'rename' && args.name === undefined) {
          // A caller that names the space means to name it too; only a bare run opens the box.
          if (Object.keys(args).length > 0) throw new OperationError('invalid-args', 'Rename the space needs the new name as name.');
          if (!state().sidebar) tabs().arrange({ type: 'sidebar' });
          browser.shell().renameSpace();
          return state();
        }
        // Without one named, the space or tab on screen when it was asked for.
        const filled =
          type === 'rename' || type === 'remove'
            ? { space: at.space, ...args }
            : type === 'send'
              ? { space: nextSpace(state(), spaceOf(args.tab) ?? at.space), ...(at.tab === null ? {} : { tab: at.tab }), ...args }
              : args;
        const parsed = layoutAction.safeParse({ ...filled, type });
        if (!parsed.success) {
          const problems = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`).join('; ');
          throw new OperationError('invalid-args', spec.takes ? `${spec.title} needs ${spec.takes}.` : problems);
        }
        const action = parsed.data;
        if (action.type === 'splitRight' || action.type === 'splitDown') return split(action.type);
        const done = arrange(action);
        // Zooming in is for working in that pane, and takes the sidebar away: a keyboard left in the
        // shell goes to the pane's page.
        if (action.type === 'zoom' && space().zoom !== null && browser.shell().window.webContents.isFocused()) tabs().activeContents()?.focus();
        return done;
      },
    });
  }
}
