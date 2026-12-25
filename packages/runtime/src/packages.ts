import { mkdirSync, readFileSync, realpathSync, statSync, unwatchFile, watch, watchFile, type FSWatcher } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { Script } from 'node:vm';
import { problemText, type Problem } from '@cadflow/contracts/operations';
import { parse } from 'jsonc-parser';
import {
  isCallError,
  manifest as manifestSchema,
  panelCommands,
  type Manifest,
  type PackageInfo,
  type PackageSource,
  type Place,
} from '@cadflow/contracts/package';
import type { Evaluation } from '@cadflow/contracts/package-dev';
import { packageTabUrl, type PackageTabAnswer, type PackageTabCall } from '@cadflow/contracts/package-tab';
import type { Frame, JsonObject, PackageRequest, PagePackage, RunningHost } from '@cadflow/contracts/page';
import type { CommandDescription, SettingValue } from '@cadflow/contracts/shell';
import type { Asked, Commands } from './commands.ts';
import { JsoncFile, type Edit } from './jsonc-file.ts';
import type { Keymap } from './keymap.ts';
import { failureOf, OperationError } from './operations.ts';
import { browserAddress, browserSignIn } from './browser-sign-in.ts';
import { mayReach, ownerOf, startOrder, type FunctionAnswer } from './functions.ts';
import { Hosts, type HostProcess, type HostSpec, type PickRequest } from './hosts.ts';
import { chosenFolderProblem, grantsOf, pickedFileProblem, type Guarded } from './package-hosts.ts';
import { problemWith, type ValueType } from '@cadflow/contracts/value-type';
import { packageReference, packageTypes } from './package-docs.ts';
import { reachesOf, readPackage, readPackages, type PackageEntry } from './package-folder.ts';
import { PackageLog, type Located } from './package-log.ts';
import { onBehalfOf, programsNow } from './on-behalf.ts';
import { PackagePages, type Asker, type PageTarget } from './package-pages.ts';
import { Proposals } from './proposals.ts';
import { SourceMaps, stampOf } from './source-map.ts';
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
  /** The packages it needs and when they were read, as when it was last sent; it restarts when this changes. */
  needsSeen?: string;
}

/** packages.json as written. */
interface PackagesFile {
  on: string[];
  /** Folders the person picked, each loaded in place, with each one's place in the file's list. */
  foldersAt: { path: string; at: number }[];
  foldersLength: number | null;
  outsideAt: { id: string; at: number }[];
  outsideLength: number | null;
  problems: Problem[];
  unknownLines: Map<string, number>;
}

/** What packages.json said of a package before forget took it out, so restore can put it back. */
export interface Forgotten {
  onAt: number | null;
  outside: boolean;
  folder: { path: string; at: number } | null;
}

// How often, in milliseconds, the built output of a folder loaded in place is looked at.
const builtOutputEvery = 250;

// The page code a folder's manifest names, read even when the package cannot be used yet, as when
// its page code is not built: building it is the change to see.
function codeNamed(folder: string, kind: 'page' | 'host'): string | null {
  try {
    const code = manifestSchema.shape[kind].safeParse(
      (parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as Record<string, unknown> | undefined)?.[kind],
    );
    // Checked as the loader checks it, so a file no package could name is never watched.
    return code.success && code.data !== undefined ? code.data : null;
  } catch {
    return null;
  }
}
// The code files a manifest names, so a manifest that names others is watched afresh.
const pageNamed = (folder: string) => `${codeNamed(folder, 'page')} ${codeNamed(folder, 'host')}`;

// The files of a folder loaded in place that cadflow reads: its manifest and the page and host code it names.
const builtFiles = (folder: string) => [
  join(folder, 'manifest.json'),
  ...(['page', 'host'] as const).flatMap((kind) => {
    const code = codeNamed(folder, kind);
    return code === null ? [] : [join(folder, code)];
  }),
];

// The files as they are on disk.
const stampsOf = (files: readonly string[]) => files.map(stampOf).join('|');

const failure = (code: string, message: string): FunctionAnswer => ({ error: { code, message } });

// A package's commands with its panels' and tabs' show and close commands, which its page code and its tabs may run.
const ownCommands = (m: Manifest): { id: string; title: string }[] =>
  [...m.commands, ...panelCommandsOf(m), ...tabCommandsOf(m)].map((c) => ({ id: c.id, title: c.title }));

/** What packages reach of the computer through cadflow. The desktop app gives it; without it, packages reach none of it. */
export interface Desktop {
  /** Opens an HTTP or HTTPS address in a new tab, shows it, and answers the tab's id. */
  openTab(url: string): Promise<number>;
  /** Opens an address `browserAddress` has checked in the person's own browser. */
  openBrowser(url: string): Promise<void>;
  /** The ids of the tabs open now. */
  tabs(): number[];
  /** The id of a tab's page, as packages know it, or null for a tab with none yet. */
  pageOf(tab: number): number | null;
  /** The tab a page is in, by the page's id, or undefined once the page is gone. */
  tabOf(page: number): number | undefined;
}

// A package that opens a document as it starts starts again in that tab and opens another, one tab
// at a time however slowly each loads; so it may have this many it opened open at once.
const mostTabsOpen = 10;
// Pages opened in the person's browser cannot be counted or closed, so a package asks for this many a minute.
const mostBrowserPages = 10;

const header = `// The packages you turned on, by id, in the order they run. The packages screen writes here too.
{
  "on": []
}
`;

/**
 * The packages in the user folder's packages folder. Each is off until the
 * person turns it on in packages.json. While on, its commands and keys are in the one command
 * registry and its code runs in every Onshape document tab; its settings are in the one settings
 * system while it is installed, so a value the person set waits for it while it is off.
 */
export class Packages {
  readonly pages: PackagePages;
  /** The hosts of the packages that have host code. */
  readonly hosts: Hosts;
  /** The changes packages proposed, which outside control lists and checks. */
  readonly proposals: Proposals;
  readonly #guarded: Guarded;
  // Outside programs' calls running in each package's host. Host code is another process, so what
  // it asks of a tab meanwhile is counted as theirs, as a tab counts its packages' changes.
  readonly #hostWork = new Map<string, Set<readonly string[]>>();
  // The commands running for a package's call, each with the tab it runs in or its host, so one
  // that reaches itself again, as through another package's handler, stops there.
  readonly #packageRuns = new Set<string>();
  readonly #dir: string;
  readonly #file: JsoncFile;
  readonly #commands: Commands;
  readonly #settings: Settings;
  // The tabs each package opened, and a mark for each it is opening now, so asking at once opens no more.
  readonly #tabsOpened = new Map<string, Set<number | symbol>>();
  // When each package asked for a page in the person's browser, within the last minute, and the sign-in each waits on.
  readonly #browserOpened = new Map<string, number[]>();
  readonly #signIns = new Map<string, AbortController>();
  readonly #keymap: Keymap;
  readonly #log: (level: Level, source: string, message: string) => void;
  #installed: Installed[] = [];
  #on: string[] = [];
  // The packages whose functions the person lets outside programs call.
  #outside: string[] = [];
  // The packages that are on, can be used, and have every package they require.
  #active = new Set<string>();
  #fileProblems: Problem[] = [];
  #revision = 0;
  #folders: string[] = [];
  #folderWatchers = new Map<string, { page: string; stop: () => void }>();
  // The built output of each folder loaded in place as it was when last read.
  readonly #readStamps = new Map<string, string>();
  #afterWatch: (() => void) | null = null;
  readonly #sourceMaps = new SourceMaps();
  // Each package's log, which its page code in every tab and its host write to.
  readonly #packageLog = new PackageLog();
  readonly #desktop: Desktop | null;

  /**
   * The package an install is placing and turning on, which may yet be taken back: no tab starts
   * it until the install clears this.
   */
  installing: string | null = null;
  #holding = false;

  /**
   * Runs work whose saves to packages.json may yet be undone, such as a removal that puts the
   * package back when its folder cannot move. Until it ends, a save only writes the file; then one
   * read applies the outcome, restarts what it changed and tells packages, as one save would.
   */
  hold<T>(work: () => T): T {
    this.#holding = true;
    try {
      return work();
    } finally {
      this.#holding = false;
      this.load();
    }
  }

  /** A newer release of a package that waits for the person to agree, as packages.list shows it. */
  waitingUpdate: (id: string) => PackageInfo['update'] = () => undefined;

  /** Where packages' own tabs open and close, by the address of their page. The desktop app sets it. */
  ownTabs: {
    show: (url: string) => Promise<unknown>;
    close: (url: string) => void;
    isOpen: (url: string) => boolean;
    /** Closes every tab of a package that stopped running, without asking its pages. */
    closeAll: (id: string) => void;
  } = {
    show: () => Promise.reject(new OperationError('not-available', 'Tabs cannot open here.')),
    close: async () => {},
    isOpen: () => false,
    closeAll: () => {},
  };

  /** Why the last update check refused a package's update, as packages.list shows it. */
  refusedUpdate: (id: string) => string | undefined = () => undefined;

