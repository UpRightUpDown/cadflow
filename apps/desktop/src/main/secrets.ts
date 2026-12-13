import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import { z } from 'zod';
import { writeWhole } from '@cadflow/runtime/jsonc-file';
import type { SecretStore } from '@cadflow/runtime/settings';

// Where Linux has no secret store, safeStorage falls back to a fixed key, which hides nothing.
export const encrypts = () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');

// Each secret, sealed, with the package it was given to, or null for cadflow's own.
const file = z.record(z.string(), z.object({ owner: z.string().nullable(), sealed: z.string() }));

/**
 * Keeps secret settings in the profile, each encrypted with the system's key store. In the
 * profile, not the user folder, because only this computer's key store can open them.
 */
export function secretStore(profile: string, warn: (message: string) => void): SecretStore {
  const path = join(profile, 'secrets.json');
  let kept: z.infer<typeof file> = {};
  // A file that cannot be opened, unlike one that cannot be read, may open later with every secret
  // in it: until it does, nothing is written over it.
  let unopened: unknown = null;
  const open = () => {
    let text: string;
    try {
      text = readFileSync(path, 'utf8');
      unopened = null;
    } catch (error) {
      // Only a file that is not there holds no secrets; a folder that cannot be read may.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        unopened = error;
        return;
      }
      text = '{}';
      unopened = null;
    }
    try {
      kept = file.parse(JSON.parse(text));
    } catch (error) {
      warn(`The saved secrets could not be read, so each one needs setting again: ${String(error)}`);
    }
  };
  open();
  // Each use tries again, so a file held for a moment at startup hides nothing for long.
  const reopen = () => {
    if (unopened) open();
  };
  if (unopened) warn(`The saved secrets could not be opened, so cadflow changes none of them until it can: ${String(unopened)}`);
  const writable = () => {
    reopen();
    if (unopened) throw new Error(`The saved secrets could not be opened, so cadflow changes none of them until it can: ${String(unopened)}`);
  };
  return {
    // While the file cannot be opened, any id may be kept, so a clear goes on to write and is refused.
    has: (id) => {
      reopen();
      return unopened !== null || Object.hasOwn(kept, id);
    },
    ownedBy: (owner) => {
      reopen();
      return Object.entries(kept).flatMap(([id, entry]) => (entry.owner === owner ? [id] : []));
    },
    read: (id) => {
      reopen();
      const sealed = Object.hasOwn(kept, id) ? kept[id]?.sealed : undefined;
      if (sealed === undefined || !encrypts()) return null;
      try {
        return safeStorage.decryptString(Buffer.from(sealed, 'base64'));
      } catch (error) {
        warn(`The secret ${id} could not be read: ${String(error)}`);
        return null;
      }
    },
    // The whole file is written anew, so no copy of a cleared secret stays in it.
    write: (id, value, owner) => {
      writable();
      const next = { ...kept };
      if (value === null) delete next[id];
      else if (encrypts()) next[id] = { owner, sealed: safeStorage.encryptString(value).toString('base64') };
      else throw new Error('This system has no key store to encrypt it with.');
      writeWhole(path, JSON.stringify(next));
      kept = next;
    },
    // Refused while the file cannot be opened: what it holds for the package cannot be known.
    forget: (owner) => {
      writable();
      const ids = Object.keys(kept).filter((id) => kept[id]?.owner === owner);
      if (ids.length === 0) return [];
      const next = { ...kept };
      for (const id of ids) delete next[id];
      writeWhole(path, JSON.stringify(next));
      kept = next;
      return ids;
    },
    // Still sealed: the value is never opened to give it its new id.
    move: (from, to) => {
      writable();
      const entry = Object.hasOwn(kept, from) ? kept[from] : undefined;
      if (!entry) return;
      const next = { ...kept, [to]: entry };
      delete next[from];
      writeWhole(path, JSON.stringify(next));
      kept = next;
    },
  };
}
