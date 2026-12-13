import { describe, expect, it } from 'vitest';
import type { CommandEvent } from '@cadflow/contracts/page';
import { Commands } from './commands.ts';
import { OperationError } from './operations.ts';

describe('Commands', () => {
  it('runs a command with its arguments and answers what it gave back', async () => {
    const commands = new Commands();
    commands.register({ id: 'acme.turn', title: 'Turn', run: (args) => ({ turned: args.view }) });
    expect(await commands.run('acme.turn', { args: { view: 'top' }, source: 'key' })).toEqual({ value: { turned: 'top' } });
  });

  it('runs every command through the chain, from every source, with what the chain passed on', async () => {
    const commands = new Commands();
    const seen: CommandEvent[] = [];
    commands.register({ id: 'tabs.new', title: 'New tab', run: (args) => ({ opened: args.url ?? 'home' }) });
    commands.setChain(async (event, final) => {
      seen.push(event);
      return { value: await final({ ...event, args: { url: 'https://example.com/' } }), stoppedBy: undefined };
    });
    expect(await commands.run('tabs.new', { source: 'shell' })).toEqual({ value: { opened: 'https://example.com/' } });
    await commands.run('tabs.new', { source: 'outside', args: { url: 'https://example.org/' } });
    expect(seen).toEqual([
      { command: 'tabs.new', args: {}, source: 'shell' },
      { command: 'tabs.new', args: { url: 'https://example.org/' }, source: 'outside' },
    ]);
  });

  it('answers which package stopped a command, which then never ran', async () => {
    const commands = new Commands();
    let ran = false;
    commands.register({ id: 'acme.turn', title: 'Turn', run: () => (ran = true) });
    commands.setChain(async () => ({ value: { held: true }, stoppedBy: 'globex.watch' }));
    expect(await commands.run('acme.turn', { source: 'key' })).toEqual({ value: { held: true }, stoppedBy: 'globex.watch' });
    expect(ran).toBe(false);
  });

  it('acts on what was meant when it was asked for, however long its chain takes', async () => {
    const commands = new Commands();
    let onScreen = 1;
    commands.register({ id: 'tabs.close', title: 'Close tab', capture: () => onScreen, run: (_args, tab) => ({ closed: tab }) });
    commands.setChain(async (event, final) => {
      onScreen = 2;
      return { value: await final(event) };
    });
    expect(await commands.run('tabs.close', { source: 'key' })).toEqual({ value: { closed: 1 } });
  });

  it('says each command that ran, was stopped or failed, with who asked, and nothing it was given or gave back', async () => {
    const commands = new Commands();
    const finished: unknown[] = [];
    commands.onFinished((event) => finished.push(event));
    commands.register({ id: 'acme.turn', title: 'Turn', run: (args) => ({ turned: args.view }) });
    commands.register({
      id: 'acme.fail',
      title: 'Fail',
      run: () => {
        throw new OperationError('no-view', 'No view is open.');
      },
    });
    await commands.run('acme.turn', { args: { view: 'top' }, source: 'key' });
    await expect(commands.run('acme.fail', { source: 'outside' })).rejects.toThrow('No view is open.');
    commands.setChain(async () => ({ value: undefined, stoppedBy: 'globex.watch' }));
    await commands.run('acme.turn', { source: 'shell' });
    await expect(commands.run('acme.none', { source: 'key' })).rejects.toThrow('There is no command named acme.none.');
    expect(finished).toEqual([
      { command: 'acme.turn', source: 'key' },
      { command: 'acme.fail', source: 'outside', error: { code: 'no-view', message: 'No view is open.' } },
      { command: 'acme.turn', source: 'shell', stoppedBy: 'globex.watch' },
    ]);
  });

  it('hands its listeners what a failed command threw, which outside events leave out', async () => {
    const commands = new Commands();
    const thrown: unknown[] = [];
    commands.onFinished((_event, error) => thrown.push(error));
    const bug = new TypeError('views is undefined');
    commands.register({
      id: 'acme.fail',
      title: 'Fail',
      run: () => {
        throw bug;
      },
    });
    commands.register({ id: 'acme.turn', title: 'Turn', run: () => {} });
    await expect(commands.run('acme.fail', { source: 'key' })).rejects.toBe(bug);
    await commands.run('acme.turn', { source: 'key' });
    expect(thrown).toEqual([bug, undefined]);
  });

  it('says a command that cannot run now failed, as one that ran and failed', async () => {
    const commands = new Commands();
    const finished: unknown[] = [];
    commands.onFinished((event) => finished.push(event));
    commands.register({ id: 'acme.turn', title: 'Turn', available: () => false, run: () => {} });
    await expect(commands.run('acme.turn', { source: 'shell' })).rejects.toMatchObject({ code: 'not-available' });
    expect(finished).toEqual([{ command: 'acme.turn', source: 'shell', error: { code: 'not-available', message: 'Turn cannot run now.' } }]);
  });

  it('does not offer a command that cannot run now to the chain', async () => {
    const commands = new Commands();
    let chained = 0;
    commands.register({ id: 'tabs.close', title: 'Close tab', available: () => false, run: () => {} });
    commands.setChain(async (event, final) => (chained++, { value: await final(event) }));
    await expect(commands.run('tabs.close', { source: 'key' })).rejects.toMatchObject({ code: 'not-available' });
    await expect(commands.run('tabs.none', { source: 'key' })).rejects.toMatchObject({ code: 'command-not-found' });
    expect(chained).toBe(0);
  });
});
