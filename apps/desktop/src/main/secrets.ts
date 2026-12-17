import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeStorage } from 'electron';
import { z } from 'zod';
import { writeWhole } from '@cadflow/runtime/jsonc-file';
import type { SecretStore } from '@cadflow/runtime/settings';

// Where Linux has no secret store, safeStorage falls back to a fixed key, which hides nothing.
const encrypts = () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');

// Each secret, sealed, with the package it was given to, or null for cadflow's own.
const file = z.record(z.string(), z.object({ owner: z.string().nullable(), sealed: z.string() }));

/**
 * Keeps secret settings in the profile, each encrypted with the system's key store. In the
 * profile, not the user folder, because only this computer's key store can open them.
 */
export function secretStore(profile: string, warn: (message: string) => void): SecretStore {
  const path = join(profile, 'secrets.json');
  let kept: z.infer<typeof file> = {};
  // Only a file that is not there holds no secrets. One that cannot be opened, or sits in a folder
  // that cannot be read, may hold every one, so this run neither reads it nor writes over it.
  let unopened: string | null = null;
  let text = '{}';
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    // Packages hear the refusal, so it names only the error's code; the log has the whole error.
    if (code !== 'ENOENT') {
      unopened = `The saved secrets could not be opened (${code ?? 'unknown error'}), so cadflow reads and changes none of them until it starts again.`;
      warn(`${unopened} ${String(error)}`);
    }
  }
  if (!unopened) {
    try {
      kept = file.parse(JSON.parse(text));
    } catch (error) {
      warn(`The saved secrets could not be read, so each one needs setting again: ${String(error)}`);
    }
  }
  const opened = () => {
    if (unopened) throw new Error(unopened);
  };
  return {
    has: (id) => {
      opened();
      return Object.hasOwn(kept, id);
    },
    ownedBy: (owner) => {
      opened();
      return Object.entries(kept).flatMap(([id, entry]) => (entry.owner === owner ? [id] : []));
    },
    read: (id) => {
      opened();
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
      opened();
      const next = { ...kept };
      if (value === null) delete next[id];
      else if (encrypts()) next[id] = { owner, sealed: safeStorage.encryptString(value).toString('base64') };
      else throw new Error('This system has no key store to encrypt it with.');
      writeWhole(path, JSON.stringify(next));
      kept = next;
    },
    forget: (owner) => {
      opened();
      const ids = Object.keys(kept).filter((id) => kept[id]?.owner === owner);
      if (ids.length === 0) return [];
      const next = { ...kept };
      for (const id of ids) delete next[id];
      writeWhole(path, JSON.stringify(next));
      kept = next;
      return ids;
    },
  };
}
