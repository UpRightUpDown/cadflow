import { useState } from 'react';
import { commandsRun, shellShow, type ShellState } from '@cadflow/contracts/shell';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@cadflow/ui/components/command';
import { Kbd } from '@cadflow/ui/components/kbd';
import { call } from '../bridge.ts';

const close = () => void call(shellShow, { screen: null });

/**
 * Every command that can run now, from cadflow and every package that is on, in one search box
 * (PRD B9 to B11). It opens from a key, so it appears at once (U14).
 */
export function Palette({ state }: { state: ShellState }) {
  const available = state.commands.filter((command) => command.available && command.id !== 'palette.open');
  const [query, setQuery] = useState(state.search);

  return (
    <div className="h-full overflow-hidden bg-scrim pt-[88px]" onPointerDown={(event) => event.target === event.currentTarget && close()}>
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
