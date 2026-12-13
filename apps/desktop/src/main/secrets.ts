import { existsSync, readFileSync } from 'node:fs';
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
  try {
    if (existsSync(path)) kept = file.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    warn(`The saved secrets could not be read, so each one needs setting again: ${String(error)}`);
  }
  return {
    has: (id) => Object.hasOwn(kept, id),
    ownedBy: (owner) => Object.entries(kept).flatMap(([id, entry]) => (entry.owner === owner ? [id] : [])),
    read: (id) => {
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
      const next = { ...kept };
      if (value === null) delete next[id];
      else if (encrypts()) next[id] = { owner, sealed: safeStorage.encryptString(value).toString('base64') };
      else throw new Error('This system has no key store to encrypt it with.');
      writeWhole(path, JSON.stringify(next));
      kept = next;
    },
    // Still sealed: the value is never opened to give it its new id.
    move: (from, to) => {
      const entry = Object.hasOwn(kept, from) ? kept[from] : undefined;
      if (!entry) return;
      const next = { ...kept, [to]: entry };
      delete next[from];
      writeWhole(path, JSON.stringify(next));
      kept = next;
    },
  };
}
