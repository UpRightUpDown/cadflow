import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// A stand-in key store: it reverses the text, so a saved secret never reads as itself.
const keyStore = { on: true };
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => keyStore.on,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (text: string) => Buffer.from([...text].reverse().join('')),
    decryptString: (sealed: Buffer) => [...sealed.toString()].reverse().join(''),
  },
}));
const { secretStore } = await import('./secrets.ts');

describe('secretStore', () => {
  it('keeps each secret encrypted in the profile, reads it back, and clears it from the file', () => {
    keyStore.on = true;
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-secrets-'));
    const store = secretStore(profile, () => {});
    store.write('acme.key', 'sk-12345', 'acme');
    expect(readFileSync(join(profile, 'secrets.json'), 'utf8')).not.toContain('sk-12345');
    const again = secretStore(profile, () => {});
    expect(again.read('acme.key')).toBe('sk-12345');
    expect(again.ownedBy('acme')).toEqual(['acme.key']);
    expect(again.ownedBy('acme.notes')).toEqual([]);
    store.write('acme.key', null, 'acme');
    expect(store.has('acme.key')).toBe(false);
    expect(JSON.parse(readFileSync(join(profile, 'secrets.json'), 'utf8'))).toEqual({});
  });

  it('refuses to save a secret where the system has no key store', () => {
    keyStore.on = false;
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-secrets-'));
    expect(() => secretStore(profile, () => {}).write('acme.key', 'sk-1', 'acme')).toThrow(/no key store/);
    keyStore.on = true;
  });

  it('reads and changes no secret while the file cannot be opened, until cadflow starts again', () => {
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-secrets-'));
    const path = join(profile, 'secrets.json');
    // A folder in its place fails to open, as a file locked or refused by the system does.
    mkdirSync(path);
    const warnings: string[] = [];
    const store = secretStore(profile, (message) => warnings.push(message));
    expect(warnings).toEqual([expect.stringContaining('reads and changes none of them until it starts again')]);
    for (const use of [
      () => store.read('acme.old'),
      () => store.has('acme.old'),
      () => store.ownedBy('acme'),
      () => store.write('acme.key', 'sk-1', 'acme'),
      () => store.forget('acme'),
    ]) {
      expect(use).toThrow(/could not be opened/);
    }
    // The file opening later changes nothing for this run: it is read once, at start.
    rmSync(path, { recursive: true });
    secretStore(profile, () => {}).write('acme.old', 'sk-old', 'acme');
    expect(() => store.read('acme.old')).toThrow(/could not be opened/);
    expect(warnings).toHaveLength(1);
    expect(secretStore(profile, () => {}).read('acme.old')).toBe('sk-old');
  });

  // A profile folder that cannot be read hides whether the file is there; root reads it anyway.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'takes a profile folder it cannot read as one whose secrets cannot be opened, not as one with none',
    () => {
      const profile = mkdtempSync(join(tmpdir(), 'cadflow-secrets-'));
      secretStore(profile, () => {}).write('acme.old', 'sk-old', 'acme');
      chmodSync(profile, 0o000);
      const store = secretStore(profile, () => {});
      try {
        expect(() => store.write('acme.key', 'sk-1', 'acme')).toThrow(/could not be opened/);
      } finally {
        chmodSync(profile, 0o700);
      }
      expect(secretStore(profile, () => {}).ownedBy('acme')).toEqual(['acme.old']);
    },
  );

  it('starts with none when the saved secrets cannot be read, and keeps that file aside before saving one', () => {
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-secrets-'));
    const path = join(profile, 'secrets.json');
    // One that holds JSON of another shape cannot be read either.
    for (const unreadable of ['{ not json', '{"acme.old": "sk-old"}']) {
      writeFileSync(path, unreadable);
      const warnings: string[] = [];
      const store = secretStore(profile, (message) => warnings.push(message));
      expect(store.has('acme.old')).toBe(false);
      expect(warnings).toEqual([expect.stringContaining('could not be read')]);
      // Nothing is changed until a secret is saved.
      store.forget('acme');
      expect(readFileSync(path, 'utf8')).toBe(unreadable);
      store.write('acme.key', 'sk-1', 'acme');
      const aside = readdirSync(profile).filter((name) => name !== 'secrets.json');
      expect(aside).toHaveLength(1);
      expect(warnings[0]).toContain(join(profile, aside[0]!));
      expect(readFileSync(join(profile, aside[0]!), 'utf8')).toBe(unreadable);
      expect(secretStore(profile, () => {}).read('acme.key')).toBe('sk-1');
      rmSync(join(profile, aside[0]!));
    }
  });
});
