import { isAbsolute } from 'node:path';
import { getNodeValue } from 'jsonc-parser';
import type { Problem } from '@cadflow/contracts/operations';
import { reservedIds } from '@cadflow/contracts/package';
import type { SettingInfo, SettingValue } from '@cadflow/contracts/shell';
import { JsoncFile } from './jsonc-file.ts';
import { formatKeys, parseKeys } from './keys.ts';
import { sameValue } from './setting-value.ts';
import { OperationError } from './operations.ts';

interface Common {
  id: string;
  title: string;
  description: string;
  group: string;
  /** The package it belongs to; none for cadflow's own. */
  package?: string;
  /** Its id in an earlier version of its package, whose value it takes once. */
  was?: string;
  /** A heading inside its group. */
  section?: string;
  /** Shown on the Settings screen only while another setting has this value, or holds it. */
  when?: { setting: string; is: boolean | string | number };
}

type Option = { value: string; label: string };

/** A setting someone can change: cadflow's own, and the types a package's manifest declares. */
export type SettingDefinition =
  | (Common & { type: 'boolean'; default: boolean })
  | (Common & { type: 'choice'; options: Option[]; default: string })
  | (Common & { type: 'choices'; options: Option[]; default: string[] })
  | (Common & { type: 'text'; default: string; check?: (value: string) => boolean })
  | (Common & { type: 'number'; default: number; min?: number; max?: number; step?: number; unit?: string })
  /** Keys as the Keys screen writes them, or empty for none. */
  | (Common & { type: 'key'; default: string })
  | (Common & { type: 'colour'; default: string })
  | (Common & { type: 'list'; default: string[] })
  /** A folder the person chooses, as its full path, or empty while none is chosen. */
  | (Common & { type: 'folder'; default: ''; write: boolean; check?: (value: string) => boolean })
  /** A secret, such as an API key: kept in the system's key store, never in settings.json, and read only with `secret`. */
  | (Common & { type: 'secret'; default?: '' });

/** Where secret settings are kept, sealed with the system's key store, apart from settings.json. */
export interface SecretStore {
  read(id: string): string | null;
  has(id: string): boolean;
  /** The ids of the secrets kept for this package, or for cadflow itself with null. */
  ownedBy(owner: string | null): string[];
  /**
   * Keeps a value for the package it was given to, or for cadflow itself with null, or removes it
   * with a null value. Throws, keeping nothing, when it cannot.
   */
  write(id: string, value: string | null, owner: string | null): void;
  /** Gives a kept value a new id, in one save, so the old id and the new never both hold it. */
  move(from: string, to: string): void;
  /** Removes every value kept for this package, in one save, and answers their ids. Throws, removing none, when it cannot. */
  forget(owner: string): string[];
}

const header = `// cadflow's settings. Each entry is "setting id": value; a setting left out keeps its default.
// The settings screen writes to this file too, and keeps your comments.
{
}
`;

const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');

// The one way to write a value that has several: keys as the Keys screen writes them, and choices
// in the order of the options, so the same keys or ticks are always the same value.
function normal(definition: SettingDefinition, value: SettingValue): SettingValue {
  if (definition.type === 'key' && typeof value === 'string' && value !== '') {
    const chords = parseKeys(value, process.platform);
    return chords ? formatKeys(chords, process.platform) : value;
  }
  if (definition.type === 'choices' && Array.isArray(value)) return definition.options.map((o) => o.value).filter((v) => value.includes(v));
  return value;
}

function fits(definition: SettingDefinition, value: unknown): value is SettingValue {
  switch (definition.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'choice':
      return typeof value === 'string' && definition.options.some((option) => option.value === value);
    case 'choices':
      return texts(value) && new Set(value).size === value.length && value.every((v) => definition.options.some((option) => option.value === v));
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && value >= (definition.min ?? -Infinity) && value <= (definition.max ?? Infinity);
    case 'key':
      // parseKeys holds a value to three presses.
      return typeof value === 'string' && (value === '' || parseKeys(value, process.platform) !== null);
    case 'colour':
      return typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);
    case 'list':
      return texts(value) && value.length <= 200 && value.every((v) => v.length > 0 && v.length <= 500);
    case 'text':
      return typeof value === 'string' && value.length <= 2000 && (definition.check?.(value) ?? true);
    case 'folder':
      // Only a full path: a relative one would be read against whatever folder cadflow started in.
      return typeof value === 'string' && value.length <= 1000 && (value === '' || (isAbsolute(value) && (definition.check?.(value) ?? true)));
    case 'secret':
      return typeof value === 'string' && value.length <= 4000;
  }
}

