import { describe, expect, it, vi } from 'vitest';
import type { CommandEvent } from '@cadflow/contracts/page';
import { edgeRefsType, observationType } from '@cadflow/contracts/geometry';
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
    commands.register({
      id: 'acme.turn',
      title: 'Turn',
      inTab: true,
      available: ({ tab }) => tab !== 3,
      capture: ({ tab }) => tab ?? 1,
      run: (_args, tab) => ({ turned: tab }),
    });
    commands.register({ id: 'app.quit', title: 'Quit', run: () => 'quit' });
    expect(await commands.run('acme.turn', { source: 'outside', tab: 2 })).toEqual({ value: { turned: 2 } });
    expect(await commands.run('acme.turn', { source: 'outside' })).toEqual({ value: { turned: 1 } });
    expect(chained).toEqual([2, undefined]);
    await expect(commands.run('acme.turn', { source: 'outside', tab: 3 })).rejects.toMatchObject({
      code: 'not-available',
      message: 'Turn cannot run in that tab now.',
    });
    await expect(commands.run('app.quit', { source: 'outside', tab: 2 })).rejects.toMatchObject({ code: 'not-in-tab' });
    expect(commands.list([], 3).map((c) => c.available)).toEqual([false, false]);
    expect(commands.list([], 2).map((c) => c.available)).toEqual([true, false]);
    expect(commands.list([]).map((c) => c.available)).toEqual([true, true]);
  });

  it('asks whoever started a command, just before its own code starts, whether it still may, after its chain', async () => {
    const commands = new Commands();
    const order: string[] = [];
    commands.setChain(async (event, final) => (order.push('chain'), { value: await final(event) }));
    commands.register({ id: 'acme.turn', title: 'Turn', run: () => order.push('ran') });
    await commands.run('acme.turn', { source: 'outside', starting: () => order.push('starting') });
    expect(order).toEqual(['chain', 'starting', 'ran']);
    const refused = commands.run('acme.turn', {
      source: 'outside',
      starting: () => {
        throw new OperationError('canceled', 'Canceled.');
      },
    });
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
    expect(told).toEqual([
      ['packages.turnOff', true],
      ['tabs.new', false],
    ]);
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
    await expect(commands.run('outside.allow', { source: 'outside' })).rejects.toMatchObject({
      code: 'not-allowed',
      message: expect.stringContaining('Only you can allow the change'),
    });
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
    expect(
      await ending(
        onBehalfOf(['p1'], () => commands.run('acme.build', { source: 'outside' })),
        [],
      ),
    ).toEqual(['p1']);
    expect(await ending(commands.run('acme.build', { source: 'key' }), ['p1'])).toEqual([]);
  });
});

