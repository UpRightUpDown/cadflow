import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Programs } from './programs.ts';

const folder = () => mkdtempSync(join(tmpdir(), 'cadflow-programs-'));

function clock(start = Date.parse('2026-12-12T10:00:00Z')) {
  let t = start;
  return { now: () => new Date(t), pass: (ms: number) => (t += ms) };
}

async function pair(programs: Programs, name = 'BOM script', access: 'read' | 'act' | 'full' = 'read') {
  const answer = programs.ask({ name, access });
  const program = programs.approve();
  const given = await answer;
  if (!given.approved) throw new Error('declined');
  return { program, token: given.token };
}

describe('Programs', () => {
  it('pairs a program the person approves and knows it by its token alone', async () => {
    const programs = new Programs(folder());
    const answer = programs.ask({ name: 'BOM script', access: 'act' });
    expect(programs.waiting).toEqual({ name: 'BOM script', access: 'act' });
    programs.approve();
    const given = await answer;
    expect(given).toMatchObject({ approved: true, access: 'act' });
    if (!given.approved) return;
    expect(programs.waiting).toBeNull();
    expect(programs.find(given.token)).toMatchObject({ access: 'act' });
    expect(programs.find(`${given.token}x`)).toBeNull();
    expect(programs.list()).toEqual([expect.objectContaining({ name: 'BOM script', access: 'act', lastActed: null })]);
  });

  it('gives no more access than the program asked for', async () => {
    const programs = new Programs(folder());
    void programs.ask({ name: 'Viewer', access: 'read' });
    expect(() => programs.approve('full')).toThrow(expect.objectContaining({ code: 'too-much' }));
    expect(programs.approve('read').access).toBe('read');
  });

  it('lets the person lower the access', async () => {
    const programs = new Programs(folder());
    const answer = programs.ask({ name: 'Agent', access: 'full' });
    programs.approve('read');
    expect(await answer).toMatchObject({ approved: true, access: 'read' });
  });

  it('keeps pairings across starts without keeping the tokens', async () => {
    const userFolder = folder();
    const { token } = await pair(new Programs(userFolder));
    expect(readFileSync(join(userFolder, 'programs.json'), 'utf8')).not.toContain(token);
    expect(new Programs(userFolder).find(token)).toMatchObject({ access: 'read' });
  });

  it.skipIf(process.platform === 'win32')('makes programs.json readable by its owner only', async () => {
    const userFolder = folder();
    await pair(new Programs(userFolder));
    expect(statSync(join(userFolder, 'programs.json')).mode & 0o777).toBe(0o600);
  });

  it('stops a revoked token at once and forgets it on the next start', async () => {
    const userFolder = folder();
    const programs = new Programs(userFolder);
    const { program, token } = await pair(programs);
    programs.revoke(program.id);
    expect(programs.find(token)).toBeNull();
    expect(programs.list()).toEqual([]);
    expect(new Programs(userFolder).find(token)).toBeNull();
    expect(() => programs.revoke(program.id)).toThrow(expect.objectContaining({ code: 'program-not-found' }));
  });

  it('answers a declined program and keeps one waiting at a time', async () => {
    const time = clock();
    const programs = new Programs(folder(), { now: time.now });
    const first = programs.ask({ name: 'One', access: 'read' });
    expect(await programs.ask({ name: 'Two', access: 'read' })).toMatchObject({ approved: false, reason: expect.stringMatching(/already waiting/) });
    programs.decline();
    expect(await first).toMatchObject({ approved: false });
    expect(programs.waiting).toBeNull();
    // A program turned away cannot ask again at once, so it cannot keep the request on screen.
    expect(await programs.ask({ name: 'One', access: 'read' })).toMatchObject({ approved: false, reason: expect.stringMatching(/again/) });
    time.pass(10_000);
    void programs.ask({ name: 'One', access: 'read' });
    expect(programs.waiting).not.toBeNull();
  });

  it('drops the request when the program goes away', () => {
    const programs = new Programs(folder());
    const gone = new AbortController();
    void programs.ask({ name: 'One', access: 'read' }, gone.signal);
    gone.abort();
    expect(programs.waiting).toBeNull();
    expect(() => programs.approve()).toThrow(expect.objectContaining({ code: 'nothing-waiting' }));
  });

  it('notes when a program last acted, saving it at most once a minute', async () => {
    const time = clock();
    const userFolder = folder();
    const programs = new Programs(userFolder, { now: time.now });
    const { program } = await pair(programs);
    programs.acted(program.id);
    expect(programs.list()[0]?.lastActed).toBe('2026-12-12T10:00:00.000Z');
    time.pass(5_000);
    programs.acted(program.id);
    expect(programs.list()[0]?.lastActed).toBe('2026-12-12T10:00:05.000Z');
    expect(new Programs(userFolder).list()[0]?.lastActed).toBe('2026-12-12T10:00:00.000Z');
    time.pass(60_000);
    programs.acted(program.id);
    expect(new Programs(userFolder).list()[0]?.lastActed).toBe('2026-12-12T10:01:05.000Z');
  });

  it('pairs nothing from a file with a broken digest, and still refuses a wrong token', async () => {
    const userFolder = folder();
    writeFileSync(join(userFolder, 'programs.json'), JSON.stringify({ programs: [{ id: 'a', name: 'A', access: 'full', digest: 'abc', paired: '2026-12-12T10:00:00Z', lastActed: null }] }));
    const programs = new Programs(userFolder);
    expect(programs.list()).toEqual([]);
    expect(programs.find('anything')).toBeNull();
  });

  it('tells its listeners of each change', async () => {
    const programs = new Programs(folder());
    let changes = 0;
    programs.subscribe(() => changes++);
    const { program } = await pair(programs);
    programs.revoke(program.id);
    // Asked, approved, revoked.
    expect(changes).toBe(3);
  });
});