/**
 * cadflow's settings, kept in `settings.json` in the user folder. The screen, outside control and a
 * hand edit all change the same file, and each change reaches the listeners at once.
 */
export class Settings {
  readonly #definitions: Map<string, SettingDefinition>;
  readonly #file: JsoncFile;
  readonly #secrets: SecretStore | null;
  #text: string | null = null;
  #values = new Map<string, SettingValue>();
  #listeners = new Set<(ids: string[]) => void>();
  problems: Problem[] = [];

  constructor(definitions: readonly SettingDefinition[], path: string, secrets?: SecretStore) {
    this.#secrets = secrets ?? null;
    this.#definitions = new Map(definitions.map((d) => [d.id, d]));
    this.#known = new Set(this.#definitions.keys());
    this.#file = new JsoncFile(path, header);
  }

  /** Reads settings.json again, as after a hand edit, and tells listeners what changed. */
  load(text = this.#file.readText()): void {
    this.#text = text;
    const { root, problems, lineOf } = this.#file.parse(text);
    const values = new Map<string, SettingValue>();
    // How many times each name is written, whether or not cadflow knows it.
    const raw = new Map<string, number>();
    if (root !== undefined && root.type !== 'object') {
      problems.push({ file: this.#file.name, line: 1, message: 'The file must hold one object, in { }. The defaults are in use.' });
    } else {
      const entries = (root?.children ?? []).flatMap((property) => {
        const [key, valueNode] = property.children ?? [];
        if (key?.type !== 'string' || valueNode === undefined) return [];
        const id = key.value as string;
        const definition = this.#definitions.get(id);
        const value: unknown = getNodeValue(valueNode);
        return [{ id, line: lineOf(key.offset), definition, value, fits: definition !== undefined && fits(definition, value) }];
      });
      for (const { id } of entries) raw.set(id, (raw.get(id) ?? 0) + 1);
      // Of a name written more than once, the last copy that fits is in use.
      for (const [i, { id, line, definition, value, fits: good }] of entries.entries()) {
        const others = entries.filter((other, j) => j !== i && other.id === id);
        if (entries.slice(0, i).some((other) => other.id === id)) {
          const inUse = good || others.some((other) => other.fits) ? ' The last one that fits is in use.' : '';
          problems.push({ file: this.#file.name, line, message: `${id} is set more than once.${inUse}` });
        }
        const renamed = definition ? undefined : [...this.#definitions.values()].find((d) => d.type === 'secret' && d.was === id);
        if (renamed) {
          // Its token is sealed when the package is read; one a failed save leaves behind is named here.
          problems.push({ file: this.#file.name, line, message: `${id} is the old name of the secret ${renamed.id}, which cadflow keeps in your system's key store. Make sure it is set on the Settings screen, then take it out of this file.` });
        } else if (!definition) {
          if (this.#mistaken(id)) problems.push({ file: this.#file.name, line, message: `cadflow has no setting named ${id}.` });
        } else if (definition.type === 'secret') {
          problems.push({ file: this.#file.name, line, message: `${id} is a secret, which cadflow keeps in your system's key store and never reads from here. Set it on the Settings screen, and take it out of this file.` });
        } else if (!good) {
          const fallback = others.some((other) => other.fits) ? 'It is ignored.' : 'Its default is in use.';
          problems.push({ file: this.#file.name, line, message: `${JSON.stringify(value)} is not a value ${id} takes. ${fallback}` });
        } else {
          values.set(id, value as SettingValue);
        }
      }
    }
    this.#raw = raw;
    this.problems = problems.toSorted((a, b) => (a.line ?? 0) - (b.line ?? 0));
    const changed = [...this.#definitions.keys()].filter((id) => !this.#known.has(id) || !sameValue(this.#value(id, values), this.#value(id, this.#values)));
    this.#known = new Set(this.#definitions.keys());
    this.#values = values;
    if (changed.length > 0) for (const listener of this.#listeners) listener(changed);
  }

  // The settings whose values listeners have heard, so one that a package adds counts as changed.
  #known = new Set<string>();
  #raw = new Map<string, number>();

  // A name nothing defines is a mistake when it is cadflow's, or an installed package's. Any other
  // is a value kept for a package that is not installed, ready for when it comes back.
  #mistaken(id: string): boolean {
    // A package's setting ids are its own id, a dot and a name.
    if (!id.includes('.') || reservedIds.includes(id.split('.')[0]!)) return true;
    return [...this.#definitions.values()].some((d) => d.package !== undefined && id.startsWith(`${d.package}.`));
  }

  /**
   * Adds settings, as a package does while it is installed, and answers a function that takes them
   * away again. The file's values for them apply at once, as if just read.
   */
  define(definitions: readonly SettingDefinition[], carry = true): () => void {
    for (const d of definitions) if (this.#definitions.has(d.id)) throw new Error(`There is already a setting named ${d.id}.`);
    for (const d of definitions) {
      const fallback: unknown = d.default;
      if (d.type !== 'secret' && !fits(d, fallback)) throw new Error(`The default of ${d.id}, ${JSON.stringify(fallback)}, is not a value it takes.`);
    }
    for (const d of definitions) this.#definitions.set(d.id, d);
    this.load(this.#text);
    if (carry) this.#carry(definitions);
    return () => {
      for (const d of definitions) if (this.#definitions.get(d.id) === d) this.#definitions.delete(d.id);
      this.load(this.#text);
    };
  }

  /** Carries the values of these settings from their old ids, as define does, for settings defined without it. */
  carry(ids: readonly string[]): void {
    this.#carry(ids.flatMap((id) => this.#definitions.get(id) ?? []));
  }

  // Moves the person's value from a renamed setting's old id to its new one, once, when it fits and
  // the new one has none. A file cadflow cannot write leaves the value where it is, for next time.
  #carry(definitions: readonly SettingDefinition[]): void {
    // A secret moves in the key store; settings.json never holds one.
    for (const d of definitions) {
      // Only its own: another package's id can start with this one's, and its leftover is no value.
      if (d.type !== 'secret' || d.was === undefined || !this.#secrets?.ownedBy(d.package ?? null).includes(d.was) || this.#keeps(d.id)) continue;
      try {
        this.#secrets.move(d.was, d.id);
      } catch {
        // Left for the next time the package is read.
      }
    }
    const moves = definitions.flatMap((d) => (d.was !== undefined && this.#raw.get(d.was) === 1 && !this.#raw.has(d.id) ? [d as SettingDefinition & { was: string }] : []));
    if (moves.length === 0) return;
    const value = (text: string, id: string): unknown => {
      const node = this.#file.parse(text).root?.children?.find((property) => property.children?.[0]?.value === id)?.children?.[1];
      return node ? getNodeValue(node) : undefined;
    };
    // An editor's save in between has this worked out again: what this attempt sealed is no reason
    // to leave the newer token unsealed.
    const sealedHere = new Set<string>();
    try {
      const text = this.#file.update((current) =>
        moves.flatMap((d) => {
          const old = value(current, d.was);
          // A token kept as plain text before is sealed, unless one is kept already, and its text goes.
          if (d.type === 'secret') {
            if (!this.#secrets) return [];
            const token = fits(d, old) && old !== '' ? (old as string) : null;
            try {
              // A token taken out in that save takes back what this attempt sealed.
              if (token === null && sealedHere.has(d.id)) this.#secrets.write(d.id, null, d.package ?? null);
              if (token !== null && (!this.#keeps(d.id) || sealedHere.has(d.id))) {
                this.#secrets.write(d.id, token, d.package ?? null);
                sealedHere.add(d.id);
              }
            } catch {
              return [];
            }
            return fits(d, old) ? [{ path: [d.was], value: undefined }] : [];
          }
          if (!fits(d, old) || value(current, d.id) !== undefined) return [];
          return [
            { path: [d.id], value: old },
            { path: [d.was], value: undefined },
          ];
        }),
      );
      this.load(text);
    } catch {
      // Left for the next time the package is read.
    }
  }

  /**
   * Removes the values of these settings from the file, every copy, as removing a package with its
   * settings does. Only ids a package declares are given: another package's id can start
   * with the same words.
   */
  forget(ids: readonly string[]): void {
    try {
      const text = this.#file.update((current) =>
        (this.#file.parse(current).root?.children ?? []).flatMap((property) => {
          const id = property.children?.[0]?.value;
          return typeof id === 'string' && ids.includes(id) ? [{ path: [id], value: undefined }] : [];
        }),
      );
      this.load(text);
    } catch (error) {
      throw new OperationError('not-saved', error instanceof Error ? error.message : String(error));
    }
  }

  get(id: string): SettingValue {
    return this.#value(id, this.#values);
  }

  list(): SettingInfo[] {
    return [...this.#definitions.values()].map((d) => this.#info(d));
  }

  set(id: string, value: SettingValue): SettingInfo {
    const definition = this.#definition(id);
    // A secret's value is never written into an error, which may be shown or logged.
    if (!fits(definition, value)) throw new OperationError('invalid-value', definition.type === 'secret' ? `A secret is a text of up to 4000 characters.` : `${JSON.stringify(value)} is not a value ${id} takes.`);
    if (definition.type === 'secret') this.#seal(id, value === '' ? null : (value as string));
    else this.#save([id], normal(definition, value));
    return this.#info(definition);
  }

  reset(id: string): SettingInfo {
    const definition = this.#definition(id);
    if (definition.type === 'secret') this.#seal(id, null);
    else this.#save([id], undefined);
    return this.#info(definition);
  }

  /**
   * Clears every secret kept for this package, declared still or not: a removed package's
   * definitions are gone by then, and a folder's manifest may have dropped one. Answers whether
   * there were any. Throws not-saved, clearing none, when they cannot be cleared.
   */
  forgetSecretsOf(pkg: string): boolean {
    if (!this.#secrets) return false;
    let ids: string[];
    try {
      ids = this.#secrets.forget(pkg);
    } catch (error) {
      throw new OperationError('not-saved', error instanceof Error ? error.message : String(error));
    }
    const heard = ids.filter((id) => this.#definitions.has(id));
    if (heard.length > 0) for (const listener of this.#listeners) listener(heard);
    return ids.length > 0;
  }

  /** A secret setting's value, or null while none is kept. Only the main process reads it, for the package it belongs to. */
  secret(id: string): string | null {
    if (this.#definitions.get(id)?.type !== 'secret') throw new OperationError('setting-not-found', `There is no secret setting named ${id}.`);
    return this.#keeps(id) ? (this.#secrets?.read(id) ?? null) : null;
  }

  // A secret is kept for its setting only when the package that declares it is the one it was given
  // to: another package's id can start with that one's and declare it, such as after a removal.
  #keeps(id: string): boolean {
    return this.#secrets?.ownedBy(this.#definitions.get(id)?.package ?? null).includes(id) ?? false;
  }

  #seal(id: string, value: string | null): void {
    if (!this.#secrets) throw new OperationError('not-saved', 'cadflow keeps no secrets here.');
    if (value === null && !this.#secrets.has(id)) return;
    try {
      this.#secrets.write(id, value, this.#definitions.get(id)?.package ?? null);
    } catch (error) {
      throw new OperationError('not-saved', error instanceof Error ? error.message : String(error));
    }
    // Listeners hear of settings that are defined; a removed package's are not.
    if (this.#definitions.has(id)) for (const listener of this.#listeners) listener([id]);
  }

  onChange(listener: (ids: string[]) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #save(path: string[], value: unknown): void {
    let text: string;
    try {
      text = this.#file.update((current) => {
        // An edit would change only the first of a name written twice, while the last one is in use.
        const { root, lineOf } = this.#file.parse(current);
        const copies = (root?.children ?? []).filter((property) => property.children?.[0]?.value === path[0]);
        if (copies.length > 1) {
          const lines = copies.map((property) => lineOf(property.offset)).join(' and ');
          throw new Error(`${this.#file.name} sets ${path[0]} more than once, on lines ${lines}. Remove one first.`);
        }
        return { path, value };
      });
    } catch (error) {
      throw new OperationError('not-saved', error instanceof Error ? error.message : String(error));
    }
    this.load(text);
  }

  #value(id: string, values: Map<string, SettingValue>): SettingValue {
    const definition = this.#definition(id);
    // A secret's value is read only with `secret`, so nothing that lists or sends values carries it.
    if (definition.type === 'secret') return '';
    return normal(definition, values.get(id) ?? definition.default);
  }

  #definition(id: string): SettingDefinition {
    const definition = this.#definitions.get(id);
    if (!definition) throw new OperationError('setting-not-found', `There is no setting named ${id}.`);
    return definition;
  }

  #info(definition: SettingDefinition): SettingInfo {
    if (definition.type === 'secret') {
      const { check: _check, ...shown } = definition as SettingDefinition & { check?: unknown };
      return { ...shown, default: '', value: '', changed: this.#keeps(definition.id) };
    }
    const value = this.get(definition.id);
    const { check: _check, ...shown } = definition as SettingDefinition & { check?: unknown };
    const fallback = normal(definition, definition.default);
    // Keys waited on are compared with keys as they are answered, in the same spelling.
    const target = definition.when && this.#definitions.get(definition.when.setting);
    const when = definition.when && target?.type === 'key' && typeof definition.when.is === 'string' ? { ...definition.when, is: normal(target, definition.when.is) as string } : definition.when;
    return { ...shown, ...(when ? { when } : {}), default: fallback, value, changed: !sameValue(value, fallback) };
  }
}
