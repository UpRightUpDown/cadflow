import { ArrowLeft, ArrowRight, CircleAlert, Menu, RotateCw, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { tabsNavigate, type Tab } from '@cadflow/contracts/operations';
import { shellShow, type ShellState } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { call, run, useShellEvent } from '../bridge.ts';
import { TopRow } from './TopRow.tsx';

function keysOf(state: ShellState, id: string): string | undefined {
  return state.commands.find((command) => command.id === id)?.keys[0];
}

function label(title: string, keys: string | undefined): string {
  return keys ? `${title} (${keys})` : title;
}

/** Back, forward, reload and the address bar, for the tab on screen. */
export function Toolbar({ state, tab }: { state: ShellState; tab: Tab | undefined }) {
  const [typed, setTyped] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useShellEvent(
    useCallback((event) => {
      if (event.type !== 'focus-address') return;
      input.current?.focus();
      input.current?.select();
    }, []),
  );
  const problem = state.problems[0];
  const icon = { className: 'size-4', strokeWidth: 1.75 };

  return (
    <div className="flex h-10 items-center gap-1 border-b border-border bg-toolbar px-2">
      <Button variant="ghost" size="icon" aria-label="Back" title={label('Back', keysOf(state, 'page.back'))} disabled={!tab?.canGoBack} onClick={() => run('page.back')}>
        <ArrowLeft {...icon} />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Forward" title={label('Forward', keysOf(state, 'page.forward'))} disabled={!tab?.canGoForward} onClick={() => run('page.forward')}>
        <ArrowRight {...icon} />
      </Button>
      {tab?.loading ? (
        <Button variant="ghost" size="icon" aria-label="Stop loading" title="Stop loading" onClick={() => run('page.stop')}>
          <X {...icon} />
        </Button>
      ) : (
        <Button variant="ghost" size="icon" aria-label="Reload page" title={label('Reload page', keysOf(state, 'page.reload'))} disabled={!tab} onClick={() => run('page.reload')}>
          <RotateCw {...icon} />
        </Button>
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
          value={typed ?? tab?.url ?? ''}
          onChange={(event) => setTyped(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={() => setTyped(null)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            // Esc puts the page's address back.
            setTyped(null);
            event.currentTarget.blur();
          }}
          className="h-8 w-full min-w-0 rounded-lg border border-transparent bg-field px-3 text-sm text-foreground outline-none transition-[background-color,border-color] duration-150 ease-out hover:duration-0 placeholder:text-muted-foreground hover:border-border focus:border-ring focus:bg-surface disabled:opacity-40"
        />
      </form>
      {state.update.state === 'ready' && (
        <Button
          variant="quiet"
          size="sm"
          onClick={() => run(state.update.install === 'download' ? 'updates.download' : 'updates.restart')}
          title={`cadflow ${state.update.version ?? ''} is ready`}
        >
          {state.update.install === 'download' ? 'Download update' : 'Restart to update'}
        </Button>
      )}
      {state.notice && (
        <p
          role="status"
          title={state.notice.text}
          className={`flex max-w-[40%] items-center gap-1.5 px-2 text-xs ${state.notice.tone === 'warning' ? 'text-warning' : 'text-muted-foreground'}`}
        >
          {state.notice.tone === 'warning' && <CircleAlert aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />}
          <span className="truncate">{state.notice.text}</span>
        </p>
      )}
      {problem && !state.notice && (
        <Button
          variant="ghost"
          size="sm"
          className="max-w-[40%] text-warning"
          title={problem.message}
          onClick={() => void call(shellShow, { screen: problem.file === 'keys.json' ? 'keys' : problem.file === 'settings.json' ? 'settings' : 'packages' })}
        >
          <CircleAlert className="size-3.5" strokeWidth={1.75} />
          <span className="truncate">
            {problem.file}
            {problem.line ? `, line ${problem.line}` : ''}: {problem.message}
          </span>
        </Button>
      )}
      <TopRow items={state.topRow} />
      <Button variant="ghost" size="icon" aria-label="Show all commands" data-tour="palette keys packages" title={label('Show all commands', keysOf(state, 'palette.open'))} onClick={() => run('palette.open')}>
        <Menu {...icon} />
      </Button>
    </div>
  );
}
