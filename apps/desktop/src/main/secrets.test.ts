import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

  it('says so in the log when the saved secrets cannot be read, and starts with none', () => {
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-secrets-'));
    writeFileSync(join(profile, 'secrets.json'), '{ not json');
    const warnings: string[] = [];
    const store = secretStore(profile, (message) => warnings.push(message));
    expect(store.has('acme.key')).toBe(false);
    expect(warnings).toEqual([expect.stringContaining('could not be read')]);
  });
});
