import { ArrowLeft, ArrowRight, CircleAlert, Maximize2, Menu, Minimize2, PanelLeftClose, PanelLeftOpen, RotateCw, X, ZoomOut } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { panes, type Space } from '@cadflow/contracts/layout';
import { problemText, tabsNavigate, type Tab } from '@cadflow/contracts/operations';
import type { ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Input } from '@cadflow/ui/components/input';
import { Progress } from '@cadflow/ui/components/progress';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import type { Box } from '@cadflow/ui/layout';
import { shellHeight } from '@cadflow/ui/window';
import { call, run, useShellEvent } from '../bridge.ts';
import { shownAddress } from './address.ts';
import { depthOf } from './panes.ts';
import { TopRow } from './TopRow.tsx';
import { UpdateButton } from './UpdateButton.tsx';

export function keysOf(state: ShellState, id: string): string | undefined {
  return state.commands.find((command) => command.id === id)?.keys[0];
}

const icon = { className: 'size-4', strokeWidth: 1.75 };

/**
 * The toolbar, which is also the window's title bar: its empty space moves the window, and the
 * system's window buttons sit at its ends. Above the sidebar it shows or hides the sidebar. Above the
 * focused pane sit that pane's back, forward, reload, address and zoom, so they read as its own.
 */
export function Toolbar({
  state,
  space,
  tab,
  left,
  focused,
}: {
  state: ShellState;
  space: Space;
  tab: Tab | undefined;
  left: number;
  focused: Box | undefined;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useShellEvent(
    useCallback((event) => {
      if (event.type !== 'focus-address') return;
      input.current?.focus();
      input.current?.select();
    }, []),
  );
  // Selected after the render that swaps in the full address, or the selection would cover the short one.
  useLayoutEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  const url = tab?.url ?? '';
  const problem = state.problems[0];
  const zoomed = space.zoom !== null;
  const outer = space.zoom !== null && depthOf(space.root, space.zoom) >= 2;
  // Where the room for the focused pane's controls starts: past the sidebar, or while it is hidden,
  // past the window's own buttons and the sidebar's button. Only CSS knows the window buttons' room.
  const start = left > 0 ? `${left}px` : zoomed ? 'max(8px, env(titlebar-area-x, 0px))' : 'calc(max(8px, env(titlebar-area-x, 0px)) + 36px)';
  // The pane's controls line up with it and keep at least 300px: by a pane narrower than that at the
  // window's end, they slide left. 100cqw is all the room they have.
  const shift = focused ? `clamp(0px, ${focused.x}px - ${start}, 100cqw - 300px)` : '0px';
  const width = focused ? `clamp(min(300px, 100cqw), ${focused.x + focused.width}px - max(${focused.x}px, ${start}), 100cqw - ${shift})` : '100cqw';
  const sidebarLabel = state.layout.sidebar ? 'Hide the sidebar' : 'Show the sidebar';

  // Tooltips open to the left, inside the toolbar's height: below it the pages would cover them.
  // Near the window's left edge they turn to the right by themselves.
  return (
    <header
      className="app-drag flex shrink-0 items-center border-b border-border bg-toolbar pr-[calc(100vw-env(titlebar-area-x,0px)-env(titlebar-area-width,100vw)+8px)]"
      // The main process puts the pages right below it.
      style={{ height: shellHeight }}
    >
      <div className="flex h-full shrink-0 items-center pl-[max(8px,env(titlebar-area-x,0px))]" style={{ width: start }}>
        {/* A zoom shows one pane and no sidebar: Show every pane is the way back. */}
        {!zoomed && (
          <Tooltip side="left" label={sidebarLabel} keys={keysOf(state, 'layout.sidebar')}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={sidebarLabel}
              className="app-no-drag text-muted-foreground hover:text-foreground"
              onClick={() => run('layout.sidebar')}
            >
              {state.layout.sidebar ? <PanelLeftClose {...icon} /> : <PanelLeftOpen {...icon} />}
            </Button>
          </Tooltip>
        )}
      </div>
      <div className="@container flex h-full min-w-[min(300px,100%)] flex-1 items-center">
        <div className="app-no-drag flex items-center gap-1 px-2" style={{ marginLeft: shift, width }}>
          <Tooltip side="left" label="Back" keys={keysOf(state, 'page.back')}>
            <Button variant="ghost" size="icon" aria-label="Back" disabled={!tab?.canGoBack} onClick={() => run('page.back')}>
              <ArrowLeft {...icon} />
            </Button>
          </Tooltip>
          <Tooltip side="left" label="Forward" keys={keysOf(state, 'page.forward')}>
            <Button variant="ghost" size="icon" aria-label="Forward" disabled={!tab?.canGoForward} onClick={() => run('page.forward')}>
              <ArrowRight {...icon} />
            </Button>
          </Tooltip>
          {tab?.loading ? (
            <Tooltip side="left" label="Stop loading" keys={keysOf(state, 'page.stop')}>
              <Button variant="ghost" size="icon" aria-label="Stop loading" onClick={() => run('page.stop')}>
                <X {...icon} />
              </Button>
            </Tooltip>
          ) : (
            <Tooltip side="left" label="Reload page" keys={keysOf(state, 'page.reload')}>
              <Button variant="ghost" size="icon" aria-label="Reload page" disabled={!tab} onClick={() => run('page.reload')}>
                <RotateCw {...icon} />
              </Button>
            </Tooltip>
          )}
          <form
            className="mx-1 flex min-w-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              const to = typed?.trim();
              setTyped(null);
              input.current?.blur();
              if (to) void call(tabsNavigate, { to }).catch(() => {});
            }}
          >
            <Input
              ref={input}
              variant="address"
              aria-label="Address"
              spellCheck={false}
              autoComplete="off"
              placeholder="Type an address or search"
              disabled={!tab}
              value={editing ? (typed ?? url) : shownAddress(url)}
              onChange={(event) => setTyped(event.target.value)}
              onFocus={() => setEditing(true)}
              onBlur={() => {
                setEditing(false);
                setTyped(null);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                // Esc puts the page's address back.
                setTyped(null);
                event.currentTarget.blur();
              }}
            />
          </form>
          {zoomed ? (
            <>
              {outer && (
                <Tooltip side="left" label="Zoom out one level" keys={keysOf(state, 'layout.out')}>
                  <Button variant="ghost" size="icon" aria-label="Zoom out one level" onClick={() => run('layout.out')}>
                    <ZoomOut {...icon} />
                  </Button>
                </Tooltip>
              )}
              <Tooltip side="left" label="Show every pane" keys={keysOf(state, 'layout.zoom')}>
                <Button variant="quiet" size="sm" onClick={() => run('layout.zoom')}>
                  <Minimize2 className="size-3.5" strokeWidth={1.75} />
                  Show every pane
                </Button>
              </Tooltip>
            </>
          ) : (
            panes(space.root).length > 1 && (
              <Tooltip side="left" label="Zoom this pane" keys={keysOf(state, 'layout.zoom')}>
                <Button variant="ghost" size="icon" aria-label="Zoom this pane" onClick={() => run('layout.zoom')}>
                  <Maximize2 {...icon} />
                </Button>
              </Tooltip>
            )
          )}
        </div>
      </div>
      {/* Short of room, the pane's controls keep their least width and this text shortens. The
          buttons after it never give way. */}
      <div className="app-no-drag mr-1 flex min-w-0 items-center gap-1 empty:hidden">
        {state.notice && (
          <Tooltip side="left" label={state.notice.text}>
            <p
              role="status"
              className={`flex min-w-0 max-w-80 items-center gap-1.5 px-2 text-xs ${state.notice.tone === 'warning' ? 'text-warning' : 'text-muted-foreground'}`}
            >
              {state.notice.tone === 'warning' && <CircleAlert aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />}
              <span className="truncate">{state.notice.text}</span>
            </p>
          </Tooltip>
        )}
        {problem && !state.notice && (
          <Tooltip side="left" label={problem.message}>
            <Button variant="ghost" size="sm" className="min-w-0 max-w-80 text-warning" onClick={() => run(`${problem.screen}.open`)}>
              <CircleAlert className="size-3.5" strokeWidth={1.75} />
              <span className="truncate">{problemText(problem)}</span>
            </Button>
          </Tooltip>
        )}
        {state.progress && (
          // A quiet readout: the palette, a key or outside control stops it, so it has no button.
          <Tooltip side="left" label={state.progress.text}>
            <div role="status" className="flex min-w-0 max-w-80 items-center gap-2 px-2 text-xs text-muted-foreground tabular-nums">
              <span className="truncate">{state.progress.text}</span>
              <Progress value={state.progress.done} aria-label={state.progress.text} className="w-16 shrink-0" />
            </div>
          </Tooltip>
        )}
      </div>
      <div className="app-no-drag flex shrink-0 items-center gap-1">
        <TopRow items={state.topRow} />
        <UpdateButton state={state} keysOf={keysOf} />
        <Tooltip side="left" label="Show all commands" keys={keysOf(state, 'palette.open')}>
          <Button variant="ghost" size="icon" aria-label="Show all commands" data-tour="palette keys packages" onClick={() => run('palette.open')}>
            <Menu {...icon} />
          </Button>
        </Tooltip>
      </div>
    </header>
  );
}
