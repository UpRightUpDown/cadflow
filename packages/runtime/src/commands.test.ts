import { describe, expect, it, vi } from 'vitest';
import type { CommandEvent } from '@cadflow/contracts/page';
import { Commands } from './commands.ts';
import { onBehalfOf, programsNow } from './on-behalf.ts';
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

  it('runs a command that acts in a tab in the tab named, with its chain there, and refuses a tab to one that does not', async () => {
    const commands = new Commands();
    const chained: (number | undefined)[] = [];
    commands.setChain(async (event, final, { tab }) => (chained.push(tab), { value: await final(event) }));
    commands.register({ id: 'acme.turn', title: 'Turn', inTab: true, available: ({ tab }) => tab !== 3, capture: ({ tab }) => tab ?? 1, run: (_args, tab) => ({ turned: tab }) });
    commands.register({ id: 'app.quit', title: 'Quit', run: () => 'quit' });
    expect(await commands.run('acme.turn', { source: 'outside', tab: 2 })).toEqual({ value: { turned: 2 } });
    expect(await commands.run('acme.turn', { source: 'outside' })).toEqual({ value: { turned: 1 } });
    expect(chained).toEqual([2, undefined]);
    await expect(commands.run('acme.turn', { source: 'outside', tab: 3 })).rejects.toMatchObject({ code: 'not-available', message: 'Turn cannot run in that tab now.' });
    await expect(commands.run('app.quit', { source: 'outside', tab: 2 })).rejects.toMatchObject({ code: 'not-in-tab' });
    expect(commands.list([], 3).map((c) => c.available)).toEqual([false, false]);
    expect(commands.list([], 2).map((c) => c.available)).toEqual([true, false]);
    expect(commands.list([]).map((c) => c.available)).toEqual([true, true]);
  });

  it("asks whoever started a command, just before its own code starts, whether it still may, after its chain", async () => {
    const commands = new Commands();
    const order: string[] = [];
    commands.setChain(async (event, final) => (order.push('chain'), { value: await final(event) }));
    commands.register({ id: 'acme.turn', title: 'Turn', run: () => order.push('ran') });
    await commands.run('acme.turn', { source: 'outside', starting: () => order.push('starting') });
    expect(order).toEqual(['chain', 'starting', 'ran']);
    const refused = commands.run('acme.turn', { source: 'outside', starting: () => { throw new OperationError('canceled', 'Canceled.'); } });
    await expect(refused).rejects.toMatchObject({ code: 'canceled' });
    expect(order.filter((step) => step === 'ran')).toHaveLength(1);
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

  it('tells the chain a command that manages packages runs unchained, so the tab can skip command.running', async () => {
    const commands = new Commands();
    const turnedOff: unknown[] = [];
    commands.register({ id: 'packages.turnOff', title: 'Turn a package off', unchained: true, run: (args) => turnedOff.push(args.id) });
    commands.register({ id: 'tabs.new', title: 'New tab', run: () => {} });
    const told: [string, boolean][] = [];
    commands.setChain(async (event, final, { unchained }) => (told.push([event.command, unchained]), { value: await final(event) }));
    expect(await commands.run('packages.turnOff', { args: { id: 'acme.views' }, source: 'shell' })).toEqual({ value: 1 });
    await commands.run('tabs.new', { source: 'shell' });
    expect(turnedOff).toEqual(['acme.views']);
    expect(told).toEqual([['packages.turnOff', true], ['tabs.new', false]]);
  });

  it('lists what a command must be given, and the access an outside program needs to run it', () => {
    const commands = new Commands();
    commands.register({ id: 'packages.turnOn', title: 'Turn a package on', takes: "The package's id as id", access: 'full', run: () => {} });
    commands.register({ id: 'tabs.new', title: 'New tab', run: () => {} });
    expect(commands.list([])).toEqual([
      { id: 'packages.turnOn', title: 'Turn a package on', keys: [], available: true, takes: "The package's id as id" },
      { id: 'tabs.new', title: 'New tab', keys: [], available: true },
    ]);
    expect([commands.access('packages.turnOn'), commands.access('tabs.new')]).toEqual(['full', 'act']);
  });

  it("lists where a command sits in macOS's menu bar, for the menu to be built from", () => {
    const commands = new Commands();
    commands.register({ id: 'tabs.new', title: 'New tab', menu: { in: 'file.tabs', opensWindow: true }, run: () => {} });
    expect(commands.list([])).toEqual([{ id: 'tabs.new', title: 'New tab', keys: [], available: true, menu: { in: 'file.tabs', opensWindow: true } }]);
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

describe('Commands for outside programs', () => {
  it('refuses a command only the person runs when outside control asks for it', async () => {
    const commands = new Commands();
    let ran = 0;
    commands.register({ id: 'outside.allow', title: 'Allow the change', person: true, run: () => ran++ });
    await expect(commands.run('outside.allow', { source: 'outside' })).rejects.toMatchObject({ code: 'not-allowed', message: expect.stringContaining('Only you can allow the change') });
    await commands.run('outside.allow', { source: 'key' });
    expect(ran).toBe(1);
    // keys.add asks this before an outside program binds a key, which runs as the person.
    expect(commands.forPerson('outside.allow')).toBe(true);
  });

  // A handler that hangs while a change waits for the person is held, and would hold their answer with it.
  it("runs a command only the person runs without packages' handlers, which cannot hold up or stop their answer", async () => {
    const commands = new Commands();
    const chained: string[] = [];
    commands.setChain((event) => (chained.push(event.command), new Promise(() => {})));
    let ran = 0;
    commands.register({ id: 'outside.allow', title: 'Allow the change', person: true, run: () => ++ran });
    commands.register({ id: 'acme.go', title: 'Go', run: () => 'went' });
    expect(await commands.run('outside.allow', { source: 'shell' })).toEqual({ value: 1 });
    void commands.run('acme.go', { source: 'key' });
    expect(chained).toEqual(['acme.go']);
  });

  it("runs the person's command as theirs, even where a program's call left its context", async () => {
    const commands = new Commands();
    let seen: readonly string[] = [];
    commands.register({ id: 'acme.go', title: 'Go', run: () => void (seen = programsNow()) });
    await onBehalfOf(['p1'], () => commands.run('acme.go', { source: 'key' }));
    expect(seen).toEqual([]);
    await onBehalfOf(['p1'], () => commands.run('acme.go', { source: 'outside' }));
    expect(seen).toEqual(['p1']);
  });

  it('runs a command for the programs that asked, even when a tab ends its chain', async () => {
    const commands = new Commands();
    // A tab's answer ends the chain, from code that knows nothing of who asked.
    let end: (() => void) | undefined;
    commands.setChain((event, final) => new Promise((resolve) => (end = () => void final(event).then((value) => resolve({ value })))));
    commands.register({ id: 'acme.build', title: 'Build', run: () => programsNow() });
    const ending = async (ran: Promise<{ value?: unknown }>, callers: string[]) => {
      const ended = await vi.waitUntil(() => end);
      end = undefined;
      onBehalfOf(callers, () => ended());
      return (await ran).value;
    };
    expect(await ending(onBehalfOf(['p1'], () => commands.run('acme.build', { source: 'outside' })), [])).toEqual(['p1']);
    expect(await ending(commands.run('acme.build', { source: 'key' }), ['p1'])).toEqual([]);
  });
});