describe('a typed command', () => {
  const short = {
    id: 'shop.short',
    title: 'Find short edges',
    args: {
      type: 'object' as const,
      properties: { under: { type: 'number' as const, minimum: 0 }, strict: { type: 'boolean' as const } },
      required: ['under', 'strict'],
    },
    defaults: { strict: true },
    result: { type: 'array' as const, items: { type: 'number' as const } },
  };
  const edges = [0.31, 0.5, 1.9, 2];
  const run = (args: Record<string, unknown>) => edges.filter((length) => (args.strict ? length < (args.under as number) : length <= (args.under as number)));

  it('fills in defaults, so its code and the chain get every field', async () => {
    const commands = new Commands();
    const seen: CommandEvent[] = [];
    commands.register({ ...short, run });
    commands.setChain(async (event, final) => (seen.push(event), { value: await final(event) }));
    expect(await commands.run('shop.short', { args: { under: 2 }, source: 'key' })).toEqual({ value: [0.31, 0.5, 1.9] });
    expect(await commands.run('shop.short', { args: { under: 2, strict: false }, source: 'key' })).toEqual({ value: [0.31, 0.5, 1.9, 2] });
    expect(seen[0]!.args).toEqual({ under: 2, strict: true });
  });

  it('refuses a missing or malformed argument before any handler hears it, naming the field', async () => {
    const commands = new Commands();
    const finished: unknown[] = [];
    commands.onFinished((event) => finished.push(event));
    const chain = vi.fn<(event: CommandEvent, final: (event: CommandEvent) => Promise<unknown>) => Promise<{ value: unknown }>>(async (event, final) => ({
      value: await final(event),
    }));
    commands.register({ ...short, run });
    commands.setChain(chain);
    await expect(commands.run('shop.short', { source: 'outside' })).rejects.toMatchObject({
      code: 'missing-args',
      fields: [{ path: 'under', message: expect.any(String) }],
    });
    await expect(commands.run('shop.short', { args: { under: 'two' }, source: 'outside' })).rejects.toMatchObject({
      code: 'invalid-args',
      fields: [{ path: 'under' }],
    });
    await expect(commands.run('shop.short', { args: { under: -1 }, source: 'outside' })).rejects.toMatchObject({
      code: 'invalid-args',
      fields: [{ path: 'under' }],
    });
    await expect(commands.run('shop.short', { args: { under: 2, extra: 1 }, source: 'outside' })).rejects.toMatchObject({
      code: 'invalid-args',
      fields: [{ path: 'extra' }],
    });
    expect(chain).not.toHaveBeenCalled();
    expect(finished).toEqual([
      { command: 'shop.short', source: 'outside', error: { code: 'missing-args', message: expect.stringContaining('under') } },
      { command: 'shop.short', source: 'outside', error: { code: 'invalid-args', message: expect.stringContaining('under') } },
      { command: 'shop.short', source: 'outside', error: { code: 'invalid-args', message: expect.stringContaining('under') } },
      { command: 'shop.short', source: 'outside', error: { code: 'invalid-args', message: expect.any(String) } },
    ]);
  });

  it('checks the arguments a handler passed on again, so the chain cannot hand its code what it may not take', async () => {
    const commands = new Commands();
    const ran = vi.fn<typeof run>(run);
    commands.register({ ...short, run: ran });
    commands.setChain(async (event, final) => ({ value: await final({ ...event, args: { under: 'everything' } }) }));
    await expect(commands.run('shop.short', { args: { under: 2 }, source: 'key' })).rejects.toMatchObject({
      code: 'invalid-args',
      message: expect.stringMatching(/^Find short edges cannot take the arguments a package in its chain passed on: under: /),
      fields: [{ path: 'under' }],
    });
    // A required field the handler dropped is the chain's mistake, not the caller's.
    commands.setChain(async (event, final) => ({ value: await final({ ...event, args: {} }) }));
    await expect(commands.run('shop.short', { args: { under: 2 }, source: 'key' })).rejects.toMatchObject({
      code: 'invalid-args',
      fields: [{ path: 'under', message: 'Give a value for it' }],
    });
    // A field the handler dropped gets its default again.
    commands.setChain(async (event, final) => ({ value: await final({ ...event, args: { under: 1 } }) }));
    expect(await commands.run('shop.short', { args: { under: 2, strict: false }, source: 'key' })).toEqual({ value: [0.31, 0.5] });
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it("refuses an answer that does not fit, from the command's code or from a package in its chain", async () => {
    const commands = new Commands();
    const finished: unknown[] = [];
    commands.onFinished((event) => finished.push(event));
    commands.register({ ...short, run: () => ['short'] });
    await expect(commands.run('shop.short', { args: { under: 2 }, source: 'outside' })).rejects.toMatchObject({
      code: 'invalid-result',
      fields: [{ path: '0' }],
    });
    commands.register({ ...short, id: 'shop.short2', run });
    commands.setChain(async (event, final) => (await final(event), { value: 'replaced' }));
    await expect(commands.run('shop.short2', { args: { under: 2 }, source: 'outside' })).rejects.toMatchObject({ code: 'invalid-result' });
    commands.setChain(async () => ({ value: { held: true }, stoppedBy: 'globex.watch' }));
    await expect(commands.run('shop.short2', { args: { under: 2 }, source: 'outside' })).rejects.toMatchObject({
      code: 'invalid-result',
      message: expect.stringContaining('globex.watch'),
    });
    expect(finished.map((event) => (event as { error?: { code: string } }).error?.code)).toEqual(['invalid-result', 'invalid-result', 'invalid-result']);
  });

  it('lets a package stop it with no answer, and checks an answer of nothing from its code as null', async () => {
    const commands = new Commands();
    commands.register({ id: 'shop.mark', title: 'Mark', result: { type: 'null' }, run: () => undefined });
    expect(await commands.run('shop.mark', { source: 'key' })).toEqual({ value: null });
    commands.register({ ...short, run });
    commands.setChain(async () => ({ value: undefined, stoppedBy: 'globex.watch' }));
    expect(await commands.run('shop.short', { args: { under: 2 }, source: 'key' })).toEqual({ value: undefined, stoppedBy: 'globex.watch' });
  });

  it('hands a package listening for the answer only one that was checked', async () => {
    const commands = new Commands();
    const told: unknown[] = [];
    commands.register({ ...short, run });
    // A handler replaces the command's good answer with one its manifest does not allow.
    commands.setChain(async (event, final, { settle }) => {
      await final(event);
      try {
        const outcome = settle({ value: ['short'] });
        told.push(outcome.value);
        return outcome;
      } catch (error) {
        told.push((error as OperationError).code);
        throw error;
      }
    });
    await expect(commands.run('shop.short', { args: { under: 2 }, source: 'key' })).rejects.toMatchObject({ code: 'invalid-result' });
    expect(told).toEqual(['invalid-result']);
  });

  it('never runs another version of a command that changed while its chain ran', async () => {
    const commands = new Commands();
    const first = vi.fn<typeof run>(run);
    const second = vi.fn<typeof run>(run);
    let remove = commands.register({ ...short, run: first });
    commands.setChain(async (event, final) => {
      remove();
      remove = commands.register({ ...short, run: second });
      return { value: await final(event) };
    });
    await expect(commands.run('shop.short', { args: { under: 2 }, source: 'outside' })).rejects.toMatchObject({ code: 'command-changed' });
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
  });

  it('leaves a command without types unchecked, as before', async () => {
    const commands = new Commands();
    commands.register({ id: 'acme.turn', title: 'Turn', run: (args) => ({ ...args, extra: 1 }) });
    expect(await commands.run('acme.turn', { args: { anything: [1, 'a'] }, source: 'outside' })).toEqual({ value: { anything: [1, 'a'], extra: 1 } });
    commands.register({ id: 'acme.nothing', title: 'Nothing', run: () => undefined });
    expect(await commands.run('acme.nothing', { source: 'outside' })).toEqual({ value: undefined });
  });

  it('says why it cannot run, by the reason its owner gives', async () => {
    const commands = new Commands();
    commands.register({
      ...short,
      available: () => false,
      unavailable: () => ({ code: 'wrong-place', message: 'Find short edges works in a Part Studio.' }),
      run,
    });
    await expect(commands.run('shop.short', { args: { under: 2 }, source: 'outside' })).rejects.toMatchObject({
      code: 'wrong-place',
      message: 'Find short edges works in a Part Studio.',
    });
    commands.register({ id: 'acme.turn', title: 'Turn', available: () => false, run });
    await expect(commands.run('acme.turn', { source: 'outside' })).rejects.toMatchObject({ code: 'not-available', message: 'Turn cannot run now.' });
  });

  it('describes a command by id, with what it takes, defaults, answers, access and why it cannot run, without running anything', () => {
    const commands = new Commands();
    const ran = vi.fn<typeof run>(run);
    const available = vi.fn<() => boolean>(() => false);
    commands.register({
      ...short,
      package: 'shop',
      keys: ['Alt+S'],
      available,
      unavailable: () => ({ code: 'wrong-place', message: 'Find short edges works in a Part Studio.' }),
      run: ran,
    });
    commands.register({ id: 'app.approve', title: 'Allow the change', person: true, access: 'full', run: () => undefined });
    // A preset's keys run it with other arguments, so they are not its keys.
    expect(
      commands.describe('shop.short', [
        { keys: 'Alt+S', command: 'shop.short', runs: true },
        { keys: 'Alt+1', command: 'shop.short', runs: true, args: { under: 1 } },
      ] as never),
    ).toEqual({
      id: 'shop.short',
      title: 'Find short edges',
      keys: ['Alt+S'],
      available: false,
      unavailable: { code: 'wrong-place', message: 'Find short edges works in a Part Studio.' },
      package: 'shop',
      args: short.args,
      result: short.result,
      defaults: short.defaults,
      access: 'act',
      person: false,
      chained: true,
    });
    expect(commands.describe('app.approve', [])).toMatchObject({ access: 'full', person: true, chained: false, available: true });
    commands.register({ id: 'tabs.close', title: 'Close tab', accepts: "a tab's id as id", run: () => {} });
    expect(commands.describe('tabs.close', [])).toMatchObject({ accepts: "a tab's id as id" });
    expect(commands.describe('none', [])).toBeUndefined();
    expect(ran).not.toHaveBeenCalled();
  });
});

describe('a command that picks edges', () => {
  const observation = { documentId: 'd', workspaceId: 'w', elementId: 'e', place: 'partStudio', configuration: '', microversion: 'm1' };
  const spec = {
    id: 'shop.short',
    title: 'Find short edges',
    package: 'shop',
    args: {
      type: 'object' as const,
      properties: { edges: edgeRefsType, observation: observationType, under: { type: 'string' as const, format: 'positive-length' as const } },
    },
    defaults: { under: '2 mm' },
    picks: ['edges'],
    run: (args: Record<string, unknown>) => args,
  };

  it('picks the selection for a key or the palette, so its code gets no edges, and takes edges given with their observation from anyone', async () => {
    const commands = new Commands();
    commands.register(spec);
    expect(await commands.run('shop.short', { source: 'key' })).toEqual({ value: { under: '2 mm' } });
    expect(await commands.run('shop.short', { source: 'shell' })).toEqual({ value: { under: '2 mm' } });
    const given = { edges: [{ id: 'JHK' }], observation };
    expect(await commands.run('shop.short', { args: given, source: 'outside' })).toEqual({ value: { ...given, under: '2 mm' } });
  });

  it('refuses an outside program that leaves the edges out, since nothing picks for it, and edges from anyone without their observation', async () => {
    const commands = new Commands();
    const run = vi.fn<(args: Record<string, unknown>) => unknown>();
    commands.register({ ...spec, run });
    await expect(commands.run('shop.short', { source: 'outside' })).rejects.toMatchObject({
      code: 'missing-args',
      fields: [{ path: 'edges', message: 'An outside program names the edges, with the observation they were read against: cadflow opens no picker for it' }],
    });
    for (const source of ['key', 'outside'] as const) {
      await expect(commands.run('shop.short', { args: { edges: [{ id: 'JHK' }] }, source })).rejects.toMatchObject({
        code: 'missing-args',
        fields: [{ path: 'observation', message: 'Give the observation the edges were read against, as model.observation or an earlier read answered it' }],
      });
    }
    // A ref with a length of its own is refused: cadflow measures, a caller only names.
    await expect(
      commands.run('shop.short', { args: { edges: [{ id: 'JHK', length: { value: 1, unit: 'mm' } }], observation }, source: 'outside' }),
    ).rejects.toMatchObject({ code: 'invalid-args', fields: [{ path: 'edges.0.length' }] });
    await expect(commands.run('shop.short', { args: { edges: [], observation, under: '0 mm' }, source: 'outside' })).rejects.toMatchObject({
      code: 'invalid-args',
      fields: [{ path: 'under', message: 'This length must be more than zero.' }],
    });
    // What is missing comes first, alone: a length that does not fit waits for the next try.
    await expect(commands.run('shop.short', { args: { under: '0 mm' }, source: 'outside' })).rejects.toMatchObject({
      code: 'missing-args',
      message: 'Find short edges needs edges.',
      fields: [{ path: 'edges' }],
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("checks again after the chain, as the person who asked, so a handler cannot take an outside program's edges away", async () => {
    const commands = new Commands();
    const run = vi.fn<(args: Record<string, unknown>) => unknown>();
    commands.register({ ...spec, run });
    commands.setChain(async (event, final) => ({ value: await final({ ...event, args: { under: '1 mm' } }) }));
    await expect(commands.run('shop.short', { args: { edges: [{ id: 'JHK' }], observation }, source: 'outside' })).rejects.toMatchObject({
      code: 'invalid-args',
      fields: [{ path: 'edges' }],
    });
    expect(run).not.toHaveBeenCalled();
  });
});
