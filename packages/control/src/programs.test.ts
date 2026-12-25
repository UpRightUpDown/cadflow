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

  it('shows the person a program that asks to pair for one connection, and keeps that with it', async () => {
    const programs = new Programs(folder());
    const answer = programs.ask({ name: 'Inspection station', access: 'act', lasts: 'connection' });
    expect(programs.waiting).toEqual({ name: 'Inspection station', access: 'act', lasts: 'connection' });
    programs.approve();
    await answer;
    expect(programs.list()[0]?.lasts).toBe('connection');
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
    expect(await programs.ask({ name: 'Two', access: 'read' })).toMatchObject({
      approved: false,
      reason: expect.stringMatching(/already waiting/),
      again: true,
    });
    programs.decline();
    expect(await first).toEqual({ approved: false, reason: 'The person turned it away.' });
    expect(programs.waiting).toBeNull();
    // A program turned away cannot ask again at once, so it cannot keep the request on screen.
    expect(await programs.ask({ name: 'One', access: 'read' })).toMatchObject({ approved: false, reason: expect.stringMatching(/again/), again: true });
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
    writeFileSync(
      join(userFolder, 'programs.json'),
      JSON.stringify({ programs: [{ id: 'a', name: 'A', access: 'full', digest: 'abc', paired: '2026-12-12T10:00:00Z', lastActed: null }] }),
    );
    const programs = new Programs(userFolder);
    expect(programs.list()).toEqual([]);
    expect(programs.find('anything')).toBeNull();
    expect(programs.problems).toEqual([
      { file: 'programs.json', line: 1, message: expect.stringMatching(/^digest: .*This program is not paired until you fix it\.$/) },
    ]);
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
    // A folder where cadflow writes the new file before renaming it keeps the file from being written.
    mkdirSync(join(dir, `.programs.json.${process.pid}.partial`));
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
    writeFileSync(
      join(dir, 'programs.json'),
      JSON.stringify({ programs: [{ id: 'p1', name: 'Old', access: 'act', digest, paired: '2026-12-01T00:00:00Z', lastActed: null }] }),
    );
    expect(new Programs(dir).changesFor('p1', doc)).toBe('ask');
  });
});