describe('what programs may do to models', () => {
  const doc = '0123456789abcdef01234567';

  it('lets a program at act access ask until the person chooses, for it and for one document, and keeps the choice', async () => {
    const dir = folder();
    const programs = new Programs(dir);
    const { program } = await pair(programs, 'Claude', 'act');
    expect(program).toMatchObject({ changes: 'ask', documents: [] });
    expect(programs.changesFor(program.id, doc)).toBe('ask');
    programs.setChanges(program.id, 'read');
    programs.setChanges(program.id, 'allow', { id: doc, name: 'Robot Arm' });
    expect(programs.changesFor(program.id, doc)).toBe('allow');
    expect(programs.changesFor(program.id, 'fedcba9876543210fedcba98')).toBe('read');
    expect(new Programs(dir).list()).toEqual([expect.objectContaining({ changes: 'read', documents: [{ id: doc, name: 'Robot Arm', changes: 'allow' }] })]);
    programs.setChanges(program.id, null, { id: doc, name: 'Robot Arm' });
    expect(programs.changesFor(program.id, doc)).toBe('read');
    expect(() => programs.setChanges(program.id, null)).toThrow(expect.objectContaining({ code: 'invalid-args' }));
  });

  it('chooses for every program at act access in one document as one choice, saved for all or none', async () => {
    const dir = folder();
    const programs = new Programs(dir);
    const claude = (await pair(programs, 'Claude', 'act')).program;
    const reader = (await pair(programs, 'Reader', 'read')).program;
    const script = (await pair(programs, 'Script', 'act')).program;
    let told = 0;
    programs.subscribe(() => told++);
    programs.setChangesIn({ id: doc, name: 'Robot Arm' }, 'read');
    expect([claude, reader, script].map((p) => programs.changesFor(p.id, doc))).toEqual(['read', 'read', 'read']);
    expect(told).toBe(1);
    programs.setChangesIn({ id: doc, name: 'Robot Arm' }, 'allow', [script.id]);
    expect([claude, script].map((p) => programs.changesFor(p.id, doc))).toEqual(['read', 'allow']);
    // programs.json cannot be written: nothing changes, for any of them.
    rmSync(join(dir, 'programs.json'));
    mkdirSync(join(dir, 'programs.json'));
    expect(() => programs.setChangesIn({ id: doc, name: 'Robot Arm' }, 'allow')).toThrow(expect.objectContaining({ code: 'not-saved' }));
    expect([claude, script].map((p) => programs.changesFor(p.id, doc))).toEqual(['read', 'allow']);
    expect(told).toBe(2);
  });

  it('keeps a program at read access to reading and lets one at full access change, whatever the file says', async () => {
    const programs = new Programs(folder());
    const reader = (await pair(programs, 'Viewer', 'read')).program;
    const owner = (await pair(programs, 'Admin', 'full')).program;
    expect([programs.changesFor(reader.id, doc), programs.changesFor(owner.id, doc), programs.changesFor('nobody', doc)]).toEqual(['read', 'allow', null]);
    expect(() => programs.setChanges(reader.id, 'allow')).toThrow(expect.objectContaining({ code: 'not-act' }));
    expect(programs.list().map((p) => p.changes)).toEqual(['read', 'allow']);
  });

  it('asks for a program paired before there was a choice', () => {
    const dir = folder();
    const digest = 'a'.repeat(64);
    writeFileSync(join(dir, 'programs.json'), JSON.stringify({ programs: [{ id: 'p1', name: 'Old', access: 'act', digest, paired: '2026-12-01T00:00:00Z', lastActed: null }] }));
    expect(new Programs(dir).changesFor('p1', doc)).toBe('ask');
  });
});
