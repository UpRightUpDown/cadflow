import { allows } from '@cadflow/contracts/operation';
import { runsCancel, runsGet, runsList, runsStart } from '@cadflow/contracts/runs';
import type { Programs } from '@cadflow/control/programs';
import type { Commands } from '@cadflow/runtime/commands';
import type { Log } from '@cadflow/runtime/log';
import type { Operations } from '@cadflow/runtime/operations';
import { Runs } from '@cadflow/runtime/runs';

/** The run operations: commands asked for now and followed later, by whoever asked. */
export function registerRuns(operations: Operations, options: { commands: Commands; programs: Programs; log: Log; tabOpen: (tab: number) => boolean }): void {
  const { commands, programs, log } = options;
  const runs = new Runs({
    commands,
    tabOpen: options.tabOpen,
    log: (message) => log.write('error', 'control', message),
    // The person always may; a program only while it is paired at that access.
    allowed: (owner, access) => {
      if (owner === '') return true;
      const program = programs.list().find((p) => p.id === owner);
      return program !== undefined && allows(program.access, access);
    },
  });
  programs.subscribe(() => runs.unpaired(new Set(programs.list().map((p) => p.id))));
  operations.handle(runsStart, (args, caller) => runs.start(args, caller));
  operations.handle(runsGet, async ({ id, wait }, caller) => ({ run: await runs.get(id, caller, wait) }));
  operations.handle(runsList, (_args, caller) => ({ start: runs.started, runs: runs.list(caller) }));
  operations.handle(runsCancel, ({ id }, caller) => runs.cancel(id, caller));
}
