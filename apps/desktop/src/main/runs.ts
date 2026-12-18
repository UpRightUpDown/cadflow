import { runsCancel, runsGet, runsList, runsStart } from '@cadflow/contracts/runs';
import type { Programs } from '@cadflow/control/programs';
import type { Commands } from '@cadflow/runtime/commands';
import type { Log } from '@cadflow/runtime/log';
import type { Operations } from '@cadflow/runtime/operations';
import { Runs } from '@cadflow/runtime/runs';

/** The run operations: commands asked for now and followed later, by whoever asked. */
export function registerRuns(
  operations: Operations,
  options: {
    commands: Commands;
    programs: Programs;
    log: Log;
    tabOpen: (tab: number) => boolean;
    off: (id: string) => { code: string; message: string } | undefined;
  },
): void {
  const { commands, programs, log } = options;
  const runs = new Runs({
    commands,
    tabOpen: options.tabOpen,
    off: options.off,
    log: (message) => log.write('error', 'control', message),
    // The person always may; a program only while it is paired at that access.
    allowed: (owner, access) => owner === '' || programs.allows(owner, access),
  });
  operations.handle(runsStart, (args, caller) => runs.start(args, caller));
  operations.handle(runsGet, async ({ id, wait }, caller) => ({ run: await runs.get(id, caller, wait) }));
  operations.handle(runsList, (_args, caller) => ({ start: runs.started, runs: runs.list(caller) }));
  operations.handle(runsCancel, ({ id }, caller) => runs.cancel(id, caller));
}
