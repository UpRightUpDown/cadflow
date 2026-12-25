import { describe, expect, it } from 'vitest';
import type { CommandInfo } from '@cadflow/contracts/shell';
import { offered } from './offered.ts';

const command = (id: string, title: string, more: Partial<CommandInfo> = {}): CommandInfo => ({ id, title, keys: [], available: true, ...more });
const commands = [
  command('settings.open', 'Open settings'),
  command('updates.check', 'Check for updates', { palette: 'typed' }),
  command('app.quit', 'Quit cadflow', { palette: 'never' }),
  command('bars.show', 'Show the toolbar and sidebar', { available: false }),
  command('packages.turnOff', 'Turn a package off', { takes: "the package's id as id" }),
  command('acme.short', 'Find short edges', { takes: 'lengths', package: 'acme' }),
];
const ids = (query: string) => offered(commands, query).map(({ id }) => id);

describe('offered', () => {
  it('opens on what can run and is worth listing, in the order it came', () => {
    expect(ids('')).toEqual(['settings.open', 'acme.short']);
    expect(ids('  ')).toEqual(['settings.open', 'acme.short']);
  });

  it('finds a typed command by its name or id, the best match first', () => {
    expect(ids('check for updates')).toEqual(['updates.check']);
    expect(ids('updates.check')).toEqual(['updates.check']);
    expect(ids('ch')[0]).toBe('updates.check');
  });

  it('never offers one whose own control is the place for it, one that cannot run, or one with no form', () => {
    expect(ids('quit')).toEqual([]);
    expect(ids('toolbar')).toEqual([]);
    expect(ids('turn a package off')).toEqual([]);
  });
});
