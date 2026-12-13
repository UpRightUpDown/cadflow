import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { problemText } from '@cadflow/contracts/operations';
import type { PackageInfo, PackageSource } from '@cadflow/contracts/package';
import { repoOf, type GitHub, type Release } from './github.ts';
import { writeWhole } from './jsonc-file.ts';
import { OperationError } from './operations.ts';
import { reachesOf, readPackage, releaseRecord, type PackageEntry, type ReleaseRecord } from './package-folder.ts';
import type { Packages } from './packages.ts';
import type { Settings } from './settings.ts';
import { readZip } from './zip.ts';

type Level = 'info' | 'warn' | 'error';

/** An install or update that waits for the person to agree. */
interface Waiting {
  id: string;
  kind: 'install' | 'update';
  /** The package as read where it waits: unpacked in the staging folder, or the folder the person picked. */
  entry: PackageEntry;
  /** The folder it was unpacked into, which is cadflow's to move or delete; null for a picked folder. */
  staged: string | null;
  release: Release | null;
  /** GitHub's id for the repository the release came from, recorded with it; null for a picked folder. */
  repositoryId: number | null;
  source: Exclude<PackageSource, { type: 'copied' }>;
  /** What an update asks for that the installed version does not. */
  more: string[];
  /** Names exactly what waits, so the person agrees to what they saw and nothing else. */
  review: string;
}

// The review value of a waiting package: where it comes from, and its manifest, code and archive.
const reviewOf = (entry: PackageEntry, release: Release | null, source: PackageSource) =>
  createHash('sha256').update(`${JSON.stringify(source)}\0${JSON.stringify(entry.manifest)}\0${entry.code}\0${release?.sha512 ?? ''}`).digest('hex').slice(0, 24);

const hex = () => randomBytes(6).toString('hex');

/**
 * Gets packages from GitHub releases and from folders, keeps them up to date, and removes them.
 * Each install or update finishes whole or changes nothing:
 * a release is downloaded, checked and unpacked into the user folder's `.staging`, then moved
 * into the packages folder by renaming, with the version it replaces set aside until the new one
 * is in place. Work runs one piece at a time, so two never move the same folder.
 */
