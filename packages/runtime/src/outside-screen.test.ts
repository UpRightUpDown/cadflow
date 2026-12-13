import { describe, expect, it } from 'vitest';
import type { JsonObject, OutsideAction } from '@cadflow/contracts/page';
import { OperationError } from './operations.ts';
import { OutsideScreen } from './outside-screen.ts';

// Pages that answer as the world for outside programs does, and say what they were asked.
function pages() {
  const asked: [number | null, OutsideAction, JsonObject][] = [];
  const loads = new Map<number, number>([[1, 1], [2, 1]]);
  const kept = new Set<number>();
  return {
    asked,
    loads,
    pages: {
      screen: async (page: number | null, action: OutsideAction, args: JsonObject) => {
        asked.push([page, action, args]);
        if (action === 'progress' || action === 'label') kept.add(args.id as number);
        if (action === 'remove') kept.delete(args.id as number);
        if (action === 'update' && !kept.has(args.id as number)) throw new OperationError('not-found', 'Gone.');
        return action === 'ask' ? { choice: 'Replace' } : {};
      },
      loadOf: (page: number) => loads.get(page) ?? null,
    },
  };
}

describe('OutsideScreen', () => {
  it('answers an id for a progress note or label, which only the program that showed it can change or take away', async () => {
    const { pages: tabs, asked } = pages();
    const screen = new OutsideScreen(tabs);
    expect(await screen.show(1, 'label', { text: 'Hole', at: [0, 0, 0] }, 'p1')).toEqual({ id: 1 });
    expect(await screen.show(2, 'progress', { text: 'Checking' }, undefined)).toEqual({ id: 2 });
    await screen.update(1, { text: 'Bolt' }, 'p1');
    await expect(screen.update(1, { text: 'Mine' }, 'p2')).rejects.toMatchObject({ code: 'not-found' });
    await expect(screen.update(1, { text: 'Mine' }, undefined)).rejects.toMatchObject({ code: 'not-found' });
    await screen.remove(1, 'p2');
    await screen.remove(2, undefined);
    await screen.remove(2, undefined);
    expect(asked).toEqual([
      [1, 'label', { text: 'Hole', at: [0, 0, 0], id: 1 }],
      [2, 'progress', { text: 'Checking', id: 2 }],
      [1, 'update', { text: 'Bolt', id: 1 }],
      [2, 'remove', { id: 2 }],
    ]);
  });

  it('takes away what a program showed once it is unpaired, everywhere it showed it', async () => {
    const { pages: tabs, asked } = pages();
    const screen = new OutsideScreen(tabs);
    await screen.show(1, 'label', { text: 'A', at: 'pointer' }, 'p1');
    await screen.show(2, 'progress', { text: 'B' }, 'p1');
    await screen.show(2, 'progress', { text: 'C' }, 'p2');
    await screen.show(2, 'progress', { text: 'D' }, undefined);
    screen.unpaired(new Set(['p2']));
    await Promise.resolve();
    expect(asked.filter(([, action]) => action === 'remove')).toEqual([
      [1, 'remove', { id: 1 }],
      [2, 'remove', { id: 2 }],
    ]);
    await expect(screen.update(1, { text: 'Back' }, 'p1')).rejects.toMatchObject({ code: 'not-found' });
  });

  it('takes away a label its program was unpaired while showing', async () => {
    const { pages: tabs, asked } = pages();
    let answer!: () => void;
    const slow = { ...tabs, screen: (...args: Parameters<typeof tabs.screen>) => (args[1] === 'label' ? new Promise<unknown>((done) => (answer = () => done(tabs.screen(...args)))) : tabs.screen(...args)) };
    const screen = new OutsideScreen(slow);
    const showing = screen.show(1, 'label', { text: 'A', at: [0, 0, 0] }, 'p1');
    screen.unpaired(new Set());
    answer();
    await showing;
    await Promise.resolve();
    expect(asked.filter(([, action]) => action === 'remove')).toEqual([[1, 'remove', { id: 1 }]]);
  });

  it('forgets what was shown in a tab that loaded again or closed', async () => {
    const { pages: tabs, loads, asked } = pages();
    const screen = new OutsideScreen(tabs);
    await screen.show(1, 'label', { text: 'A', at: [0, 0, 0] }, 'p1');
    loads.set(1, 2);
    await expect(screen.update(1, { text: 'B' }, 'p1')).rejects.toMatchObject({ code: 'not-found' });
    screen.unpaired(new Set());
    expect(asked.filter(([, action]) => action !== 'label')).toEqual([]);
  });

  it('waits for the person to answer a question or a pick', async () => {
    const { pages: tabs } = pages();
    expect(await new OutsideScreen(tabs).ask(1, 'ask', { question: 'Replace?', choices: ['Replace'] })).toEqual({ choice: 'Replace' });
  });
});
