import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));
const { loginStore } = await import('./sign-in.ts');

function profileWithLogin(): string {
  const profile = mkdtempSync(join(tmpdir(), 'cadflow-sign-in-'));
  writeFileSync(join(profile, 'onshape-sign-in.json'), JSON.stringify({ login: 'c2VhbGVk', paused: false }));
  return profile;
}

describe('loginStore', () => {
  it('forgets the login by writing the file again without it', () => {
    const profile = profileWithLogin();
    const store = loginStore(profile, () => {});
    store.forget();
    expect(store.saved()).toBe(false);
    expect(JSON.parse(readFileSync(join(profile, 'onshape-sign-in.json'), 'utf8'))).toEqual({ paused: true });
  });

  it('says so when the login could not be deleted, and keeps offering to forget it', () => {
    const profile = profileWithLogin();
    // A folder where the new file is written first makes the write fail.
    mkdirSync(join(profile, `.onshape-sign-in.json.${process.pid}.partial`));
    const store = loginStore(profile, () => {});
    expect(() => store.forget()).toThrow(/could not be deleted/);
    expect(store.saved()).toBe(true);
    // Nothing signs in on its own for the rest of this run.
    expect(store.paused()).toBe(true);
  });
});
