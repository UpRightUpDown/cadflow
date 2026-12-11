import { Globe, Plus, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { tabsClose, tabsMove, tabsSwitch, type Tab } from '@cadflow/contracts/operations';
import { Button } from '@cadflow/ui/components/button';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { cn } from '@cadflow/ui/cn';
import { call, run } from '../bridge.ts';

export function tabTitle(tab: Tab): string {
  if (tab.title) return tab.title;
  return URL.canParse(tab.url) ? new URL(tab.url).hostname || 'New tab' : 'New tab';
}

interface Drag {
  id: number;
  startX: number;
  dx: number;
  moved: boolean;
  // The middle of each tab when the drag began, in strip order.
  centres: number[];
}

/**
 * The tab strip, which is also the window's title bar: its empty space moves the window, and the
 * system's window buttons sit at its end.
 */
export function TabStrip({ tabs, newTabKeys, closeTabKeys }: { tabs: Tab[]; newTabKeys: string | undefined; closeTabKeys: string | undefined }) {
  const [drag, setDrag] = useState<Drag | null>(null);
  // The tab whose close button is under the pointer: its own tooltip shows instead of the tab's title.
  const [overClose, setOverClose] = useState<number | null>(null);
  // Tabs closed with the mouse shrink out first; several can be on their way out at once.
  const [closing, setClosing] = useState<ReadonlySet<number>>(new Set());
  const [brokenIcons, setBrokenIcons] = useState(new Set<string>());
  // Tabs opened with the mouse grow in; ones opened by a key appear at once.
  const [growing, setGrowing] = useState<number | null>(null);
  const opening = useRef(false);
  const known = useRef<Set<number> | null>(null);
  // Before paint, so a tab that grows in is never drawn whole first.
  useLayoutEffect(() => {
    const before = known.current;
    known.current = new Set(tabs.map((tab) => tab.id));
    const added = before && opening.current ? tabs.find((tab) => !before.has(tab.id)) : undefined;
    if (!added) return;
    opening.current = false;
    setGrowing(added.id);
  }, [tabs]);
  const strip = useRef<HTMLDivElement>(null);
  // Tabs shrink together down to their icon; past that the row of tabs scrolls, and the tab on
  // screen is always scrolled into view, so every tab and New tab can be reached at any width.
  const list = useRef<HTMLDivElement>(null);
  const activeId = tabs.find((tab) => tab.active)?.id;
  const activePlace = tabs.findIndex((tab) => tab.active);
  // Brought into view when another tab comes on screen, when it moves, and when the row's width changes.
  useEffect(() => {
    const row = list.current;
    if (activeId === undefined || activePlace < 0 || !row) return;
    const reveal = () => row.querySelector(`[data-tab="${activeId}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    reveal();
    const resized = new ResizeObserver(reveal);
    resized.observe(row);
    return () => resized.disconnect();
  }, [activeId, activePlace]);

  const target = (d: Drag) => {
    const index = tabs.findIndex((tab) => tab.id === d.id);
    const centre = d.centres[index]! + d.dx;
    return d.centres.filter((c, i) => i !== index && c < centre).length;
  };

  const press = (event: ReactPointerEvent<HTMLDivElement>, tab: Tab) => {
    if (event.button === 1) return event.preventDefault();
    if (event.button !== 0) return;
    // A tab switches on press, not release.
    if (!tab.active) void call(tabsSwitch, { id: tab.id });
    const centres = [...(list.current?.querySelectorAll<HTMLElement>('[data-tab]') ?? [])].map((el) => {
      const box = el.getBoundingClientRect();
      return box.left + box.width / 2;
    });
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id: tab.id, startX: event.clientX, dx: 0, moved: false, centres });
  };

  const move = (event: ReactPointerEvent) => {
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    setDrag({ ...drag, dx, moved: drag.moved || Math.abs(dx) > 4 });
  };

  const release = () => {
    if (drag?.moved) {
      const index = target(drag);
      if (index !== tabs.findIndex((tab) => tab.id === drag.id)) void call(tabsMove, { id: drag.id, index });
    }
    setDrag(null);
  };

  return (
    <div
      ref={strip}
      className="app-drag flex h-9 min-w-0 items-center gap-1 bg-chrome pr-[calc(100vw-env(titlebar-area-x,0px)-env(titlebar-area-width,100vw)+8px)] pl-[max(8px,env(titlebar-area-x,0px))]"
    >
      <div
        ref={list}
        role="tablist"
        aria-label="Tabs"
        className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        onWheel={(event) => {
          const row = list.current;
          // A plain wheel turns into a sideways scroll. Any sideways movement, from a touchpad or a
          // tilted wheel, is left to the browser, which scrolls the row itself, so nothing scrolls twice.
          if (row && row.scrollWidth > row.clientWidth && event.deltaX === 0) row.scrollLeft += event.deltaY;
        }}
      >
      {tabs.map((tab) => {
        const dragged = drag?.moved && drag.id === tab.id;
        return (
          <Tooltip key={tab.id} label={tabTitle(tab)} hidden={overClose === tab.id || drag !== null}>
            <div
              data-tab={tab.id}
              role="tab"
              aria-selected={tab.active}
              tabIndex={tab.active ? 0 : -1}
              onPointerDown={(event) => press(event, tab)}
              onPointerMove={move}
              onPointerUp={release}
              onPointerCancel={() => setDrag(null)}
              onAuxClick={(event) => event.button === 1 && void call(tabsClose, { id: tab.id })}
              onAnimationEnd={(event) => {
                if (event.animationName === 'tab-out') {
                  void call(tabsClose, { id: tab.id }).finally(() =>
                    setClosing((now) => new Set([...now].filter((id) => id !== tab.id))),
                  );
                }
                if (event.animationName === 'tab-in') setGrowing(null);
              }}
              style={dragged ? { transform: `translateX(${drag.dx}px)` } : undefined}
              className={cn(
                'app-no-drag group relative flex h-7 w-[220px] min-w-[28px] shrink cursor-default select-none items-center gap-2 overflow-hidden rounded-lg pr-1 pl-2.5 text-xs outline-none transition-[background-color,color] duration-150 ease-out hover:duration-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                // The tab on screen keeps room for its icon and whole close button; the others shrink to their icon.
                tab.active ? 'min-w-[66px] bg-toolbar text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]' : 'text-muted-foreground hover:bg-hover hover:text-foreground',
                dragged && 'z-10 transition-none',
                growing === tab.id && 'animate-tab-in',
                closing.has(tab.id) && 'animate-tab-out',
              )}
            >
              {tab.favicon && !brokenIcons.has(tab.favicon) ? (
                <img
                  src={tab.favicon}
                  alt=""
                  className={cn('size-4 shrink-0 rounded-sm', tab.loading && 'opacity-50')}
                  draggable={false}
                  onError={() => setBrokenIcons(new Set(brokenIcons).add(tab.favicon!))}
                />
              ) : (
                <Globe aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
              )}
              <span className="min-w-0 flex-1 truncate">{tabTitle(tab)}</span>
              {/* Its key closes the tab on screen, so only that tab's button shows it. */}
              <Tooltip label="Close tab" keys={tab.active ? closeTabKeys : undefined}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Close ${tabTitle(tab)}`}
                  className={cn('shrink-0', !tab.active && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
                  onPointerDown={(event) => event.stopPropagation()}
                  onPointerEnter={() => setOverClose(tab.id)}
                  onPointerLeave={() => setOverClose(null)}
                  onClick={() => setClosing((now) => new Set(now).add(tab.id))}
                >
                  <X className="size-3.5" strokeWidth={1.75} />
                </Button>
              </Tooltip>
            </div>
          </Tooltip>
        );
      })}
      </div>
      <Tooltip label="New tab" keys={newTabKeys}>
        <Button
          variant="ghost"
          size="icon"
          aria-label="New tab"
          data-tour="tabs"
          className="app-no-drag shrink-0 text-muted-foreground hover:text-foreground"
          onClick={() => {
            opening.current = true;
            run('tabs.new');
          }}
        >
          <Plus className="size-4" strokeWidth={1.75} />
        </Button>
      </Tooltip>
    </div>
  );
}
