import { mkdirSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import type { Problem } from '@cadflow/contracts/operations';
import type { PackageInfo } from '@cadflow/contracts/package';
import type { PagePackage } from '@cadflow/contracts/page';
import type { SettingValue } from '@cadflow/contracts/shell';
import type { Commands } from './commands.ts';
import { JsoncFile, type Edit } from './jsonc-file.ts';
import type { Keymap } from './keymap.ts';
import { OperationError } from './operations.ts';
import { readPackages, type PackageEntry } from './package-folder.ts';
import { PackagePages } from './package-pages.ts';
import type { Settings } from './settings.ts';

type Level = 'info' | 'warn' | 'error';

interface Installed {
  id: string;
  entry: PackageEntry;
  revision: number;
  // The manifest and code as read, so a read that finds them unchanged keeps the package running.
  signature: string;
  removeSettings: (() => void) | null;
  removeCommands: (() => void)[] | null;
  problem: Problem | null;
}

const header = `// The packages you turned on, by id, in the order they run. The packages screen writes here too.
{
  "on": []
}
`;

/**
 * The packages in the user folder's packages folder (PRD "Packages"). Each is off until the
 * person turns it on in packages.json (P3). While on, its commands and keys are in the one command
 * registry and its code runs in every Onshape document tab; its settings are in the one settings
 * system while it is installed, so a value the person set waits for it while it is off.
 */
export class Packages {
  readonly pages: PackagePages;
  readonly #dir: string;
  readonly #file: JsoncFile;
  readonly #commands: Commands;
  readonly #settings: Settings;
  readonly #keymap: Keymap;
  readonly #log: (level: Level, source: string, message: string) => void;
  #installed: Installed[] = [];
  #on: string[] = [];
  #fileProblems: Problem[] = [];
  #revision = 0;

  constructor(options: {
    userFolder: string;
    commands: Commands;
    settings: Settings;
    keymap: Keymap;
    log: (level: Level, source: string, message: string) => void;
    onChange: () => void;
    toolkitFail: string[];
  }) {
    this.#dir = join(options.userFolder, 'packages');
    this.#file = new JsoncFile(join(options.userFolder, 'packages.json'), header);
    this.#commands = options.commands;
    this.#settings = options.settings;
    this.#keymap = options.keymap;
    this.#log = options.log;
    this.pages = new PackagePages({
      source: () => this.#running(),
      // A tab keeps a package's code only while it is on and installed; otherwise the tab reloads.
      on: () => this.#on.filter((id) => this.#find(id)),
      toolkitFail: options.toolkitFail,
      log: options.log,
      onChange: options.onChange,
      names: (id) => this.#find(id)?.entry.manifest?.name ?? id,
    });
    // Every command runs through its chain in the tab on screen (PRD P11).
    options.commands.setChain((event, final) => this.pages.command(event, final));
    options.settings.onChange((ids) => {
      for (const p of this.#running()) if (ids.some((id) => id in p.settings)) this.pages.pushSettings(p.id, p.settings);
    });
  }

  get folder(): string {
    return this.#dir;
  }

  /**
   * Reads the packages again when anything in the packages folder changes, as when one is dropped
   * in or rebuilt, once the changes stop for a moment. Nothing is read while the folder sits still.
   */
  watch(after: () => void): FSWatcher | null {
    let timer: NodeJS.Timeout | undefined;
    try {
      mkdirSync(this.#dir, { recursive: true });
      const watcher = watch(this.#dir, { recursive: true }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          this.load();
          after();
        }, 100);
      });
      watcher.on('error', () => watcher.close());
      watcher.on('close', () => clearTimeout(timer));
      return watcher;
    } catch {
      return null;
    }
  }

  /** Reads packages.json and every package folder again, as after a hand edit or a rebuild. */
  load(text = this.#file.readText()): void {
    const was = [...this.#on];
    this.#readOn(text);
    this.#apply(readPackages(this.#dir));
    this.#announce(was);
  }

  get problems(): Problem[] {
    return [...this.#fileProblems, ...this.#installed.flatMap((p) => p.entry.problems), ...this.pages.failureProblems()];
  }

  get notice(): { text: string; tone: 'info' | 'warning' } | null {
    return this.pages.notice;
  }

  /**
   * The packages that are on, in the order they run (PRD P12), then the rest. One turned on in
   * packages.json whose folder is gone is listed too, so it can be turned off.
   */
  list(): PackageInfo[] {
    const on = this.#on.map((id) => {
      const p = this.#find(id);
      return p ? this.#info(p) : this.#missing(id);
    });
    return [...on, ...this.#installed.filter((p) => !this.#on.includes(p.id)).map((p) => this.#info(p))];
  }

  /**
   * Moves a package that is on to another place in the order packages run in, counted from 0. Its
   * handlers then run before or after the others' at once, in every tab.
   */
  move(id: string, index: number): PackageInfo[] {
    if (!this.#on.includes(id)) {
      if (!this.#find(id)) throw new OperationError('package-not-found', `There is no package ${id} in the packages folder or packages.json.`);
      throw new OperationError('not-on', `${id} is off. Only packages that are on have a place in the order.`);
    }
    this.#save((on) => {
      const from = on.indexOf(id);
      const to = Math.min(Math.max(index, 0), on.length - 1);
      if (from === to) return [];
      return [
        { path: ['on', from], value: undefined },
        { path: ['on', to], value: id, insertAt: to },
      ];
    });
    return this.list();
  }

  #missing(id: string): PackageInfo {
    return {
      id,
      name: id,
      version: '',
      developer: '',
      description: '',
      folder: '',
      on: true,
      state: 'invalid',
      problem: 'It is on in packages.json, but no folder in packages can be used for it.',
      commands: [],
      settings: [],
      reaches: [],
    };
  }

  turnOn(id: string): PackageInfo {
    const p = this.#need(id);
    if (!p.entry.manifest) throw new OperationError('invalid', `${id} cannot be used: ${p.problem?.message ?? 'its manifest has a mistake'}.`);
    if (!this.#on.includes(id)) this.#save((on) => ({ path: ['on', on.length], value: id, insertAt: on.length }));
    return this.#info(this.#need(id));
  }

  /** Works for any id in packages.json, even one whose folder is gone or broken, so a package can always be turned off. */
  turnOff(id: string): PackageInfo {
    const p = this.#find(id);
    if (!p && !this.#on.includes(id)) throw new OperationError('package-not-found', `There is no package ${id} in the packages folder or packages.json.`);
    this.#save((on) =>
      on
        .flatMap((each, index) => (each === id ? [index] : []))
        .toReversed()
        .map((index): Edit => ({ path: ['on', index], value: undefined })),
    );
    const now = this.#find(id);
    return now ? this.#info(now) : { ...this.#missing(id), on: false };
  }

  /** Reads one package again and restarts its code in every tab, even if nothing changed. */
  reload(id: string): PackageInfo {
    this.#need(id).signature = '';
    this.load();
    return this.#info(this.#need(id));
  }

  #need(id: string): Installed {
    const p = this.#find(id);
    if (!p) throw new OperationError('package-not-found', `There is no package ${id} in the packages folder.`);
    return p;
  }

  #find(id: string): Installed | undefined {
    return this.#installed.find((p) => p.id === id);
  }

  // The packages whose code runs, in the person's order (PRD P12).
  #running(): PagePackage[] {
    return this.#on.flatMap((id) => {
      const p = this.#find(id);
      const m = p?.entry.manifest;
      if (!p || !m || p.entry.code === null || p.problem || !p.removeSettings) return [];
      const settings: Record<string, SettingValue> = {};
      for (const s of m.settings) settings[s.id] = this.#settings.get(s.id);
      return [{ id, name: m.name, revision: p.revision, code: p.entry.code, file: `packages/${p.entry.folder}/${m.page}`, settings }];
    });
  }

  #readOn(text: string | null): void {
    const { root, problems, lineOf } = this.#file.parse(text);
    const on: string[] = [];
    const list = root?.type === 'object' ? root.children?.find((property) => property.children?.[0]?.value === 'on')?.children?.[1] : undefined;
    if (root !== undefined && (root.type !== 'object' || (list !== undefined && list.type !== 'array'))) {
      problems.push({ file: this.#file.name, line: 1, message: 'The file must hold { "on": [ ... ] }, a list of package ids. No package is on.' });
    }
    for (const node of list?.type === 'array' ? (list.children ?? []) : []) {
      if (node.type === 'string') on.push(node.value as string);
      else problems.push({ file: this.#file.name, line: lineOf(node.offset), message: 'Each entry is a package id in quotes, such as "acme.views".' });
    }
    this.#on = on;
    this.#fileProblems = problems;
    this.#unknownLines = new Map((list?.children ?? []).flatMap((node) => (node.type === 'string' ? [[node.value as string, lineOf(node.offset)] as const] : [])));
  }

  #unknownLines = new Map<string, number>();

  #apply(entries: PackageEntry[]): void {
    const next: Installed[] = [];
    // Two folders with the same id are both refused until one goes, so neither takes the other's
    // place, or its turned-on state, by how the folders sort.
    const folders = new Map<string, string[]>();
    for (const e of entries) {
      const read = e.manifest?.id ?? e.id;
      if (read !== undefined) folders.set(read, [...(folders.get(read) ?? []), e.folder]);
    }
    // Every id a package declares starts with its own (PRD P4), so two packages whose ids start the
    // same way, such as acme and acme.views, could declare the same names. Neither is used.
    const declared = entries.flatMap((e) => (e.manifest ? [{ id: e.manifest.id, folder: e.folder }] : []));
    for (const read of entries) {
      let entry = read;
      // A folder whose manifest names no id is known by its folder, which no package id can be.
      let id = entry.manifest?.id ?? entry.id ?? `packages/${entry.folder}`;
      const nested = declared.find((o) => o.folder !== entry.folder && (o.id.startsWith(`${id}.`) || id.startsWith(`${o.id}.`)));
      if (entry.manifest && nested) {
        const message = `Its id and ${nested.id}'s, in packages/${nested.folder}, start the same way, so their names could clash. Neither is used.`;
        entry = { ...entry, manifest: null, code: null, problems: [{ file: `packages/${entry.folder}/manifest.json`, message }] };
      }
      const twins = folders.get(id) ?? [];
      if (twins.length > 1) {
        const where = twins.map((folder) => `packages/${folder}`).join(' and ');
        const message = `${where} have the same id, ${id}. Remove one; until then neither is used.`;
        entry = { folder: entry.folder, manifest: null, code: null, problems: [{ file: `packages/${entry.folder}/manifest.json`, message }] };
        id = `packages/${entry.folder}`;
      }
      const signature = `${JSON.stringify(entry.manifest)}\0${entry.code}\0${entry.folder}\0${JSON.stringify(entry.problems)}`;
      const old = this.#find(id);
      if (old && old.signature === signature && old.signature !== '') {
        next.push(old);
        continue;
      }
      if (old) this.#teardown(old);
      const first = entry.problems[0];
      next.push({ id, entry, revision: ++this.#revision, signature, removeSettings: null, removeCommands: null, problem: first ?? null });
    }
    for (const old of this.#installed) if (!next.includes(old)) this.#teardown(old);
    this.#installed = next;

    for (const p of next) {
      const m = p.entry.manifest;
      if (m && !p.removeSettings) {
        // Settings are defined one package at a time, so until then a package is not running.
        try {
          p.removeSettings = this.#settings.define(m.settings.map((s) => ({ ...s, group: m.name, package: p.id })));
        } catch (error) {
          p.problem = { file: `packages/${p.entry.folder}/manifest.json`, message: String((error as Error).message) };
        }
      }
      const on = this.#on.includes(p.id) && m !== null && p.problem === null;
      if (on && !p.removeCommands) this.#addCommands(p);
      if (!on && p.removeCommands) {
        for (const remove of p.removeCommands) remove();
        p.removeCommands = null;
      }
    }
    for (const id of this.#on) {
      if (!this.#find(id)) this.#fileProblems.push({ file: this.#file.name, ...(this.#unknownLines.has(id) ? { line: this.#unknownLines.get(id)! } : {}), message: `No folder in packages can be used for ${id}.` });
    }
    this.#keymap.refresh();
    this.pages.sync();
  }

  #addCommands(p: Installed): void {
    const m = p.entry.manifest!;
    const removes: (() => void)[] = [];
    try {
      for (const c of m.commands) {
        removes.push(
          this.#commands.register({
            id: c.id,
            title: c.title,
            package: p.id,
            ...(c.keys ? { keys: c.keys } : {}),
            available: () => this.pages.canRun(p.id, c.places),
            capture: () => this.pages.activeId(),
            run: (args, page) => this.pages.run(p.id, c.id, args, page as number | null),
          }),
        );
      }
      p.removeCommands = removes;
    } catch (error) {
      for (const remove of removes) remove();
      p.problem = { file: `packages/${p.entry.folder}/manifest.json`, message: String((error as Error).message) };
      this.#log('error', p.id, p.problem.message);
    }
  }

  #teardown(p: Installed): void {
    for (const remove of p.removeCommands ?? []) remove();
    p.removeCommands = null;
    p.removeSettings?.();
    p.removeSettings = null;
  }

  #save(edit: (on: string[]) => Edit | Edit[]): void {
    let text: string;
    try {
      text = this.#file.update((current) => {
        this.#readOn(current);
        return edit(this.#on);
      });
    } catch (error) {
      throw new OperationError('not-saved', error instanceof Error ? error.message : String(error));
    }
    const was = [...this.#on];
    this.#readOn(text);
    this.#apply(this.#installed.map((p) => p.entry));
    this.#announce(was);
  }

  // Tells packages which were turned on or off, by the packages screen, a program or a hand edit.
  #announce(was: readonly string[]): void {
    for (const id of new Set([...was, ...this.#on])) {
      if (was.includes(id) !== this.#on.includes(id)) this.pages.emit('package.changed', { package: id, on: this.#on.includes(id) });
    }
  }

  #info(p: Installed): PackageInfo {
    const m = p.entry.manifest;
    const on = this.#on.includes(p.id);
    const failed = m ? this.pages.failure(p.id) : undefined;
    const problem = p.problem ?? (failed ? { file: `packages/${p.entry.folder}/${m?.page}`, ...(failed.line ? { line: failed.line } : {}), message: failed.message } : null);
    const keysOf = (command: string) => this.#keymap.bindings.filter((b) => b.command === command && b.runs).map((b) => b.keys);
    return {
      id: p.id,
      name: m?.name ?? p.entry.folder,
      version: m?.version ?? '',
      developer: m?.developer ?? '',
      description: m?.description ?? '',
      folder: `packages/${p.entry.folder}`,
      on,
      state: !m || p.problem ? 'invalid' : !on ? 'off' : failed ? 'failed' : 'on',
      ...(problem ? { problem: `${problem.file}${problem.line ? `, line ${problem.line}` : ''}: ${problem.message}` } : {}),
      commands: (m?.commands ?? []).map((c) => ({ id: c.id, title: c.title, places: c.places, keys: on ? keysOf(c.id) : (c.keys ?? []) })),
      settings: (m?.settings ?? []).map((s) => ({ id: s.id, title: s.title })),
      reaches: m?.page ? ['Your Onshape document tabs: its code runs inside them, where it can see and change the page.'] : [],
    };
  }
}
