import type { JsonObject } from '@cadflow/contracts/page';
import type { OperationDefinition } from '@cadflow/contracts/operation';
import { packagesMove, packagesReload, packagesTurnOff, packagesTurnOn, reservedIds } from '@cadflow/contracts/package';
import { packagesAgree } from '@cadflow/contracts/package-install';
import { packageTabScheme } from '@cadflow/contracts/package-tab';
import type { Changes } from '@cadflow/contracts/programs';
import type { Approvals } from '@cadflow/control/approvals';
import type { Programs } from '@cadflow/control/programs';
import type { z } from 'zod';
import type { Commands } from '@cadflow/runtime/commands';
import type { PackageInstalls } from '@cadflow/runtime/package-installs';
import type { Packages } from '@cadflow/runtime/packages';
import { OperationError } from '@cadflow/runtime/operations';
import type { Settings } from '@cadflow/runtime/settings';
import { focusedPane, registerLayoutCommands } from './layout-commands.ts';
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
  const page = () =>
    tabs()
      .list()
      .find((tab) => tab.id === tabs().focusedId);
  // The keys step through and reorder the tabs of the focused pane only.
  const pane = () => focusedPane(tabs().layoutState);
  const index = () => {
    const at = pane();
    return at ? at.tabs.indexOf(at.active) : -1;
  };
  // Moves the focused pane's tab to its neighbor's place in the tab list.
  const swap = (by: 1 | -1) => {
    const { tabs: stack, active } = pane()!;
    const neighbor = stack[stack.indexOf(active) + by];
    return tabs().move(
      active,
      tabs()
        .list()
        .findIndex((tab) => tab.id === neighbor),
    );
  };
  // Within a group of macOS's menu bar, as in the palette, commands keep the order they are added in.
  // The palette opens on a short list: what someone at work would come to it for and has no button on
  // screen. The rest is `typed`, found by searching, or `never`, where its own control is enough.
  const add = commands.register.bind(commands);
  // Reloading and going back or forward act on the tab on screen when they were asked for, even if
  // a package's chain ran long and the person switched tabs meanwhile. Closing, with no chain, too.
  const asked = () => tabs().focusedId;
  const still = (id: unknown): number => {
    if (
      typeof id !== 'number' ||
      !tabs()
        .list()
        .some((tab) => tab.id === id)
    )
      throw new OperationError('not-available', 'That tab has already closed.');
    return id;
  };

  add({
    id: 'tabs.new',
    title: 'New tab',
    menu: { in: 'file.tabs', opensWindow: true },
    palette: 'typed',
    keys: ['Mod+T'],
    run: () =>
      tabs()
        .open(String(settings.get('tabs.home')))
        .then(() => shell().focusAddress()),
  });
  // The sidebar's buttons and outside control name the tab to close, which need not be on screen.
  add({
    id: 'tabs.close',
    title: 'Close tab',
    menu: { in: 'file.close' },
    palette: 'typed',
    keys: ['Mod+W'],
    accepts: "another tab's id as id",
    available: ({ args }) => args.id !== undefined || typeof asked() === 'number',
    capture: asked,
    // Closing is the person's way back: no package's handler stands between them and it.
    unchained: true,
    run: (args, focused) => tabs().close(still(args.id ?? focused)),
  });
  // A package's own tab can sit in a window of its own, such as on a second screen, and come back.
  add({
    id: 'tabs.toWindow',
    title: 'Move tab to its own window',
    menu: { in: 'go.windows' },
    palette: 'typed',
    // A tab named by id may be behind; Tabs.toWindow refuses one that is not a package's.
    available: ({ args }) => args.id !== undefined || ((page()?.url.startsWith(`${packageTabScheme}:`) ?? false) && !page()?.window),
    capture: asked,
    accepts: "another tab's id as id",
    run: (args, id) => tabs().toWindow(still(args.id ?? id)),
  });
  add({
    id: 'tabs.toStrip',
    title: 'Move tab back to the main window',
    menu: { in: 'go.windows' },
    palette: 'typed',
    accepts: "another tab's id as id",
    available: () =>
      tabs()
        .list()
        .some((tab) => tab.window),
    // The window in front when it was asked for, not one brought forward while a package's chain ran.
    capture: () => (page()?.window ? page()!.id : null),
    run: (args, id) => tabs().toStrip(args.id === undefined ? (typeof id === 'number' ? still(id) : undefined) : still(args.id)),
  });
  add({
    id: 'tabs.reopen',
    title: 'Reopen closed tab',
    menu: { in: 'file.tabs' },
    keys: ['Mod+Shift+T'],
    unchained: true,
    available: () => tabs().canReopen,
    run: () => tabs().reopen(),
  });
  const stacked = () => (pane()?.tabs.length ?? 0) > 1;
  add({ id: 'tabs.next', title: 'Next tab', menu: { in: 'go.tabs' }, palette: 'typed', keys: ['Ctrl+Tab'], available: stacked, run: () => tabs().step(1) });
  add({
    id: 'tabs.previous',
    title: 'Previous tab',
    menu: { in: 'go.tabs' },
    palette: 'typed',
    keys: ['Ctrl+Shift+Tab'],
    available: stacked,
    run: () => tabs().step(-1),
  });
  add({
    id: 'tabs.moveLeft',
    title: 'Move tab up',
    menu: { in: 'go.tabs' },
    palette: 'typed',
    keys: ['Ctrl+Shift+PageUp'],
    available: () => index() > 0,
    run: () => swap(-1),
  });
  add({
    id: 'tabs.moveRight',
    title: 'Move tab down',
    menu: { in: 'go.tabs' },
    palette: 'typed',
    keys: ['Ctrl+Shift+PageDown'],
    available: () => index() >= 0 && index() < pane()!.tabs.length - 1,
    run: () => swap(1),
  });
  add({
    id: 'page.back',
    title: 'Back',
    menu: { in: 'go.page' },
    palette: 'typed',
    keys: [mac ? 'Cmd+[' : 'Alt+Left'],
    available: () => page()?.canGoBack ?? false,
    capture: asked,
    run: (_args, id) => tabs().back(still(id)),
  });
  add({
    id: 'page.forward',
    title: 'Forward',
    menu: { in: 'go.page' },
    palette: 'typed',
    keys: [mac ? 'Cmd+]' : 'Alt+Right'],
    available: () => page()?.canGoForward ?? false,
    capture: asked,
    run: (_args, id) => tabs().forward(still(id)),
  });
  add({
    id: 'page.reload',
    title: 'Reload page',
    menu: { in: 'view.page' },
    palette: 'typed',
    keys: ['Mod+R', 'F5'],
    available: hasTab,
    capture: asked,
    run: (_args, id) => tabs().reload(still(id)),
  });
  add({
    id: 'page.stop',
    title: 'Stop loading',
    menu: { in: 'view.page' },
    palette: 'typed',
    available: () => page()?.loading ?? false,
    capture: asked,
    run: (_args, id) => tabs().stop(still(id)),
  });
  add({
    id: 'address.focus',
    title: 'Go to an address or search',
    menu: { in: 'go.page' },
    palette: 'typed',
    keys: ['Mod+L'],
    available: () => !shell().hidden,
    run: () => shell().focusAddress(),
  });
  add({
    id: 'palette.open',
    title: 'Show all commands',
    menu: { in: 'view.screens', opensWindow: true },
    keys: ['Mod+Shift+P'],
    palette: 'never',
    run: () => shell().setScreen('palette'),
  });
  add({
    id: 'settings.open',
    title: 'Open settings',
    menu: { in: 'app.screens', opensWindow: true },
    keys: ['Mod+,'],
    run: () => shell().setScreen('settings'),
  });
  add({ id: 'keys.open', title: 'Open keys', menu: { in: 'app.screens', opensWindow: true }, run: () => shell().setScreen('keys') });
  add({ id: 'packages.open', title: 'Open packages', menu: { in: 'app.screens', opensWindow: true }, run: () => shell().setScreen('packages') });
  add({ id: 'programs.open', title: 'Open paired programs', menu: { in: 'app.screens', opensWindow: true }, run: () => shell().setScreen('programs') });
  add({
    id: 'screen.close',
    title: 'Close the palette or screen',
    menu: { in: 'view.screens', onlyWhenAvailable: true },
    palette: 'never',
    available: () => shell().screen !== null,
    run: () => shell().setScreen(null),
  });
  registerLayoutCommands(commands, browser);
  add({
    id: 'packages.addFolder',
    title: 'Add a package from a folder',
    menu: { in: 'file.packages', opensWindow: true },
    palette: 'typed',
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
  forPackage(packagesMove, 'Move a package in the order packages run in', `${id}, and its new place, counted from 0, as index`, (args) => ({
    packages: packages.move(args.id, args.index),
  }));
  forPackage(packagesAgree, 'Install or update a package that waits for you', `${id}, and the review you saw as review`, async (args) => ({
    package: await installs.agree(args.id, args.review),
  }));
  add({
    id: 'bars.hide',
    title: 'Hide the toolbar and sidebar',
    menu: { in: 'view.bars', onlyWhenAvailable: true },
    available: () => !shell().hidden,
    run: () => settings.set('shell.hidden', true),
  });
  add({
    id: 'bars.show',
    title: 'Show the toolbar and sidebar',
    menu: { in: 'view.bars', onlyWhenAvailable: true },
    available: () => shell().hidden,
    run: () => settings.set('shell.hidden', false),
  });
  const update = () => updates.state;
  add({
    id: 'updates.check',
    title: 'Check for updates',
    menu: { in: 'app.updates', opensWindow: true },
    palette: 'typed',
    available: () => update().state === 'idle' || update().failed === 'check',
    run: async () => {
      const result = await browser.checkAll({ asked: true });
      if (result === 'current') browser.say('cadflow is up to date.');
      if (result === 'unavailable') browser.say('This copy of cadflow does not update itself.');
    },
  });
  add({
    id: 'updates.restart',
    title: 'Restart to update',
    menu: { in: 'app.updates', onlyWhenAvailable: true, opensWindow: true },
    palette: 'typed',
    available: () => update().state === 'ready',
    run: () => updates.restart(),
  });
  add({
    id: 'updates.download',
    title: 'Download the update',
    menu: { in: 'app.updates', onlyWhenAvailable: true, opensWindow: true },
    palette: 'typed',
    available: () => update().state === 'available' || (update().state === 'failed' && update().failed !== 'check'),
    run: () => updates.download(),
  });
  const touring = () => browser.tour.step !== null;
  add({
    id: 'tour.start',
    title: 'Take the tour',
    menu: { in: 'help.tour' },
    palette: 'never',
    available: () => !touring(),
    run: () => {
      // It points at the shell's rows, so they show, with no screen such as Settings over the pages.
      // The tabs step needs the New tab button in the sidebar.
      if (shell().hidden) settings.set('shell.hidden', false);
      if (shell().screen !== null) shell().setScreen(null);
      if (commands.available('layout.out')) tabs().arrange({ type: 'zoom' });
      if (!tabs().layoutState.sidebar) tabs().arrange({ type: 'sidebar' });
      browser.tour.start();
    },
  });
  add({
    id: 'tour.next',
    title: 'Next step of the tour',
    menu: { in: 'help.tour', onlyWhenAvailable: true },
    palette: 'never',
    available: touring,
    run: () => browser.tour.next(),
  });
  add({
    id: 'tour.back',
    title: 'Previous step of the tour',
    menu: { in: 'help.tour', onlyWhenAvailable: true },
    palette: 'never',
    available: () => touring() && browser.tour.step !== 'welcome',
    run: () => browser.tour.back(),
  });
  add({
    id: 'tour.end',
    title: 'End the tour',
    menu: { in: 'help.tour', onlyWhenAvailable: true },
    palette: 'never',
    available: touring,
    run: () => browser.tour.end(),
  });

  add({
    id: 'packages.resetPanels',
    title: 'Put panels back',
    menu: { in: 'view.bars' },
    available: () => browser.panels.moved(),
    run: () => browser.panels.reset(),
  });
  add({
    id: 'app.quit',
    title: 'Quit cadflow',
    menu: { in: 'app.quit', opensWindow: true },
    palette: 'never',
    keys: mac ? ['Cmd+Q'] : [],
    unchained: true,
    run: browser.quit,
  });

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
      if (error instanceof OperationError && error.code === 'not-saved')
        throw new OperationError('not-saved', `Your choice could not be saved, so nothing changed. ${error.message}`, { cause: error });
      throw error;
    }
  };
  const seen = (args: { id?: unknown }, captured: unknown) => (typeof args.id === 'number' ? args.id : ((captured as number | undefined) ?? -1));
  add({
    id: 'outside.allow',
    title: 'Allow the change a program asked for',
    menu: { in: 'app.screens', onlyWhenAvailable: true },
    palette: 'typed',
    person: true,
    available: waiting,
    capture: first,
    run: (args, captured) => approvals.answer(true, seen(args, captured)),
  });
  add({
    id: 'outside.refuse',
    title: 'Refuse the change a program asked for',
    menu: { in: 'app.screens', onlyWhenAvailable: true },
    palette: 'typed',
    person: true,
    available: waiting,
    capture: first,
    run: (args, captured) => approvals.answer(false, seen(args, captured)),
  });
  add({
    id: 'outside.allowAlways',
    title: 'Always allow the program that asked to change this document',
    menu: { in: 'app.screens', onlyWhenAvailable: true },
    palette: 'typed',
    person: true,
    available: waiting,
    capture: first,
    run: (args, captured) => saving(approvals.allowHere(seen(args, captured))),
  });
  const here = () => {
    const contents = tabs().activeContents();
    const document = contents ? documentOf(contents.id) : null;
    return contents && document ? { page: contents.id, document } : null;
  };
  // The choice already made for the document is not offered again. One that only matches a program's
  // own choice is: made here, it stays when that one changes.
  const choosable = (changes: Changes) => () => {
    const at = here();
    return at !== null && programs.list().some((p) => p.access === 'act' && p.documents.find((d) => d.id === at.document)?.changes !== changes);
  };
  // The document is the one on screen when the person chose, whatever tab they switch to meanwhile.
  const choose = (changes: Changes) => async (_args: unknown, captured: unknown) => {
    const at = captured as ReturnType<typeof here>;
    if (!at) throw new OperationError('not-available', 'The tab on screen is not an Onshape document.');
    await saving(approvals.setHere(at.document, at.page, changes));
  };
  add({
    id: 'outside.readHere',
    title: 'Let outside programs only read this document',
    menu: { in: 'app.screens' },
    palette: 'typed',
    person: true,
    available: choosable('read'),
    capture: here,
    run: choose('read'),
  });
  add({
    id: 'outside.askHere',
    title: 'Ask before outside programs change this document',
    menu: { in: 'app.screens' },
    palette: 'typed',
    person: true,
    available: choosable('ask'),
    capture: here,
    run: choose('ask'),
  });
  add({
    id: 'outside.allowHere',
    title: 'Let outside programs change this document',
    menu: { in: 'app.screens' },
    palette: 'typed',
    person: true,
    available: choosable('allow'),
    capture: here,
    run: choose('allow'),
  });
}

