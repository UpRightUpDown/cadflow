import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

  it('changes no secret while the file cannot be opened, and keeps every one once it can', () => {
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-secrets-'));
    const path = join(profile, 'secrets.json');
    // A folder in its place fails to open, as a file locked or refused by the system does.
    mkdirSync(path);
    const warnings: string[] = [];
    const store = secretStore(profile, (message) => warnings.push(message));
    expect(warnings).toEqual([expect.stringContaining('changes none of them until it can')]);
    expect(() => store.write('acme.key', 'sk-1', 'acme')).toThrow(/could not be opened/);
    // A clear is not skipped as having nothing to clear: it is refused too, as a removal's is.
    expect(store.has('acme.old')).toBe(true);
    expect(() => store.forget('acme')).toThrow(/could not be opened/);
    rmSync(path, { recursive: true });
    secretStore(profile, () => {}).write('acme.old', 'sk-old', 'acme');
    expect(store.read('acme.old')).toBe('sk-old');
    store.write('acme.key', 'sk-1', 'acme');
    expect(secretStore(profile, () => {}).ownedBy('acme')).toEqual(['acme.old', 'acme.key']);
    store.write('acme.notes.key', 'sk-n', 'acme.notes');
    expect(store.forget('acme')).toEqual(['acme.old', 'acme.key']);
    expect(secretStore(profile, () => {}).ownedBy('acme.notes')).toEqual(['acme.notes.key']);
  });

  // A profile folder that cannot be read hides whether the file is there; root reads it anyway.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('takes a profile folder it cannot read as one whose secrets cannot be opened, not as one with none', () => {
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-secrets-'));
    secretStore(profile, () => {}).write('acme.old', 'sk-old', 'acme');
    chmodSync(profile, 0o000);
    const store = secretStore(profile, () => {});
    try {
      expect(() => store.write('acme.key', 'sk-1', 'acme')).toThrow(/could not be opened/);
    } finally {
      chmodSync(profile, 0o700);
    }
    store.write('acme.key', 'sk-1', 'acme');
    expect(secretStore(profile, () => {}).ownedBy('acme')).toEqual(['acme.old', 'acme.key']);
  });

  it('says so in the log when the saved secrets cannot be read, and starts with none', () => {
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-secrets-'));
    writeFileSync(join(profile, 'secrets.json'), '{ not json');
    const warnings: string[] = [];
    const store = secretStore(profile, (message) => warnings.push(message));
    expect(store.has('acme.key')).toBe(false);
    expect(warnings).toEqual([expect.stringContaining('could not be read')]);
  });
});
