import type { JsonObject } from '@cadflow/contracts/page';
import type { OperationDefinition } from '@cadflow/contracts/operation';
import { packagesMove, packagesReload, packagesTurnOff, packagesTurnOn, reservedIds } from '@cadflow/contracts/package';
import { packagesAgree } from '@cadflow/contracts/package-install';
import { packageTabScheme } from '@cadflow/contracts/package-tab';
import type { Approvals } from '@cadflow/control/approvals';
import type { Programs } from '@cadflow/control/programs';
import type { z } from 'zod';
import type { Commands } from '@cadflow/runtime/commands';
import type { GitHubCli } from '@cadflow/runtime/github-cli';
import type { PackageInstalls } from '@cadflow/runtime/package-installs';
import type { Packages } from '@cadflow/runtime/packages';
import { OperationError } from '@cadflow/runtime/operations';
import type { Settings } from '@cadflow/runtime/settings';
import type { SignBackIn } from '@cadflow/runtime/sign-back-in';
import type { ShellWindow } from './shell-window.ts';
import type { Tour } from './tour.ts';
import type { CheckResult, Updates } from './updates.ts';

export interface Browser {
  shell: () => ShellWindow;
  settings: Settings;
  updates: Updates;
  quit: () => void;
  /** Looks for updates of cadflow and of the packages installed from GitHub, and answers what it found for cadflow. */
  checkAll: (options?: { asked?: boolean }) => Promise<CheckResult>;
  /** Shows one quiet message. */
  say: (text: string) => void;
  chooseFolder: () => Promise<string | null>;
  installs: PackageInstalls;
  packages: Packages;
  tour: Tour;
  signBackIn: Pick<SignBackIn, 'saved' | 'forget'>;
  gh: Pick<GitHubCli, 'state' | 'signIn'>;
  /** Puts the bookmarklet that sends a page from another browser to cadflow on the clipboard. */
  copyBookmarklet: () => void;
  programs: Programs;
  /** The changes outside programs asked for that wait for the person. */
  approvals: Approvals;
  /** Where the person left packages' floating panels. */
  panels: { moved: () => boolean; reset: () => void };
  /** The id of the Onshape document a tab shows, by the tab's id, or null. */
  documentOf: (page: number) => string | null;
}

const mac = process.platform === 'darwin';

/**
 * Every action the browser offers, as a named command, with the
 * keys a browser uses for it. None of them acts on a model.
 */
