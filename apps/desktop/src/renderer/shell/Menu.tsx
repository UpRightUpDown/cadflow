import { Check } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@cadflow/ui/cn';

/** One choice in a menu: what it does, and whether it marks the one in use, as a space is. Null draws a divider. */
export type MenuEntry = { label: string; run: () => void; disabled?: boolean; checked?: boolean } | null;

export interface MenuRequest {
  label: string;
  entries: MenuEntry[];
  /** Where it opens, in the window's coordinates. */
  at: { x: number; y: number };
  /** The box it stays inside: the sidebar's. */
  within: DOMRect;
  /** Opened by a key: it appears at once, with its first choice focused. */
  keyboard: boolean;
  /** What gets the focus back when it closes. */
  opener: HTMLElement | null;
}

const edge = 4;
const itemsOf = (menu: HTMLElement | null) => [...(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];

/**
 * A menu drawn inside the sidebar's box. The pages cover the rest of the window, so a menu that
 * reached past the sidebar would be cut off under them. The pointer and the keyboard move one
 * highlight; Esc closes it and gives the focus back.
 */
export function Menu({ request, onClose }: { request: MenuRequest; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const { label, entries, at, within, keyboard, opener } = request;
  const width = Math.max(0, Math.min(240, within.width - edge * 2));
  const left = Math.min(Math.max(at.x, within.left + edge), within.right - width - edge);
  // Downward from the point, or upward where the window ends first, growing from that side.
  const [place, setPlace] = useState({ top: at.y, up: false });
  const close = (refocus: boolean) => {
    onClose();
    if (refocus && opener?.isConnected) opener.focus({ preventScroll: true });
  };

  // Measured before paint, so it never jumps.
  useLayoutEffect(() => {
    const height = menu.current?.offsetHeight ?? 0;
    const up = at.y + height > window.innerHeight - edge;
    setPlace({ top: up ? Math.max(within.top + edge, at.y - height) : at.y, up });
    (keyboard ? itemsOf(menu.current)[0] : menu.current)?.focus({ preventScroll: true });
  }, [at.y, keyboard, within.top]);

  // A press anywhere else, or the window losing the focus to a page, closes it where the focus went.
  // A press on what opened it is left to that control, which closes it again.
  useEffect(() => {
    const away = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !opener?.contains(target)) onClose();
    };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose, opener]);

  const onKeyDown = (event: KeyboardEvent) => {
    const list = itemsOf(menu.current);
    const now = list.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown') list[(now + 1) % list.length]?.focus();
    else if (event.key === 'ArrowUp') list[now <= 0 ? list.length - 1 : now - 1]?.focus();
    else if (event.key === 'Home') list[0]?.focus();
    else if (event.key === 'End') list.at(-1)?.focus();
    else if (event.key === 'Escape' || event.key === 'Tab') close(true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
      className={cn('fixed z-50 overflow-y-auto rounded-lg raised p-1 outline-none', !keyboard && 'animate-menu-in')}
      style={{ left, top: place.top, width, maxHeight: Math.max(0, within.height - edge * 2), transformOrigin: `${at.x - left}px ${place.up ? '100%' : '0'}` }}
    >
      {entries.map((entry, index) =>
        entry === null ? (
          <div key={index} role="separator" className="mx-1 my-1 h-px bg-border" />
        ) : (
          <button
            // Its place is its key: two spaces can share a name, and a menu's entries never move while it is open.
            key={index}
            type="button"
            role={entry.checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={entry.checked}
            disabled={entry.disabled}
            // The pointer moves the same highlight the arrow keys do.
            onPointerMove={(event) => event.currentTarget.focus({ preventScroll: true })}
            onClick={() => {
              close(true);
              entry.run();
            }}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-foreground outline-none select-none focus:bg-hover active:bg-pressed disabled:pointer-events-none disabled:opacity-40"
          >
            {entry.checked !== undefined && (
              <Check aria-hidden className={cn('size-3.5 shrink-0 text-primary', !entry.checked && 'invisible')} strokeWidth={1.75} />
            )}
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
          </button>
        ),
      )}
    </div>
  );
}
