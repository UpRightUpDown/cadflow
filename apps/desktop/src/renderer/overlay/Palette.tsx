import { useState } from 'react';
import type { ShellState } from '@cadflow/contracts/shell';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@cadflow/ui/components/command';
import { Kbd } from '@cadflow/ui/components/kbd';
import { run } from '../bridge.ts';

const close = () => run('screen.close');

// The commands the tour's steps name, which it rings in the palette.
const tourCommands: Record<string, string> = { 'keys.open': 'keys', 'packages.open': 'packages' };

/**
 * Every command that can run now, from cadflow and every package that is on, in one search box.
 * It opens from a key, so it appears at once.
 */
export function Palette({ state }: { state: ShellState }) {
  // The palette cannot give a command what it must be given, such as which package to turn off.
  const available = state.commands.filter((command) => command.available && !command.takes && command.id !== 'palette.open' && command.id !== 'screen.close');
  const [query, setQuery] = useState(state.search);
  // The command the tour rings starts selected, so the list scrolls to it and Enter runs it.
  const ringed = Object.keys(tourCommands).find((id) => tourCommands[id] === state.tour);

  return (
    <div
      // Below the shell's rows, so they stay readable.
      className="h-full overflow-hidden bg-scrim pt-[88px]"
      data-tour-step={state.tour ?? undefined}
      onPointerDown={(event) => event.target === event.currentTarget && close()}>
      <div className="mx-auto w-[min(560px,calc(100vw-32px))] overflow-hidden rounded-lg raised">
        <Command
          label="Commands"
          defaultValue={ringed}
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
                  // If a package stops the close, the palette stays and nothing runs behind it.
                  void close().then((closed) => closed && run(command.id));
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
