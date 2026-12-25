import type { CommandInfo } from '@cadflow/contracts/shell';
import { matchScore } from '@cadflow/ui/components/command';

/**
 * The commands the palette lists for a search, the best match first. With nothing typed, the ones
 * worth listing as it opens; a search also finds those marked `typed`.
 */
export function offered(commands: readonly CommandInfo[], query: string): CommandInfo[] {
  const search = query.trim();
  // cadflow's own commands that must be given something, such as which package to turn off, have no
  // form; a package's describe their arguments, so the palette asks for them.
  const runnable = commands.filter((command) => command.available && command.palette !== 'never' && (!command.takes || command.package));
  if (search === '') return runnable.filter((command) => command.palette !== 'typed');
  return runnable
    .map((command) => ({ command, score: matchScore(command.id, search, [command.title]) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ command }) => command);
}