export class PackageInstalls {
  readonly #staging: string;
  readonly #packages: Packages;
  readonly #settings: Settings;
  readonly #github: GitHub;
  readonly #log: (level: Level, source: string, message: string) => void;
  readonly #onChange: () => void;
  readonly #rename: (from: string, to: string) => void;
  readonly #waiting = new Map<string, Waiting>();
  // GitHub's tag for each repository's last answer that was dealt with, so a check that finds the
  // same release again costs nothing against GitHub's limit on requests.
  readonly #etags = new Map<string, string>();
  // Why the last check refused each package's update, by package id, until a check finds otherwise.
  readonly #refused = new Map<string, string>();
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: {
    userFolder: string;
    packages: Packages;
    settings: Settings;
    github: GitHub;
    log: (level: Level, source: string, message: string) => void;
    onChange: () => void;
    rename?: (from: string, to: string) => void;
  }) {
    this.#staging = join(options.userFolder, '.staging');
    this.#packages = options.packages;
    this.#settings = options.settings;
    this.#github = options.github;
    this.#log = options.log;
    this.#onChange = options.onChange;
    this.#rename = options.rename ?? renameSync;
    this.#packages.waitingUpdate = (id) => {
      const waiting = this.#waiting.get(id);
      if (waiting?.kind !== 'update' || !waiting.release) return undefined;
      return { version: waiting.entry.manifest!.version, tag: waiting.release.tag, reaches: waiting.more, review: waiting.review };
    };
    this.#packages.refusedUpdate = (id) => this.#refused.get(id);
    this.#recover();
  }

  /** The installs that wait for the person to review and agree, as they will be installed. */
  get waiting(): PackageInfo[] {
    return [...this.#waiting.values()].filter((w) => w.kind === 'install').map((w) => this.#packages.review(w.entry, w.source, w.review));
  }

  /**
   * Gets a package ready to install from a GitHub repository's latest release or from a folder,
   * and keeps it waiting for the person. Nothing in the packages folder or
   * packages.json changes until `agree`.
   */
  install(from: string): Promise<PackageInfo> {
    return this.#serial(async () => {
      const text = from.trim();
      const waiting = isAbsolute(text) ? this.#fromFolder(text) : await this.#fromGitHub(text);
      this.#onChange();
      return this.#packages.review(waiting.entry, waiting.source, waiting.review);
    });
  }

  /**
   * Installs a waiting package and turns it on, or applies a waiting update. `review` names what
   * the person saw: if something else waits now, it is refused, so only what they saw goes in.
   */
  agree(id: string, review?: string): Promise<PackageInfo> {
    return this.#serial(async () => {
      const waiting = this.#waiting.get(id);
      if (!waiting) throw new OperationError('nothing-waiting', `No install or update of ${id} waits for you.`);
      const name = waiting.entry.manifest!.name;
      if (review !== undefined && review !== waiting.review) {
        throw new OperationError('changed', `What waits for ${name} has changed since you saw it: ${waiting.source.type === 'github' ? `${waiting.source.repo} ${waiting.source.tag}` : waiting.entry.path}. Review it again.`);
      }
      if (waiting.kind === 'update') {
        // An update that waited is applied only while its address still holds the repository it
        // came from, as one applied at once is. Refused, it goes, and the next check finds it again.
        const { repo } = waiting.release!;
        if ((await this.#github.repositoryId(repo)) !== waiting.repositoryId) {
          this.#etags.delete(repo);
          this.#drop(id);
          const refusal = this.#refuse(id, name, repo);
          this.#onChange();
          throw refusal;
        }
        // Declining does not wait its turn, so it may have dropped this update during the read.
        if (this.#waiting.get(id) !== waiting) throw new OperationError('nothing-waiting', `No update of ${name} waits for you any more.`);
        this.#swap(waiting);
        this.#waiting.delete(id);
        this.#packages.load();
      } else {
        this.#mustBeNew(id);
        if (!waiting.staged) this.#unchanged(waiting);
        this.#installAndTurnOn(waiting);
      }
      this.#log('info', 'packages', `${waiting.kind === 'update' ? 'Updated' : 'Installed'} ${name} ${waiting.entry.manifest!.version} from ${this.#from(waiting.source)}.`);
      this.#onChange();
      return this.#packages.info(id);
    });
  }

  // Installs and turns on as one step: if it cannot be turned on, as when packages.json
  // has a mistake or a package it requires is missing, the install is taken back and the review waits.
  #installAndTurnOn(waiting: Waiting): void {
    // What can stop it turning on is checked before anything is placed.
    this.#packages.checkTurnOn(waiting.entry.manifest!);
    // Until the install stands, no tab starts the package and its renamed settings keep their old
    // ids, so taking it back leaves settings.json alone. Once it stands, the values carry and tabs
    // start it with them.
    this.#packages.installing = waiting.id;
    let placed: string | null = null;
    let added = false;
    try {
      placed = waiting.staged ? this.#place(waiting) : null;
      if (!placed) {
        this.#packages.addFolder(waiting.entry.path);
        added = true;
      }
      this.#packages.load();
      this.#packages.turnOn(waiting.id);
    } catch (error) {
      if (placed) {
        try {
          this.#move(placed, waiting.staged!, `${waiting.id} could not be taken back`);
        } catch (back) {
          this.#log('error', 'packages', `${(back as Error).message} It stays installed and off. It could not be turned on: ${String((error as Error).message)}`);
          this.#waiting.delete(waiting.id);
          throw back;
        }
      }
      this.#packages.installing = null;
      // Only cadflow's own entry goes; everything else in packages.json stays as it is.
      if (added) this.#packages.dropFolder(waiting.entry.path);
      this.#packages.load();
      throw error;
    } finally {
      this.#packages.installing = null;
    }
    this.#settings.carry(waiting.entry.manifest!.settings.map((s) => s.id));
    this.#packages.load();
    this.#waiting.delete(waiting.id);
  }

  // A picked folder is read again as the person agrees: one that changed since the review is
  // refused, and waits again as it is now.
  #unchanged(waiting: Waiting): void {
    const now: PackageEntry = { ...readPackage(waiting.entry.path, waiting.entry.path, waiting.entry.path), inPlace: true };
    const same = (e: PackageEntry) => `${JSON.stringify(e.manifest)}\0${e.code}`;
    if (same(now) === same(waiting.entry)) return;
    if (now.manifest?.id === waiting.id) this.#waiting.set(waiting.id, { ...waiting, entry: now, review: reviewOf(now, null, waiting.source) });
    else this.#drop(waiting.id);
    this.#onChange();
    throw new OperationError('changed', `${waiting.entry.path} changed since you reviewed it. Review it again.`);
  }

  /** Drops a waiting install or update. A declined update is found again by the next check. */
  decline(id: string): void {
    const waiting = this.#waiting.get(id);
    if (!waiting) throw new OperationError('nothing-waiting', `No install or update of ${id} waits for you.`);
    // Without the tag of the answer that found it, the next check reads the release again.
    if (waiting.kind === 'update' && waiting.release) this.#etags.delete(waiting.release.repo);
    this.#drop(id);
    this.#onChange();
  }

  /**
   * Removes a package: off, and its folder gone from the packages folder; a folder the person picked
   * is only forgotten. Its settings' values stay unless `settings` is true.
   */
  remove(id: string, settings: boolean): Promise<void> {
    return this.#serial(async () => {
      const entry = this.#packages.entry(id);
      if (!entry && !this.#packages.list().some((p) => p.id === id)) throw new OperationError('package-not-found', `There is no package ${id} to remove.`);
      // Only a folder inside the packages folder is cadflow's to delete; any other is only forgotten.
      const ours = entry !== undefined && !entry.inPlace && resolve(dirname(entry.path)) === resolve(this.#packages.folder);
      // Its settings: those it declares, those any version of it declared, and those kept from an
      // earlier removal, each starting with its own id, as every id it declares must.
      const owned = [...new Set([...declared(entry?.manifest?.settings ?? []), ...(entry?.release?.settings ?? []), ...this.#packages.kept(id)])].filter((s) => s.startsWith(`${id}.`));
      const name = entry?.manifest?.name ?? id;
      // Its secrets go first, even when its settings stay: they were given to this package, and one
      // installed later from anywhere can take its id. If they cannot, nothing else moves, so
      // removing it again clears them.
      let cleared: boolean;
      try {
        cleared = this.#settings.forgetSecretsOf(id);
      } catch (error) {
        throw new OperationError('not-saved', `${name} was not removed, since its secrets could not be checked or cleared: ${(error as Error).message} Removing it again tries again.`);
      }
      // packages.json next, in one save: off, forgotten, and the ids of its settings kept. If that
      // fails, nothing but its secrets has moved; if the folder then cannot move, the package goes
      // back on. Tabs and packages hear of it only once it stands, so a removal undone changes nothing
      // else. Whatever fails, the person hears that its secrets are gone.
      try {
        this.#packages.hold(() => {
          const was = this.#packages.forget(id, entry && !ours ? entry.path : undefined, owned);
          if (!ours) return;
          const aside = join(this.#staging, `${basename(entry.path)}.${hex()}${removed}`);
          try {
            mkdirSync(this.#staging, { recursive: true });
            this.#move(entry.path, aside, `${name} could not be removed`);
          } catch (error) {
            const why = error instanceof OperationError ? error.message.replace(/ Nothing changed\.$/, '') : `${name} could not be removed: ${(error as Error).message}.`;
            // It goes back as it was: on and allowed outside as before. Removing it again retries.
            try {
              this.#packages.restore(id, was);
            } catch (back) {
              throw new OperationError('not-saved', `${why} It is off, and could not be turned back on: ${(back as Error).message}`);
            }
            throw new OperationError('not-saved', `${why} ${cleared ? 'Only its secrets are cleared' : 'Nothing changed'}${settings ? ', and its settings stay' : ''}.`);
          }
          this.#clear(aside);
        });
      } catch (error) {
        if (!cleared || !(error instanceof Error) || /secrets are cleared/i.test(error.message)) throw error;
        throw new OperationError(error instanceof OperationError ? error.code : 'not-saved', `${error.message} ${name} is not removed, but its secrets are cleared.`, { cause: error });
      } finally {
        this.#onChange();
      }
      if (this.#waiting.get(id)?.kind === 'update') this.#drop(id);
      this.#refused.delete(id);
      if (settings) {
        try {
          this.#settings.forget(owned);
        } catch (error) {
          throw new OperationError('not-saved', `${entry?.manifest?.name ?? id} is removed, but its settings could not be: ${(error as Error).message} Their ids stay in packages.json, so removing it with its settings later clears them.`);
        }
        // Cleared: their ids need not be kept.
        this.#packages.forget(id, undefined, null);
      }
      this.#log('info', 'packages', `Removed ${entry?.manifest?.name ?? id}${settings ? ' and its settings' : ''}.`);
    });
  }

  /** Public repositories marked as cadflow packages, each saying whether its package is installed. */
  async search(words: string, options: { private?: boolean } = {}): Promise<{ repo: string; description: string; stars: number; installed: boolean }[]> {
    const installed = new Set(this.#packages.entries().flatMap(({ entry }) => (entry.release ? [entry.release.repo.toLowerCase()] : [])));
    return (await this.#github.search(words, options)).map((found) => ({ ...found, installed: installed.has(found.repo.toLowerCase()) }));
  }

  /**
   * Looks for a newer release of every package installed from GitHub. One that asks for
   * nothing more than the installed version replaces it; one that asks for more waits. A failure
   * leaves that package as it was.
   */
  checkUpdates(): Promise<{ updated: string[]; waiting: string[]; failed: { id: string; message: string }[] }> {
    return this.#serial(async () => {
      const result = { updated: [] as string[], waiting: [] as string[], failed: [] as { id: string; message: string }[] };
      let changed = false;
      for (const { id, entry } of this.#packages.entries()) {
        const installed = entry.release;
        if (!installed || entry.inPlace || !entry.manifest) continue;
        const refused = this.#refused.get(id);
        try {
          // A package installed before cadflow recorded repository ids takes this check on trust,
          // once: the id read now is recorded, and every later update must come from it.
          let known = installed.repositoryId;
          const trusted = known === undefined;
          if (known === undefined) {
            known = await this.#github.repositoryId(installed.repo);
            writeRecord(entry.path, { ...installed, repositoryId: known });
            this.#packages.load();
            this.#log('info', 'packages', `Recorded GitHub's id for ${installed.repo}, where ${entry.manifest.name} updates from.`);
          }
          // The release is read by the repository's id, never by its address.
          let release: Release | null;
          try {
            release = await this.#github.latest(installed.repo, known, this.#etags.get(installed.repo));
          } catch (error) {
            // The id answers nothing, as when the repository was deleted: the address says whether
            // another repository took its place.
            const now = error instanceof OperationError && error.code === 'no-release' ? await this.#github.repositoryId(installed.repo).catch(() => known) : known;
            throw now === known ? error : this.#refuse(id, entry.manifest.name, installed.repo);
          }
          const held = this.#waiting.get(id);
          if (!release || release.sha512 === installed.sha512 || (held?.kind === 'update' && held.release?.sha512 === release.sha512)) {
            this.#refused.delete(id);
            if (release?.etag) this.#etags.set(installed.repo, release.etag);
            if (held?.kind === 'update') result.waiting.push(id);
            continue;
          }
          // Before every update, the address must still hold the repository the package came from.
          // A rename or a transfer keeps the id, and GitHub redirects the old address to it.
          if (!trusted && (await this.#github.repositoryId(installed.repo)) !== known) throw this.#refuse(id, entry.manifest.name, installed.repo);
          this.#refused.delete(id);
          const next = await this.#stage(release);
          try {
            if (next.manifest!.id !== id) throw new OperationError('invalid', `${release.repo} ${release.tag} holds the package ${next.manifest!.id}, not ${id}.`);
            const kinds = new Set(reachesOf(entry.manifest).map((reach) => reach.kind));
            const more = reachesOf(next.manifest!).filter((reach) => !kinds.has(reach.kind)).map((reach) => reach.text);
            const waiting: Waiting = { id, kind: 'update', entry: next, staged: next.path, release, repositoryId: known, source: { type: 'github', repo: release.repo, tag: release.tag }, more, review: reviewOf(next, release, { type: 'github', repo: release.repo, tag: release.tag }) };
            if (more.length > 0) {
              this.#hold(waiting);
              result.waiting.push(id);
              this.#log('info', 'packages', `${next.manifest!.name} ${next.manifest!.version} waits for you: it asks for more than the installed version.`);
            } else {
              this.#swap(waiting);
              if (held) this.#drop(id);
              this.#packages.load();
              result.updated.push(id);
              this.#log('info', 'packages', `Updated ${next.manifest!.name} to ${next.manifest!.version} from ${release.repo} ${release.tag}.`);
            }
          } catch (error) {
            if (this.#waiting.get(id)?.staged !== next.path) rmSync(next.path, { recursive: true, force: true });
            throw error;
          }
          if (release.etag) this.#etags.set(installed.repo, release.etag);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          result.failed.push({ id, message });
          this.#log('warn', 'packages', `The update check of ${entry.manifest.name} failed, and it is unchanged: ${message}`);
        } finally {
          if (refused !== this.#refused.get(id)) changed = true;
        }
      }
      if (changed || result.updated.length > 0 || result.waiting.length > 0) this.#onChange();
      return result;
    });
  }

  // Refuses an update from another repository at a package's address, with a notice that stays
  // until a check finds the repository it was installed from again.
  #refuse(id: string, name: string, repo: string): OperationError {
    const message = `${name} was not updated: the repository at ${repo} is no longer the one it was installed from. The installed version keeps working.`;
    this.#refused.set(id, message);
    return new OperationError('other-repository', message);
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    // Each piece of work first puts back any version left aside by one before it that failed.
    const run = () => {
      this.#putBack();
      return work();
    };
    const next = this.#queue.then(run, run);
    this.#queue = next.catch(() => {});
    return next;
  }

  async #fromGitHub(text: string): Promise<Waiting> {
    const repo = repoOf(text);
    if (!repo) throw new OperationError('bad-address', `${text} names no GitHub repository. Paste an address such as https://github.com/acme/notes, or owner/repo.`);
    const repositoryId = await this.#github.repositoryId(repo);
    const release = (await this.#github.latest(repo, repositoryId))!;
    const entry = await this.#stage(release);
    const waiting: Waiting = { id: entry.manifest!.id, kind: 'install', entry, staged: entry.path, release, repositoryId, source: { type: 'github', repo, tag: release.tag }, more: [], review: reviewOf(entry, release, { type: 'github', repo, tag: release.tag }) };
    try {
      this.#mustBeNew(waiting.id);
      this.#notWaiting(waiting.id);
    } catch (error) {
      rmSync(entry.path, { recursive: true, force: true });
      throw error;
    }
    this.#hold(waiting);
    return waiting;
  }

  #fromFolder(path: string): Waiting {
    let folder = false;
    try {
      folder = statSync(path).isDirectory();
    } catch {
      // Said below.
    }
    if (!folder) throw new OperationError('bad-address', `There is no folder at ${path}.`);
    const entry: PackageEntry = { ...readPackage(path, path, path), inPlace: true };
    if (!entry.manifest) throw new OperationError('invalid', this.#problem(entry));
    this.#mustBeNew(entry.manifest.id);
    this.#notWaiting(entry.manifest.id);
    const waiting: Waiting = { id: entry.manifest.id, kind: 'install', entry, staged: null, release: null, repositoryId: null, source: { type: 'folder', path }, more: [], review: reviewOf(entry, null, { type: 'folder', path }) };
    this.#hold(waiting);
    return waiting;
  }

  // One review per package: a second would let the person agree to one and get the other.
  #notWaiting(id: string): void {
    if (this.#waiting.has(id)) throw new OperationError('waiting', `${id} already waits for your review. Install it or cancel it first.`);
  }

  // Refuses an id that is installed, or that nests with one, such as acme beside acme.notes, which
  // the packages folder would refuse along with the one installed (see Packages).
  #mustBeNew(id: string): void {
    const clash = this.#packages.entries().find((e) => e.id === id || e.id.startsWith(`${id}.`) || id.startsWith(`${e.id}.`));
    if (!clash) return;
    if (clash.id === id) throw new OperationError('installed', `A package with the id ${id} is installed already. Remove it first, or wait for it to update itself.`);
    throw new OperationError('installed', `${id} and the installed ${clash.id} start the same way, so their names could clash. Remove ${clash.id} first.`);
  }

  // Downloads a release, checks it against its hash, and unpacks it into a folder of its own in
  // the staging folder. Answers the package read there, or throws and leaves nothing behind.
  async #stage(release: Release): Promise<PackageEntry> {
    const data = await this.#github.download(release);
    let files;
    try {
      files = readZip(data);
    } catch (error) {
      throw new OperationError('invalid', `${release.archive} from ${release.repo} ${release.tag} cannot be used: ${error instanceof Error ? error.message : String(error)}`);
    }
    const dir = join(this.#staging, hex());
    try {
      mkdirSync(dir, { recursive: true });
      for (const file of files) {
        const path = resolve(dir, file.path);
        // readZip refused every path that leaves the folder; this holds even if it missed one.
        if (!path.startsWith(dir + sep)) throw new OperationError('invalid', `${file.path} leaves the package folder.`);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, file.data, { flag: 'wx' });
      }
    } catch (error) {
      rmSync(dir, { recursive: true, force: true });
      if (error instanceof OperationError) throw error;
      throw new OperationError('not-saved', `${release.archive} could not be unpacked: ${error instanceof Error ? error.message : String(error)}`);
    }
    const entry = readPackage(dir, basename(dir), `${release.repo} ${release.tag}`);
    if (!entry.manifest) {
      rmSync(dir, { recursive: true, force: true });
      throw new OperationError('invalid', this.#problem(entry));
    }
    return entry;
  }

  #problem(entry: PackageEntry): string {
    const first = entry.problems[0];
    return first ? problemText(first) : `${entry.where} holds no package cadflow can use.`;
  }

  // Keeps one waiting install or update per package: a newer one replaces the one before.
  #hold(waiting: Waiting): void {
    if (this.#waiting.get(waiting.id)?.staged !== waiting.staged) this.#drop(waiting.id);
    this.#waiting.set(waiting.id, waiting);
  }

  #drop(id: string): void {
    const waiting = this.#waiting.get(id);
    this.#waiting.delete(id);
    if (waiting?.staged) rmSync(waiting.staged, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }

  #record(waiting: Waiting): void {
    const { repo, tag, sha512 } = waiting.release!;
    const settings = [...new Set([...(this.#packages.entry(waiting.id)?.release?.settings ?? []), ...declared(waiting.entry.manifest!.settings)])];
    writeRecord(waiting.staged!, { repo, tag, sha512, settings, ...(waiting.repositoryId ? { repositoryId: waiting.repositoryId } : {}) });
  }

  // A new package's folder goes into the packages folder by one rename, under its id, or its id
  // and a number when a folder of that name is there already.
  #place(waiting: Waiting): string {
    this.#record(waiting);
    mkdirSync(this.#packages.folder, { recursive: true });
    let name = waiting.id;
    for (let n = 2; existsSync(join(this.#packages.folder, name)); n++) name = `${waiting.id}-${n}`;
    const target = join(this.#packages.folder, name);
    this.#move(waiting.staged!, target, `${waiting.id} could not be installed`);
    return target;
  }

  // Replaces an installed package's folder with the new version's: the old one is set aside, the new
  // one moved in, and the old one deleted. If the new one cannot move in, the old one goes back.
  #swap(waiting: Waiting): void {
    const current = this.#packages.entry(waiting.id);
    if (!current?.release || current.inPlace) throw new OperationError('not-saved', `${waiting.id} is no longer installed from GitHub. Nothing changed.`);
    this.#record(waiting);
    const aside = join(this.#staging, `${basename(current.path)}.${hex()}${previous}`);
    this.#move(current.path, aside, `${waiting.id} could not be updated`);
    try {
      this.#move(waiting.staged!, current.path, `${waiting.id} could not be updated`);
    } catch (error) {
      try {
        this.#move(aside, current.path, `${waiting.id} could not be put back`);
      } catch {
        // Put back before the next piece of work, or by a start: see #putBack.
        setTimeout(() => void this.#serial(async () => {}), 2000).unref();
        throw new OperationError('not-saved', `${(error as Error).message.replace(/ Nothing changed\.$/, '')} The version before is set aside in ${aside}, and cadflow puts it back as soon as it can.`);
      }
      throw error;
    }
    this.#clear(aside);
  }

  // Deletes a folder set aside once the work it was set aside for is done. A mark beside it says so
  // first, so a folder that cannot be deleted yet is never put back; the next start deletes both.
  #clear(path: string): void {
    try {
      rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch (error) {
      this.#log('warn', 'packages', `${path} could not be deleted yet, and is deleted when cadflow next starts: ${String(error)}`);
      try {
        writeFileSync(`${path}${done}`, '');
      } catch (mark) {
        this.#log('error', 'packages', `${path} could not be marked as done: ${String(mark)}`);
      }
    }
  }

  // Windows refuses to rename a folder while another program, such as a virus scanner, has a file
  // in it open for a moment, so a refused rename is tried again a few times.
  #move(from: string, to: string, what: string): void {
    for (let attempt = 0; ; attempt++) {
      try {
        this.#rename(from, to);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt < 4 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
          Atomics.wait(pause, 0, 0, 50);
          continue;
        }
        throw new OperationError('not-saved', `${what}: ${error instanceof Error ? error.message : String(error)}. Nothing changed.`);
      }
    }
  }

  #from(source: Waiting['source']): string {
    return source.type === 'github' ? `${source.repo} ${source.tag}` : source.path;
  }

  // Puts back a version an update set aside and could not put back, unless a mark says its update
  // finished. A removed package is never put back. Answers what else is in the staging folder.
  // At start, the start reads the packages.
  #putBack(atStart = false): string[] {
    let names: string[] = [];
    try {
      names = readdirSync(this.#staging);
    } catch {
      return [];
    }
    const left: string[] = [];
    for (const name of names) {
      const path = join(this.#staging, name);
      const aside = new RegExp(`^(.+)\\.[0-9a-f]{12}\\${previous}$`).exec(name);
      const target = aside ? join(this.#packages.folder, aside[1]!) : null;
      if (!target || names.includes(`${name}${done}`) || existsSync(target)) {
        left.push(name);
        continue;
      }
      try {
        this.#rename(path, target);
        this.#log('warn', 'packages', `An update of ${aside![1]} stopped half way. The version before it is back.`);
        if (!atStart) {
          this.#packages.load();
          this.#onChange();
        }
      } catch (error) {
        this.#log('error', 'packages', `${path} could not be put back yet: ${String(error)}`);
      }
    }
    return left;
  }

  // At start, puts back what an earlier run left half done, then clears the rest of the staging folder.
  #recover(): void {
    const left = this.#putBack(true);
    for (const name of left) rmSync(join(this.#staging, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

const previous = '.previous';
const removed = '.removed';
const done = '.done';

// Writes a package's release record whole: a half-written one would read as no record, and the
// package would stop updating.
function writeRecord(folder: string, record: ReleaseRecord): void {
  writeWhole(join(folder, releaseRecord), `${JSON.stringify(record, null, 2)}\n`);
}

// A package's own setting ids and the old ids they carry values from.
const declared = (settings: readonly { id: string; was?: string | undefined }[]) => settings.flatMap((s) => [s.id, ...(s.was ? [s.was] : [])]);

const pause = new Int32Array(new SharedArrayBuffer(4));
