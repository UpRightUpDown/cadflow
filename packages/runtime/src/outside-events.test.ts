import { afterEach, describe, expect, it, vi } from 'vitest';
import { OutsideEvents } from './outside-events.ts';

const made: OutsideEvents[] = [];
function events(onWatch: (names: string[]) => void = () => {}) {
  const list = new OutsideEvents({ onWatch, now: () => new Date('2026-12-12T10:00:00Z') });
  made.push(list);
  return list;
}
afterEach(() => {
  for (const list of made.splice(0)) list.close();
  vi.useRealTimers();
});

const read = (list: OutsideEvents, args: { after?: number; names?: never[] | string[]; wait?: boolean; limit?: number } = {}) =>
  list.read({ limit: 200, wait: false, ...args } as never);

describe('OutsideEvents', () => {
  it('answers the latest events, then on from a cursor, filtered by name', async () => {
    const list = events();
    list.add('tab.opened', { url: 'https://cad.onshape.com/' }, 1);
    list.add('command.finished', { command: 'tabs.reopen', source: 'key' });
    list.add('tab.closed', {}, 1);

    const all = await read(list);
    expect(all.events.map((e) => [e.seq, e.name, e.tab])).toEqual([
      [0, 'tab.opened', 1],
      [1, 'command.finished', undefined],
      [2, 'tab.closed', 1],
    ]);
    expect(all.events[0]).toMatchObject({ time: '2026-12-12T10:00:00.000Z', data: { url: 'https://cad.onshape.com/' } });
    expect(all.next).toBe(2);
    expect((await read(list, { after: 0, names: ['tab.closed'] })).events.map((e) => e.seq)).toEqual([2]);
    expect(await read(list, { after: 2 })).toEqual({ events: [], next: 2 });
  });

  it('answers next as -1 before anything happened, so following starts from the first event', async () => {
    expect(await read(events())).toEqual({ events: [], next: -1 });
  });

  it('waits for the next matching event, and not for one it was not asked for', async () => {
    const list = events();
    const waiting = read(list, { after: -1, names: ['tab.switched'], wait: true });
    list.add('tab.opened', {}, 1);
    list.add('tab.switched', {}, 1);
    expect((await waiting).events.map((e) => e.name)).toEqual(['tab.switched']);
  });

  it('stops waiting after 25 seconds with nothing, and at once when it closes', async () => {
    vi.useFakeTimers();
    const list = events();
    const waiting = read(list, { after: -1, wait: true });
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await waiting).toEqual({ events: [], next: -1 });
    const closing = read(list, { after: -1, wait: true });
    list.close();
    expect(await closing).toEqual({ events: [], next: -1 });
  });

  it('keeps the latest thousand events', async () => {
    const list = events();
    for (let i = 0; i < 1005; i++) list.add('tab.switched', {}, 1);
    const { events: kept } = await read(list, { after: -1, limit: 1000 });
    expect(kept).toHaveLength(1000);
    expect(kept[0]?.seq).toBe(5);
  });

  it('reads from the start for a number from an earlier run, which is past the latest', async () => {
    const list = events();
    list.add('tab.opened', {}, 1);
    expect((await read(list, { after: 500 })).events.map((e) => e.seq)).toEqual([0]);
  });

  it('counts the 30 seconds from when a waiting read answers', async () => {
    vi.useFakeTimers();
    const list = events();
    const waiting = read(list, { after: -1, names: ['model.changed'], wait: true });
    await vi.advanceTimersByTimeAsync(25_000);
    await waiting;
    await vi.advanceTimersByTimeAsync(29_000);
    expect(list.watching()).toEqual(['model.changed']);
  });

  it('asks tabs to watch the model and selection, and the idle watch to run, while a program reads them, for 30 seconds after', async () => {
    vi.useFakeTimers();
    const watching: string[][] = [];
    const list = events((names) => watching.push(names));
    await read(list, { names: ['tab.opened'] });
    expect(watching).toEqual([]);
    await read(list, { names: ['model.changed'] });
    expect(watching).toEqual([['model.changed']]);
    expect(list.watching()).toEqual(['model.changed']);
    await read(list);
    expect(watching.at(-1)).toEqual(['model.changed', 'selection.changed', 'person.idle', 'person.active']);
    await vi.advanceTimersByTimeAsync(29_000);
    await read(list, { names: ['selection.changed'] });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(watching.at(-1)).toEqual(['selection.changed']);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(watching.at(-1)).toEqual([]);
    expect(list.watching()).toEqual([]);
  });

  it("keeps packages' events by their ids, and has tabs send them only while a program reads them", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const list = events(() => calls++);
    await read(list, { names: ['tab.opened'] });
    expect(list.packagesWatched()).toBe(false);
    await read(list, { names: ['acme.views.turned'] });
    expect([list.packagesWatched(), calls]).toEqual([true, 1]);
    list.add('acme.views.turned', { view: 'top' }, 1);
    list.add('tab.opened', {}, 1);
    list.add('acme.seen', {}, 1);
    expect((await read(list, { after: -1, names: ['acme.views.turned'] })).events).toMatchObject([{ name: 'acme.views.turned', tab: 1, data: { view: 'top' } }]);
    await vi.advanceTimersByTimeAsync(31_000);
    expect([list.packagesWatched(), calls]).toEqual([false, 2]);
    // The person stopped letting programs hear Acme views: what it sent is gone, cadflow's and Acme's stay.
    list.keepPackageEvents(['acme.seen']);
    expect((await read(list, { after: -1 })).events.map((e) => e.name)).toEqual(['tab.opened', 'acme.seen']);
    // Reading every event reads packages' too.
    await read(list);
    expect(list.packagesWatched()).toBe(true);
  });
});
