import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Log } from './log.ts';

const logs: Log[] = [];
function open(dir: string, now = new Date('2026-12-06T10:00:00Z')): Log {
  const log = Log.open(dir, { keepDays: 14, now: () => now });
  logs.push(log);
  return log;
}
afterEach(async () => {
  await Promise.all(logs.splice(0).map((log) => log.close()));
});

const folder = () => mkdtempSync(join(tmpdir(), 'cadflow-log-'));

describe('Log', () => {
  it('writes each line to the day file and reads it back', async () => {
    const dir = folder();
    const log = open(dir);
    log.write('info', 'cadflow', 'started');
    log.write('warn', 'control', 'refused a connection\nwith two lines');
    await log.close();

    const text = readFileSync(join(dir, 'cadflow-2026-12-06.log'), 'utf8');
    expect(text).toBe(
      '2026-12-06T10:00:00.000Z info cadflow: started\n' +
        '2026-12-06T10:00:00.000Z warn control: refused a connection\n    with two lines\n',
    );
    const { lines, next } = await log.read({ limit: 200, wait: false });
    expect(lines.map((l) => [l.seq, l.level, l.source, l.message])).toEqual([
      [0, 'info', 'cadflow', 'started'],
      [1, 'warn', 'control', 'refused a connection\nwith two lines'],
    ]);
    expect(next).toBe(1);
  });

  it('reads the latest lines, then on from a cursor, filtered by text', async () => {
    const log = open(folder());
    for (let i = 0; i < 5; i++) log.write('info', 'cadflow', `line ${i}${i % 2 ? ' Tab' : ''}`);

    expect((await log.read({ limit: 2, wait: false })).lines.map((l) => l.seq)).toEqual([3, 4]);
    const after = await log.read({ after: 0, limit: 2, wait: false });
    expect(after.lines.map((l) => l.seq)).toEqual([1, 2]);
    expect(after.next).toBe(2);
    expect((await log.read({ after: -1, grep: 'tab', limit: 200, wait: false })).lines.map((l) => l.seq)).toEqual([
      1, 3,
    ]);
  });

  it('waits for the next matching line when asked to', async () => {
    const log = open(folder());
    log.write('info', 'cadflow', 'old');
    const waiting = log.read({ after: 0, grep: 'wanted', limit: 200, wait: true });
    log.write('info', 'cadflow', 'not this one');
    log.write('info', 'cadflow', 'the wanted line');
    const { lines, next } = await waiting;
    expect(lines.map((l) => l.message)).toEqual(['the wanted line']);
    expect(next).toBe(2);
  });

  it('deletes old day files when a new day starts while it runs', async () => {
    const dir = folder();
    let now = new Date('2026-12-06T10:00:00Z');
    const log = Log.open(dir, { keepDays: 14, now: () => now });
    logs.push(log);
    log.write('info', 'cadflow', 'first day');
    now = new Date('2026-12-25T10:00:00Z');
    log.write('info', 'cadflow', 'weeks later');
    await log.close();
    expect(readdirSync(dir)).toEqual(['cadflow-2026-12-25.log']);
  });

  it('deletes day files older than it keeps', () => {
    const dir = folder();
    writeFileSync(join(dir, 'cadflow-2026-11-01.log'), 'old\n');
    writeFileSync(join(dir, 'cadflow-2026-11-30.log'), 'recent\n');
    writeFileSync(join(dir, 'notes.txt'), 'not a log\n');
    open(dir);
    expect(readdirSync(dir).toSorted()).toEqual(['cadflow-2026-11-30.log', 'notes.txt']);
  });
});
