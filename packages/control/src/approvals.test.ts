import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Approvals } from './approvals.ts';
import { Programs } from './programs.ts';

const doc = '0123456789abcdef01234567';

async function setUp(...levels: ('read' | 'act' | 'full')[]) {
  const programs = new Programs(mkdtempSync(join(tmpdir(), 'cadflow-approvals-')));
  const ids: string[] = [];
  for (const [index, access] of levels.entries()) {
    const answer = programs.ask({ name: `Program ${index + 1}`, access });
    ids.push(programs.approve().id);
    await answer;
  }
  let changes = 0;
  const approvals = new Approvals({ programs, documentName: async () => 'Robot Arm', onChange: () => changes++ });
  const ask = (programIds = ids, document: string | null = doc, ended?: AbortSignal) =>
    approvals.ask({ page: 1, document, programs: programIds, what: ['Undo'] }, ended);
  return { programs, approvals, ids, ask, changes: () => changes };
}

describe('Approvals', () => {
  it('holds a change for the person, shows it, and makes it once they allow it', async () => {
    const { approvals, ask, changes } = await setUp('act');
    const answer = ask();
    expect(approvals.waiting).toEqual({
      id: expect.any(Number),
      programs: ['Program 1'],
      document: { id: doc, name: 'this document' },
      what: ['Undo'],
      more: 0,
    });
    // The tab names the document a moment later.
    await vi.waitFor(() => expect(approvals.waiting?.document?.name).toBe('Robot Arm'));
    expect(changes()).toBe(2);
    approvals.answer(true);
    expect(await answer).toEqual({ allowed: true });
    expect(approvals.waiting).toBeNull();
  });

  it('answers in the order asked, and refuses with a reason the program can pass on', async () => {
    const { approvals, ask } = await setUp('act');
    const first = ask();
    const second = ask();
    expect(approvals.waiting?.more).toBe(1);
    approvals.answer(false);
    approvals.answer(true);
    expect(await first).toEqual({ allowed: false, reason: 'You refused this change.' });
    expect(await second).toEqual({ allowed: true });
  });

  it('saves no Allow for a change that ended while its document was named', async () => {
    const programs = new Programs(mkdtempSync(join(tmpdir(), 'cadflow-approvals-')));
    const asked = programs.ask({ name: 'Program 1', access: 'act' });
    const id = programs.approve().id;
    await asked;
    let name: (value: string) => void = () => {};
    const approvals = new Approvals({ programs, documentName: () => new Promise((resolve) => (name = resolve)), onChange: () => {} });
    const answer = approvals.ask({ page: 1, document: doc, programs: [id], what: ['Undo'] });
    const always = approvals.allowHere(approvals.waiting!.id);
    // Meanwhile the person makes this document read only, which refuses the change.
    programs.setChanges(id, 'read', { id: doc, name: 'Robot Arm' });
    name('Robot Arm');
    await always;
    expect(await answer).toMatchObject({ allowed: false });
    expect(programs.changesFor(id, doc)).toBe('read');
  });

  it('keeps a choice the person makes while a document is named, over their earlier Always allow', async () => {
    const programs = new Programs(mkdtempSync(join(tmpdir(), 'cadflow-approvals-')));
    const asked = programs.ask({ name: 'Program 1', access: 'act' });
    const id = programs.approve().id;
    await asked;
    let name: (value: string) => void = () => {};
    const approvals = new Approvals({ programs, documentName: () => new Promise((resolve) => (name = resolve)), onChange: () => {} });
    void approvals.ask({ page: 1, document: doc, programs: [id], what: ['Undo'] });
    const always = approvals.allowHere(approvals.waiting!.id);
    // Ask first leaves the change waiting, but it is the person's later word.
    programs.setChanges(id, 'ask', { id: doc, name: 'Robot Arm' });
    name('Robot Arm');
    await always;
    expect(programs.changesFor(id, doc)).toBe('ask');
    expect(approvals.waiting).not.toBeNull();
  });

  it('keeps a choice the person makes while a document is named, over the choice for this document they made before it', async () => {
    const programs = new Programs(mkdtempSync(join(tmpdir(), 'cadflow-approvals-')));
    const asked = programs.ask({ name: 'Program 1', access: 'act' });
    const id = programs.approve().id;
    await asked;
    let name: (value: string) => void = () => {};
    const approvals = new Approvals({ programs, documentName: () => new Promise((resolve) => (name = resolve)), onChange: () => {} });
    const allowing = approvals.setHere(doc, 1, 'allow');
    programs.setChanges(id, 'read', { id: doc, name: 'Robot Arm' });
    name('Robot Arm');
    await allowing;
    expect(programs.changesFor(id, doc)).toBe('read');
  });

  it('keeps the person choosing Ask first again for a document while it is named, though nothing they chose looks different', async () => {
    const programs = new Programs(mkdtempSync(join(tmpdir(), 'cadflow-approvals-')));
    const asked = programs.ask({ name: 'Program 1', access: 'act' });
    const id = programs.approve().id;
    await asked;
    programs.setChanges(id, 'ask', { id: doc, name: 'Robot Arm' });
    let name: (value: string) => void = () => {};
    const approvals = new Approvals({ programs, documentName: () => new Promise((resolve) => (name = resolve)), onChange: () => {} });
    void approvals.ask({ page: 1, document: doc, programs: [id], what: ['Undo'] });
    const always = approvals.allowHere(approvals.waiting!.id);
    programs.setChangesIn({ id: doc, name: 'Robot Arm' }, 'ask');
    name('Robot Arm');
    await always;
    expect(programs.changesFor(id, doc)).toBe('ask');
    expect(approvals.waiting).not.toBeNull();
  });

  it('saves Always allow though a program acted while the document was named, since acting is no choice of the person', async () => {
    const programs = new Programs(mkdtempSync(join(tmpdir(), 'cadflow-approvals-')));
    const asked = programs.ask({ name: 'Program 1', access: 'act' });
    const id = programs.approve().id;
    await asked;
    let name: (value: string) => void = () => {};
    const approvals = new Approvals({ programs, documentName: () => new Promise((resolve) => (name = resolve)), onChange: () => {} });
    const answer = approvals.ask({ page: 1, document: doc, programs: [id], what: ['Undo'] });
    const always = approvals.allowHere(approvals.waiting!.id);
    programs.acted(id);
    name('Robot Arm');
    await always;
    expect(programs.changesFor(id, doc)).toBe('allow');
    expect(await answer).toMatchObject({ allowed: true });
  });

  // The bar shows even with the shell's rows hidden, where a notice does not.
  it('says on the change itself when Always allow could not be saved, and leaves it waiting', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cadflow-approvals-'));
    const programs = new Programs(dir);
    const asked = programs.ask({ name: 'Program 1', access: 'act' });
    const id = programs.approve().id;
    await asked;
    const approvals = new Approvals({ programs, documentName: async () => 'Robot Arm', onChange: () => {} });
    void approvals.ask({ page: 1, document: doc, programs: [id], what: ['Undo'] });
    // A folder where cadflow writes the new file before renaming it keeps the file from being written.
    mkdirSync(join(dir, `.programs.json.${process.pid}.partial`));
    await expect(approvals.allowHere(approvals.waiting!.id)).rejects.toMatchObject({ code: 'not-saved' });
    expect(approvals.waiting).toMatchObject({ unsaved: expect.stringContaining('could not be saved') });
  });

  // The main process names the document only while its tab still shows it, so a name never goes with another's id.
  it('asks for the name of the very document it saves a choice for', async () => {
    const programs = new Programs(mkdtempSync(join(tmpdir(), 'cadflow-approvals-')));
    const asked = programs.ask({ name: 'Program 1', access: 'act' });
    const id = programs.approve().id;
    await asked;
    const named: unknown[] = [];
    const approvals = new Approvals({ programs, documentName: async (page, document) => (named.push([page, document]), 'Robot Arm'), onChange: () => {} });
    await approvals.setHere(doc, 3, 'ask');
    void approvals.ask({ page: 4, document: doc, programs: [id], what: ['Undo'] });
    expect(named).toEqual([
      [3, doc],
      [4, doc],
    ]);
  });

  it('lets go of a closing tab once its change is answered', async () => {
    const { approvals, ask } = await setUp('act');
    const ended = new AbortController();
    const remove = vi.spyOn(ended.signal, 'removeEventListener');
    const answer = ask(undefined, doc, ended.signal);
    approvals.answer(true);
    await answer;
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('answers only the change the person saw, never the one after it', async () => {
    const { approvals, ask } = await setUp('act');
    const ended = new AbortController();
    const first = ask(undefined, doc, ended.signal);
    const second = ask();
    const seen = approvals.waiting!.id;
    // The change the person was looking at ends just before their Allow arrives.
    ended.abort();
    approvals.answer(true, seen);
    await approvals.allowHere(seen);
    expect(await first).toMatchObject({ allowed: false });
    expect(approvals.waiting?.more).toBe(0);
    approvals.answer(false, approvals.waiting!.id);
    expect(await second).toEqual({ allowed: false, reason: 'You refused this change.' });
  });

  it('names the document as its tab says it, without asking the tab again', async () => {
    const { programs, approvals, ids } = await setUp('act');
    const answer = approvals.ask({ page: 1, document: doc, name: 'Gearbox', programs: ids, what: ['Undo'] });
    expect(approvals.waiting?.document).toEqual({ id: doc, name: 'Gearbox' });
    await approvals.allowHere(approvals.waiting!.id);
    expect(await answer).toEqual({ allowed: true });
    expect(programs.list()[0]?.documents).toEqual([{ id: doc, name: 'Gearbox', changes: 'allow' }]);
  });

  it('refuses at once for a program that only reads, and allows at once where every program may change', async () => {
    const { programs, approvals, ids, ask } = await setUp('act', 'read', 'full');
    expect(await ask([ids[1]!])).toMatchObject({ allowed: false, reason: expect.stringContaining('Program 2 may only read this document') });
    expect(await ask([ids[2]!])).toEqual({ allowed: true });
    programs.setChanges(ids[0]!, 'allow', { id: doc, name: 'Robot Arm' });
    expect(await ask([ids[0]!, ids[2]!])).toEqual({ allowed: true });
    // Another document keeps the program's own choice.
    void ask([ids[0]!], 'fedcba9876543210fedcba98');
    expect(approvals.waiting).not.toBeNull();
  });

  it('refuses what waits when the person sets the program to read, unpairs it, or the tab goes', async () => {
    const { programs, approvals, ids, ask } = await setUp('act');
    const first = ask();
    programs.setChanges(ids[0]!, 'read', { id: doc, name: 'Robot Arm' });
    expect(await first).toMatchObject({ allowed: false });
    programs.setChanges(ids[0]!, null, { id: doc, name: 'Robot Arm' });
    const ended = new AbortController();
    const second = ask(ids, doc, ended.signal);
    ended.abort();
    expect(await second).toMatchObject({ allowed: false, reason: expect.stringContaining('tab closed') });
    const third = ask();
    programs.revoke(ids[0]!);
    expect(await third).toMatchObject({ allowed: false, reason: expect.stringContaining('no longer paired') });
    expect(approvals.waiting).toBeNull();
  });

  it('lets the program change the document from now on when the person always allows it there', async () => {
    const { programs, approvals, ids, ask } = await setUp('act');
    const answer = ask();
    await approvals.allowHere();
    expect(await answer).toEqual({ allowed: true });
    expect(programs.changesFor(ids[0]!, doc)).toBe('allow');
    expect(programs.changesFor(ids[0]!, 'fedcba9876543210fedcba98')).toBe('ask');
  });

  it('refuses for the person when they do not answer in time', async () => {
    vi.useFakeTimers();
    try {
      const { ask } = await setUp('act');
      const answer = ask();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(await answer).toMatchObject({ allowed: false, reason: expect.stringContaining('did not answer within 5 minutes') });
    } finally {
      vi.useRealTimers();
    }
  });
});
