// For tests: a key store that keeps secrets in memory, or refuses each write, as a system with no
// key store does.
import type { SecretStore } from './settings.ts';

export function memorySecrets(works = true): SecretStore & { kept: Map<string, { value: string; owner: string | null }> } {
  const kept = new Map<string, { value: string; owner: string | null }>();
  return {
    kept,
    read: (id) => kept.get(id)?.value ?? null,
    has: (id) => kept.has(id),
    ownedBy: (pkg) => [...kept].filter(([, entry]) => entry.owner === pkg).map(([id]) => id),
    write(id, value, owner) {
      if (!works) throw new Error('This system has no key store.');
      if (value === null) kept.delete(id);
      else kept.set(id, { value, owner });
    },
    forget(owner) {
      const ids = [...kept].filter(([, entry]) => entry.owner === owner).map(([id]) => id);
      if (ids.length > 0 && !works) throw new Error('This system has no key store.');
      for (const id of ids) kept.delete(id);
      return ids;
    },
    move(from, to) {
      if (!works) throw new Error('This system has no key store.');
      const entry = kept.get(from);
      if (!entry) return;
      kept.delete(from);
      kept.set(to, entry);
    },
  };
}
