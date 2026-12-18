import { isAbsolute } from 'node:path';
import { getNodeValue } from 'jsonc-parser';
import type { Problem } from '@cadflow/contracts/operations';
import { reservedIds, settingLimits, settingValueOf, type ManifestSetting } from '@cadflow/contracts/package';
import { sameValue, type SettingInfo, type SettingValue } from '@cadflow/contracts/shell';
import { JsoncFile } from './jsonc-file.ts';
import { formatKeys, parseKeys } from './keys.ts';
import { OperationError } from './operations.ts';

/** A setting someone can change: cadflow's own, and the ones a package's manifest declares. */
export type SettingDefinition = ManifestSetting & {
  group: string;
  /** The package it belongs to; none for cadflow's own. */
  package?: string;
  /** cadflow's own rule for a text or a folder, on top of what its type takes. */
  check?: (value: string) => boolean;
};

/**
 * Where secret settings are kept, sealed with the system's key store, apart from settings.json.
 * While the saved secrets cannot be opened, every method throws, saying why.
 */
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
  /**
   * Removes every value kept for this package, in one save, and answers their ids and a way to put
   * them back as they were. Throws, removing none, when it cannot.
   */
  forget(owner: string): { ids: string[]; putBack: () => void };
}

const header = `// cadflow's settings. Each entry is "setting id": value; a setting left out keeps its default.
// The settings screen writes to this file too, and keeps your comments.
{
}
`;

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
  if (!settingValueOf(definition).safeParse(value).success) return false;
  // What only cadflow itself can check, on top of what the type takes.
  switch (definition.type) {
    case 'key':
      // parseKeys holds a value to three presses.
      return value === '' || parseKeys(String(value), process.platform) !== null;
    case 'text':
      return definition.check?.(String(value)) ?? true;
    case 'folder':
      // Only a full path: a relative one would be read against whatever folder cadflow started in.
      return value === '' || (isAbsolute(String(value)) && (definition.check?.(String(value)) ?? true));
    default:
      return true;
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
      // Of a name written more than once, the last copy that fits is in use.
      for (const [i, { id, line, definition, value, fits: good }] of entries.entries()) {
        const others = entries.filter((other, j) => j !== i && other.id === id);
        if (entries.slice(0, i).some((other) => other.id === id)) {
          const inUse = good || others.some((other) => other.fits) ? ' The last one that fits is in use.' : '';
          problems.push({ file: this.#file.name, line, message: `${id} is set more than once.${inUse}` });
        }
        if (!definition) {
          if (this.#mistaken(id)) problems.push({ file: this.#file.name, line, message: `cadflow has no setting named ${id}.` });
        } else if (definition.type === 'secret') {
          problems.push({
            file: this.#file.name,
            line,
            message: `${id} is a secret, which cadflow keeps in your system's key store and never reads from here. Set it on the Settings screen, and take it out of this file.`,
          });
        } else if (!good) {
          const fallback = others.some((other) => other.fits) ? 'It is ignored.' : 'Its default is in use.';
          problems.push({ file: this.#file.name, line, message: `${JSON.stringify(value)} is not a value ${id} takes. ${fallback}` });
        } else {
          values.set(id, value as SettingValue);
        }
      }
    }
    this.problems = problems.toSorted((a, b) => (a.line ?? 0) - (b.line ?? 0));
    const changed = [...this.#definitions.keys()].filter((id) => !this.#known.has(id) || !sameValue(this.#value(id, values), this.#value(id, this.#values)));
    this.#known = new Set(this.#definitions.keys());
    this.#values = values;
    if (changed.length > 0) for (const listener of this.#listeners) listener(changed);
  }

  // The settings whose values listeners have heard, so one that a package adds counts as changed.
  #known = new Set<string>();

  // A name nothing defines is a mistake when it is cadflow's, or an installed package's. Any other
  // may belong to a package whose folder cannot be read just now, so it is left alone.
  #mistaken(id: string): boolean {
    // A package's setting ids are its own id, a dot and a name.
    if (!id.includes('.') || reservedIds.includes(id.split('.')[0]!)) return true;
    return [...this.#definitions.values()].some((d) => d.package !== undefined && id.startsWith(`${d.package}.`));
  }

  /**
   * Adds settings, as a package does while it is installed, and answers a function that takes them
   * away again. The file's values for them apply at once, as if just read.
   */
  define(definitions: readonly SettingDefinition[]): () => void {
    for (const d of definitions) if (this.#definitions.has(d.id)) throw new Error(`There is already a setting named ${d.id}.`);
    for (const d of definitions) {
      if (d.type === 'secret') continue;
      const fallback: unknown = d.default;
      if (!fits(d, fallback)) throw new Error(`The default of ${d.id}, ${JSON.stringify(fallback)}, is not a value it takes.`);
    }
    for (const d of definitions) this.#definitions.set(d.id, d);
    this.load(this.#text);
    return () => {
      for (const d of definitions) if (this.#definitions.get(d.id) === d) this.#definitions.delete(d.id);
      this.load(this.#text);
    };
  }

  /** Removes the values of the settings it picks from the file, every copy, as removing a package does. */
  forget(picks: (id: string) => boolean): void {
    const held = (text: string | null) =>
      (this.#file.parse(text).root?.children ?? []).flatMap((property) => {
        const id = property.children?.[0]?.value;
        return typeof id === 'string' && picks(id) ? [id] : [];
      });
    // A file that holds none of them stays as it is, even one with a mistake in it, or none at all.
    if (held(this.#file.readText()).length === 0) return;
    try {
      const text = this.#file.update((current) => held(current).map((id) => ({ path: [id], value: undefined })));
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
    if (!fits(definition, value))
      throw new OperationError(
        'invalid-value',
        definition.type === 'secret'
          ? `A secret is a text of up to ${settingLimits.secret} characters.`
          : `${JSON.stringify(value)} is not a value ${id} takes.`,
      );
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
   * Clears every secret kept for this package, declared still or not: a folder's manifest may have
   * dropped one. Listeners hear of it at `done`, once the caller's change stands; `putBack` takes it
   * back instead. Throws not-saved, clearing none, when they cannot be cleared.
   */
  forgetSecretsOf(pkg: string): { done: () => void; putBack: () => void } {
    if (!this.#secrets) return { done: () => {}, putBack: () => {} };
    let forgotten: ReturnType<SecretStore['forget']>;
    try {
      forgotten = this.#secrets.forget(pkg);
    } catch (error) {
      throw new OperationError('not-saved', error instanceof Error ? error.message : String(error));
    }
    const heard = forgotten.ids.filter((id) => this.#definitions.has(id));
    return {
      done: () => {
        if (heard.length > 0) for (const listener of this.#listeners) listener(heard);
      },
      putBack: forgotten.putBack,
    };
  }

  /** A secret setting's value, or null while none is kept. Only the main process reads it, for the package it belongs to. */
  secret(id: string): string | null {
    if (this.#definitions.get(id)?.type !== 'secret') throw new OperationError('setting-not-found', `There is no secret setting named ${id}.`);
    try {
      return this.#keeps(id) ? (this.#secrets?.read(id) ?? null) : null;
    } catch (error) {
      throw new OperationError('not-available', error instanceof Error ? error.message : String(error));
    }
  }

  // A secret is kept for its setting only when the package that declares it is the one it was given
  // to: another package's id can start with that one's and declare it, such as after a removal.
  #keeps(id: string): boolean {
    return this.#secrets?.ownedBy(this.#definitions.get(id)?.package ?? null).includes(id) ?? false;
  }

  // While the saved secrets cannot be opened, the Settings screen shows each one unset, and setting one says why.
  #shownKept(id: string): boolean {
    try {
      return this.#keeps(id);
    } catch {
      return false;
    }
  }

  #seal(id: string, value: string | null): void {
    if (!this.#secrets) throw new OperationError('not-saved', 'cadflow keeps no secrets here.');
    try {
      if (value === null && !this.#secrets.has(id)) return;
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
    const { check: _check, ...shown } = definition;
    // Keys waited on are compared with keys as they are answered, in the same spelling.
    const target = definition.when && this.#definitions.get(definition.when.setting);
    const when =
      definition.when && target?.type === 'key' && typeof definition.when.is === 'string'
        ? { ...definition.when, is: normal(target, definition.when.is) as string }
        : definition.when;
    if (definition.type === 'secret') return { ...shown, ...(when ? { when } : {}), default: '', value: '', changed: this.#shownKept(definition.id) };
    const value = this.get(definition.id);
    const fallback = normal(definition, definition.default);
    return { ...shown, ...(when ? { when } : {}), default: fallback, value, changed: !sameValue(value, fallback) };
  }
}
