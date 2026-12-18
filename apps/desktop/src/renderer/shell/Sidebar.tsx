import { ChevronDown, Ellipsis, Globe, Plus, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import { layout, panes, viewedRoot, type LayoutNode, type Pane, type Space } from '@cadflow/contracts/layout';
import { tabsClose, tabsMove, tabsSwitch, type Tab } from '@cadflow/contracts/operations';
import { packageTabScheme } from '@cadflow/contracts/package-tab';
import { commandsRun, type ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Input } from '@cadflow/ui/components/input';
import { Kbd } from '@cadflow/ui/components/kbd';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { cn } from '@cadflow/ui/cn';
import type { Box, pageLayout } from '@cadflow/ui/layout';
import { call, run } from '../bridge.ts';
import { Menu, type MenuEntry, type MenuRequest } from './Menu.tsx';
import { dropOnPages, moveIndex, paneBoxes, placeNames, type Drop } from './panes.ts';
import { keysOf } from './Toolbar.tsx';

type Arranged = ReturnType<typeof pageLayout>;

function tabTitle(tab: Tab): string {
  if (tab.title) return tab.title;
  return URL.canParse(tab.url) ? new URL(tab.url).hostname || 'New tab' : 'New tab';
}

const switchTo = (id: number) =>
  call(tabsSwitch, { id }).then(
    () => true,
    () => false,
  );
// A tab closed meanwhile some other way has nothing left to close.
const closeTab = (id: number) =>
  call(tabsClose, { id }).then(
    () => true,
    () => false,
  );
const moveTab = (id: number, index: number) => void call(tabsMove, { id, index }).catch(() => {});

/**
 * The sidebar: the space on screen and the way to the others, then its tabs grouped by the pane
 * that shows them, each group with a small map of where its pane sits. Its menus stay inside it,
 * since the pages cover the rest of the window.
 */
export function Sidebar({
  state,
  space,
  arranged,
  top,
  renaming,
  setRenaming,
}: {
  state: ShellState;
  space: Space;
  arranged: Arranged;
  top: number;
  // The space whose name is being typed, in the header while that space is in front.
  renaming: number | null;
  setRenaming: Dispatch<SetStateAction<number | null>>;
}) {
  const nav = useRef<HTMLElement>(null);
  // The same element, for the rows' tooltips, which must stay inside it.
  const [boundary, setBoundary] = useState<HTMLElement | null>(null);
  const navRef = useCallback((element: HTMLElement | null) => {
    nav.current = element;
    setBoundary(element);
  }, []);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const drag = useTabDrag(nav, state, space, arranged);
  // Tabs closed with the mouse shrink out first; several can be on their way out at once.
  const [closing, setClosing] = useState<ReadonlySet<number>>(new Set());
  // A tab opened with the mouse grows in; one opened by a key appears at once.
  const [growing, setGrowing] = useState<number | null>(null);
  const opening = useRef(false);
  const known = useRef<Set<number> | null>(null);
  // A name box that goes with its space or with the sidebar may never hear its blur, and would open
  // again the next time that space shows: it closes here instead.
  const header = useRef<number | null>(null);
  useEffect(() => {
    const id = space.id;
    header.current = id;
    return () => {
      header.current = null;
      // StrictMode runs this and the effect again at once: only a header still gone closes its box.
      queueMicrotask(() => {
        if (header.current !== id) setRenaming((now) => (now === id ? null : now));
      });
    };
  }, [space.id, setRenaming]);
  // The keyboard follows what it acted on when that leaves its place: a tab moved to another pane,
  // or the new space's name. It waits for that space, since the menu's own close renders first.
  const follow = useRef<{ tab: number; pane: number } | { space: number } | null>(null);
  // Anything else that takes away what had the keyboard, such as a merge taking its pane, leaves it
  // on the tab in front, or the space's name in a space with no tab, rather than on nothing.
  const had = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (had.current && !had.current.isConnected && document.activeElement === document.body && !follow.current) {
      (nav.current?.querySelector<HTMLElement>('[role="tab"][tabindex="0"]') ?? nav.current?.querySelector<HTMLElement>('h2 button'))?.focus({
        preventScroll: true,
      });
    }
  });
  useLayoutEffect(() => {
    const want = follow.current;
    const element = !want
      ? null
      : 'space' in want
        ? want.space === space.id
          ? nav.current?.querySelector<HTMLElement>('h2 button')
          : null
        : nav.current?.querySelector<HTMLElement>(`[data-pane="${want.pane}"] [data-row="${want.tab}"]`);
    if (!element) return;
    follow.current = null;
    element.focus({ preventScroll: true });
  });

  const stacks = panes(space.root);
  const byId = new Map(state.tabs.map((tab) => [tab.id, tab]));
  const shown = new Set(arranged.panes.map((pane) => pane.id));
  const places = space.root ? placeNames(paneBoxes(space.root, { x: 0, y: 0, width: 1, height: 1 }, 0)) : new Map<number, string>();
  const focusedPane = stacks.find((pane) => pane.id === space.focus);
  const otherSpaces = state.layout.spaces.filter((each) => each.id !== space.id);
  const closeKeys = keysOf(state, 'tabs.close');
  const newTabKeys = keysOf(state, 'tabs.new');

  // Before paint, so a tab that grows in is never drawn whole first.
  useLayoutEffect(() => {
    const before = known.current;
    known.current = new Set(state.tabs.map((tab) => tab.id));
    const added = before && opening.current ? state.tabs.find((tab) => !before.has(tab.id)) : undefined;
    if (!added) return;
    opening.current = false;
    setGrowing(added.id);
  }, [state.tabs]);
  // A command that was refused leaves nothing for the keyboard to follow.
  const following = (want: NonNullable<typeof follow.current>, act: () => Promise<boolean>) => {
    follow.current = want;
    void act().then((done) => {
      if (!done && follow.current === want) follow.current = null;
    });
  };
  const open = (request: Omit<MenuRequest, 'within'>) => {
    follow.current = null;
    const within = nav.current?.getBoundingClientRect();
    if (within) setMenu({ ...request, within });
  };
  // A menu's button opens it below itself, and closes it again.
  const toggle = (opener: HTMLElement, keyboard: boolean, label: string, entries: MenuEntry[]) => {
    if (menu?.opener === opener) return closeMenu();
    const box = opener.getBoundingClientRect();
    open({ label, entries, opener, keyboard, at: { x: box.left, y: box.bottom + 4 } });
  };

  // A menu acts on its own tab or pane, so that comes in front first, as a click on it would.
  const inFront = (pane: Pane, tab: number) => (space.focus === pane.id && pane.active === tab ? Promise.resolve(true) : switchTo(tab));
  const then =
    (pane: Pane, command: string, tab = pane.active) =>
    () =>
      void inFront(pane, tab).then((ok) => ok && run(command));

  // A new space comes in front with its name ready to type over.
  const newSpace = () =>
    void call(commandsRun, { id: 'layout.create' }).then(
      (answer) => {
        const made = layout.safeParse(answer.result);
        if (!answer.stoppedBy && made.success) setRenaming(made.data.current);
      },
      () => {},
    );
  const spaceMenu: MenuEntry[] = [
    ...state.layout.spaces.map((each) => ({
      label: each.name,
      checked: each.id === space.id,
      run: () => following({ space: each.id }, () => run('layout.select', { space: each.id })),
    })),
    null,
    { label: 'New space', run: newSpace },
    { label: 'Rename the space', run: () => setRenaming(space.id) },
    { label: 'Remove the space and keep its tabs', disabled: otherSpaces.length === 0, run: () => void run('layout.remove', { space: space.id }) },
  ];

  const paneMenu = (pane: Pane): MenuEntry[] => [
    { label: 'Zoom this pane', run: then(pane, 'layout.zoom') },
    { label: 'Split right', run: then(pane, 'layout.splitRight') },
    { label: 'Split down', run: then(pane, 'layout.splitDown') },
    { label: 'Merge the pane into the one beside it', run: then(pane, 'layout.merge') },
    null,
    { label: 'Even out the panes', run: () => void run('layout.balance') },
    { label: 'Stack every tab in one pane', run: () => void run('layout.reset') },
  ];

  const tabMenu = (tab: Tab, pane: Pane, opener: HTMLElement): MenuEntry[] => {
    const leaving = (act: () => Promise<boolean>) => () => stepAside(opener, act);
    const close = leaving(() => closeTab(tab.id));
    const at = pane.tabs.indexOf(tab.id);
    const list = state.tabs.map((each) => each.id);
    const move = (slot: number) => () => {
      const index = moveIndex(list, pane.tabs, tab.id, slot);
      if (index !== null) moveTab(tab.id, index);
    };
    return [
      { label: 'Split right', run: then(pane, 'layout.splitRight', tab.id) },
      { label: 'Split down', run: then(pane, 'layout.splitDown', tab.id) },
      ...(pane.tabs.length > 1
        ? [
            { label: 'Move up', disabled: at === 0, run: move(at - 1) },
            { label: 'Move down', disabled: at === pane.tabs.length - 1, run: move(at + 2) },
          ]
        : []),
      ...stacks
        .filter((each) => each.id !== pane.id)
        .map((each) => ({
          label: `Move to the ${(places.get(each.id) ?? 'other').toLowerCase()} pane`,
          run: () => following({ tab: tab.id, pane: each.id }, () => run('layout.dock', { tab: tab.id, target: each.id, edge: 'center' })),
        })),
      ...otherSpaces.map((each) => ({ label: `Move to ${each.name}`, run: leaving(() => run('layout.send', { tab: tab.id, space: each.id })) })),
      ...(tab.url.startsWith(`${packageTabScheme}:`) ? [{ label: 'Move to its own window', run: then(pane, 'tabs.toWindow', tab.id) }] : []),
      null,
      { label: 'Close tab', run: close },
    ];
  };

  const target = drag.view?.target;
  const row = (tab: Tab, pane: Pane, index: number, rows: number) => {
    const focused = space.focus === pane.id && pane.active === tab.id;
    const look = focused ? 'focused' : pane.active === tab.id ? (shown.has(pane.id) ? 'visible' : 'selected') : 'stacked';
    const slot = target?.kind === 'slot' && target.pane === pane.id ? target.slot : -1;
    return (
      <TabRow
        key={tab.id}
        tab={tab}
        look={look}
        // One row takes Tab into the list, the tab in front or else the first; the arrow keys go from there.
        tabIndex={focused || (focusedPane === undefined && index === 0 && pane === stacks[0]) ? 0 : -1}
        dragging={drag.view?.moved === true && drag.view.tab === tab.id}
        insert={slot === index ? 'before' : slot === rows && index === rows - 1 ? 'after' : undefined}
        growing={growing === tab.id}
        closing={closing.has(tab.id)}
        closeKeys={focused ? closeKeys : undefined}
        pointer={drag.handlers(tab.id, focused)}
        within={boundary}
        onSelect={() => void switchTo(tab.id)}
        onClose={(now, from) =>
          now ? (from ? stepAside(from, () => closeTab(tab.id)) : void closeTab(tab.id)) : setClosing((all) => new Set(all).add(tab.id))
        }
        onClosed={() => void closeTab(tab.id).finally(() => setClosing((all) => new Set([...all].filter((id) => id !== tab.id))))}
        onGrown={() => setGrowing(null)}
        onMenu={(at, keyboard, opener) => open({ label: tabTitle(tab), entries: tabMenu(tab, pane, opener), at, keyboard, opener })}
      />
    );
  };

  const stack = (pane: Pane) => {
    const rows = pane.tabs.map((id) => byId.get(id)).filter((tab): tab is Tab => tab !== undefined);
    const place = places.get(pane.id) ?? 'Pane';
    const grouped = stacks.length > 1;
    return (
      <section
        key={pane.id}
        data-pane={pane.id}
        aria-label={grouped ? `${place} pane` : undefined}
        // Where a tab dragged over the group would join its stack.
        className={cn('rounded-lg', grouped && 'mt-2', target?.kind === 'stack' && target.pane === pane.id && 'bg-accent ring-1 ring-inset ring-primary')}
      >
        {grouped && space.root && (
          <div className="group/pane flex h-7 items-center gap-2 pr-1 pl-2.5">
            <PaneGlyph root={space.root} pane={pane.id} focused={pane.id === space.focus} />
            <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">{place}</span>
            <Tooltip side="left" label={`${place} pane options`}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${place} pane options`}
                aria-haspopup="menu"
                aria-expanded={menu?.opener?.dataset.paneMenu === String(pane.id)}
                data-pane-menu={pane.id}
                className="opacity-0 group-hover/pane:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
                onClick={(event) => toggle(event.currentTarget, event.detail === 0, `${place} pane`, paneMenu(pane))}
              >
                <Ellipsis className="size-3.5" strokeWidth={1.75} />
              </Button>
            </Tooltip>
          </div>
        )}
        <div role="tablist" aria-orientation="vertical" aria-label={grouped ? `Tabs in the ${place.toLowerCase()} pane` : 'Tabs'}>
          {rows.map((tab, index) => row(tab, pane, index, rows.length))}
        </div>
      </section>
    );
  };

  return (
    <nav
      ref={navRef}
      onFocus={(event) => (had.current = event.target)}
      // Focus that leaves by itself, as to a click elsewhere, is not taken back. React sends no blur
      // for an element it removes, so what a merge or a move takes away still is.
      // The window losing the focus leaves its element focused, and that is not leaving.
      onBlur={(event) => {
        if (document.activeElement !== event.target) had.current = null;
      }}
      aria-label="Spaces and tabs"
      className="absolute left-0 flex flex-col bg-chrome"
      style={{ top, width: arranged.left, bottom: 0 }}
    >
      <SpaceHeader
        key={space.id}
        space={space}
        count={state.layout.spaces.length}
        renaming={renaming === space.id}
        menuOpen={menu?.label === 'Spaces'}
        onMenu={(opener, keyboard) => toggle(opener, keyboard, 'Spaces', spaceMenu)}
        onRename={(on) => setRenaming(on ? space.id : null)}
      />
      <div className="shrink-0 px-2 pt-0.5 pb-1">
        <button
          type="button"
          data-tour="tabs"
          onClick={() => {
            opening.current = true;
            void run('tabs.new');
          }}
          className={cn(rowLook, 'hover-fade text-muted-foreground hover:bg-hover hover:text-foreground active:bg-pressed')}
        >
          <Plus aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
          <span className="min-w-0 flex-1 truncate text-left">New tab</span>
          {newTabKeys && <Kbd keys={newTabKeys} className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">{stacks.map(stack)}</div>
      {menu && <Menu request={menu} onClose={closeMenu} />}
    </nav>
  );
}

/** The space's name, which opens the menu of spaces, or the box that renames it. */
function SpaceHeader({
  space,
  count,
  renaming,
  menuOpen,
  onMenu,
  onRename,
}: {
  space: Space;
  count: number;
  renaming: boolean;
  menuOpen: boolean;
  onMenu: (opener: HTMLElement, keyboard: boolean) => void;
  onRename: (on: boolean) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  // Enter and then the blur it causes would save twice. Set again each time the box opens.
  const done = useRef(false);
  const finish = (input: HTMLInputElement, save: boolean, refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    const name = input.value.trim();
    onRename(false);
    if (save && name && name !== space.name) void run('layout.rename', { space: space.id, name });
    if (refocus) requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  };

  return (
    <div className="flex h-10 shrink-0 items-center px-2">
      {renaming ? (
        <Input
          autoFocus
          aria-label="Space name"
          defaultValue={space.name}
          maxLength={80}
          spellCheck={false}
          onFocus={(event) => {
            done.current = false;
            event.currentTarget.select();
          }}
          onBlur={(event) => finish(event.currentTarget, true, false)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') finish(event.currentTarget, true, true);
            else if (event.key === 'Escape') {
              // Esc puts the name back and goes no further: an Esc for the tour is not this one.
              event.stopPropagation();
              finish(event.currentTarget, false, true);
            } else return;
            event.preventDefault();
          }}
        />
      ) : (
        <h2 className="flex min-w-0 flex-1">
          <Button
            ref={button}
            variant="ghost"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="min-w-0 flex-1 justify-start px-2"
            onClick={(event) => onMenu(event.currentTarget, event.detail === 0)}
            onKeyDown={(event) => {
              if (event.key !== 'F2') return;
              event.preventDefault();
              onRename(true);
            }}
          >
            <span className="truncate">{space.name}</span>
            <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            {count > 1 && <span className="sr-only">, one of {count} spaces</span>}
          </Button>
        </h2>
      )}
    </div>
  );
}

const rowLook =
  'group relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-md pr-1 pl-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

// In front: joined to the page, as the toolbar is. On screen in another pane: a hairline. First in
// a stack whose pane is out of view: full-strength text. Waiting in a stack: quiet.
const looks = {
  focused: 'bg-toolbar text-foreground shadow-tab',
  visible: 'text-foreground ring-1 ring-inset ring-pressed hover:bg-hover',
  selected: 'text-foreground hover:bg-hover',
  stacked: 'text-muted-foreground hover:bg-hover hover:text-foreground',
} as const;

interface RowProps {
  tab: Tab;
  look: keyof typeof looks;
  tabIndex: number;
  dragging: boolean;
  insert: 'before' | 'after' | undefined;
  growing: boolean;
  closing: boolean;
  closeKeys: string | undefined;
  pointer: ReturnType<ReturnType<typeof useTabDrag>['handlers']>;
  within: HTMLElement | null;
  onSelect: () => void;
  // `from`: the row Delete was pressed on, which the keyboard steps aside from.
  onClose: (now: boolean, from?: HTMLElement) => void;
  onClosed: () => void;
  onGrown: () => void;
  onMenu: (at: { x: number; y: number }, keyboard: boolean, opener: HTMLElement) => void;
}

function TabRow({
  tab,
  look,
  tabIndex,
  dragging,
  insert,
  growing,
  closing,
  closeKeys,
  pointer,
  within,
  onSelect,
  onClose,
  onClosed,
  onGrown,
  onMenu,
}: RowProps) {
  const title = tabTitle(tab);
  const text = useRef<HTMLSpanElement>(null);
  // Its title shows in a tooltip only when the row cuts it short, and not while the close button shows its own.
  const [cut, setCut] = useState(false);
  const [overClose, setOverClose] = useState(false);
  const [brokenIcon, setBrokenIcon] = useState<string | null>(null);
  const measure = () => setCut((text.current?.scrollWidth ?? 0) > (text.current?.clientWidth ?? 0));
  const icon = cn('size-4 shrink-0', tab.loading && 'opacity-50');
  // The tab in front is scrolled into view as it comes in front.
  const element = useRef<HTMLDivElement>(null);
  const inFront = look === 'focused';
  useEffect(() => {
    if (inFront) element.current?.scrollIntoView({ block: 'nearest' });
  }, [inFront]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const key = event.key;
    if (key === 'Enter' || key === ' ') onSelect();
    else if (key === 'Delete') onClose(true, event.currentTarget);
    else if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) {
      const box = event.currentTarget.getBoundingClientRect();
      onMenu({ x: box.left + 8, y: box.bottom + 2 }, true, event.currentTarget);
    } else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      const rows = [...(event.currentTarget.closest('nav')?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
      const at = rows.indexOf(event.currentTarget);
      (key === 'Home' ? rows[0] : key === 'End' ? rows.at(-1) : rows[at + (key === 'ArrowDown' ? 1 : -1)])?.focus();
    } else return;
    event.preventDefault();
  };

  return (
    <Tooltip label={title} hidden={!cut || overClose || dragging} within={within}>
      <div
        ref={element}
        role="tab"
        data-row={tab.id}
        aria-selected={look !== 'stacked'}
        tabIndex={tabIndex}
        onPointerEnter={measure}
        onFocus={measure}
        {...pointer}
        onAuxClick={(event) => event.button === 1 && onClose(true)}
        onContextMenu={(event) => {
          event.preventDefault();
          onMenu({ x: event.clientX, y: event.clientY }, false, event.currentTarget);
        }}
        onKeyDown={onKeyDown}
        onAnimationEnd={(event) => {
          if (event.animationName === 'tab-out') onClosed();
          if (event.animationName === 'tab-in') onGrown();
        }}
        className={cn(
          rowLook,
          'transition-[background-color,color,opacity] duration-150 ease-out hover:duration-0',
          looks[look],
          dragging && 'cursor-grabbing opacity-50',
          growing && 'animate-tab-in',
          closing && 'animate-tab-out',
        )}
      >
        {insert && (
          <span
            aria-hidden
            className={cn('pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-primary', insert === 'before' ? '-top-px' : '-bottom-px')}
          />
        )}
        {tab.favicon && brokenIcon !== tab.favicon ? (
          <img src={tab.favicon} alt="" draggable={false} onError={() => setBrokenIcon(tab.favicon!)} className={cn(icon, 'rounded-sm')} />
        ) : (
          <Globe aria-hidden className={icon} strokeWidth={1.75} />
        )}
        <span ref={text} className="min-w-0 flex-1 truncate">
          {title}
        </span>
        <span className="sr-only">{look === 'focused' ? ', active' : look === 'visible' ? ', on screen' : ''}</span>
        {/* Its key closes the tab in front, so only that row's button shows it. From the keyboard, Delete closes a row. */}
        <Tooltip side="left" label="Close tab" keys={closeKeys}>
          <Button
            variant="ghost"
            size="icon-sm"
            tabIndex={-1}
            aria-label={`Close ${title}`}
            className={cn('shrink-0', look !== 'focused' && 'opacity-0 group-hover:opacity-100')}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerEnter={() => setOverClose(true)}
            onPointerLeave={() => setOverClose(false)}
            onClick={() => onClose(false)}
          >
            <X className="size-3.5" strokeWidth={1.75} />
          </Button>
        </Tooltip>
      </div>
    </Tooltip>
  );
}

// The row after this one in the sidebar, or the one before it when it is the last.
// A row on its way out leaves the keyboard on the row beside it, and takes it back if its tab stays
// after all, unless the person has moved it on since.
function stepAside(row: HTMLElement, act: () => Promise<boolean>): void {
  const beside = besideRow(row);
  beside?.focus({ preventScroll: true });
  void act().then((done) => {
    const now = document.activeElement;
    if (!done && row.isConnected && (now === document.body || now === beside)) row.focus({ preventScroll: true });
  });
}

function besideRow(row: HTMLElement): HTMLElement | undefined {
  const rows = [...(row.closest('nav')?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
  const at = rows.indexOf(row);
  return rows[at + 1] ?? rows[at - 1];
}

// A box on the half pixel, so each edge of a 1px stroke is one crisp line.
function crisp(box: Box) {
  const x = Math.round(box.x);
  const y = Math.round(box.y);
  return { x: x + 0.5, y: y + 0.5, width: Math.max(1, Math.round(box.x + box.width) - x - 1), height: Math.max(1, Math.round(box.y + box.height) - y - 1) };
}

/** A small map of the space with one pane filled: the sidebar's sign of where a group's pane sits. */
function PaneGlyph({ root, pane, focused }: { root: LayoutNode; pane: number; focused: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 20 14" className="h-3.5 w-5 shrink-0">
      {paneBoxes(root, { x: 0, y: 0, width: 20, height: 14 }, 2).map(({ id, box }) => (
        <rect
          key={id}
          {...crisp(box)}
          rx={1.5}
          strokeWidth={1}
          className={
            id !== pane ? 'fill-none stroke-muted-foreground/60' : focused ? 'fill-primary stroke-primary' : 'fill-muted-foreground stroke-muted-foreground'
          }
        />
      ))}
    </svg>
  );
}

type Target = { kind: 'page'; drop: Drop } | { kind: 'stack'; pane: number } | { kind: 'slot'; pane: number; slot: number };

interface Drag {
  tab: number;
  pointer: number;
  x: number;
  y: number;
  moved: boolean;
  target: Target | null;
}

// How far the pointer moves before a press on a tab becomes a drag.
const threshold = 4;

/**
 * Dragging a tab, which holds the pointer from its press until it lets go, over the sidebar and the
 * pages alike. In its own stack it moves the tab along; over another group it joins that stack; over
 * the pages it docks, and the overlay lights up where, since nothing the shell draws shows over a
 * page. Esc, or the window losing the focus, puts it back where it was.
 */
function useTabDrag(nav: RefObject<HTMLElement | null>, state: ShellState, space: Space, arranged: Arranged) {
  const [view, setView] = useState<Drag | null>(null);
  const live = useRef<Drag | null>(null);
  // The handlers outlive a render while the pointer is held, so they read the newest layout.
  const latest = useRef({ state, space, arranged });
  useLayoutEffect(() => {
    latest.current = { state, space, arranged };
  });
  // Sent on every move, not only when it changes: the main process clears it when a screen opens
  // over the drag, and the next move must light it again.
  const preview = useCallback((box: Box | null) => {
    // Inset, so the lit part reads as a place inside the pane rather than the pane itself.
    const bounds = box && {
      x: Math.round(box.x) + 4,
      y: Math.round(box.y) + 4,
      width: Math.max(0, Math.round(box.width) - 8),
      height: Math.max(0, Math.round(box.height) - 8),
    };
    window.cadflow.preview(bounds);
  }, []);
  const set = (next: Drag | null) => {
    live.current = next;
    setView(next);
  };
  const end = useCallback(() => {
    preview(null);
    live.current = null;
    setView(null);
  }, [preview]);

  const targetAt = (x: number, y: number, tab: number): Target | null => {
    const now = latest.current;
    const from = panes(now.space.root).find((pane) => pane.tabs.includes(tab));
    const sidebar = nav.current?.getBoundingClientRect();
    if (sidebar && x >= sidebar.left && x < sidebar.right && y >= sidebar.top && y < sidebar.bottom) {
      const under = document.elementFromPoint(x, y);
      const group = under?.closest<HTMLElement>('[data-pane]');
      if (!group || !from) return null;
      const pane = Number(group.dataset.pane);
      if (pane !== from.id) return { kind: 'stack', pane };
      const row = under?.closest<HTMLElement>('[data-row]');
      if (!row) return null;
      const box = row.getBoundingClientRect();
      const slot = from.tabs.indexOf(Number(row.dataset.row)) + (y >= box.top + box.height / 2 ? 1 : 0);
      return moveIndex(
        now.state.tabs.map((each) => each.id),
        from.tabs,
        tab,
        slot,
      ) === null
        ? null
        : { kind: 'slot', pane, slot };
    }
    const drop = dropOnPages({ x, y }, from, { root: viewedRoot(now.space), panes: now.arranged.panes, seams: now.arranged.seams });
    return drop && { kind: 'page', drop };
  };

  const lit = (target: Target | null): Box | null => {
    if (target?.kind === 'page') return target.drop.preview;
    if (target?.kind === 'stack') return latest.current.arranged.panes.find((pane) => pane.id === target.pane)?.bounds ?? null;
    return null;
  };

  const drop = (tab: number, target: Target) => {
    if (target.kind === 'page') return void run('layout.dock', { tab, target: target.drop.target, edge: target.drop.edge });
    if (target.kind === 'stack') return void run('layout.dock', { tab, target: target.pane, edge: 'center' });
    const now = latest.current;
    const stack = panes(now.space.root).find((pane) => pane.id === target.pane);
    const index = stack
      ? moveIndex(
          now.state.tabs.map((each) => each.id),
          stack.tabs,
          tab,
          target.slot,
        )
      : null;
    if (index !== null) moveTab(tab, index);
  };

  const moving = view?.moved === true;
  useEffect(() => {
    if (!moving) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      end();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', end);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', end);
    };
  }, [moving, end]);
  // The sidebar can go mid-drag, as when a key zooms a pane: nothing stays lit behind it.
  useEffect(() => () => window.cadflow.preview(null), []);

  const handlers = (tab: number, focused: boolean) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button === 1) return event.preventDefault();
      if (event.button !== 0) return;
      // A tab comes in front on press, not release.
      if (!focused) void switchTo(tab);
      event.currentTarget.setPointerCapture(event.pointerId);
      set({ tab, pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false, target: null });
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const now = live.current;
      if (now?.pointer !== event.pointerId) return;
      const moved = now.moved || Math.hypot(event.clientX - now.x, event.clientY - now.y) > threshold;
      if (!moved) return;
      const target = targetAt(event.clientX, event.clientY, now.tab);
      preview(lit(target));
      if (!now.moved || JSON.stringify(target) !== JSON.stringify(now.target)) set({ ...now, moved, target });
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
      const now = live.current;
      if (now?.pointer !== event.pointerId) return;
      end();
      if (now.moved && now.target) drop(now.tab, now.target);
    },
    onPointerCancel: end,
    onLostPointerCapture: () => {
      if (live.current) end();
    },
  });

  return { view, handlers };
}
