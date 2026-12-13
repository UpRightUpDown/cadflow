import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inTurn, onshapeCookies, readSession, renewOnce, writeSession } from './onshape-session.ts';

const base = { path: '/', secure: true, httpOnly: true };
// Stands in for a sign-in or renewal that takes its time.
// oxlint-disable-next-line cadflow/no-wait-in-tests -- a fake taking its time, not the test waiting.
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe('onshapeCookies', () => {
  it('keeps only Onshape’s own unpartitioned cookies, and a session cookie with no end', () => {
    const kept = onshapeCookies([
      { ...base, name: 'on', value: 'a', domain: 'cad.onshape.com', expires: -1, session: true },
      { ...base, name: 'pref', value: 'b', domain: '.onshape.com', expires: 2_000_000_000, sameSite: 'Lax' },
      { ...base, name: 'x', value: 'c', domain: 'notonshape.com', expires: 2_000_000_000 },
      { ...base, name: 'y', value: 'd', domain: 'cad.onshape.com', partitionKey: { topLevelSite: 'https://example.com' } },
    ]);
    expect(kept).toEqual([
      { ...base, name: 'on', value: 'a', domain: 'cad.onshape.com' },
      { ...base, name: 'pref', value: 'b', domain: '.onshape.com', expires: 2_000_000_000, sameSite: 'Lax' },
    ]);
  });
});

describe('the kept session', () => {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-session-test-'));
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('reads back what was kept', () => {
    expect(readSession(folder)).toEqual([]);
    const cookies = [{ ...base, name: 'on', value: 'v', domain: 'cad.onshape.com' }];
    writeSession(cookies, folder);
    expect(readSession(folder)).toEqual(cookies);
  });

  // Windows keeps no such mode; its home folder is already its owner's alone.
  it.skipIf(process.platform === 'win32')('keeps it in a file only its owner can read', () => {
    writeSession([], folder);
    expect(statSync(join(folder, 'cookies.json')).mode & 0o077).toBe(0);
  });

  it('names the file to delete when it cannot be read', () => {
    writeSession([], folder);
    writeFileSync(join(folder, 'cookies.json'), 'not json');
    expect(() => readSession(folder)).toThrow(/cookies\.json cannot be read\. Delete it/);
  });
});

describe('signing the kept profile in', () => {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-session-test-'));
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('lets one run at a time sign in, and the next goes once it is done, even after a failure', async () => {
    const seen: string[] = [];
    const first = inTurn(folder, async () => {
      seen.push('first starts');
      await sleep(1_500);
      seen.push('first ends');
      throw new Error('Onshape refused');
    });
    await vi.waitFor(() => expect(seen).toEqual(['first starts']));
    const second = inTurn(folder, async () => void seen.push('second starts'));
    await expect(first).rejects.toThrow('Onshape refused');
    await second;
    expect(seen).toEqual(['first starts', 'first ends', 'second starts']);
  });

  it('renews an ended session once: a run that found it ended joins a renewal that finished since', async () => {
    writeSession([{ ...base, name: 'on', value: 'ended', domain: 'cad.onshape.com' }], folder);
    const ended = readFileSync(join(folder, 'cookies.json'), 'utf8');
    let renewals = 0;
    const renew = async () => {
      renewals += 1;
      await sleep(200);
      writeSession([{ ...base, name: 'on', value: `renewed ${renewals}`, domain: 'cad.onshape.com' }], folder);
    };
    // Both runs found the session ended; the first renews it before the second asks for its turn.
    await renewOnce(folder, ended, renew);
    await renewOnce(folder, ended, renew);
    expect(renewals).toBe(1);
    // A run that finds the renewed session ended too renews it again.
    await renewOnce(folder, readFileSync(join(folder, 'cookies.json'), 'utf8'), renew);
    expect(renewals).toBe(2);
  });
});
