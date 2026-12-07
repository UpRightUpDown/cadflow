import { useEffect, useState } from 'react';
import { commandsRun, shellShow, type ShellState } from '@cadflow/contracts/shell';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@cadflow/ui/components/command';
import { Kbd } from '@cadflow/ui/components/kbd';
import { cn } from '@cadflow/ui/cn';
import { call } from '../bridge.ts';

const close = () => void call(shellShow, { screen: null });

// The commands the tour's steps name, which it rings in the palette.
const tourCommands: Record<string, string> = { 'keys.open': 'keys', 'packages.open': 'packages' };

/**
 * Every command that can run now, from cadflow and every package that is on, in one search box
 * (PRD B9 to B11). It opens from a key, so it appears at once (U14).
 */
export function Palette({ state }: { state: ShellState }) {
  const available = state.commands.filter((command) => command.available && command.id !== 'palette.open');
  const [query, setQuery] = useState(state.search);
  // The command the tour rings may sit below the list's fold.
  useEffect(() => {
    if (state.tour) document.querySelector(`[cmdk-item][data-tour="${state.tour}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [state.tour]);

  return (
    <div
      // Below the shell's rows, and below the tour's row while it shows, so its words stay readable.
      className={cn('h-full overflow-hidden bg-scrim', state.tour && !state.hidden ? 'pt-[124px]' : 'pt-[88px]')}
      data-tour-step={state.tour ?? undefined}
      onPointerDown={(event) => event.target === event.currentTarget && close()}>
      <div className="mx-auto w-[min(560px,calc(100vw-32px))] overflow-hidden rounded-lg bg-surface shadow-overlay">
        <Command
          label="Commands"
          loop
          onKeyDown={(event) => {
            if (event.key === 'Escape') close();
          }}
        >
          <CommandInput autoFocus placeholder="Type a command" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>No command matches. Try fewer letters.</CommandEmpty>
            {available.map((command) => (
              <CommandItem
                key={command.id}
                value={command.id}
                keywords={[command.title]}
                data-tour={tourCommands[command.id]}
                onSelect={() => {
                  // The palette closes first, so a command that opens a screen or focuses a page keeps it.
                  void call(shellShow, { screen: null }).then(() => call(commandsRun, { id: command.id }));
                }}
              >
                <span className="flex-1 truncate">{command.title}</span>
                {command.keys[0] && <Kbd keys={command.keys[0]} />}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </div>
    </div>
  );
}