describe('a programs.json with a mistake', () => {
  const path = (dir: string) => join(dir, 'programs.json');

  async function paired(names: string[]) {
    const dir = folder();
    const programs = new Programs(dir);
    const tokens: string[] = [];
    for (const name of names) tokens.push((await pair(programs, name, 'act')).token);
    return { dir, programs, tokens, text: readFileSync(path(dir), 'utf8') };
  }

  it('pairs no one while its JSON is broken, says on which line, and pairs them again once it is fixed', async () => {
    const { dir, tokens, text } = await paired(['Agent']);
    // The comma after "name" goes missing.
    const broken = text.replace('"Agent",', '"Agent"');
    writeFileSync(path(dir), broken);
    const programs = new Programs(dir);
    expect(programs.find(tokens[0]!)).toBeNull();
    expect(programs.list()).toEqual([]);
    const line = broken.split('\n').findIndex((l) => l.includes('"access"')) + 1;
    expect(programs.problems).toEqual([{ file: 'programs.json', line, message: 'On this line a comma is missing. No program is paired until you fix it.' }]);
    let told = 0;
    programs.subscribe(() => told++);
    writeFileSync(path(dir), text);
    programs.load();
    expect(programs.find(tokens[0]!)).toMatchObject({ access: 'act' });
    expect(programs.problems).toEqual([]);
    expect(told).toBe(1);
    // Read again only when the file changed.
    programs.load();
    expect(told).toBe(1);
  });

  it('never writes over the file while it has a mistake, and pairs once it is fixed', async () => {
    const { dir, text } = await paired(['Agent']);
    const broken = text.replace('"Agent",', '"Agent"');
    writeFileSync(path(dir), broken);
    const programs = new Programs(dir);
    const answer = programs.ask({ name: 'Another', access: 'read' });
    expect(() => programs.approve()).toThrow(
      expect.objectContaining({ code: 'not-saved', message: expect.stringMatching(/has a mistake on line \d+\. Fix it first\./) }),
    );
    // It keeps waiting, so the person can pair it once the file is fixed.
    expect(programs.waiting).toEqual({ name: 'Another', access: 'read' });
    expect(readFileSync(path(dir), 'utf8')).toBe(broken);
    writeFileSync(path(dir), text);
    programs.load();
    programs.approve();
    expect(await answer).toMatchObject({ approved: true });
    expect(programs.list().map((p) => p.name)).toEqual(['Agent', 'Another']);
  });

  it('pairs no one from a file of the wrong shape', () => {
    const dir = folder();
    writeFileSync(path(dir), '[]');
    const programs = new Programs(dir);
    expect(programs.problems).toEqual([
      { file: 'programs.json', line: 1, message: 'The file must hold { "programs": [ ... ] }. No program is paired until you fix it.' },
    ]);
    void programs.ask({ name: 'Agent', access: 'read' });
    expect(() => programs.approve()).toThrow(expect.objectContaining({ code: 'not-saved' }));
    expect(readFileSync(path(dir), 'utf8')).toBe('[]');
  });

  it('pairs no one from a file it cannot open, and says why', () => {
    const dir = folder();
    mkdirSync(path(dir));
    expect(new Programs(dir).problems).toEqual([
      { file: 'programs.json', message: expect.stringMatching(/^cadflow cannot open it: .*No program is paired until you fix it\.$/) },
    ]);
  });

  it('leaves out only an entry that cannot be read, and keeps it in the file', async () => {
    const { dir, tokens, text } = await paired(['One', 'Two']);
    const broken = text.replace('"access": "act"', '"access": "admin"');
    writeFileSync(path(dir), broken);
    const programs = new Programs(dir);
    expect(programs.find(tokens[0]!)).toBeNull();
    expect(programs.find(tokens[1]!)).toMatchObject({ access: 'act' });
    const line = broken.split('\n').findIndex((l) => l === '    {') + 1;
    expect(programs.problems).toEqual([
      { file: 'programs.json', line, message: expect.stringMatching(/^access: .*This program is not paired until you fix it\.$/) },
    ]);
    const two = programs.list()[0]!;
    expect(() => programs.setChanges(two.id, 'allow')).toThrow(expect.objectContaining({ code: 'not-saved' }));
    programs.acted(two.id);
    expect(readFileSync(path(dir), 'utf8')).toBe(broken);
  });

  it('does not write over a change made since it read the file', async () => {
    const { dir, programs } = await paired(['Agent']);
    const edited = readFileSync(path(dir), 'utf8').replace('"Agent",', '"Agent"');
    writeFileSync(path(dir), edited);
    void programs.ask({ name: 'Another', access: 'read' });
    expect(() => programs.approve()).toThrow(expect.objectContaining({ code: 'not-saved' }));
    expect(readFileSync(path(dir), 'utf8')).toBe(edited);
    expect(programs.problems).toHaveLength(1);
  });

  it('takes an unpair out of the file once it can be written, though the file did not change', async () => {
    const { dir, programs, tokens } = await paired(['One']);
    const partial = join(dir, `.programs.json.${process.pid}.partial`);
    // A folder where cadflow writes the new file before renaming it keeps the file from being written.
    mkdirSync(partial);
    expect(() => programs.revoke(programs.list()[0]!.id)).toThrow(expect.objectContaining({ code: 'not-saved' }));
    rmSync(partial, { recursive: true });
    programs.load();
    expect(new Programs(dir).find(tokens[0]!)).toBeNull();
  });

  it('keeps a program unpaired that could not be taken out of the file, and takes it out once it can', async () => {
    const { dir, programs, tokens, text } = await paired(['One', 'Two']);
    const [one, two] = programs.list();
    // One's entry breaks, so the file cannot be written.
    writeFileSync(path(dir), text.replace('"access": "act"', '"access": "admin"'));
    programs.load();
    expect(() => programs.revoke(two!.id)).toThrow(expect.objectContaining({ code: 'not-saved' }));
    expect(programs.find(tokens[1]!)).toBeNull();
    // The person fixes the file, which still holds Two, and the unpair is saved at once.
    writeFileSync(path(dir), text);
    programs.load();
    expect(programs.find(tokens[0]!)).toMatchObject({ access: 'act' });
    expect(programs.find(tokens[1]!)).toBeNull();
    const next = new Programs(dir);
    expect(next.find(tokens[1]!)).toBeNull();
    expect(next.list().map((p) => p.id)).toEqual([one!.id]);
  });
});
