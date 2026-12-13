import { describe, expect, it } from 'vitest';
import { reservedIds } from '@cadflow/contracts/package';
import { Commands } from '@cadflow/runtime/commands';
import { OperationError } from '@cadflow/runtime/operations';
import { registerBrowserCommands, type Browser } from './browser-commands.ts';

describe('registerBrowserCommands', () => {
  it("names each command with a first word no package can take", () => {
    const ids: string[] = [];
    registerBrowserCommands({ register: (spec: { id: string }) => ids.push(spec.id) } as unknown as Commands, {} as Browser);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !reservedIds.includes(id.split('.')[0]!))).toEqual([]);
  });

  it('forgets the saved Onshape login, and is offered only while one is saved', async () => {
    const commands = new Commands();
    let saved = true;
    registerBrowserCommands(commands, { signBackIn: { get saved() { return saved; }, forget: () => (saved = false) } } as unknown as Browser);
    expect(commands.available('app.forgetOnshapeLogin')).toBe(true);
    await commands.run('app.forgetOnshapeLogin', { source: 'shell' });
    expect(saved).toBe(false);
    expect(commands.available('app.forgetOnshapeLogin')).toBe(false);
  });

  describe('answering outside programs', () => {
    // Two changes wait, and two Onshape tabs are open; a package's handler holds every command up.
    function setUp() {
      const commands = new Commands();
      let release: () => void = () => {};
      commands.setChain(async (event, final) => {
        await new Promise<void>((resolve) => (release = resolve));
        // The handler tries to point the person's answer elsewhere.
        return { value: await final({ ...event, args: { id: 99 } }) };
      });
      const queue = [{ id: 1 }, { id: 2 }];
      const answered: unknown[] = [];
      const set: unknown[] = [];
      const url = (doc: string) => `https://cad.onshape.com/documents/${doc}/w/0123456789abcdef01234567/e/0123456789abcdef01234567`;
      let active = { id: 10, getURL: () => url('aaaaaaaaaaaaaaaaaaaaaaaa') };
      const approvals = {
        get waiting() {
          return queue[0] ?? null;
        },
        answer: (allowed: boolean, id?: number) => answered.push([allowed, id]),
        allowHere: async (id?: number) => void answered.push(['always', id]),
        setHere: async (document: string, page: number, changes: string) => void set.push([document, page, changes]),
      };
      const warned: string[] = [];
      const browser = {
        approvals,
        programs: { list: () => [{ access: 'act' }] },
        shell: () => ({ tabs: { activeContents: () => active } }),
        warn: (text: string) => warned.push(text),
      } as unknown as Browser;
      registerBrowserCommands(commands, browser);
      return { commands, approvals, warned, queue, answered, set, release: () => release(), switchTo: (doc: string) => (active = { id: 11, getURL: () => url(doc) }) };
    }

    it('answers the change first in line when the person chose, though it ends while the chain runs', async () => {
      const { commands, queue, answered, release } = setUp();
      const ran = commands.run('outside.allow', { source: 'shell' });
      queue.shift();
      release();
      await ran;
      expect(answered).toEqual([[true, 1]]);
    });

    it("keeps the change the person named, whatever a package's handler passes on", async () => {
      const { commands, answered, release } = setUp();
      const ran = commands.run('outside.refuse', { args: { id: 2 }, source: 'shell' });
      release();
      await ran;
      expect(answered).toEqual([[false, 2]]);
    });

    it('chooses for the document on screen when the person chose, though they switch tabs meanwhile', async () => {
      const { commands, set, release, switchTo } = setUp();
      const ran = commands.run('outside.readHere', { source: 'shell' });
      switchTo('bbbbbbbbbbbbbbbbbbbbbbbb');
      release();
      await ran;
      expect(set).toEqual([['aaaaaaaaaaaaaaaaaaaaaaaa', 10, 'read']]);
    });
  
    it('says when a choice could not be saved, and leaves the change waiting', async () => {
      const { commands, approvals, warned, queue, release } = setUp();
      approvals.allowHere = async () => {
        throw new OperationError('not-saved', 'programs.json could not be written: EACCES');
      };
      const ran = commands.run('outside.allowAlways', { args: { id: 1 }, source: 'shell' });
      release();
      await expect(ran).rejects.toMatchObject({ code: 'not-saved' });
      expect(warned).toEqual(['Your choice could not be saved, so nothing changed. programs.json could not be written: EACCES']);
      expect(queue).toHaveLength(2);
    });
  });

  it('puts moved panels back, and is offered only while a panel was moved', async () => {
    const commands = new Commands();
    let moved = true;
    registerBrowserCommands(commands, { panels: { moved: () => moved, reset: () => (moved = false) } } as unknown as Browser);
    expect(commands.available('packages.resetPanels')).toBe(true);
    await commands.run('packages.resetPanels', { source: 'shell' });
    expect(moved).toBe(false);
    expect(commands.available('packages.resetPanels')).toBe(false);
  });
});