  constructor(options: {
    userFolder: string;
    commands: Commands;
    settings: Settings;
    keymap: Keymap;
    log: (level: Level, source: string, message: string) => void;
    onChange: () => void;
    /** How a package's host process is started; without it, no host runs. */
    hosts?: { spawn: (spec: HostSpec) => HostProcess; profileFolder?: string; pick?: (request: PickRequest) => Promise<string | null> };
    /** Asks the person about a change outside programs asked for in a tab. Left out, every such change is refused. */
    ask?: Asker;
    desktop?: Desktop;
  }) {
    this.#desktop = options.desktop ?? null;
    this.#dir = join(options.userFolder, 'packages');
    this.#guarded = { userFolder: options.userFolder, ...(options.hosts?.profileFolder ? { profileFolder: options.hosts.profileFolder } : {}) };
    this.#file = new JsoncFile(join(options.userFolder, 'packages.json'), header);
    this.#commands = options.commands;
    this.#settings = options.settings;
    this.#keymap = options.keymap;
    this.#log = options.log;
    this.pages = new PackagePages({
      source: () => this.#running(),
      log: options.log,
      onChange: options.onChange,
      names: (id) => this.#find(id)?.entry.manifest?.name ?? id,
      locate: (id, frames) => this.#locate(id, 'page', frames),
      packageLog: this.#packageLog,
      hosts: () => this.#runningHosts(),
      callHost: (caller, id, args) => this.#callHost(caller, id, args),
      runFor: (caller, command, args, page) => this.#runFor(caller, command, args, { page }),
      ...(options.ask ? { ask: options.ask } : {}),
      notify: (pkg, text) => this.#notify(pkg, text),
      serve: (pkg, request, page) => this.#serve(pkg, request, 'page', page),
      // Run for the programs whose call runs in its tab, it is theirs, as its package's code clicked it.
      // No caller waits for the answer, so a failure also goes in the package's log, even one run as outside.
      runCommand: (pkg, command) =>
        void this.#commands.run(command, { source: programsNow().length > 0 ? 'outside' : 'shell' }).catch((error: unknown) => {
          this.#log('warn', pkg, `${command}: ${error instanceof Error ? error.message : String(error)}`);
        }),
      cancelHostTask: (id) => this.hosts.cancel(id),
    });
    this.proposals = new Proposals({
      running: (id) => {
        const p = this.#active.has(id) ? this.#find(id) : undefined;
        return p?.entry.manifest ? { name: p.entry.manifest.name, version: p.entry.manifest.version, revision: p.revision } : null;
      },
      tabOf: (page) => this.#desktop?.tabOf(page),
      read: (page, name, args) => this.pages.readToolkit(page, name, args as JsonObject),
    });
    this.hosts = new Hosts({
      spawn:
        options.hosts?.spawn ??
        (() => {
          throw new OperationError('not-available', 'Hosts cannot start here.');
        }),
      log: options.log,
      say: (text, tone) => this.pages.say(text, tone),
      packageLog: this.#packageLog,
      locate: (id, frames) => this.#locate(id, 'host', frames),
      onChange: options.onChange,
      // A note names its package, since it is not tied to the tab it shows in.
      onTasks: () =>
        this.pages.hostTasks(
          this.hosts.tasks().map(({ id, package: pkg, text, done, cancelable }) => ({
            id,
            text: `${this.#find(pkg)?.entry.manifest?.name ?? pkg}: ${text}`,
            ...(done === undefined ? {} : { done }),
            cancelable,
          })),
        ),
      callOut: (from, id, args) => this.#callOut(from, id, args),
      runFor: (from, command, args, tab) =>
        onBehalfOf(this.#hostPrograms(from), () => this.#runFor(from, command, args, { from: 'host', ...(tab === undefined ? {} : { tab }) })),
      ...(options.hosts?.pick ? { pick: this.#guardPick(options.hosts.pick) } : {}),
      notify: (pkg, text) => this.#notify(pkg, text),
      serve: (pkg, request, stopped) => this.#serve(pkg, request, 'host', undefined, stopped),
    });
    // A command has no time limit, so this is how the person ends one that hangs. It has no default key.
    options.commands.register({
      id: 'app.stop',
      title: 'Stop what is running',
      menu: { in: 'view.stop', onlyWhenAvailable: true },
      // No package's handler can stop or hold the way out of a hung command.
      unchained: true,
      available: () => this.#toStop() !== null,
      run: () => {
        if (!this.#toStop()?.stop()) throw new OperationError('not-available', 'Nothing is running that can be stopped.');
      },
    });
    // Every command runs through its chain in the tab it was asked for in: the tab on screen unless named.
    options.commands.setChain((event, final, { tab, ...how }) => this.pages.command(event, final, { ...how, pageId: this.#pageOf(tab) }));
    options.settings.onChange((ids) => {
      for (const p of this.#running()) if (ids.some((id) => id in p.settings)) this.pages.pushSettings(p.id, p.settings);
      // A host hears its new settings; one whose chosen folder changed starts afresh.
      this.hosts.sync(this.#hostSpecs());
    });
  }

  // What Stop stops: first what runs in the tab on screen or in a host, then a program's work in a
  // tab out of sight. A step takes back what it made and a task ends itself, so both go before a
  // call, whose code runs on.
  #toStop(): { progress: ReturnType<PackagePages['step']>; stop: () => boolean } | null {
    const { pages, hosts } = this;
    const step = (elsewhere: boolean) => {
      const progress = pages.step(elsewhere);
      return progress && { progress, stop: () => pages.stopStep(elsewhere) };
    };
    const call = (elsewhere: boolean) => {
      const newest = pages.newestCall(elsewhere);
      return newest === null ? null : { progress: null, stop: () => pages.stopCall(newest) };
    };
    const task = hosts.tasks().findLast(({ cancelable }) => cancelable);
    return step(false) ?? (task ? { progress: null, stop: () => hosts.cancel(task.id) } : null) ?? call(false) ?? step(true) ?? call(true);
  }

  /** How far the step of changes has got that Stop would stop now, for the shell to show. */
  progress(): ReturnType<PackagePages['step']> {
    return this.#toStop()?.progress ?? null;
  }

  // A file the person picked is checked as a chosen folder is: cadflow's own folders stay out of reach.
  #guardPick(pick: (request: PickRequest) => Promise<string | null>) {
    return async (request: PickRequest) => {
      const path = await pick(request);
      const problem = path === null ? null : pickedFileProblem(path, this.#guarded);
      if (problem) throw new OperationError('not-allowed', `cadflow cannot give that file to ${request.package}. ${problem}`);
      return path;
    };
  }

  get folder(): string {
    return this.#dir;
  }

  /**
   * Reads the packages again when anything in the packages folder changes, as when one is dropped
   * in or rebuilt, once the changes stop for a moment. Nothing is read while the folder sits still.
   */
  watch(after: () => void): FSWatcher | null {
    this.#afterWatch = after;
    this.#watchFolders();
    try {
      mkdirSync(this.#dir, { recursive: true });
    } catch {
      return null;
    }
    return this.#watchOne(this.#dir, after);
  }

  // A folder loaded in place, such as a developer's working folder in dev mode, is read
  // again when its built output changes: its manifest, its page code or its host code. Those files are watched
  // by path, a few times a second, so a build that swaps in a new dist folder is seen however the
  // system names it, and changes to the source or node_modules, however many, are never looked at.
  #watchFolders(): void {
    const after = this.#afterWatch;
    if (!after) return;
    for (const [path, watching] of this.#folderWatchers) {
      // A manifest that names other page code is watched afresh.
      if (this.#folders.includes(path) && watching.page === pageNamed(path)) continue;
      watching.stop();
      this.#folderWatchers.delete(path);
    }
    for (const path of this.#folders) {
      if (this.#folderWatchers.has(path)) continue;
      const page = pageNamed(path);
      const files = builtFiles(path);
      // As the folder was when it was last read, so a build that lands before this watch starts, or
      // a manifest naming other page code that no read has seen yet, is read at once.
      let seen = this.#readStamps.get(path) ?? '';
      let timer: NodeJS.Timeout | undefined;
      const changed = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const now = stampsOf(files);
          if (now === seen) return;
          seen = now;
          this.load();
          after();
        }, 100);
      };
      try {
        for (const file of files) watchFile(file, { interval: builtOutputEvery, persistent: false }, changed);
      } catch (error) {
        // A folder that cannot be watched is still loaded; Onshape and the rest carry on.
        this.#log('warn', 'packages', `${path} is not watched, so build it and run packages.reload: ${String((error as Error).message)}`);
      }
      changed();
      this.#folderWatchers.set(path, {
        page,
        stop: () => {
          clearTimeout(timer);
          for (const file of files) unwatchFile(file, changed);
        },
      });
    }
  }

  /** Stops watching the packages folder's companions, the folders loaded in place. */
  closeWatchers(): void {
    this.#afterWatch = null;
    for (const watching of this.#folderWatchers.values()) watching.stop();
    this.#folderWatchers.clear();
  }

  #watchOne(dir: string, after: () => void): FSWatcher | null {
    let timer: NodeJS.Timeout | undefined;
    try {
      const watcher = watch(dir, { recursive: true }, () => {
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
    this.#apply(this.#read());
    // After the read, so each folder's watch starts from what was read and does not read it again.
    this.#watchFolders();
    this.#announce(was);
  }

  // Every package folder: those in the packages folder, then those the person picked, in place.
  #read(): PackageEntry[] {
    for (const path of this.#readStamps.keys()) if (!this.#folders.includes(path)) this.#readStamps.delete(path);
    const inPlace = this.#folders.map((path): PackageEntry => {
      // Taken before the read, so a write during it shows as a change.
      this.#readStamps.set(path, stampsOf(builtFiles(path)));
      return { ...readPackage(path, path, path), inPlace: true };
    });
    return [...readPackages(this.#dir), ...inPlace];
  }

  /** The package with that id as read from disk, if one is installed. */
  entry(id: string): PackageEntry | undefined {
    return this.#find(id)?.entry;
  }

  /** Every package folder as read, with its id. */
  entries(): { id: string; entry: PackageEntry }[] {
    return this.#installed.map((p) => ({ id: p.id, entry: p.entry }));
  }

  /** One installed package as packages.list shows it. */
  info(id: string): PackageInfo {
    return this.#info(this.#need(id));
  }

  /** A package read from a folder that is not installed yet, as the person reviews it before installing. */
  review(entry: PackageEntry, source: PackageSource, review: string): PackageInfo {
    const id = entry.manifest?.id ?? entry.where;
    return {
      ...this.#info({ id, entry, revision: 0, signature: '', removeSettings: null, removeCommands: null, problem: null }),
      on: false,
      state: 'off',
      outside: false,
      source,
      review,
    };
  }

  /** Loads a folder the person picked where it is, saved in packages.json's "folders". */
  addFolder(path: string): void {
    this.#save(({ foldersAt, foldersLength }) => {
      if (foldersAt.some((entry) => entry.path === path)) return [];
      return foldersLength === null ? { path: ['folders'], value: [path] } : { path: ['folders', foldersLength], value: path, insertAt: foldersLength };
    });
  }

  /**
   * Takes a package out of packages.json, as removing it does: off, not allowed outside, and its
   * folder no longer loaded in place, in one save. Its folder on disk is the caller's to remove.
   */
  forget(id: string, folder?: string): Forgotten {
    let was: Forgotten = { onAt: null, outside: false, folder: null };
    this.#save(({ on, outsideAt, foldersAt }) => {
      was = {
        onAt: on.includes(id) ? on.indexOf(id) : null,
        outside: outsideAt.some((entry) => entry.id === id),
        folder: foldersAt.find((entry) => entry.path === folder) ?? null,
      };
      const at = (list: string[], each: string) => list.flatMap((value, index) => (value === each ? [index] : []));
      const drop = (key: string, indexes: number[]): Edit[] => indexes.toReversed().map((index) => ({ path: [key, index], value: undefined }));
      return [
        ...drop('on', at(on, id)),
        ...drop(
          'outside',
          outsideAt.filter((entry) => entry.id === id).map((entry) => entry.at),
        ),
        ...(folder === undefined
          ? []
          : drop(
              'folders',
              foldersAt.filter((entry) => entry.path === folder).map((entry) => entry.at),
            )),
      ];
    });
    return was;
  }

  /**
   * Puts a package back on, at its place in the order, allowed outside and loaded from its folder,
   * as forget found it, when its removal cannot finish.
   */
  restore(id: string, was: Forgotten): void {
    this.#save(({ on, outsideAt, outsideLength, foldersAt, foldersLength }) => {
      const edits: Edit[] = [];
      if (was.onAt !== null && !on.includes(id)) {
        const at = Math.min(was.onAt, on.length);
        edits.push({ path: ['on', at], value: id, insertAt: at });
      }
      if (was.outside && !outsideAt.some((entry) => entry.id === id)) {
        edits.push(outsideLength === null ? { path: ['outside'], value: [id] } : { path: ['outside', outsideLength], value: id, insertAt: outsideLength });
      }
      const folder = was.folder;
      if (folder && !foldersAt.some((entry) => entry.path === folder.path)) {
        const at = Math.min(folder.at, foldersLength ?? 0);
        edits.push(foldersLength === null ? { path: ['folders'], value: [folder.path] } : { path: ['folders', at], value: folder.path, insertAt: at });
      }
      return edits;
    });
  }

  /** Stops loading a picked folder in place, and changes nothing else in packages.json, as a taken-back install does. */
  dropFolder(path: string): void {
    this.#save(({ foldersAt }) =>
      foldersAt
        .filter((entry) => entry.path === path)
        .map((entry) => entry.at)
        .toReversed()
        .map((at): Edit => ({ path: ['folders', at], value: undefined })),
    );
  }

  /**
   * Throws what turnOn would for a package not installed yet: packages.json has a mistake, or a
   * package it requires is missing or cannot be used. An install checks this before it places anything.
   */
  checkTurnOn(manifest: Manifest): void {
    const syntax = this.#file.parse(this.#file.readText()).problems[0];
    if (syntax) throw new OperationError('not-saved', `${this.#file.name} has a mistake on line ${syntax.line}. Fix it first.`);
    this.#required(manifest, new Set([manifest.id]), []);
  }

  // The packages a manifest requires, and the ones they require, in the order to turn them on, or
  // the refusal naming the first that is missing or cannot be used.
  #required(manifest: Manifest, seen: Set<string>, adding: string[]): string[] {
    for (const need of manifest.needs) {
      if (need.optional || seen.has(need.id)) continue;
      seen.add(need.id);
      const found = this.#find(need.id);
      if (!found) throw new OperationError('needs', `${manifest.name} needs ${need.id}, which is not in the packages folder.`);
      if (!found.entry.manifest || found.problem)
        throw new OperationError(
          'needs',
          `${manifest.name} needs ${need.id}, which cannot be used: ${found.problem?.message ?? 'its manifest has a mistake'}.`,
        );
      this.#required(found.entry.manifest, seen, adding);
      adding.push(need.id);
    }
    return adding;
  }

  get problems(): Problem[] {
    return [
      ...this.#fileProblems,
      ...this.#installed.flatMap((p) => p.entry.problems.map((problem) => ({ ...problem, package: p.id }))),
      ...this.pages.failureProblems(),
    ];
  }

  get notice(): { text: string; tone: 'info' | 'warning' } | null {
    return this.pages.notice;
  }

  /**
   * Why a command no package declares may still be a package's: one installed whose id starts it
   * cannot be used, as when its manifest has a mistake, so what it declares is not known.
   */
  unusableOwner(id: string): { code: 'package-off'; message: string } | undefined {
    // The package with the longest id that starts it owns it, which may be a usable one nested in a broken one's id.
    const owner = this.#installed.filter((p) => id.startsWith(`${p.id}.`)).sort((a, b) => b.id.length - a.id.length)[0];
    if (!owner || (owner.entry.manifest && !owner.problem)) return undefined;
    const why = owner.problem?.message ?? owner.entry.problems[0]?.message ?? 'its manifest has a mistake';
    return { code: 'package-off', message: `${id} cannot run: ${owner.id} cannot be used. ${why}` };
  }

  /**
   * A command by id, as commands.describe tells it: from the command registry while its package
   * runs, and from the package's checked manifest while it is off. Nothing of the package runs.
   */
  describeCommand(id: string): CommandDescription | undefined {
    const registered = this.#commands.describe(id, this.#keymap.bindings);
    const owner = this.#installed.find((p) => p.entry.manifest && declaredCommands(p.entry.manifest).some((c) => c.id === id));
    if (!owner) {
      if (!registered) return undefined;
      // cadflow's own, or a package's whose manifest is gone since: the registry is all there is.
      const { package: _owner, ...rest } = registered;
      return rest;
    }
    const m = owner.entry.manifest!;
    const declared = declaredCommands(m).find((c) => c.id === id)!;
    const info = this.#info(owner);
    const own = {
      package: { id: owner.id, name: m.name, version: m.version, state: info.state, reaches: info.reaches },
      places: declared.places,
      ...(declared.args ? { args: declared.args } : {}),
      ...(declared.defaults ? { defaults: { ...declared.defaults } } : {}),
      ...(declared.result ? { result: declared.result } : {}),
      ...(declared.picks ? { picks: { ...declared.picks } } : {}),
      ...(takes(declared) ? { takes: takes(declared) } : {}),
    };
    // Registered under this package's name, so not another package's or cadflow's command of the same id.
    if (registered?.package === owner.id) return { ...registered, ...own };
    return {
      id,
      title: declared.title,
      keys: [],
      available: false,
      unavailable: this.#notRunning(owner, declared.title) ?? {
        code: 'not-available',
        message: `${declared.title} cannot run yet: ${m.name} has not started.`,
      },
      ...own,
      access: 'act',
      person: false,
      chained: true,
    };
  }

  /**
   * The packages that are on, in the order they run, then the rest. One turned on in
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
    this.#save(({ on }) => {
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
      functions: [],
      events: [],
      needs: [],
      outside: this.#outside.includes(id),
      reaches: [],
      source: { type: 'copied' },
    };
  }

  /** Turns a package on, and first the packages it requires, or refuses, naming one that is missing or broken. */
  turnOn(id: string): PackageInfo {
    const p = this.#need(id);
    if (!p.entry.manifest) throw new OperationError('invalid', `${id} cannot be used: ${p.problem?.message ?? 'its manifest has a mistake'}.`);
    const adding = this.#required(p.entry.manifest, new Set([id]), []);
    // Checked against packages.json as it is when saving, which a hand edit may have changed.
    const refuseLoops = (on: readonly string[]) => {
      for (const each of [id, ...adding]) {
        const back = this.#loopBack(each, new Set([...this.#usableOn(on), id, ...adding]));
        if (back) throw new OperationError('needs', this.#loopMessage(each, back));
      }
    };
    // Nothing to add to packages.json as it is now: nothing to write, as when it is on already.
    const text = this.#file.readText();
    const now = this.#parse(text).on;
    refuseLoops(now);
    if ([id, ...adding].every((each) => now.includes(each))) {
      // A hand edit cadflow has not read yet may be what turned it on: apply it before answering.
      if (now.length !== this.#on.length || now.some((each, index) => each !== this.#on[index])) this.load(text);
      return this.#info(this.#need(id));
    }
    this.#save(({ on }) => {
      refuseLoops(on);
      const missing = [...adding, id].filter((each) => !on.includes(each));
      return missing.map((each, index) => ({ path: ['on', on.length + index], value: each, insertAt: on.length + index }));
    });
    return this.#info(this.#need(id));
  }

  /** Lets outside programs call a package's functions, or stops them. Only the person decides this. */
  allowOutside(id: string, allowed: boolean): PackageInfo {
    this.#need(id);
    // Decided from packages.json as it is now, which a hand edit cadflow has not read yet may have changed.
    const text = this.#file.readText();
    const listed = this.#parse(text).outsideAt.some((entry) => entry.id === id);
    if (listed === allowed) {
      if (this.#outside.includes(id) !== allowed) this.load(text);
    } else {
      this.#save(({ outsideAt, outsideLength }) => {
        // A hand edit may list it twice; every entry goes.
        if (!allowed)
          return outsideAt
            .filter((entry) => entry.id === id)
            .toReversed()
            .map((entry): Edit => ({ path: ['outside', entry.at], value: undefined }));
        return outsideLength === null ? { path: ['outside'], value: [id] } : { path: ['outside', outsideLength], value: id, insertAt: outsideLength };
      });
    }
    return this.#info(this.#need(id));
  }

  /**
   * Calls a package's function in `page`, or the tab on screen, for an outside program the person
   * allowed, or one of the toolkit's, which needs no allowing, as `cadflow.<name>`. Answers its
   * value, or its own error, one its manifest lists or the toolkit's; cadflow's errors are thrown.
   */
  async callFunction(id: string, args: Record<string, unknown>, page?: number): Promise<{ result?: unknown; error?: { code: string; message: string } }> {
    if (id.startsWith('cadflow.')) return this.#callInTab(id, args, page);
    const owner = ownerOf(
      id,
      this.#installed.filter((p) => p.entry.manifest),
    );
    if (!owner) throw new OperationError('package-not-found', `No package in the packages folder offers ${id}.`);
    const m = owner.entry.manifest!;
    // Looked at again after waiting for the package to start: the person may have changed their mind.
    const allowed = () => {
      if (!this.#outside.includes(owner.id))
        throw new OperationError('not-allowed', `You have not let outside programs call ${m.name}'s functions. Allow it on the Packages screen.`);
      if (!this.#active.has(owner.id))
        throw new OperationError('package-off', `${m.name} is not running: ${this.#on.includes(owner.id) ? 'a package it requires is off' : 'it is off'}.`);
    };
    allowed();
    if (!m.functions.some((f) => f.id === id)) throw new OperationError('function-not-found', `${m.name} offers no function named ${id}.`);
    // A host function needs no tab.
    if (m.functions.some((f) => f.id === id && f.host)) {
      const answer = await this.#callHost('outside', id, args as JsonObject);
      if (!('error' in answer)) return answer.value === undefined ? {} : { result: answer.value };
      if (isCallError(answer.error.code)) throw new OperationError(answer.error.code, answer.error.message);
      return { error: answer.error };
    }
    return this.#callInTab(id, args, page, owner.id, allowed);
  }

  /** The packages that run and that the person lets outside programs call and hear. */
  outsideIds(): string[] {
    return [...new Set(this.#outside)].filter((id) => this.#active.has(id));
  }

  /** The events of the packages that run and that the person lets outside programs hear. */
  outsideEvents(): string[] {
    return this.outsideIds().flatMap((id) => (this.#find(id)?.entry.manifest?.events ?? []).map((e) => e.id));
  }

  async #callInTab(
    id: string,
    args: Record<string, unknown>,
    page?: number,
    pkg: string | null = null,
    allowed = () => {},
  ): Promise<{ result?: unknown; error?: { code: string; message: string } }> {
    // A tab just opened may not have loaded cadflow's code yet, nor started the package.
    const starting = this.pages.ready(pkg, false, page);
    if (starting) {
      await starting;
      allowed();
    }
    if (!this.pages.onDocument(page))
      throw new OperationError(
        'not-available',
        page === undefined ? 'The tab on screen is not an Onshape document. Switch to one first.' : 'The tab you named is not an Onshape document.',
      );
    try {
      const value = await this.pages.callFunction(id, args as never, { page });
      return value === undefined ? {} : { result: value };
    } catch (error) {
      if (!(error instanceof OperationError) || isCallError(error.code)) throw error;
      return { error: { code: error.code, message: error.message } };
    }
  }

  /** Whether a package's code and tabs run now: on, usable, and every package it requires runs. */
  runs(id: string): boolean {
    return this.#active.has(id);
  }

  /**
   * The file a package's tab asks for, by its path in the package folder, or null. Only a package
   * that runs serves files, and only from inside its own folder, a link out of it included.
   */
  tabFile(id: string, path: string): string | null {
    const p = this.#find(id);
    if (!p?.entry.manifest || !this.#active.has(id)) return null;
    const file = resolve(p.entry.path, path);
    try {
      const inside = relative(realpathSync(p.entry.path), realpathSync(file));
      if (inside === '' || inside.startsWith('..') || isAbsolute(inside) || !statSync(file).isFile()) return null;
    } catch {
      return null;
    }
    return file;
  }

  /**
   * Answers what a package's tab asks, as that package, with the checks its page code gets.
   */
  tabCall(id: string, call: PackageTabCall): PackageTabAnswer | Promise<PackageTabAnswer> {
    const m = this.#find(id)?.entry.manifest;
    // Its own commands.run names the caller's package being off as revoked, as from page and host code.
    if (!m || !this.#active.has(id)) return failure(call.type === 'command' ? 'revoked' : 'package-off', `${m?.name ?? id} is not running.`);
    switch (call.type) {
      case 'setting': {
        const setting = m.settings.find((s) => s.id === call.id);
        if (!setting) return failure('setting-not-found', `${m.name} declares no setting ${call.id}.`);
        // A tab's page is no place for a secret, as page code is not: only host code reads one.
        if (setting.type === 'secret') return failure('not-available', `${call.id} is a secret, which only cadflow.secrets.get reads, in host code.`);
        return { value: this.#settings.get(call.id) };
      }
      case 'call':
        return this.#callOut(id, call.function, call.args as JsonObject);
      case 'command':
        // As host code's: a program's call its host is working on may be what the tab waits on.
        return onBehalfOf(this.#hostPrograms(id), () =>
          this.#runFor(id, call.id, call.args as JsonObject, { from: 'own tab', ...(call.tab === undefined ? {} : { tab: call.tab }) }),
        );
      case 'notify':
        this.pages.say(`${m.name}: ${call.text.slice(0, 300)}`, 'info');
        return {};
      case 'log':
        this.#log(call.level, id, call.text);
        return {};
    }
  }

  /** Works for any id in packages.json, even one whose folder is gone or broken, so a package can always be turned off. */
  turnOff(id: string): PackageInfo {
    const p = this.#find(id);
    if (!p && !this.#on.includes(id)) throw new OperationError('package-not-found', `There is no package ${id} in the packages folder or packages.json.`);
    this.#save(({ on }) =>
      on
        .flatMap((each, index) => (each === id ? [index] : []))
        .toReversed()
        .map((index): Edit => ({ path: ['on', index], value: undefined })),
    );
    const now = this.#find(id);
    return now ? this.#info(now) : { ...this.#missing(id), on: false };
  }

  /** A package's reference and types, made from its manifest. */
  docs(id: string): { markdown: string; types: string } {
    const m = this.#need(id).entry.manifest;
    if (!m) throw new OperationError('invalid', `${id} cannot be used: its manifest has a mistake.`);
    return { markdown: packageReference(m), types: packageTypes(m) };
  }

  /** A package's log: what it handled and called, how long each took, and what failed. */
  log(id: string, args: Parameters<PackageLog['read']>[1]): ReturnType<PackageLog['read']> {
    this.#need(id);
    return this.#packageLog.read(id, args);
  }

  /**
   * Runs code in a package's world in a tab, for an outside program, and answers what it
   * returned, or what it threw. The code is the body of an async function.
   */
  async evaluate(id: string, code: string, page: number): Promise<Evaluation> {
    const p = this.#need(id);
    const name = p.entry.manifest?.name ?? id;
    try {
      // Checked here, where an error can say where: a script that does not parse in a tab says nothing.
      void new Script(
        `(async function () {
${code}
})`,
        { filename: 'code' },
      );
    } catch (error) {
      const line = Number(/^code:(\d+)/.exec(String((error as Error).stack))?.[1]);
      throw new OperationError('invalid-args', `${(error as Error).message}${line > 1 ? ` (line ${line - 1} of the code)` : ''}`);
    }
    if (!this.#active.has(id))
      throw new OperationError('package-off', `${name} is not running: ${this.#on.includes(id) ? 'it is waiting or cannot be used' : 'it is off'}.`);
    await this.pages.ready(id, false, page);
    return this.pages.evaluate(page, id, code);
  }

  /** Reads one package again and restarts its code in every tab, even if nothing changed. */
  reload(id: string): PackageInfo {
    this.#need(id).signature = '';
    this.load();
    return this.#info(this.#need(id));
  }

  // Places in a package's page or host file, in the developer's own source where its source map says.
  #locate(id: string, kind: 'page' | 'host', frames: Frame[]): Located[] {
    const p = this.#find(id);
    const m = p?.entry.manifest;
    const file = m?.[kind];
    const code = kind === 'page' ? p?.entry.code : p?.entry.hostCode;
    if (!p || !file || typeof code !== 'string') return [];
    return this.#sourceMaps.places(p.entry.path, file, code, frames).map((place) => ({
      at: `${place.file}:${place.line}:${place.column}`,
      file: isAbsolute(place.file) ? place.file : `${p.entry.where}/${place.file}`,
      line: place.line,
    }));
  }

  #need(id: string): Installed {
    const p = this.#find(id);
    if (!p) throw new OperationError('package-not-found', `There is no package ${id} in the packages folder.`);
    return p;
  }

  #find(id: string): Installed | undefined {
    return this.#installed.find((p) => p.id === id);
  }

  // The packages whose code runs, in the person's order.
  #running(): PagePackage[] {
    return this.#on.flatMap((id) => {
      const p = this.#find(id);
      const m = p?.entry.manifest;
      if (!p || !m || p.entry.code === null || !this.#active.has(id)) return [];
      return [
        {
          id,
          name: m.name,
          revision: p.revision,
          code: p.entry.code,
          file: `${p.entry.where}/${m.page}`,
          settings: this.#settingsOf(m),
          secrets: this.#secretsOf(m),
          functions: m.functions,
          events: m.events,
          needs: m.needs,
          commands: ownCommands(m),
          panels: m.panels,
          ...(m.proposes.length > 0 ? { proposes: m.proposes } : {}),
          asks: { network: m.asks?.network ?? [], onshape: m.asks?.onshape ?? false, workspaces: m.asks?.workspaces ?? false },
        },
      ];
    });
  }

  // Which packages run: those on and usable, less any whose required package does not run, until
  // nothing changes. A loop of packages that need each other does not run.
  #activeSet(): Set<string> {
    // A package being installed runs nowhere yet, and closes no loop, so the packages that need it
    // stay as they are until it stands, then start again with it there.
    const usable = new Set([...this.#usableOn()].filter((id) => id !== this.installing));
    const active = new Set([...usable].filter((id) => !this.#loopBack(id, usable)));
    for (let changed = true; changed;) {
      changed = false;
      for (const id of active) {
        if (this.#find(id)!.entry.manifest!.needs.some((need) => !need.optional && !active.has(need.id))) {
          active.delete(id);
          changed = true;
        }
      }
    }
    return active;
  }

  // A package starts again in each tab when a package it needs starts or stops running, or changes,
  // so its code sees the packages it needs as they are now.
  #restartDependents(): void {
    // Ordered by the needs that run, which never loop, so a package comes after every one it needs.
    const installed = this.#installed.flatMap((p) =>
      p.entry.manifest ? [{ id: p.id, p, all: p.entry.manifest.needs, needs: p.entry.manifest.needs.filter((n) => this.#active.has(n.id)) }] : [],
    );
    for (const { p, all: needs } of startOrder(installed)) {
      // Every restart of a needed package, so a dependent retries in a tab where it, or a package
      // under it, failed. Needs never loop, and the order puts needs first, so this settles.
      const seen = needs.map((need) => `${need.id}@${this.#active.has(need.id) ? this.#find(need.id)!.revision : '-'}`).join(',');
      if (p.needsSeen !== undefined && p.needsSeen !== seen) p.revision = ++this.#revision;
      p.needsSeen = seen;
    }
  }

  #readOn(text: string | null): void {
    const read = this.#parse(text);
    this.#on = read.on;
    this.#outside = read.outsideAt.map((entry) => entry.id);
    this.#folders = read.foldersAt.map((entry) => entry.path);
    this.#fileProblems = read.problems;
    this.#unknownLines = read.unknownLines;
  }

  // packages.json as written, without changing what cadflow runs: a save reads it this way, so a
  // refused change leaves cadflow as it was and the next load still sees a hand edit as new.
  #parse(text: string | null): PackagesFile {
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
    const outside = root?.type === 'object' ? root.children?.find((property) => property.children?.[0]?.value === 'outside')?.children?.[1] : undefined;
    if (outside !== undefined && outside.type !== 'array')
      problems.push({
        file: this.#file.name,
        line: lineOf(outside.offset),
        message: '"outside" is a list of package ids. No package\'s functions can be called from outside.',
      });
    const folders = root?.type === 'object' ? root.children?.find((property) => property.children?.[0]?.value === 'folders')?.children?.[1] : undefined;
    if (folders !== undefined && folders.type !== 'array')
      problems.push({ file: this.#file.name, line: lineOf(folders.offset), message: '"folders" is a list of full paths to package folders. None is loaded.' });
    const foldersAt = (folders?.type === 'array' ? (folders.children ?? []) : []).flatMap((node, at) => {
      // Only a full path: a relative one would load whatever folder cadflow happened to start in.
      if (node.type === 'string' && isAbsolute(node.value as string)) return [{ path: node.value as string, at }];
      problems.push({ file: this.#file.name, line: lineOf(node.offset), message: 'Each entry in "folders" is the full path to a package folder, in quotes.' });
      return [];
    });
    return {
      on,
      foldersAt,
      foldersLength: folders?.type === 'array' ? (folders.children ?? []).length : null,
      // Each id with its place in the file's list, which may hold other values a hand edit put there.
      outsideAt: (outside?.type === 'array' ? (outside.children ?? []) : []).flatMap((node, at) =>
        node.type === 'string' ? [{ id: node.value as string, at }] : [],
      ),
      // The length of the file's "outside" list, or null when it has none.
      outsideLength: outside?.type === 'array' ? (outside.children ?? []).length : null,
      problems,
      unknownLines: new Map((list?.children ?? []).flatMap((node) => (node.type === 'string' ? [[node.value as string, lineOf(node.offset)] as const] : []))),
    };
  }

  #unknownLines = new Map<string, number>();

  #apply(entries: PackageEntry[]): void {
    const next: Installed[] = [];
    // Two folders with the same id are both refused until one goes, so neither takes the other's
    // place, or its turned-on state, by how the folders sort.
    const folders = new Map<string, string[]>();
    for (const e of entries) {
      const read = e.manifest?.id ?? e.id;
      if (read !== undefined) folders.set(read, [...(folders.get(read) ?? []), e.where]);
    }
    // Every id a package declares starts with its own, so two packages whose ids start the
    // same way, such as acme and acme.views, could declare the same names. Neither is used.
    const declared = entries.flatMap((e) => (e.manifest ? [{ id: e.manifest.id, where: e.where }] : []));
    for (const read of entries) {
      let entry = read;
      // A folder whose manifest names no id is known by its folder, which no package id can be.
      let id = entry.manifest?.id ?? entry.id ?? entry.where;
      const nested = declared.find((o) => o.where !== entry.where && (o.id.startsWith(`${id}.`) || id.startsWith(`${o.id}.`)));
      if (entry.manifest && nested) {
        const message = `Its id and ${nested.id}'s, in ${nested.where}, start the same way, so their names could clash. Neither is used.`;
        entry = { ...entry, manifest: null, code: null, problems: [{ file: `${entry.where}/manifest.json`, message }] };
      }
      const twins = folders.get(id) ?? [];
      if (twins.length > 1) {
        const where = twins.join(' and ');
        const message = `${where} have the same id, ${id}. Remove one; until then neither is used.`;
        // Where it came from stays, so removing it never deletes a folder the person picked.
        const { id: _read, ...rest } = entry;
        entry = { ...rest, manifest: null, code: null, problems: [{ file: `${entry.where}/manifest.json`, message }] };
        id = entry.where;
      }
      const signature = `${JSON.stringify(entry.manifest)}\0${entry.code}\0${entry.hostCode ?? ''}\0${entry.where}\0${JSON.stringify(entry.problems)}\0${JSON.stringify(entry.release ?? null)}`;
      const old = this.#find(id);
      if (old && old.signature === signature && old.signature !== '') {
        next.push(old);
        continue;
      }
      if (old) {
        this.#teardown(old);
        this.#log('info', id, `Read again from ${entry.where}: its code restarts in every tab where it runs.`);
      }
      const first = entry.problems[0];
      next.push({ id, entry, revision: ++this.#revision, signature, removeSettings: null, removeCommands: null, problem: first ?? null });
    }
    for (const old of this.#installed) {
      if (next.includes(old)) continue;
      this.#teardown(old);
      if (!next.some((p) => p.id === old.id)) this.#packageLog.forget(old.id);
    }
    this.#installed = next;

    for (const p of next) {
      const m = p.entry.manifest;
      if (m && !p.removeSettings) {
        // Settings are defined one package at a time, so until then a package is not running.
        try {
          p.removeSettings = this.#settings.define(
            m.settings.map((s) => ({
              ...s,
              group: m.name,
              package: p.id,
              ...(s.type === 'folder' ? { check: (path: string) => chosenFolderProblem(path, this.#guarded) === null } : {}),
            })),
          );
        } catch (error) {
          p.problem = { file: `${p.entry.where}/manifest.json`, message: String((error as Error).message) };
        }
      }
      const on = this.#on.includes(p.id) && m !== null && p.problem === null;
      if (on && !p.removeCommands) this.#addCommands(p);
      if (!on && p.removeCommands) {
        for (const remove of p.removeCommands) remove();
        p.removeCommands = null;
      }
    }
    const was = this.#active;
    this.#active = this.#activeSet();
    // Code that ran before a package stopped is not the code that runs once it is on again.
    for (const p of next) if (was.has(p.id) && !this.#active.has(p.id)) p.revision = ++this.#revision;
    this.#restartDependents();
    this.proposals.sync();
    for (const id of this.#on) {
      if (!this.#find(id))
        this.#fileProblems.push({
          file: this.#file.name,
          ...(this.#unknownLines.has(id) ? { line: this.#unknownLines.get(id)! } : {}),
          message: `No folder in packages can be used for ${id}.`,
        });
    }
    this.hosts.sync(this.#hostSpecs());
    // The commands of the packages that are off, so a line in keys.json that takes away one of
    // their suggested keys is not reported while they are off.
    this.#keymap.refresh(
      new Map(
        next.flatMap(({ entry: { manifest: m }, removeCommands }) =>
          !m || removeCommands ? [] : [...m.commands, ...panelCommandsOf(m), ...tabCommandsOf(m)].map((c) => [c.id, c.keys ?? []] as const),
        ),
      ),
      new Map(
        next.flatMap(({ entry: { manifest: m }, removeCommands }) =>
          !m || removeCommands
            ? []
            : declaredCommands(m).flatMap((c) =>
                c.args ? [[c.id, { title: c.title, args: c.args, ...(c.defaults ? { defaults: c.defaults } : {}) }] as const] : [],
              ),
        ),
      ),
    );
    this.pages.sync();
    // A package that stopped, turned off, broken or removed, takes its own tabs with it.
    for (const id of was) if (!this.#active.has(id)) this.ownTabs.closeAll(id);
  }

  // A secret is read only with cadflow.secrets.get, in host code, so it goes to no tab or host with the rest.
  #settingsOf(m: Manifest): Record<string, SettingValue> {
    return Object.fromEntries(m.settings.filter((s) => s.type !== 'secret').map((s) => [s.id, this.#settings.get(s.id)]));
  }

  #secretsOf(m: Manifest): string[] {
    return m.settings.filter((s) => s.type === 'secret').map((s) => s.id);
  }

  // The packages whose hosts can run: those that run and have host code.
  #hostSpecs(): HostSpec[] {
    return this.#on.flatMap((id) => {
      const p = this.#find(id);
      const m = p?.entry.manifest;
      if (!p || !m || !m.host || !p.entry.hostCode || !this.#active.has(id)) return [];
      return [
        {
          id,
          name: m.name,
          revision: p.revision,
          code: p.entry.hostCode,
          file: `${p.entry.where}/${m.host}`,
          settings: this.#settingsOf(m),
          secrets: this.#secretsOf(m),
          functions: m.functions.filter((f) => f.host).map((f) => f.id),
          commands: m.commands.filter((c) => c.places.includes('app')).map((c) => c.id),
          grants: grantsOf(m, (setting) => this.#settings.get(setting), this.#guarded),
        },
      ];
    });
  }

  // What pages are told of the hosts that run: their host functions.
  #runningHosts(): RunningHost[] {
    return this.#hostSpecs().map((spec) => ({ id: spec.id, name: spec.name, functions: this.#find(spec.id)!.entry.manifest!.functions.filter((f) => f.host) }));
  }

  /**
   * Calls a host function for a package's code, or for an outside program the person allowed,
   * with the checks every call between packages gets.
   */
  async #callHost(caller: string, id: string, args: JsonObject): Promise<FunctionAnswer> {
    const owner = ownerOf(
      id,
      this.#installed.filter((p) => p.entry.manifest),
    );
    const m = owner?.entry.manifest;
    const declared = m?.functions.find((f) => f.id === id);
    if (!owner || !m || !declared?.host) return failure('function-not-found', `No package offers a host function named ${id}.`);
    if (caller !== 'outside' && !mayReach(this.#reacher(caller), owner.id))
      return failure('not-needed', `${caller} does not list ${owner.id} in its manifest's needs, so it cannot call ${id}.`);
    if (!this.#active.has(owner.id)) return failure('package-off', `${m.name} is not running, so ${id} cannot be called.`);
    const wrong = problemWith(declared.args ?? { type: 'object' }, args);
    if (wrong) return failure('invalid-args', `${id} cannot take these arguments: ${wrong}.`);
    return this.#forHost(owner.id, () => this.hosts.call(owner.id, declared, args, caller));
  }

  // Work in a package's host for the programs whose call is running, so what the host reaches in a
  // tab meanwhile is theirs. Each call is counted apart, even for the same programs.
  async #forHost<T>(owner: string, work: () => Promise<T>): Promise<T> {
    const programs = programsNow();
    if (programs.length === 0) return work();
    const call = [...programs];
    const working = this.#hostWork.get(owner) ?? new Set();
    this.#hostWork.set(owner, working.add(call));
    try {
      return await work();
    } finally {
      working.delete(call);
      if (working.size === 0 && this.#hostWork.get(owner) === working) this.#hostWork.delete(owner);
    }
  }

  // A function host code called: a host function, or a page function in the tab on screen, of its
  // own package or one it needs.
  // A host's messages arrive in whatever context started it, maybe a program's call, so whom a call
  // is for comes only from the work counted for that host, and none is the person's own.
  async #callOut(from: string, id: string, args: JsonObject): Promise<FunctionAnswer> {
    return onBehalfOf(this.#hostPrograms(from), () => this.#callOutNow(from, id, args));
  }

  #hostPrograms(from: string): string[] {
    return [...new Set([...(this.#hostWork.get(from) ?? [])].flat())];
  }

  /**
   * Runs a command for a package's code: page code in its own tab, host code and a package's tab in
   * the tab named or the active tab. The command is the package's own, or another's that its
   * manifest's needs list, which the person saw before turning it on. It runs as any command does,
   * through its chain, for whoever the caller's work is for, and answers its result and the package
   * that stopped it, if one did.
   */
  async #runFor(caller: string, id: string, args: JsonObject, at: { page: number } | { from: 'host' | 'own tab'; tab?: number }): Promise<FunctionAnswer> {
    const p = this.#find(caller);
    const m = p?.entry.manifest;
    if (!p || !m || !this.#active.has(caller)) return failure('revoked', `${m?.name ?? caller} is not running, so it cannot run ${id}.`);
    const revision = p.revision;
    const callee = this.describeCommand(id);
    // cadflow's own commands, and those only the person runs or that no package may stand between, stay theirs.
    if (callee && (!callee.package || callee.person || !callee.chained)) return failure('protected', `${callee.title} is not a command a package may run.`);
    const own = ownCommands(m).some((c) => c.id === id);
    const lists = m.needs.filter((n) => n.commands?.includes(id));
    if (!own && lists.length === 0) {
      if (id.startsWith(`${caller}.`)) return failure('command-not-found', `${m.name} declares no command ${id}.`);
      return failure('not-needed', `${m.name} does not list ${id} in its manifest's needs, so it cannot run it.`);
    }
    if (!callee?.package) return failure('package-off', `No package in your packages folder offers ${id}, so ${m.name} cannot run it.`);
    // The person agreed to the package the manifest names, not to another whose id starts the same.
    if (!own && !lists.some((n) => n.id === callee.package!.id))
      return failure('not-needed', `${id} is ${callee.package.name}'s, not ${lists[0]!.id}'s as ${m.name}'s manifest says, so it cannot run it.`);
    if (callee.unavailable?.code === 'package-off') return failure('package-off', callee.unavailable.message);
    const inTab = this.#commands.inTab(id);
    const tab = 'page' in at ? (inTab ? this.#tabOf(at.page) : undefined) : at.tab;
    // Page code runs it in its own tab, never in whichever is on screen.
    if ('page' in at && inTab && tab === undefined) return failure('not-available', `${callee.title} cannot run: the tab ${m.name} asked from has closed.`);
    // Keyed by who asks and from where, so other packages and other tabs run it meanwhile, while a
    // loop, which asks again from the same place, stops: needs never loop, so the keys are finite.
    // shortcut: the same package asking twice at once from one place is refused too; a page's
    // calls cannot be traced back to the handler that made them, so it cannot tell the two apart.
    // No handler runs in a package's own tab, so commands running each other never pass through it: it has no key.
    // With the caller's revision, so a call left running by code since turned off or reloaded holds back none of its new code's.
    const running =
      'page' in at
        ? `${id} ${caller} ${revision} page ${at.page}`
        : at.from === 'host'
          ? `${id} ${caller} ${revision} host ${at.tab ?? 'on screen'}`
          : undefined;
    if (running !== undefined && this.#packageRuns.has(running)) {
      return failure(
        'cycle',
        `${callee.title} is already running for ${m.name}'s call from there. A package runs a command once at a time from each Onshape tab, and from its host for each tab, so commands that run each other cannot loop.`,
      );
    }
    if (running !== undefined) this.#packageRuns.add(running);
    // A handler in its chain may catch the refusal and answer; the caller still hears it.
    let revoked: OperationError | undefined;
    try {
      const { value, stoppedBy } = await this.#commands.run(id, {
        args,
        // A program's work stays the program's; the rest is the person's, as the shell's.
        source: programsNow().length > 0 ? 'outside' : 'shell',
        package: caller,
        ...(tab === undefined ? {} : { tab }),
        // The caller may run it only while it runs as the person saw it: turned off or reloaded since, it does not.
        starting: () => {
          if (this.#find(caller) !== p || p.revision !== revision || !this.#active.has(caller))
            throw (revoked = new OperationError('revoked', `${m.name} was turned off or reloaded while ${callee.title} waited to run, so it did not run.`));
        },
      });
      if (revoked) return { error: failureOf(revoked, id) };
      return { value: { ...(value === undefined ? {} : { result: value }), ...(stoppedBy ? { stoppedBy } : {}) } };
    } catch (error) {
      // The command never ran, whatever a handler that caught the refusal answered.
      if (revoked) return { error: failureOf(revoked, id) };
      // Its package went off, or no longer offers it, while it waited.
      if (error instanceof OperationError && error.code === 'command-not-found')
        return failure('package-off', `${callee.title} cannot run: its package went off or no longer offers it.`);
      return { error: failureOf(error, id) };
    } finally {
      if (running !== undefined) this.#packageRuns.delete(running);
    }
  }

  // The tab a page is in, as commands name tabs.
  #tabOf(page: number): number | undefined {
    return this.#desktop?.tabs().find((tab) => this.#desktop!.pageOf(tab) === page);
  }

  async #callOutNow(from: string, id: string, args: JsonObject): Promise<FunctionAnswer> {
    if (id.startsWith('cadflow.')) return failure('not-available', `${id} works in page code, in a document tab, not in the host.`);
    const owner = ownerOf(
      id,
      this.#installed.filter((p) => p.entry.manifest),
    );
    if (!owner || !mayReach(this.#reacher(from), owner.id))
      return failure('not-needed', `${id} belongs to no package that ${from} lists in its manifest's needs.`);
    const declared = owner.entry.manifest!.functions.find((f) => f.id === id);
    if (!declared) return failure('function-not-found', `${owner.entry.manifest!.name} offers no function named ${id}.`);
    if (declared.host) return this.#callHost(from, id, args);
    if (!this.#active.has(owner.id)) return failure('package-off', `${owner.entry.manifest!.name} is not running, so ${id} cannot be called.`);
    if (!this.pages.onDocument()) return failure('not-available', `${id} runs in page code, and the tab on screen is not an Onshape document.`);
    try {
      return { value: await this.pages.callFunction(id, args, { caller: from }) };
    } catch (error) {
      return { error: failureOf(error, id) };
    }
  }

  // A package as `mayReach` reads it: its id and what its manifest needs.
  #reacher(id: string): { id: string; needs: readonly { id: string }[] } {
    return { id, needs: this.#find(id)?.entry.manifest?.needs ?? [] };
  }

  /** A package's notice in the shell, after its name. */
  #notify(id: string, text: string): void {
    const name = this.#find(id)?.entry.manifest?.name ?? id;
    this.pages.say(`${name}: ${text}`, 'info');
  }

  /** What a package's page code or host code asks of cadflow itself, checked as its own to ask. */
  async #serve(id: string, request: PackageRequest, from: 'page' | 'host', page?: number, stopped?: AbortSignal): Promise<FunctionAnswer> {
    const declared = (setting: string) => this.#find(id)?.entry.manifest?.settings.find((s) => s.id === setting);
    try {
      switch (request.name) {
        case 'settings.set': {
          const setting = declared(request.id);
          if (!setting) return failure('setting-not-found', `${id} has no setting named ${request.id}.`);
          // A folder setting gives the package's host that folder, so only the person chooses one.
          if (setting.type === 'folder')
            return failure('not-allowed', `${request.id} is a folder setting, which only the person chooses, since it gives your host that folder.`);
          if (setting.type === 'secret') return failure('not-allowed', `${request.id} is a secret: set it with cadflow.secrets.set.`);
          return { value: this.#settings.set(request.id, request.value).value };
        }
        case 'secrets.get':
        case 'secrets.set': {
          if (declared(request.id)?.type !== 'secret') return failure('setting-not-found', `${id} has no secret setting named ${request.id}.`);
          if (request.name === 'secrets.set') {
            // Anything typed in a tab, Onshape's code and every other package's can hear, so page code only clears one.
            if (from === 'page' && request.value !== null)
              return failure('not-allowed', `Page code can only clear ${request.id}: the person sets a secret on the Settings screen, or your host code does.`);
            this.#settings.set(request.id, request.value ?? '');
            return { value: null };
          }
          // Page code runs beside Onshape's code and every other package's, and has no network to use a secret on.
          if (from === 'page') return failure('not-available', 'cadflow.secrets.get works in host code, not in page code.');
          return { value: this.#settings.secret(request.id) };
        }
        case 'proposals.fillet': {
          if (from === 'host' || page === undefined)
            return failure('not-available', 'cadflow.propose works in page code, in a Part Studio tab, not in the host.');
          if (!this.#find(id)?.entry.manifest?.proposes.includes('fillet')) return failure('not-allowed', `${id}'s manifest does not list fillet in proposes.`);
          const { edges, radius, observation } = request;
          return {
            value: await this.proposals.fillet({
              package: id,
              page,
              programs: programsNow(),
              asked: { edges, radius, ...(observation ? { observation } : {}) },
            }),
          };
        }
        case 'browser.open':
        case 'browser.signIn': {
          if (from === 'page' || !stopped) return failure('not-available', `cadflow.${request.name} works in host code, not in page code.`);
          const manifest = this.#find(id)?.entry.manifest;
          const desktop = this.#desktop;
          if (!manifest || !desktop) return failure('not-available', 'cadflow cannot open a browser here.');
          const url = browserAddress(request.url, manifest.asks?.browser ?? []);
          const now = Date.now();
          const recent = (this.#browserOpened.get(id) ?? []).filter((time) => now - time < 60_000);
          if (recent.length >= mostBrowserPages)
            return failure(
              'not-allowed',
              `${id} asked the browser for ${mostBrowserPages} pages in the last minute, counting any that did not open. Wait before it asks again.`,
            );
          this.#browserOpened.set(id, [...recent, now]);
          const open = async (address: string) => {
            await desktop.openBrowser(address).catch((error: unknown) => {
              throw new OperationError('failed', `The browser could not open: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
            });
            this.#log('info', id, `Opened a page of ${url.hostname} in the person's browser.`);
          };
          if (request.name === 'browser.open') {
            await open(url.href);
            return { value: null };
          }
          // One at a time: a sign-in the person left half done ends as they begin another.
          this.#signIns.get(id)?.abort();
          const mine = new AbortController();
          this.#signIns.set(id, mine);
          try {
            const signedIn = await browserSignIn(url, { name: manifest.name, open, signal: AbortSignal.any([mine.signal, stopped]) });
            return { value: { ...signedIn } };
          } finally {
            if (this.#signIns.get(id) === mine) this.#signIns.delete(id);
          }
        }
        case 'tabs.open': {
          let url: URL;
          try {
            url = new URL(request.url);
          } catch {
            return failure('invalid-args', `${request.url} is not an address.`);
          }
          if (url.protocol !== 'https:' && url.protocol !== 'http:') return failure('invalid-args', 'A tab opens only an HTTP or HTTPS address.');
          if (!this.#desktop) return failure('not-available', 'cadflow has no tabs here.');
          const mine = this.#tabsOpened.get(id) ?? new Set();
          this.#tabsOpened.set(id, mine);
          const open = new Set(this.#desktop.tabs());
          for (const tab of mine) if (typeof tab === 'number' && !open.has(tab)) mine.delete(tab);
          if (mine.size >= mostTabsOpen)
            return failure('not-allowed', `${id} has ${mostTabsOpen} tabs it opened still open. Close one to let it open another.`);
          const opening = Symbol(url.href);
          mine.add(opening);
          try {
            const tab = await this.#desktop.openTab(url.href);
            mine.add(tab);
            return { value: tab };
          } finally {
            mine.delete(opening);
          }
        }
      }
    } catch (error) {
      return { error: failureOf(error, request.name) };
    }
  }

  // A tab a caller named, as the page packages know; one with no page yet is no page (-1), never the tab on screen.
  #pageOf(tab: number | undefined): number | undefined {
    return tab === undefined ? undefined : (this.#desktop?.pageOf(tab) ?? -1);
  }

  // Where a page command acts, as asked: the tab named, or the tab on screen.
  #aim({ tab }: Asked): PageTarget | null {
    return this.pages.target(this.#pageOf(tab));
  }

  // A command in a tab waits for its package to start there and for Onshape to open the document,
  // which says the place it can run in. A command answers only the errors commands.run lists.
  #commandReady(pkg: string, page: number | undefined): Promise<void> | null {
    return (
      this.pages.ready(pkg, true, page)?.catch((error: unknown) => {
        throw error instanceof OperationError && error.code !== 'failed' ? new OperationError('not-available', error.message) : error;
      }) ?? null
    );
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
            ...(c.args ? { args: c.args } : {}),
            ...(c.defaults ? { defaults: c.defaults } : {}),
            ...(c.result ? { result: c.result } : {}),
            ...(c.picks ? { picks: Object.keys(c.picks) } : {}),
            ...(takes(c) ? { takes: takes(c) } : {}),
            // A command in the app place runs in the package's host, with or without a tab.
            ...(c.places.includes('app')
              ? {
                  available: () => this.#active.has(p.id) && this.hosts.usable(p.id),
                  unavailable: () =>
                    this.#notRunning(p, c.title) ?? {
                      code: 'not-available',
                      message: `${c.title} cannot run: ${this.hosts.state(p.id)?.problem ?? `${m.name}'s host is off.`}`,
                    },
                  run: (args: JsonObject, _at: unknown, from: string | undefined) => this.#forHost(p.id, () => this.hosts.run(p.id, c.id, args, from)),
                }
              : {
                  inTab: true,
                  available: ({ tab }: Asked) => this.pages.canRun(p.id, c.places, this.#pageOf(tab)),
                  unavailable: ({ tab }: Asked) => this.#notRunning(p, c.title) ?? this.pages.whyNot(p.id, c.title, c.places, this.#pageOf(tab)),
                  ready: ({ tab }: Asked) => this.#commandReady(p.id, this.#pageOf(tab)),
                  capture: (asked: Asked) => this.#aim(asked),
                  run: (args: JsonObject, at: unknown, from: string | undefined) => this.pages.run(p.id, c.id, args, at as PageTarget | null, from),
                }),
          }),
        );
      }
      // Each panel's commands run in the tab like the package's own; the page draws or closes it.
      for (const c of panelCommandsOf(m)) {
        removes.push(
          this.#commands.register({
            id: c.id,
            title: c.title,
            package: p.id,
            ...(c.keys ? { keys: c.keys } : {}),
            inTab: true,
            available: ({ tab }: Asked) =>
              this.pages.canRun(p.id, ['onshape'], this.#pageOf(tab)) && this.pages.panelOpen(p.id, c.panel, this.#pageOf(tab)) === c.open,
            unavailable: ({ tab }: Asked) =>
              this.#notRunning(p, c.title) ??
              this.pages.whyNot(p.id, c.title, ['onshape'], this.#pageOf(tab)) ?? {
                code: 'not-available',
                message: `${c.title} cannot run: the panel is ${c.open ? 'not open' : 'open already'}.`,
              },
            ready: ({ tab }: Asked) => this.#commandReady(p.id, this.#pageOf(tab)),
            capture: (asked: Asked) => this.#aim(asked),
            run: (args: JsonObject, at: unknown, from: string | undefined) => this.pages.run(p.id, c.id, args, at as PageTarget | null, from),
          }),
        );
      }
      // Each tab of its own gets a show and a close command, as a panel does.
      const on = () => this.#active.has(p.id);
      for (const { id, title, keys, page, open } of tabCommandsOf(m)) {
        const url = packageTabUrl(p.id, page);
        removes.push(
          open
            ? this.#commands.register({
                id,
                title,
                package: p.id,
                available: () => on() && this.ownTabs.isOpen(url),
                unavailable: () => this.#notRunning(p, title) ?? { code: 'not-available', message: `${title} cannot run: the tab is not open.` },
                run: () => this.ownTabs.close(url),
              })
            : this.#commands.register({
                id,
                title,
                package: p.id,
                ...(keys ? { keys } : {}),
                available: on,
                unavailable: () => this.#notRunning(p, title),
                run: () => this.ownTabs.show(url),
              }),
        );
      }
      p.removeCommands = removes;
    } catch (error) {
      for (const remove of removes) remove();
      p.problem = { file: `${p.entry.where}/manifest.json`, message: String((error as Error).message) };
      this.#log('error', p.id, p.problem.message);
    }
  }

  #teardown(p: Installed): void {
    for (const remove of p.removeCommands ?? []) remove();
    p.removeCommands = null;
    p.removeSettings?.();
    p.removeSettings = null;
  }

  #save(edit: (file: PackagesFile) => Edit | Edit[]): void {
    let text: string;
    try {
      text = this.#file.update((current) => edit(this.#parse(current)));
    } catch (error) {
      if (error instanceof OperationError) throw error;
      throw new OperationError('not-saved', error instanceof Error ? error.message : String(error));
    }
    if (this.#holding) return;
    const was = [...this.#on];
    const folders = [...this.#folders];
    this.#readOn(text);
    // A folder added or forgotten is read from disk; the rest stay as read.
    const same = folders.length === this.#folders.length && folders.every((path, index) => path === this.#folders[index]);
    this.#apply(same ? this.#installed.map((p) => p.entry) : this.#read());
    this.#watchFolders();
    this.#announce(was);
  }

  // Tells packages which were turned on or off, by the packages screen, a program or a hand edit.
  #announce(was: readonly string[]): void {
    for (const id of new Set([...was, ...this.#on])) {
      if (was.includes(id) !== this.#on.includes(id)) this.pages.emit('package.changed', { package: id, on: this.#on.includes(id) });
    }
  }

  /**
   * The package `id` needs that needs it back, directly or through others, optionally or not, if
   * one does. cadflow refuses such a loop: no package in it could start first, and it could not
   * say which of them to restart when one changes.
   */
  #loopBack(id: string, among: ReadonlySet<string>): string | null {
    const seen = new Set<string>();
    const reaches = (at: string): boolean =>
      (this.#find(at)?.entry.manifest?.needs ?? []).some((need) => {
        if (!among.has(need.id)) return false;
        if (need.id === id) return true;
        if (seen.has(need.id)) return false;
        seen.add(need.id);
        return reaches(need.id);
      });
    return (this.#find(id)?.entry.manifest?.needs ?? []).find((need) => among.has(need.id) && (need.id === id || reaches(need.id)))?.id ?? null;
  }

  // The packages that are on and can be used: those a loop of needs is looked for among, since a
  // package that is off runs nothing and cannot stop another.
  #usableOn(on: readonly string[] = this.#on): Set<string> {
    return new Set(
      on.filter((id) => {
        const p = this.#find(id);
        return p?.entry.manifest && !p.problem && p.removeSettings;
      }),
    );
  }

  #loopMessage(id: string, back: string): string {
    const name = (each: string) => this.#find(each)?.entry.manifest?.name ?? each;
    return `${name(id)} needs ${name(back)}, which needs it back, so neither can start first. Packages cannot need each other, even optionally.`;
  }

  // Why a package that is on does not run: a loop of packages that need each other, or the first
  // package it requires that does not run.
  #waitingFor(id: string, needs: { id: string; optional: boolean }[]): string | null {
    const back = this.#loopBack(id, this.#usableOn());
    if (back) return this.#loopMessage(id, back);
    const need = needs.find((n) => !n.optional && !this.#active.has(n.id));
    if (!need) return null;
    const found = this.#find(need.id);
    const name = found?.entry.manifest?.name ?? need.id;
    const why = !found
      ? 'which is not in the packages folder'
      : !found.entry.manifest || found.problem
        ? 'which cannot be used'
        : !this.#on.includes(need.id)
          ? 'which is off'
          : 'which is waiting for another package';
    return `It needs ${name}, ${why}. It runs once ${name} does.`;
  }

  #stateOf(p: Installed): PackageInfo['state'] {
    const m = p.entry.manifest;
    if (!m || p.problem) return 'invalid';
    if (!this.#on.includes(p.id)) return 'off';
    if (!this.#active.has(p.id) && this.#waitingFor(p.id, m.needs)) return 'waiting';
    return this.pages.failure(p.id) ? 'failed' : 'on';
  }

  /**
   * Why a package's command cannot run anywhere: package-off for one turned off or that cannot be
   * used, not-available for one that waits for another. A failure is a tab's, so the tab says it.
   */
  #notRunning(p: Installed, title: string): { code: string; message: string } | undefined {
    const state = this.#stateOf(p);
    if (state === 'on' || state === 'failed') return undefined;
    return {
      code: state === 'waiting' ? 'not-available' : 'package-off',
      message: `${title} cannot run: ${p.entry.manifest?.name ?? p.id} ${offWords[state]}.`,
    };
  }

  #info(p: Installed): PackageInfo {
    const m = p.entry.manifest;
    const on = this.#on.includes(p.id);
    const failed = m ? this.pages.failure(p.id) : undefined;
    const waiting = m && on && !p.problem && !this.#active.has(p.id) ? this.#waitingFor(p.id, m.needs) : null;
    const problem =
      p.problem ??
      (failed ? { file: failed.file ?? `${p.entry.where}/${m?.page}`, ...(failed.line ? { line: failed.line } : {}), message: failed.message } : null);
    const keysOf = (command: string) => this.#keymap.bindings.filter((b) => b.command === command && b.runs && !b.args).map((b) => b.keys);
    return {
      id: p.id,
      name: m?.name ?? p.entry.folder,
      version: m?.version ?? '',
      developer: m?.developer ?? '',
      description: m?.description ?? '',
      folder: p.entry.where,
      on,
      state: this.#stateOf(p),
      // Waiting is about other packages, not a file of this one.
      ...(waiting && !p.problem ? { problem: waiting } : problem ? { problem: problemText(problem) } : {}),
      commands: [
        ...(m?.commands ?? []).map((c) => ({ id: c.id, title: c.title, places: c.places, keys: on ? keysOf(c.id) : (c.keys ?? []) })),
        // A tab opens from anywhere.
        ...(m ? tabCommandsOf(m) : []).map((c) => ({ id: c.id, title: c.title, places: ['app' as const], keys: on ? keysOf(c.id) : (c.keys ?? []) })),
      ],
      settings: (m?.settings ?? []).map((s) => ({ id: s.id, title: s.title, secret: s.type === 'secret' })),
      functions: (m?.functions ?? []).map((f) => ({ id: f.id, description: f.description })),
      events: (m?.events ?? []).map((e) => ({ id: e.id, kind: e.kind })),
      needs: (m?.needs ?? []).map((n) => ({ id: n.id, optional: n.optional })),
      ...(m && m.proposes.length > 0 ? { proposes: m.proposes } : {}),
      outside: this.#outside.includes(p.id),
      reaches: m ? reachesOf(m).map((reach) => reach.text) : [],
      ...(this.hosts.state(p.id) ? { host: this.hosts.state(p.id) } : {}),
      source: p.entry.release
        ? { type: 'github', repo: p.entry.release.repo, tag: p.entry.release.tag }
        : p.entry.inPlace
          ? { type: 'folder', path: p.entry.path }
          : { type: 'copied' },
      ...(this.waitingUpdate(p.id) ? { update: this.waitingUpdate(p.id) } : {}),
      ...(this.refusedUpdate(p.id) ? { refused: this.refusedUpdate(p.id) } : {}),
    };
  }
}

// Why a package's declared command is not in the registry, by the package's state.
const offWords: Record<'off' | 'waiting' | 'invalid', string> = {
  off: 'is turned off',
  waiting: 'waits for a package it requires',
  invalid: 'cannot be used: its manifest has a mistake',
};

/** A typed command's required arguments that have no default: what the palette's form asks for and a key's preset must give. */
const takes = (c: Manifest['commands'][number]): string | undefined => {
  const needed = (c.args?.required ?? []).filter((name) => !c.defaults || !Object.hasOwn(c.defaults, name));
  return needed.length > 0 ? needed.join(', ') : undefined;
};

/** Every command a manifest adds: its own, and the show and close commands of its panels and tabs, each with where it works. */
function declaredCommands(m: Manifest): {
  id: string;
  title: string;
  places: Place[];
  args?: ValueType;
  defaults?: Record<string, string | number | boolean>;
  result?: ValueType;
  picks?: Record<string, 'edges'>;
}[] {
  return [
    ...m.commands,
    ...panelCommandsOf(m).map((c) => ({ id: c.id, title: c.title, places: ['onshape' as const] })),
    // A tab opens from anywhere.
    ...tabCommandsOf(m).map((c) => ({ id: c.id, title: c.title, places: ['app' as const] })),
  ];
}

/** The command that shows each of the package's own tabs and the one that closes it, which runs only while it is open. */
function tabCommandsOf(m: Manifest): { id: string; title: string; page: string; open: boolean; keys?: string[] }[] {
  return m.tabs.flatMap((tab) => {
    const [show, close] = panelCommands(tab.id);
    return [
      { id: show, title: `Show ${tab.title}`, page: tab.page, open: false, ...(tab.keys ? { keys: tab.keys } : {}) },
      { id: close, title: `Close ${tab.title}`, page: tab.page, open: true },
    ];
  });
}

/** The command that shows each panel and the one that closes it, which run only while it is shut or open. */
function panelCommandsOf(m: Manifest): { id: string; title: string; panel: string; open: boolean; keys?: string[] }[] {
  return m.panels.flatMap((panel) => {
    const [show, close] = panelCommands(panel.id);
    return [
      { id: show, title: `Show ${panel.title}`, panel: panel.id, open: false, ...(panel.keys ? { keys: panel.keys } : {}) },
      { id: close, title: `Close ${panel.title}`, panel: panel.id, open: true },
    ];
  });
}
