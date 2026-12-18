import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Listeners } from './chain.ts';

function setUp(order = ['acme', 'globex']) {
  const failures: string[] = [];
  const times: number[] = [];
  const answered: string[] = [];
  const listening: unknown[][] = [];
  const listeners = new Listeners({
    order: () => order,
    limit: 1000,
    onFailure: (pkg, name, why, detail) => (failures.push(`${pkg} ${name}: ${why}`), times.push(detail.ms)),
    onAnswered: (pkg, name, ms) => answered.push(`${pkg} ${name} (${ms} ms)`),
    onListening: (names) => listening.push(names),
  });
  return { listeners, failures, times, answered, listening, order };
}

const run = (event: { command: string; args: Record<string, unknown> }) => Promise.resolve({ ran: event.command, args: event.args });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Listeners', () => {
  it("runs a chain in the person's order of packages, then the order each registered", async () => {
    const { listeners } = setUp(['globex', 'acme']);
    const seen: string[] = [];
    const log = (who: string) => (_event: unknown, next: () => Promise<unknown>) => (seen.push(who), next());
    listeners.add('acme', 'command.running', null, log('acme 1'));
    listeners.add('globex', 'command.running', null, log('globex 1'));
    listeners.add('acme', 'command.running', null, log('acme 2'));
    listeners.add('globex', 'command.running', null, log('globex 2'));
    const outcome = await listeners.chain('command.running', { command: 'acme.turn', args: {} }, run);
    expect(seen).toEqual(['globex 1', 'globex 2', 'acme 1', 'acme 2']);
    expect(outcome).toEqual({ value: { ran: 'acme.turn', args: {} } });
  });

  it('runs a handler only for events that match its filter', async () => {
    const { listeners } = setUp();
    const seen: string[] = [];
    listeners.add(
      'acme',
      'command.running',
      { command: 'acme.turn' },
      (event: { command: string }, next: () => Promise<unknown>) => (seen.push(event.command), next()),
    );
    await listeners.chain('command.running', { command: 'acme.count', args: {} }, run);
    await listeners.chain('command.running', { command: 'acme.turn', args: {} }, run);
    expect(seen).toEqual(['acme.turn']);
  });

  it('lets a handler act on the result, pass on a changed event, or stop the event', async () => {
    const { listeners } = setUp();
    listeners.add('acme', 'command.running', null, async (_event: unknown, next: () => Promise<{ ran: string }>) => ({ ...(await next()), seenBy: 'acme' }));
    listeners.add('globex', 'command.running', null, (event: { args: object }, next: (changed: object) => Promise<unknown>) =>
      next({ ...event, args: { view: 'top' } }),
    );
    expect(await listeners.chain('command.running', { command: 'acme.turn', args: {} }, run)).toEqual({
      value: { ran: 'acme.turn', args: { view: 'top' }, seenBy: 'acme' },
    });

    const ran = vi.fn<typeof run>(run);
    listeners.add('globex', 'command.running', { command: 'acme.count' }, () => ({ held: true }));
    expect(await listeners.chain('command.running', { command: 'acme.count', args: {} }, ran)).toEqual({
      value: { held: true, seenBy: 'acme' },
      stoppedBy: 'globex',
    });
    expect(ran).not.toHaveBeenCalled();
  });

  it('keeps what the rest of the chain answered when a handler that passed it on returns nothing', async () => {
    const { listeners } = setUp();
    listeners.add('acme', 'command.running', null, async (_event: unknown, next: () => Promise<unknown>) => {
      await next();
    });
    expect(await listeners.chain('command.running', { command: 'acme.turn', args: {} }, run)).toEqual({ value: { ran: 'acme.turn', args: {} } });
  });

  it('lets a handler see the command fail, and passes the failure on unless it answers otherwise', async () => {
    const { listeners, failures } = setUp();
    const fail = () => Promise.reject(new Error('No parts to turn.'));
    listeners.add('acme', 'command.running', null, (_event: unknown, next: () => Promise<unknown>) => next());
    await expect(listeners.chain('command.running', { command: 'acme.turn', args: {} }, fail)).rejects.toThrow('No parts to turn.');
    listeners.add('globex', 'command.running', null, (_event: unknown, next: () => Promise<unknown>) => next().catch(() => 'recovered'));
    expect(await listeners.chain('command.running', { command: 'acme.turn', args: {} }, fail)).toEqual({ value: 'recovered' });
    expect(failures).toEqual([]);
  });

  it('skips a handler that throws, as if it had passed the event on unchanged, and names its package', async () => {
    const { listeners, failures } = setUp();
    listeners.add('acme', 'command.running', null, () => {
      throw new Error('acme broke');
    });
    listeners.add('globex', 'command.running', null, async (event: { args: object }, next: (changed: object) => Promise<unknown>) => {
      await next({ ...event, args: { view: 'front' } });
      throw new Error('globex broke after');
    });
    expect(await listeners.chain('command.running', { command: 'acme.turn', args: {} }, run)).toEqual({ value: { ran: 'acme.turn', args: { view: 'front' } } });
    expect(failures).toEqual(['acme command.running: it failed: acme broke', 'globex command.running: it failed: globex broke after']);
  });

  it('skips a handler that takes too long of its own time, but not one that waits on the rest of the chain', async () => {
    const { listeners, failures, times } = setUp();
    const slowCommand = (event: { command: string }) => new Promise((resolve) => setTimeout(() => resolve(event.command), 5000));
    listeners.add('acme', 'command.running', null, (_event: unknown, next: () => Promise<unknown>) => next());
    listeners.add('globex', 'command.running', { command: 'acme.hang' }, () => new Promise(() => {}));
    const waited = listeners.chain('command.running', { command: 'acme.slow', args: {} }, slowCommand);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await waited).toEqual({ value: 'acme.slow' });

    const hung = listeners.chain('command.running', { command: 'acme.hang', args: {} }, slowCommand);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await hung).toEqual({ value: 'acme.hang' });
    expect(failures).toEqual(['globex command.running: it took longer than 1 second']);
    expect(times).toEqual([1000]);
  });

  it('does not count the time the person takes to decide against a handler, before or after it starts', async () => {
    const { listeners, failures, times } = setUp();
    const order: string[] = [];
    let answer: () => void = () => {};
    listeners.add('acme', 'command.running', null, async (_event: unknown, next: () => Promise<unknown>) => {
      // Its change waits for the person, who takes longer than the handler's own time to answer.
      await new Promise<void>((resolve) => (answer = resolve));
      order.push('change');
      return next();
    });
    const ran = listeners.chain('command.running', { command: 'acme.go', args: {} }, async () => void order.push('command'));
    await vi.advanceTimersByTimeAsync(400);
    const release = listeners.hold();
    await vi.advanceTimersByTimeAsync(5000);
    release();
    await vi.advanceTimersByTimeAsync(500);
    answer();
    await ran;
    expect(order).toEqual(['change', 'command']);
    // A handler that starts while the person decides has its whole time once they have.
    const again = listeners.hold();
    const later = listeners.chain('command.running', { command: 'acme.go', args: {} }, async () => void order.push('command'));
    await vi.advanceTimersByTimeAsync(5000);
    again();
    await vi.advanceTimersByTimeAsync(500);
    expect(failures).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    await later;
    expect(failures).toEqual(['acme command.running: it took longer than 1 second']);
    expect(times).toEqual([1000]);
  });

  it('records a handler once: answered in time, or skipped and not answered when it answers later', async () => {
    const { listeners, failures, answered } = setUp();
    listeners.add('acme', 'command.running', null, (_event: unknown, next: () => Promise<unknown>) =>
      new Promise((resolve) => setTimeout(resolve, 200)).then(() => next()),
    );
    listeners.add('globex', 'command.running', null, () => new Promise((resolve) => setTimeout(() => resolve('late'), 1500)));
    const ran = listeners.chain('command.running', { command: 'acme.turn', args: {} }, run);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await ran).toEqual({ value: { ran: 'acme.turn', args: {} } });
    expect(failures).toEqual(['globex command.running: it took longer than 1 second']);
    // acme's own time is its 200 ms; it waited on globex for the rest.
    expect(answered).toEqual(['acme command.running (200 ms)']);
  });

  it('records an after-event handler that answered', async () => {
    const { listeners, answered } = setUp();
    listeners.add('acme', 'setting.changed', null, () => new Promise((resolve) => setTimeout(resolve, 30)));
    listeners.emit('setting.changed', { id: 'acme.view' });
    await vi.advanceTimersByTimeAsync(30);
    expect(answered).toEqual(['acme setting.changed (30 ms)']);
  });

  it("says nothing of a handler whose package's code stopped when it runs out of time or fails, but names one that only took itself off", async () => {
    const { listeners, failures } = setUp();
    listeners.add('globex', 'command.running', null, () => new Promise(() => {}));
    listeners.add('globex', 'setting.changed', null, () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('old code')), 100)));
    // One that took itself off before its code stopped, and fails after.
    const gone = listeners.add('globex', 'place.changed', null, () => {
      gone();
      return new Promise((_resolve, reject) => setTimeout(() => reject(new Error('older code')), 100));
    });
    const once = listeners.add('acme', 'setting.changed', null, () => {
      once();
      throw new Error('ran once');
    });
    const ran = listeners.chain('command.running', { command: 'acme.turn', args: {} }, run);
    listeners.emit('setting.changed', {});
    listeners.emit('place.changed', {});
    listeners.forget('globex');
    await vi.advanceTimersByTimeAsync(1500);
    await expect(ran).resolves.toMatchObject({ value: { ran: 'acme.turn' } });
    expect(failures).toEqual(['acme setting.changed: it failed: ran once']);
  });

  it('skips a handler whose change it cannot accept', async () => {
    const { listeners, failures } = setUp();
    listeners.add('acme', 'command.running', null, (event: object, next: (changed: object) => Promise<unknown>) => next({ ...event, args: 'not an object' }));
    const accept = (event: { command: string; args: Record<string, unknown> }, changed: unknown) => {
      const args = (changed as { args?: unknown }).args;
      if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new TypeError('args must be an object.');
      return { ...event, args: args as Record<string, unknown> };
    };
    expect(await listeners.chain('command.running', { command: 'acme.turn', args: { view: 'top' } }, run, accept)).toEqual({
      value: { ran: 'acme.turn', args: { view: 'top' } },
    });
    expect(failures).toEqual(['acme command.running: it failed: args must be an object.']);
  });

  it('gives each handler its own copy of the event', async () => {
    const { listeners } = setUp();
    listeners.add('acme', 'command.running', null, (event: { args: { view?: string } }, next: () => Promise<unknown>) => {
      event.args.view = 'changed in place';
      return next();
    });
    expect(await listeners.chain('command.running', { command: 'acme.turn', args: { view: 'top' } }, run)).toEqual({
      value: { ran: 'acme.turn', args: { view: 'top' } },
    });
  });

  it('tells every listener of an after-event, in order, and names a handler that throws without stopping the rest', async () => {
    const { listeners, failures } = setUp(['globex', 'acme']);
    const seen: string[] = [];
    listeners.add('acme', 'place.changed', null, (event: { place: string }) => seen.push(`acme ${event.place}`));
    listeners.add('globex', 'place.changed', { place: 'assembly' }, () => {
      throw new Error('globex broke');
    });
    listeners.add('globex', 'place.changed', null, async () => {
      seen.push('globex');
      throw new Error('later');
    });
    listeners.emit('place.changed', { place: 'assembly' });
    await vi.runAllTimersAsync();
    expect(seen).toEqual(['globex', 'acme assembly']);
    expect(failures).toEqual(['globex place.changed: it failed: globex broke', 'globex place.changed: it failed: later']);
  });

  it('sends an event to one package only, when asked', async () => {
    const { listeners } = setUp();
    const seen: string[] = [];
    listeners.add('acme', 'setting.changed', null, () => seen.push('acme'));
    listeners.add('globex', 'setting.changed', null, () => seen.push('globex'));
    listeners.emit('setting.changed', { id: 'acme.view', value: 'top' }, 'acme');
    expect(seen).toEqual(['acme']);
  });

  it('says which events are listened for, with their filters, as that changes, and forgets a package', () => {
    const { listeners, listening } = setUp();
    const stop = listeners.add('acme', 'place.changed', null, () => {});
    listeners.add('globex', 'command.running', { command: 'acme.turn' }, () => {});
    listeners.add('globex', 'place.changed', null, () => {});
    stop();
    listeners.forget('globex');
    const place = { name: 'place.changed', filter: null };
    expect(listening).toEqual([[place], [{ name: 'command.running', filter: { command: 'acme.turn' } }, place], []]);
    expect(listeners.listens('place.changed')).toBe(false);
  });

  it('refuses a next called after its handler answered, so a stopped event stays stopped', async () => {
    const { listeners } = setUp();
    let saved: () => Promise<unknown> = () => Promise.resolve();
    const ran = vi.fn<typeof run>(run);
    listeners.add('acme', 'command.running', null, (_event: unknown, next: () => Promise<unknown>) => {
      saved = next;
      return 'held';
    });
    expect(await listeners.chain('command.running', { command: 'acme.turn', args: {} }, ran)).toEqual({ value: 'held', stoppedBy: 'acme' });
    await expect(saved()).rejects.toThrow('already ended');
    expect(ran).not.toHaveBeenCalled();
  });
});