/**
 * Says why a command failed, whoever in cadflow asked for it: a key, a menu, a button or the
 * palette's list. Nobody waits on those answers, so this is the one place a failure shows. An
 * outside program gets the failure in its own answer, and a command's page in the palette shows it.
 */
export function sayFailures(commands: Commands, report: { log: (text: string) => void; warn: (text: string) => void }): void {
  commands.onFinished((event, error, shown) => {
    // A program, or a package's code that ran another's command, hears the failure and decides what to say.
    if (!event.error || event.source === 'outside' || event.package !== undefined) return;
    // Keys, the menu, the palette and cadflow's own buttons offer a command of cadflow's only while it
    // can run, so this was a second click or a race.
    if (event.error.code === 'not-available' && reservedIds.includes(event.command.split('.')[0]!)) return;
    // The shell gives one of cadflow's commands what it must be given only from a screen that waits
    // for the answer and shows its failure there, as the Packages screen does; a drop or a divider
    // drag has no screen. A package's button that gives too little is the package's mistake, so the
    // person hears it.
    if (event.source === 'shell' && commands.takes(event.command) && reservedIds.includes(event.command.split('.')[0]!) && !event.command.startsWith('layout.'))
      return;
    report.log(`${event.command}: ${error instanceof OperationError ? error.message : String(error)}`);
    if (!shown) report.warn(event.error.message);
  });
}
