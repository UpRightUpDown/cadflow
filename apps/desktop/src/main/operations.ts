import { resolve } from 'node:path';
import { allows } from '@cadflow/contracts/operation';
import type { JsonObject } from '@cadflow/contracts/page';
import {
  appQuit,
  layoutGet,
  logsRead,
  tabsClose,
  tabsList,
  tabsMove,
  tabsNavigate,
  tabsOpen,
  tabsReopen,
  tabsScreenshot,
  tabsSwitch,
  type Tab,
} from '@cadflow/contracts/operations';
import {
  commandsDescribe,
  commandsList,
  commandsRun,
  keysAdd,
  keysChange,
  keysList,
  keysRemove,
  settingsChooseFolder,
  settingsList,
  settingsReset,
  settingsSet,
  shellShow,
  windowScreenshot,
} from '@cadflow/contracts/shell';
import {
  functionsCall,
  packagesAllowOutside,
  packagesDocs,
  packagesList,
  packagesMove,
  packagesReload,
  packagesTurnOff,
  packagesTurnOn,
  toolkitChecks,
  type PackageInfo,
} from '@cadflow/contracts/package';
import {
  packagesAgree,
  packagesCheckUpdates,
  packagesChooseFolder,
  packagesDev,
  packagesDecline,
  packagesInstall,
  packagesRemove,
  packagesSearch,
} from '@cadflow/contracts/package-install';
import { packagesEval, packagesLog } from '@cadflow/contracts/package-dev';
import { proposalsApply, proposalsCheck, proposalsDiscard, proposalsGet, proposalsList } from '@cadflow/contracts/proposals';
import { programsApprove, programsDecline, programsList, programsRevoke, programsSetChanges } from '@cadflow/contracts/programs';
import type { Programs } from '@cadflow/control/programs';
import type { Commands } from '@cadflow/runtime/commands';
import type { Keymap } from '@cadflow/runtime/keymap';
import type { Log } from '@cadflow/runtime/log';
import { OperationError, type Operations } from '@cadflow/runtime/operations';
import type { PackageInstalls } from '@cadflow/runtime/package-installs';
import type { Packages } from '@cadflow/runtime/packages';
import type { Settings } from '@cadflow/runtime/settings';
import { addressFor, type SearchEngine } from './address.ts';
import { windowPicture } from './screenshot.ts';
import type { ShellWindow } from './shell-window.ts';

// The browser's operations. The shell's screens call these same ones over IPC.
// Who asked a command to run: the shell's own buttons, or an outside program.
const sourceOf = (caller: { via: string }) => (caller.via === 'shell' ? 'shell' : 'outside');

const secretNeedsFull = "A secret is the person's to give a package or take away, so changing one needs full access.";

