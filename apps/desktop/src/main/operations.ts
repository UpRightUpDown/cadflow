import {
  appQuit,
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
} from '@cadflow/contracts/package';
import {
  packagesAgree,
  packagesCheckUpdates,
  packagesChooseFolder,
  packagesDecline,
  packagesInstall,
  packagesRemove,
  packagesSearch,
} from '@cadflow/contracts/package-install';
import { allows } from '@cadflow/contracts/operation';
import { packagesEval, packagesLog } from '@cadflow/contracts/package-dev';
import { screenAsk, screenLabel, screenPick, screenProgress, screenRemove, screenUpdate } from '@cadflow/contracts/outside-screen';
import { programsApprove, programsDecline, programsList, programsRevoke, programsSetChanges } from '@cadflow/contracts/programs';
import type { Programs } from '@cadflow/control/programs';
import type { Commands } from '@cadflow/runtime/commands';
import type { Keymap } from '@cadflow/runtime/keymap';
import type { Log } from '@cadflow/runtime/log';
import { OutsideScreen } from '@cadflow/runtime/outside-screen';
import { OperationError, type Operations } from '@cadflow/runtime/operations';
import type { PackageInstalls } from '@cadflow/runtime/package-installs';
import type { Packages } from '@cadflow/runtime/packages';
import type { Settings } from '@cadflow/runtime/settings';
import { addressFor, type SearchEngine } from './address.ts';
import { sayFailure } from './browser-commands.ts';
import { windowPicture } from './screenshot.ts';
import type { ShellWindow } from './shell-window.ts';
import type { GitHubCli } from '@cadflow/runtime/github-cli';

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
    gh: Pick<GitHubCli, 'state'>;
  },
): void {
  const { shell, log, quit, commands, settings, keymap, packages, installs, programs } = browser;
  const tabs = () => shell().tabs;
  operations.handle(tabsList, () => ({ tabs: tabs().list() }));
  operations.handle(tabsOpen, async ({ url }) => ({ tab: await tabs().open(url, { wait: true }) }));
  operations.handle(tabsSwitch, ({ id }) => ({ tab: tabs().switch(id) }));
  // The shell's buttons and outside control close, reopen and quit through the commands, so a
  // package's chain hears them as it hears the keys.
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
    if (stoppedBy) throw new OperationError('cancelled', `${stoppedBy} stopped it.`);
    return { tab: value as Tab };
  });
  operations.handle(tabsNavigate, ({ id, to }) => ({
    tab: tabs().navigate(id, addressFor(to, settings.get('search.engine') as SearchEngine)),
  }));
  operations.handle(tabsScreenshot, ({ id }) => tabs().capture(id));
  operations.handle(windowScreenshot, (_args, caller) => {
    const keepCodePrivate = () => {
      const github = browser.gh.state;
      if (caller.via === 'outside' && github.cli === 'signed-out' && github.code) {
        throw new OperationError('code-on-screen', 'A GitHub sign-in code is on screen, so the window stays private until the sign-in ends.');
      }
    };
    keepCodePrivate();
    // The picture is taken a moment later, and the code may have shown up meanwhile.
    return windowPicture(shell()).finally(keepCodePrivate);
  });
  operations.handle(logsRead, (args) => log.read(args));
  operations.handle(appQuit, async (_args, caller) => {
    // Outside control answers this before it closes, even while cadflow is already closing.
    const { stoppedBy } = await commands.run('app.quit', { source: sourceOf(caller) }).catch(() => (quit(), {} as { stoppedBy?: string }));
    return stoppedBy ? { stoppedBy } : {};
  });

  operations.handle(commandsList, () => ({ commands: commands.list(keymap.bindings) }));
  operations.handle(commandsRun, async ({ id, args }, caller) => {
    const ran = commands.run(id, { args, source: sourceOf(caller) });
    // The shell's palette closes before its command runs, so a failure shows as a key's does.
    if (caller.via === 'shell') ran.catch((error: unknown) => sayFailure({ notice: packages.notice, say: (text, tone) => packages.pages.say(text, tone) }, error));
    const { value, stoppedBy } = await ran;
    return { ...(value === undefined ? {} : { result: value as never }), ...(stoppedBy ? { stoppedBy } : {}) };
  });
  operations.handle(packagesList, () => ({ packages: packages.list(), installs: installs.waiting, problems: packages.problems }));
  operations.handle(packagesInstall, async ({ from }, caller) => {
    const review = await installs.install(from);
    // The person sees what a program asked to install, waiting for them on the Packages screen.
    if (caller.via === 'outside') shell().setScreen('packages');
    return { package: review };
  });
  operations.handle(packagesChooseFolder, async () => {
    const path = await browser.chooseFolder();
    return path === null ? {} : { package: await installs.install(path) };
  });
  operations.handle(packagesAgree, async ({ id, review }) => ({ package: await installs.agree(id, review) }));
  operations.handle(packagesDecline, ({ id }) => {
    installs.decline(id);
    return {};
  });
  operations.handle(packagesRemove, async ({ id, settings: andSettings }) => {
    await installs.remove(id, andSettings);
    return {};
  });
  // Private repositories show only to callers with full access, who can install them anyway; a
  // program the person allowed to read sees public ones, as it did before cadflow could see private ones.
  operations.handle(packagesSearch, async ({ words }, caller) => ({ results: await installs.search(words, { private: allows(caller.access, 'full') }) }));
  operations.handle(packagesCheckUpdates, () => installs.checkUpdates());
  operations.handle(packagesTurnOn, ({ id }) => ({ package: packages.turnOn(id) }));
  operations.handle(packagesTurnOff, ({ id }) => ({ package: packages.turnOff(id) }));
  operations.handle(packagesReload, ({ id }) => ({ package: packages.reload(id) }));
  operations.handle(packagesMove, ({ id, index }) => ({ packages: packages.move(id, index) }));
  operations.handle(packagesAllowOutside, ({ id, allowed }, caller) => {
    // The person's own choice: a program may take it back, never give it to itself.
    if (caller.via === 'outside' && allowed) throw new OperationError('not-allowed', 'Only you can let outside programs call a package, on the Packages screen.');
    return { package: packages.allowOutside(id, allowed) };
  });
  operations.handle(packagesDocs, ({ id }) => packages.docs(id));
  operations.handle(functionsCall, async ({ id, args, tab }) => (await packages.callFunction(id, args ?? {}, tab === undefined ? undefined : (tabs().contentsOf(tab)?.id ?? null))) as never);
  operations.handle(packagesLog, ({ id, ...args }) => packages.log(id, args));
  operations.handle(packagesEval, async ({ id, code, tab }) => {
    let page: number | null;
    try {
      page = tabs().contentsOf(tab)?.id ?? null;
    } catch (error) {
      if (error instanceof OperationError && error.code === 'no-tab') throw new OperationError('not-available', error.message);
      throw error;
    }
    if (page === null) throw new OperationError('not-available', 'That tab has no page yet: switch to it first.');
    const result = await packages.evaluate(id, code, page);
    return result === undefined ? {} : { result: result as never };
  });
  // What outside programs show in a tab. What a program showed goes when the person unpairs it.
  const outsideScreen = new OutsideScreen(packages.pages);
  programs.subscribe(() => outsideScreen.unpaired(new Set(programs.list().map((p) => p.id))));
  const pageOf = (tab: number | undefined) => {
    if (tab !== undefined && !tabs().list().some((t) => t.id === tab)) throw new OperationError('tab-not-found', 'No open tab has that id.');
    if (tab === undefined) return tabs().activeContents()?.id ?? null;
    const contents = tabs().contentsOf(tab);
    if (!contents) throw new OperationError('not-available', 'That tab has no page yet: switch to it first.');
    return contents.id;
  };
  operations.handle(screenAsk, ({ tab, ...args }) => outsideScreen.ask(pageOf(tab), 'ask', args) as never);
  operations.handle(screenPick, ({ tab, ...args }) => outsideScreen.ask(pageOf(tab), 'pick', args as never) as never);
  operations.handle(screenProgress, ({ tab, ...args }, caller) => outsideScreen.show(pageOf(tab), 'progress', args, caller.program));
  operations.handle(screenLabel, ({ tab, ...args }, caller) => outsideScreen.show(pageOf(tab), 'label', args as never, caller.program));
  operations.handle(screenUpdate, async ({ id, ...args }, caller) => (await outsideScreen.update(id, args as never, caller.program), {}));
  operations.handle(screenRemove, async ({ id }, caller) => (await outsideScreen.remove(id, caller.program), {}));
  operations.handle(toolkitChecks, ({ id }) => {
    const contents = tabs().contentsOf(id);
    const found = contents ? packages.pages.checks(contents.id) : null;
    if (!found) throw new OperationError('not-available', 'That tab has no page yet: switch to it first.');
    return found;
  });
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
  operations.handle(keysList, () => ({ bindings: keymap.bindings, problems: keymap.problems }));
  // A key runs its command as the person, so a program binding one to their answers would answer for them.
  const bindable = (command: string, caller: { via: string }) => {
    if (caller.via === 'outside' && commands.forPerson(command)) throw new OperationError('not-allowed', 'Only you can bind a key to this command, on the Keys screen.');
  };
  operations.handle(keysAdd, ({ keys, command, inText }, caller) => {
    bindable(command, caller);
    keymap.add(keys, command, inText);
    return {};
  });
  operations.handle(keysChange, ({ command, from, to, source, row }, caller) => {
    bindable(command, caller);
    keymap.change(command, from, to, source, row);
    return {};
  });
  operations.handle(keysRemove, ({ keys, command, source, row }) => {
    keymap.remove(keys, command, source, row);
    return {};
  });
  operations.handle(programsList, () => ({ programs: programs.list(), waiting: programs.waiting }));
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