export function registerBrowserCommands(commands: Commands, browser: Browser): void {
  const { shell, settings, updates } = browser;
  const tabs = () => shell().tabs;
  const hasTab = () => {
    const id = tabs().focusedId;
    return id !== null && tabs().contentsOf(id) !== null;
  };
  // The tab keys and the palette act on: one in a window of its own while it has the focus.
  const page = () => tabs().list().find((tab) => tab.id === tabs().focusedId);
  const index = () => tabs().list().findIndex((tab) => tab.active);
  const add = commands.register.bind(commands);
  // Closing, reloading and going back or forward act on the tab on screen when they were asked
  // for, even if a package's chain ran long and the person switched tabs meanwhile.
  const asked = () => tabs().focusedId;
  const still = (id: unknown): number => {
    if (typeof id !== 'number' || !tabs().list().some((tab) => tab.id === id)) throw new OperationError('not-available', 'That tab has already closed.');
    return id;
  };

  add({ id: 'tabs.new', title: 'New tab', keys: ['Mod+T'], run: () => tabs().open(String(settings.get('tabs.home'))).then(() => shell().focusAddress()) });
  // The tab strip's buttons and outside control name the tab to close, which need not be on screen.
  add({
    id: 'tabs.close',
    title: 'Close tab',
    keys: ['Mod+W'],
    available: () => tabs().list().length > 0,
    capture: asked,
    run: (args, id) => tabs().close(still(args.id ?? id)),
  });
  // A package's own tab can sit in a window of its own, such as on a second screen, and come back.
  add({
    id: 'tabs.toWindow',
    title: 'Move tab to its own window',
    available: () => (page()?.url.startsWith(`${packageTabScheme}:`) ?? false) && !page()?.window,
    capture: asked,
    run: (args, id) => tabs().toWindow(still(args.id ?? id)),
  });
  add({
    id: 'tabs.toStrip',
    title: 'Move tab back to the strip',
    available: () => tabs().list().some((tab) => tab.window),
    // The window in front when it was asked for, not one brought forward while a package's chain ran.
    capture: () => (page()?.window ? page()!.id : null),
    run: (args, id) => tabs().toStrip(args.id === undefined ? (typeof id === 'number' ? still(id) : undefined) : still(args.id)),
  });
  add({ id: 'tabs.reopen', title: 'Reopen closed tab', keys: ['Mod+Shift+T'], available: () => tabs().canReopen, run: () => tabs().reopen() });
  add({ id: 'tabs.next', title: 'Next tab', keys: ['Ctrl+Tab'], available: () => tabs().count > 1, run: () => tabs().step(1) });
  add({ id: 'tabs.previous', title: 'Previous tab', keys: ['Ctrl+Shift+Tab'], available: () => tabs().count > 1, run: () => tabs().step(-1) });
  add({
    id: 'tabs.moveLeft',
    title: 'Move tab left',
    keys: ['Ctrl+Shift+PageUp'],
    available: () => index() > 0,
    run: () => tabs().move(tabs().activeId!, index() - 1),
  });
  add({
    id: 'tabs.moveRight',
    title: 'Move tab right',
    keys: ['Ctrl+Shift+PageDown'],
    available: () => index() >= 0 && index() < tabs().count - 1,
    run: () => tabs().move(tabs().activeId!, index() + 1),
  });
  add({ id: 'page.back', title: 'Back', keys: [mac ? 'Cmd+[' : 'Alt+Left'], available: () => page()?.canGoBack ?? false, capture: asked, run: (_args, id) => tabs().back(still(id)) });
  add({ id: 'page.forward', title: 'Forward', keys: [mac ? 'Cmd+]' : 'Alt+Right'], available: () => page()?.canGoForward ?? false, capture: asked, run: (_args, id) => tabs().forward(still(id)) });
  add({ id: 'page.reload', title: 'Reload page', keys: ['Mod+R', 'F5'], available: hasTab, capture: asked, run: (_args, id) => tabs().reload(still(id)) });
  add({ id: 'page.stop', title: 'Stop loading', available: () => page()?.loading ?? false, capture: asked, run: (_args, id) => tabs().stop(still(id)) });
  add({ id: 'address.focus', title: 'Go to an address or search', keys: ['Mod+L'], available: () => !shell().hidden, run: () => shell().focusAddress() });
  add({ id: 'palette.open', title: 'Show all commands', keys: ['Mod+Shift+P'], run: () => shell().setScreen('palette') });
  add({ id: 'keys.open', title: 'Open keys', run: () => shell().setScreen('keys') });
  add({ id: 'settings.open', title: 'Open settings', keys: ['Mod+,'], run: () => shell().setScreen('settings') });
  add({ id: 'packages.open', title: 'Open packages', run: () => shell().setScreen('packages') });
  add({ id: 'programs.open', title: 'Open paired programs', run: () => shell().setScreen('programs') });
  add({ id: 'screen.close', title: 'Close the palette or screen', available: () => shell().screen !== null, run: () => shell().setScreen(null) });
  add({
    id: 'packages.addFolder',
    title: 'Add a package from a folder',
    // As packages.chooseFolder, which runs it.
    access: 'full',
    // Answers what waits for the person's review, or nothing when they cancel.
    run: async () => {
      const path = await browser.chooseFolder();
      if (path === null) return undefined;
      shell().setScreen('packages');
      return await browser.installs.install(path);
    },
  });
  // What the Packages screen does to one package, named so outside control and the screen run the
  // same command. Each takes the arguments of the operation of its name, needs its access, and
  // answers what that operation answers.
  const { packages, installs } = browser;
  const forPackage = <D extends OperationDefinition>(definition: D, title: string, takes: string, run: (args: z.output<D['args']>) => unknown) =>
    add({
      id: definition.name,
      title,
      takes,
      access: definition.access,
      unchained: true,
      run: (args: JsonObject) => {
        const parsed = definition.args.safeParse(args);
        if (!parsed.success) throw new OperationError('invalid-args', `${title} needs ${takes}.`);
        return run(parsed.data as z.output<D['args']>);
      },
    });
  const id = "the package's id as id";
  forPackage(packagesTurnOn, 'Turn a package on', id, (args) => ({ package: packages.turnOn(args.id) }));
  forPackage(packagesTurnOff, 'Turn a package off', id, (args) => ({ package: packages.turnOff(args.id) }));
  forPackage(packagesReload, 'Reload a package from its folder', id, (args) => ({ package: packages.reload(args.id) }));
  forPackage(packagesMove, 'Move a package in the order packages run in', `${id}, and its new place, counted from 0, as index`, (args) => ({ packages: packages.move(args.id, args.index) }));
  forPackage(packagesAgree, 'Install or update a package that waits for you', `${id}, and the review you saw as review`, async (args) => ({
    package: await installs.agree(args.id, args.review),
  }));
  add({ id: 'bars.hide', title: 'Hide the tabs and address bar', available: () => !shell().hidden, run: () => settings.set('shell.hidden', true) });
  add({ id: 'bars.show', title: 'Show the tabs and address bar', available: () => shell().hidden, run: () => settings.set('shell.hidden', false) });
  const update = () => updates.state;
  add({
    id: 'updates.check',
    title: 'Check for updates',
    available: () => settings.get('updates.mode') !== 'off' && (update().state === 'idle' || update().failed === 'check'),
    run: async () => {
      const result = await browser.checkAll({ asked: true });
      if (result === 'current') browser.say('cadflow is up to date.');
    },
  });
  add({
    id: 'updates.download',
    title: 'Download the update',
    available: () => update().state === 'available' || (update().state === 'failed' && update().failed !== 'check'),
    run: () => updates.download(),
  });
  add({ id: 'updates.restart', title: 'Restart to update', available: () => update().state === 'ready', run: () => updates.restart() });
  // The tour points at the shell's rows, so it cannot start while they are hidden.
  const touring = () => browser.tour.step !== null;
  add({ id: 'tour.start', title: 'Take the tour', available: () => !shell().hidden, run: () => browser.tour.start() });
  add({ id: 'tour.next', title: 'Next step of the tour', available: touring, run: () => browser.tour.next() });
  add({ id: 'tour.back', title: 'Previous step of the tour', available: () => touring() && browser.tour.step !== 'welcome', run: () => browser.tour.back() });
  add({ id: 'tour.end', title: 'End the tour', available: touring, run: () => browser.tour.end() });
  // No key: it is rare, and a key pressed by mistake would cost a sign-in.
  add({
    id: 'app.forgetOnshapeLogin',
    title: 'Forget the saved Onshape login',
    available: () => browser.signBackIn.saved,
    run: () => browser.signBackIn.forget(),
  });

  add({
    id: 'packages.signInToGitHub',
    title: 'Sign in to GitHub for private packages',
    // The code it shows signs gh in for the whole computer: a program that read it off the screen
    // could sign the person in as an account of its own.
    person: true,
    available: () => browser.gh.state.cli === 'signed-out',
    run: () => {
      shell().setScreen('packages');
      return browser.gh.signIn();
    },
  });

  add({ id: 'packages.resetPanels', title: 'Put panels back', available: () => browser.panels.moved(), run: () => browser.panels.reset() });
  add({ id: 'app.copyBookmarklet', title: 'Copy the Open in cadflow bookmarklet', run: () => browser.copyBookmarklet() });
  add({ id: 'app.quit', title: 'Quit cadflow', keys: mac ? ['Cmd+Q'] : [], run: browser.quit });

  // The person's answer to a change an outside program asked for, and what programs may do in the
  // document on screen. Only the person runs these or binds a key to them, so a program never
  // answers for itself. No key is suggested, so nothing is allowed by a stray press.
  const { approvals, programs, documentOf } = browser;
  const waiting = () => approvals.waiting !== null;
  // The bar and the Programs screen name the change the person saw; the palette answers the first
  // as it was when they chose, which a change ending meanwhile does not pass to the next.
  const first = () => approvals.waiting?.id;
  // A choice that could not be saved says so in the toolbar, as every failure does. The change keeps
  // waiting, for the person to try again.
  const saving = async (choice: Promise<void>) => {
    try {
      await choice;
    } catch (error) {
      if (error instanceof OperationError && error.code === 'not-saved') throw new OperationError('not-saved', `Your choice could not be saved, so nothing changed. ${error.message}`, { cause: error });
      throw error;
    }
  };
  const seen = (args: { id?: unknown }, captured: unknown) => (typeof args.id === 'number' ? args.id : (captured as number | undefined) ?? -1);
  add({ id: 'outside.allow', title: 'Allow the change a program asked for', person: true, available: waiting, capture: first, run: (args, captured) => approvals.answer(true, seen(args, captured)) });
  add({ id: 'outside.refuse', title: 'Refuse the change a program asked for', person: true, available: waiting, capture: first, run: (args, captured) => approvals.answer(false, seen(args, captured)) });
  add({ id: 'outside.allowAlways', title: 'Always allow the program that asked to change this document', person: true, available: waiting, capture: first, run: (args, captured) => saving(approvals.allowHere(seen(args, captured))) });
  const here = () => {
    const contents = tabs().activeContents();
    const document = contents ? documentOf(contents.id) : null;
    return contents && document ? { page: contents.id, document } : null;
  };
  const choosable = () => here() !== null && programs.list().some((p) => p.access === 'act');
  // The document is the one on screen when the person chose, whatever tab they switch to meanwhile.
  const choose = (changes: 'read' | 'ask' | 'allow') => async (_args: unknown, captured: unknown) => {
    const at = captured as ReturnType<typeof here>;
    if (!at) throw new OperationError('not-available', 'The tab on screen is not an Onshape document.');
    await saving(approvals.setHere(at.document, at.page, changes));
  };
  add({ id: 'outside.readHere', title: 'Let outside programs only read this document', person: true, available: choosable, capture: here, run: choose('read') });
  add({ id: 'outside.askHere', title: 'Ask before outside programs change this document', person: true, available: choosable, capture: here, run: choose('ask') });
  add({ id: 'outside.allowHere', title: 'Let outside programs change this document', person: true, available: choosable, capture: here, run: choose('allow') });
}

/**
 * Says why a command failed, whoever in cadflow asked for it: a key, a menu, a button or the
 * palette. Nobody waits on those answers, so this is the one place a failure shows. An outside
 * program gets the failure in its own answer.
 */
export function sayFailures(commands: Commands, report: { log: (text: string) => void; warn: (text: string) => void }): void {
  commands.onFinished((event, error) => {
    if (!event.error || event.source === 'outside') return;
    // Keys, the menu, the palette and cadflow's own buttons offer a command of cadflow's only while it
    // can run, so this was a second click or a race.
    if (event.error.code === 'not-available' && reservedIds.includes(event.command.split('.')[0]!)) return;
    // The shell gives a command what it must be given only from a screen that waits for the answer
    // and shows its failure there, as the Packages screen does.
    if (event.source === 'shell' && commands.takes(event.command)) return;
    report.log(`${event.command}: ${error instanceof OperationError ? error.message : String(error)}`);
    report.warn(event.error.message);
  });
}
