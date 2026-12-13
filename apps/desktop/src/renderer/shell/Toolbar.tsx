import { ArrowLeft, ArrowRight, CircleAlert, Menu, RotateCw, X } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { tabsNavigate, type Tab } from '@cadflow/contracts/operations';
import { shellShow, type ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Progress } from '@cadflow/ui/components/progress';
import { Tooltip } from '@cadflow/ui/components/tooltip';
import { call, run, useShellEvent } from '../bridge.ts';
import { shownAddress } from './address.ts';
import { TopRow } from './TopRow.tsx';
import { UpdateButton } from './UpdateButton.tsx';

export function keysOf(state: ShellState, id: string): string | undefined {
  return state.commands.find((command) => command.id === id)?.keys[0];
}


/** Back, forward, reload and the address bar, for the tab on screen. */
export function Toolbar({ state, tab }: { state: ShellState; tab: Tab | undefined }) {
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
  const icon = { className: 'size-4', strokeWidth: 1.75 };

  return (
    <div className="flex h-10 items-center gap-1 border-b border-border bg-toolbar px-2">
      {/* Tooltips here open upward, into the tab strip, or leftward at the row's right end, where the system
          draws the window's buttons over the tab strip. Below the toolbar the tab's page covers them. */}
      <Tooltip side="top" label="Back" keys={keysOf(state, 'page.back')}>
        <Button variant="ghost" size="icon" aria-label="Back" disabled={!tab?.canGoBack} onClick={() => run('page.back')}>
          <ArrowLeft {...icon} />
        </Button>
      </Tooltip>
      <Tooltip side="top" label="Forward" keys={keysOf(state, 'page.forward')}>
        <Button variant="ghost" size="icon" aria-label="Forward" disabled={!tab?.canGoForward} onClick={() => run('page.forward')}>
          <ArrowRight {...icon} />
        </Button>
      </Tooltip>
      {tab?.loading ? (
        <Tooltip side="top" label="Stop loading" keys={keysOf(state, 'page.stop')}>
          <Button variant="ghost" size="icon" aria-label="Stop loading" onClick={() => run('page.stop')}>
            <X {...icon} />
          </Button>
        </Tooltip>
      ) : (
        <Tooltip side="top" label="Reload page" keys={keysOf(state, 'page.reload')}>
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
        <input
          ref={input}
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
          className="h-8 w-full min-w-0 rounded-lg border border-transparent bg-field px-3 text-sm text-foreground outline-none transition-[background-color,border-color] duration-150 ease-out hover:duration-0 placeholder:text-muted-foreground hover:border-border focus:border-ring focus:bg-surface disabled:opacity-40"
        />
      </form>
      {state.notice && (
        <Tooltip side="left" label={state.notice.text}>
          <p
            role="status"
            className={`flex max-w-[40%] items-center gap-1.5 px-2 text-xs ${state.notice.tone === 'warning' ? 'text-warning' : 'text-muted-foreground'}`}
          >
            {state.notice.tone === 'warning' && <CircleAlert aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />}
            <span className="truncate">{state.notice.text}</span>
          </p>
        </Tooltip>
      )}
      {problem && !state.notice && (
        <Tooltip side="left" label={problem.message}>
          <Button
            variant="ghost"
            size="sm"
            className="max-w-[40%] text-warning"
            onClick={() => void call(shellShow, { screen: problem.file === 'keys.json' ? 'keys' : problem.file === 'settings.json' ? 'settings' : 'packages' })}
          >
            <CircleAlert className="size-3.5" strokeWidth={1.75} />
            <span className="truncate">
              {problem.file}
              {problem.line ? `, line ${problem.line}` : ''}: {problem.message}
            </span>
          </Button>
        </Tooltip>
      )}
      {state.progress && (
        // A quiet readout: the palette, a key or outside control stops it, so it has no button.
        <Tooltip side="left" label={state.progress.text}>
          <div role="status" className="flex max-w-[40%] shrink-0 items-center gap-2 px-2 text-xs text-muted-foreground tabular-nums">
            <span className="truncate">{state.progress.text}</span>
            <Progress value={state.progress.done} aria-label={state.progress.text} className="w-16 shrink-0" />
          </div>
        </Tooltip>
      )}
      <TopRow items={state.topRow} />
      <UpdateButton state={state} keysOf={keysOf} />
      <Tooltip side="left" label="Show all commands" keys={keysOf(state, 'palette.open')}>
        <Button variant="ghost" size="icon" aria-label="Show all commands" data-tour="palette keys packages" onClick={() => run('palette.open')}>
          <Menu {...icon} />
        </Button>
      </Tooltip>
    </div>
  );
}