export function registerBrowserOperations(
  operations: Operations,
  browser: {
    shell: () => ShellWindow;
    log: Log;
    quit: () => void;
    commands: Commands;
    settings: Settings;
    keymap: Keymap;
    packages: Packages;
    installs: PackageInstalls;
    programs: Programs;
    chooseFolder: (title?: string) => Promise<string | null>;
  },
): void {
  const { shell, log, quit, commands, settings, keymap, packages, installs, programs } = browser;
  const tabs = () => shell().tabs;
  operations.handle(tabsList, () => ({ tabs: tabs().list() }));
  operations.handle(layoutGet, () => ({ layout: tabs().layoutState }));
  operations.handle(tabsOpen, async ({ url }) => {
    const { tab, loaded } = await tabs().load(url);
    // Onshape fills in its document a while after the page loads; only then does the page know where it is.
    const page = loaded ? tabs().contentsOf(tab.id) : null;
    const place = page ? await packages.pages.placeOf(page.id) : null;
    // As the tab is once its place is known. Asked of a window closed meanwhile, tabs() would open another.
    const now = place === null ? tab : (tabs().list().find((open) => open.id === tab.id) ?? tab);
    return { tab: now, ...(place === null ? {} : { place }) };
  });
  operations.handle(tabsSwitch, ({ id }) => ({ tab: tabs().switch(id) }));
  // The shell's buttons and outside control close, reopen, quit and add a package from a folder
  // through the commands, so a package's chain hears them as it hears the keys.
  operations.handle(tabsClose, async ({ id }, caller) => {
    // Checked first, so a wrong id is tab-not-found and no package's chain hears of it.
    if (!tabs().list().some((tab) => tab.id === id)) throw new OperationError('tab-not-found', 'No open tab has that id.');
    const { value, stoppedBy } = await commands.run('tabs.close', { args: { id }, source: sourceOf(caller) }).catch((error: unknown) => {
      // The tab can close while the chain runs.
      throw error instanceof OperationError && error.code === 'not-available' ? new OperationError('tab-not-found', 'No open tab has that id.', { cause: error }) : error;
    });
    const by = stoppedBy ?? (value as { stoppedBy?: string } | undefined)?.stoppedBy;
    return by ? { stoppedBy: by } : {};
  });
  operations.handle(tabsMove, ({ id, index }) => ({ tabs: tabs().move(id, index) }));
  operations.handle(tabsReopen, async (_args, caller) => {
    if (!tabs().canReopen) throw new OperationError('nothing-closed', 'No tab has been closed since cadflow started.');
    const { value, stoppedBy } = await commands.run('tabs.reopen', { source: sourceOf(caller) });
    if (stoppedBy) throw new OperationError('canceled', `${stoppedBy} stopped it.`);
    return { tab: value as Tab };
  });
  operations.handle(tabsNavigate, ({ id, to }) => ({
    tab: tabs().navigate(id, addressFor(to, settings.get('search.engine') as SearchEngine)),
  }));
  operations.handle(tabsScreenshot, ({ id }) => tabs().capture(id));
  operations.handle(windowScreenshot, () => windowPicture(shell()));
  operations.handle(logsRead, (args) => log.read(args));
  operations.handle(appQuit, async (_args, caller) => {
    const { stoppedBy } = await commands.run('app.quit', { source: sourceOf(caller) }).catch(() => (quit(), {} as { stoppedBy?: string }));
    return stoppedBy ? { stoppedBy } : {};
  });

  const openTab = (id: number | undefined) => {
    if (id !== undefined && !tabs().list().some((tab) => tab.id === id)) throw new OperationError('tab-not-found', 'No open tab has that id.');
  };
  operations.handle(commandsList, ({ tab }) => (openTab(tab), { commands: commands.list(keymap.bindings, tab) }));
  operations.handle(commandsDescribe, ({ id }) => {
    const command = packages.describeCommand(id);
    if (!command) throw new OperationError('command-not-found', `There is no command named ${id}.`);
    return { command };
  });
  operations.handle(commandsRun, async ({ id, args, tab }, caller) => {
    // A command that does what an operation does needs that operation's access, however it is asked.
    const needed = commands.access(id);
    if (!allows(caller.access, needed)) throw new OperationError('not-allowed', `${id} needs ${needed} access.`);
    // A tab is looked for only for a command that takes one, so each wrong call answers as runs.start does.
    if (commands.has(id) && commands.inTab(id)) openTab(tab);
    // Just before the command's own code starts, after its chain, a program must still be paired at
    // that access, as for a run. A handler in its chain may catch the refusal; it still stands.
    let refused: OperationError | undefined;
    const program = caller.program;
    const starting = () => {
      if (program !== undefined && !programs.allows(program, needed)) throw (refused = new OperationError('not-allowed', `The program no longer has ${needed} access, so ${id} did not start.`));
    };
    const { value, stoppedBy } = await commands.run(id, { args, source: sourceOf(caller), starting, shown: caller.shows === true, ...(tab === undefined ? {} : { tab }) }).catch((error: unknown) => {
      // The refusal stands over what the chain did next, such as an answer its result does not allow.
      if (refused) throw refused;
      // A command whose package is installed but not on, or went off while its chain ran, says so.
      // So does one whose package cannot be used, whose manifest cadflow could not read.
      const off = error instanceof OperationError && error.code === 'command-not-found' ? (packages.describeCommand(id)?.unavailable ?? packages.unusableOwner(id)) : undefined;
      if (off?.code === 'package-off') throw new OperationError('package-off', off.message, { cause: error });
      // A command's own error, such as a folder that holds no package, is its failure, not a bug in
      // cadflow. The errors commands.run promises, such as the person's refusal, and bad arguments stay as they are.
      if (!(error instanceof OperationError) || error.code in commandsRun.errors) throw error;
      throw new OperationError('failed', error.message, { cause: error });
    });
    if (refused && !stoppedBy) throw refused;
    return { ...(value === undefined ? {} : { result: value as never }), ...(stoppedBy ? { stoppedBy } : {}) };
  });
  operations.handle(packagesList, () => ({ packages: packages.list(), installs: installs.waiting, problems: packages.problems }));
  operations.handle(packagesInstall, async ({ from }, caller) => {
    const review = await installs.install(from);
    // The person sees what a program asked to install, waiting for them on the Packages screen.
    if (caller.via === 'outside') shell().setScreen('packages');
    return { package: review };
  });
  operations.handle(packagesChooseFolder, async (_args, caller) => {
    const { value, stoppedBy } = await commands.run('packages.addFolder', { source: sourceOf(caller) });
    // What the package that stopped it answered is its own, not a package to review.
    if (stoppedBy) return { stoppedBy };
    return value === undefined ? {} : { package: value as PackageInfo };
  });
  // A developer's folder, loaded where it is: read again, turned on, or installed and turned on.
  operations.handle(packagesDev, async ({ folder }, caller) => {
    const path = resolve(folder);
    const run = async (id: string, args: JsonObject) => (await commands.run(id, { args, source: sourceOf(caller) })).value as { package: PackageInfo };
    const loaded = packages.list().find((p) => p.source.type === 'folder' && resolve(p.source.path) === path);
    if (loaded) {
      const { next } = await packages.log(loaded.id, { limit: 1, wait: false });
      return { ...(await run(loaded.on ? 'packages.reload' : 'packages.turnOn', { id: loaded.id })), logAfter: next };
    }
    const waiting = await installs.install(path);
    // Not installed until agreed, so its log starts with it.
    return { ...(await run('packages.agree', { id: waiting.id, ...(waiting.review ? { review: waiting.review } : {}) })), logAfter: -1 };
  });
  operations.handle(packagesDecline, ({ id }) => {
    installs.decline(id);
    return {};
  });
  operations.handle(packagesRemove, async ({ id }) => {
    await installs.remove(id);
    return {};
  });
  operations.handle(packagesSearch, async ({ words }) => ({ results: await installs.search(words) }));
  operations.handle(packagesCheckUpdates, () => installs.checkUpdates());
  // Each runs the command of its name, so the Packages screen and outside control reach the same one.
  for (const definition of [packagesTurnOn, packagesTurnOff, packagesReload, packagesMove, packagesAgree]) {
    operations.handle(definition, async (args, caller) => (await commands.run(definition.name, { args, source: sourceOf(caller) })).value as never);
  }
  operations.handle(packagesAllowOutside, ({ id, allowed }, caller) => {
    // The person's own choice: a program may take it back, never give it to itself.
    if (caller.via === 'outside' && allowed) throw new OperationError('not-allowed', 'Only you can let outside programs call a package, on the Packages screen.');
    return { package: packages.allowOutside(id, allowed) };
  });
  operations.handle(packagesDocs, ({ id }) => packages.docs(id));
  operations.handle(functionsCall, async ({ id, args, tab }) => (await packages.callFunction(id, args ?? {}, tab === undefined ? undefined : tabs().pageOf(tab))) as never);
  operations.handle(packagesLog, async ({ id, ...args }, caller) => {
    const read = await packages.log(id, args);
    // What a failure was given may be a key's preset, which only full access sees.
    return caller.access === 'full' ? read : { ...read, entries: read.entries.map(({ values: _values, ...entry }) => entry) };
  });
  // A program sees the proposals made while its own calls ran; the person sees all of them.
  operations.handle(proposalsList, (_args, caller) => ({ proposals: packages.proposals.list(caller.program) }));
  operations.handle(proposalsGet, ({ id }, caller) => ({ proposal: packages.proposals.get(id, caller.program) }));
  operations.handle(proposalsCheck, async ({ id }, caller) => ({ proposal: await packages.proposals.check(id, caller.program) }));
  operations.handle(proposalsDiscard, ({ id }, caller) => ({ proposal: packages.proposals.discard(id, caller.program) }));
  operations.handle(proposalsApply, ({ id }, caller) => packages.proposals.apply(id, caller.program));
  operations.handle(packagesEval, ({ id, code, tab }) => packages.evaluate(id, code, tabs().pageOf(tab)));
  // Every tab's page is known to packages from the moment it has one; one that is not is not tested.
  operations.handle(toolkitChecks, ({ id }) => packages.pages.checks(tabs().pageOf(id)) ?? { place: 'none' as const, tested: false, checks: [] });
  operations.handle(settingsList, () => ({ settings: settings.list(), problems: settings.problems }));
  operations.handle(settingsSet, ({ id, value }, caller) => {
    // A folder setting gives a package's host the files in it, and a secret is the person's to
    // give a package or take away.
    const type = caller.access === 'full' ? undefined : settings.list().find((s) => s.id === id)?.type;
    if (type === 'folder') throw new OperationError('not-allowed', 'Setting a folder gives a package its files, so it needs full access.');
    if (type === 'secret') throw new OperationError('not-allowed', secretNeedsFull);
    return { setting: settings.set(id, value) };
  });
  operations.handle(settingsChooseFolder, async ({ id }) => {
    const setting = settings.list().find((s) => s.id === id);
    if (!setting) throw new OperationError('setting-not-found', `There is no setting named ${id}.`);
    if (setting.type !== 'folder') throw new OperationError('not-a-folder', `${setting.title} is not a folder setting.`);
    const path = await browser.chooseFolder(`Choose a folder for ${setting.title}`);
    if (path === null) return {};
    try {
      return { setting: settings.set(id, path) };
    } catch (error) {
      if (!(error instanceof OperationError) || error.code !== 'invalid-value') throw error;
      throw new OperationError('invalid-value', `cadflow cannot give ${path} to a package: it holds your user folder or cadflow's profile, or lies inside cadflow's own packages.`);
    }
  });
  operations.handle(settingsReset, ({ id }, caller) => {
    if (caller.access !== 'full' && settings.list().find((s) => s.id === id)?.type === 'secret') throw new OperationError('not-allowed', secretNeedsFull);
    return { setting: settings.reset(id) };
  });
  // A preset is the person's: a program that may only read or act sees that a binding has one, not its values.
  operations.handle(keysList, (_args, caller) => ({
    bindings: caller.access === 'full' ? keymap.bindings : keymap.bindings.map(({ args, ...binding }) => (args ? { ...binding, argsHidden: true as const } : binding)),
    problems: keymap.problems,
  }));
  // A key runs its command as the person, so a program binding one to their answers would answer for them.
  const bindable = (command: string, caller: { via: string }) => {
    if (caller.via === 'outside' && commands.forPerson(command)) throw new OperationError('not-allowed', 'Only you can bind a key to this command, on the Keys screen.');
  };
  operations.handle(keysAdd, ({ keys, command, inText, args }, caller) => {
    bindable(command, caller);
    keymap.add(keys, command, inText, args);
    return {};
  });
  operations.handle(keysChange, ({ command, from, to, source, entry, args }, caller) => {
    bindable(command, caller);
    keymap.change(command, from, to, source, entry, args);
    return {};
  });
  operations.handle(keysRemove, ({ keys, command, source, entry }) => {
    keymap.remove(keys, command, source, entry);
    return {};
  });
  operations.handle(programsList, () => ({ programs: programs.list(), waiting: programs.waiting, problems: programs.problems }));
  operations.handle(programsApprove, ({ access }, caller) => {
    // Only the person pairs a program: a program, even a paired one, never lets another in.
    if (caller.via === 'outside') throw new OperationError('not-allowed', 'Only you can approve a program, on the Programs screen.');
    const program = programs.approve(access);
    log.write('info', 'control', `Paired ${program.name} with ${program.access} access.`);
    return { program };
  });
  operations.handle(programsSetChanges, ({ id, changes, document }, caller) => {
    // A program that could choose would choose to change freely.
    if (caller.via === 'outside') throw new OperationError('not-allowed', 'Only you can choose what a program may do to your models, on the Programs screen.');
    const program = programs.setChanges(id, changes, document);
    log.write('info', 'control', `${program.name} ${changes === null ? 'forgets its choice' : `may ${changes === 'allow' ? 'change' : changes === 'ask' ? 'ask to change' : 'only read'} models`}${document ? ` in ${document.name}` : ''}.`);
    return { program };
  });
  operations.handle(programsDecline, () => {
    programs.decline();
    return {};
  });
  operations.handle(programsRevoke, ({ id }) => {
    const name = programs.list().find((p) => p.id === id)?.name;
    programs.revoke(id);
    log.write('info', 'control', `Unpaired ${name ?? id}.`);
    return {};
  });
  operations.handle(shellShow, ({ screen, search }) => {
    shell().setScreen(screen, search);
    return {};
  });
}
