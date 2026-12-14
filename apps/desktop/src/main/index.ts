import { join } from 'node:path';
import { z } from 'zod';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, Notification, powerMonitor, screen, session, shell as desktop, webContents, type Rectangle } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import { eventsRead, watchedOutside, type WatchedOutside } from '@cadflow/contracts/events';
import { problemText, type Tab } from '@cadflow/contracts/operations';
import { readPackageTabUrl } from '@cadflow/contracts/package-tab';
import { tabAwake, typedSignIn } from '@cadflow/contracts/page';
import { shellCall, shellNotify, tourAnchor as tourAnchorSchema, type CallAnswer, type ShellProblem, type ShellState, type TourAnchor } from '@cadflow/contracts/shell';
import { Approvals } from '@cadflow/control/approvals';
import { Programs } from '@cadflow/control/programs';
import { startControlServer, type ControlServer } from '@cadflow/control/server';
import { Commands } from '@cadflow/runtime/commands';
import { GitHub } from '@cadflow/runtime/github';
import { GitHubCli, runProgram } from '@cadflow/runtime/github-cli';
import { forkHost } from '@cadflow/runtime/host-process';
import { watchFiles, writeWhole } from '@cadflow/runtime/jsonc-file';
import { Keymap } from '@cadflow/runtime/keymap';
import { Log } from '@cadflow/runtime/log';
import { OperationError, Operations } from '@cadflow/runtime/operations';
import { OutsideEvents } from '@cadflow/runtime/outside-events';
import { PackageInstalls } from '@cadflow/runtime/package-installs';
import { Packages } from '@cadflow/runtime/packages';
import { PanelPlaces } from '@cadflow/runtime/panel-places';
import { Settings } from '@cadflow/runtime/settings';
import { SignBackIn } from '@cadflow/runtime/sign-back-in';
import { isNew, userFolder } from '@cadflow/runtime/user-folder';
import { menuTemplate, withoutWindow } from './app-menu.ts';
import { registerBrowserCommands, sayFailures } from './browser-commands.ts';
import { keepAwake } from './awake.ts';
import { browserSettings } from './browser-settings.ts';
import { cookiesToEncrypt, encryptStoredCookies, keepSessionCookies } from './cookies.ts';
import { registerDocs } from './docs.ts';
import { ghPrograms } from './gh.ts';
import { IdleWatch } from './idle.ts';
import { KeyInput } from './keys.ts';
import { registerBrowserOperations } from './operations.ts';
import { bookmarklet, linkIn, readLink, registerLinkScheme } from './links.ts';
import { limitPermissions } from './permissions.ts';
import { profileDir } from './profile.ts';
import { registerPackageTabScheme, startPackageTabs } from './package-tabs.ts';
import { offScreenBounds, readSessionFile } from './session-state.ts';
import { ShellWindow } from './shell-window.ts';
import { tabOf } from './tabs.ts';
import { tabEvents } from './tab-events.ts';
import { loginStore, signInTab } from './sign-in.ts';
import { secretStore } from './secrets.ts';
import { Tour } from './tour.ts';
import { UpdateSchedule, type UpdateMode } from './update-schedule.ts';
import { Updates } from './updates.ts';

app.setPath('userData', profileDir(process.env, app.getPath('appData'), app.isPackaged));
// Windows names a notification's app by this id: the installer's shortcut carries the appId, and a run from source has none.
if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'com.upright.cadflow' : process.execPath);

// One cadflow per profile: a second start would share its cookies and session file. It hands
// over to the first, which comes to the front.
if (!app.requestSingleInstanceLock()) {
  // Nothing has started yet, so this run ends here, before it opens the log or the user folder.
  app.exit(0);
  process.exit(0);
}

// A cadflow link cadflow was started with, opened once the window is up. Windows and Linux pass it
// as an argument; macOS sends it as an event, which can come before the window is ready.
let waitingLink = linkIn(process.argv);
let started = false;
app.on('open-url', (event, link) => {
  event.preventDefault();
  linkArrived(link);
});

// A run started by an agent keeps its window off screen (see ShellWindow); a person's own start
// never does.
let unseen = process.env.CADFLOW_HIDE_WINDOW === '1';

// Windows stops drawing a window it thinks is covered, such as on a locked screen, and a covered
// tab then cannot be pictured. A run started from outside control asks to keep drawing, so its
// screenshots work unattended; a person's own start keeps the saving.
if (process.env.CADFLOW_DRAW_WHEN_COVERED === '1' || unseen) {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}

// A test run can picture the shell in light or dark whatever the system's theme is.
if (process.env.CADFLOW_THEME === 'light' || process.env.CADFLOW_THEME === 'dark') nativeTheme.themeSource = process.env.CADFLOW_THEME;

registerPackageTabScheme();

const folder = userFolder(process.env, app.getPath('home'));
// Asked before the log is written there: a user folder with nothing in it has not seen the tour.
const firstRun = isNew(folder);
const log = Log.open(join(folder, 'logs'), { keepDays: 14 });
log.write('info', 'cadflow', `cadflow ${app.getVersion()} started on the user folder ${folder}.`);
process.on('uncaughtException', (error) => log.write('error', 'cadflow', error.stack ?? String(error)));
// Only an installed build encrypts cookies (apps/docs/src/content/docs/contribute/internals/release.mdoc). Read before Chromium opens its cookie store.
const encrypting = cookiesToEncrypt(app.getPath('userData'), app.isPackaged, (message) => log.write('warn', 'cadflow', message));

// Windows and Linux get no menu row: the shell's own rows hold the controls.
// macOS gets its menu bar from the commands, built with the window (see updateMenu).
const mac = process.platform === 'darwin';
if (!mac) Menu.setApplicationMenu(null);

const commands = new Commands();
// What happened, for outside control to read. Tabs watch the model and selection only while a program reads them.
const outsideEvents = new OutsideEvents({
  onWatch: () => {
    watchOutside();
    watchIdle();
  },
});
// Tabs send packages' own events only for the packages the person lets outside programs hear, so
// they are told again when that changes.
let toldOutside = '';
const watchOutside = () => {
  const names = outsideEvents.watching().filter((name): name is WatchedOutside => (watchedOutside as readonly string[]).includes(name));
  // What a package no longer allowed sent is not read any more, by any program.
  outsideEvents.keepPackageEvents(packages.outsideEvents());
  const ids = outsideEvents.packagesWatched() ? packages.outsideIds() : [];
  const told = JSON.stringify([names, ids]);
  if (told === toldOutside) return;
  toldOutside = told;
  packages.pages.watchOutside(names, ids);
};
commands.onFinished((event) => outsideEvents.add('command.finished', { ...event }));
// The person counts as idle after five minutes with no input anywhere on the computer.
const idle = new IdleWatch({ idleSeconds: () => powerMonitor.getSystemIdleTime(), after: 300, every: 5000, emit: (name) => packages.pages.emit(name, {}) });
// Looked for while a package listens or an outside program reads it.
const watchIdle = () =>
  idle.update(packages.pages.listens('person.idle') || packages.pages.listens('person.active') || outsideEvents.watching().some((name) => name === 'person.idle' || name === 'person.active'));
const settings = new Settings(browserSettings, join(folder, 'settings.json'), secretStore(app.getPath('userData'), (message) => log.write('warn', 'cadflow', message)));
// Signs a tab back in to Onshape with the login the person last signed in with, when a session ends.
const signBackIn = new SignBackIn(loginStore(app.getPath('userData'), (message) => log.write('warn', 'cadflow', message)), {
  warn: (message) => log.write('warn', 'cadflow', message),
});
const keymap = new Keymap(commands, join(folder, 'keys.json'), process.platform);
const operations = new Operations();
// A test run answers hosts' file dialogs with these paths, in turn; a value that is not a list of paths is ignored.
const testPicks = (() => {
  try {
    return z.array(z.string()).parse(JSON.parse(process.env.CADFLOW_PICK ?? ''));
  } catch {
    return null;
  }
})();
const packages = new Packages({
  userFolder: folder,
  commands,
  settings,
  keymap,
  log: (level, source, message) => log.write(level, source, message),
  onChange: () => {
    watchIdle();
    watchOutside();
    push();
  },
  // A test run can make the toolkit miss a piece of Onshape's page, as an Onshape release might.
  toolkitFail: (process.env.CADFLOW_TOOLKIT_FAIL ?? '').split(',').filter(Boolean),
  hosts: {
    // A package's host: this app's own binary run as Node, a process of its own, which
    // runs the host runtime in host.js under Node's permission model.
    spawn: (spec) => forkHost(spec.grants, { entry: join(import.meta.dirname, 'host.js'), execPath: process.execPath }),
    profileFolder: app.getPath('userData'),
    // The dialog names the package that asks, since the person decides what it may reach.
    pick: async ({ package: name, save, title, filters }) => {
      // A test run answers each dialog with the next of these paths, since nothing outside can click in one.
      if (testPicks) return testPicks.shift() ?? null;
      const window = (shell ?? openWindow()).window;
      const shown = `${name}: ${title || (save ? 'Save a file' : 'Open a file')}`;
      if (save) {
        const picked = await dialog.showSaveDialog(window, { title: shown, filters });
        return picked.canceled ? null : (picked.filePath ?? null);
      }
      const picked = await dialog.showOpenDialog(window, { title: shown, filters, properties: ['openFile'] });
      return picked.canceled ? null : (picked.filePaths[0] ?? null);
    },
    // A test run can make hosts stop sooner when idle, in seconds.
    ...(Number(process.env.CADFLOW_HOST_IDLE) > 0 ? { limits: { idle: Number(process.env.CADFLOW_HOST_IDLE) * 1000 } } : {}),
  },
  // A change an outside program asked for waits in its tab for the person's answer.
  ask: (request, ended) => approvals.ask(request, ended),
  desktop: {
    openTab: async (url) => {
      if (!shell) throw new OperationError('not-available', 'cadflow has no window open.');
      return (await shell.tabs.open(url)).id;
    },
    tabs: () => shell?.tabs.list().map((tab) => tab.id) ?? [],
    alert: systemNotice,
    play: (data) => {
      if (!shell || shell.window.isDestroyed()) return;
      // A run an agent started makes no sound, as it shows nothing on the person's screen.
      shell.window.webContents.setAudioMuted(unseen);
      shell.send({ type: 'sound', data });
    },
  },
});
packages.pages.setActive(() => shell?.tabs.activeContents()?.id ?? null);
packages.pages.setClipboard((text) => clipboard.writeText(text));
const panelPlaces = new PanelPlaces(join(app.getPath('userData'), 'panels.json'));
// The View menu's Put panels back is offered only while a place is kept, so the menu hears each change.
packages.pages.setPanelPlaces({ list: () => panelPlaces.list(), set: (panel) => (panelPlaces.set(panel), push()) });
// Packages know a page by its id; outside control knows its tab.
packages.pages.setOutside((name, event, page) => outsideEvents.add(name, event, page === undefined ? undefined : tabOf(page)));
const programsForGh = ghPrograms(process.env, app.getPath('home'), process.platform);
const gh = new GitHubCli({ run: programsForGh && runProgram(programsForGh), open: (url) => void desktop.openExternal(url), onChange: () => push() });
void gh.refresh();
const installs = new PackageInstalls({
  userFolder: folder,
  packages,
  settings,
  github: github(),
  log: (level, source, message) => log.write(level, source, message),
  onChange: () => push(),
});

// CADFLOW_GITHUB points a test run at a server on this computer that answers like GitHub; any
// other address is refused, and cadflow uses GitHub itself.
function github(): GitHub {
  const test = process.env.CADFLOW_GITHUB;
  const signIn = { token: () => gh.token(), refused: (token: string) => gh.refused(token) };
  try {
    return new GitHub(test ? { testServer: test, ...signIn } : signIn);
  } catch (error) {
    log.write('warn', 'packages', `CADFLOW_GITHUB is ignored: ${error instanceof Error ? error.message : String(error)}`);
    return new GitHub(signIn);
  }
}
const tour = new Tour(() => push());
// The person sees a program asking to pair as it asks.
const programs = new Programs(folder);
let pairingShown = false;
programs.subscribe(() => {
  if (programs.waiting && !pairingShown) shell?.setScreen('programs');
  pairingShown = programs.waiting !== null;
  push();
});
// The changes outside programs asked for that wait for the person, named by their document. A tab
// not on screen is named by its title, which also names the Part Studio or Assembly.
const approvals = new Approvals({
  programs,
  documentName: async (page, document) => {
    // The tab may have gone to another document, before or while it answered: a name is saved only with its own document.
    const shows = () => packages.pages.documentOf(page) === document;
    if (!shows()) return 'this document';
    const named = await packages.callFunction('cadflow.document.name', {}, page).catch(() => ({ result: undefined }));
    if (!shows()) return 'this document';
    return typeof named.result === 'string' ? named.result : webContents.fromId(page)?.getTitle() || 'this document';
  },
  onChange: () => {
    shell?.setAsking(approvals.waiting !== null);
    push();
  },
});
// Where the control the tour points at sits, as the shell measures it.
let tourAnchor: TourAnchor | null = null;
const sessionFile = join(app.getPath('userData'), 'session.json');
let shell: ShellWindow | null = null;

const updates = new Updates({
  log,
  onChange: () => push(),
  packaged: app.isPackaged,
  env: process.env,
  home: app.getPath('home'),
  configDir: app.getPath('userData'),
  platform: process.platform,
  version: app.getVersion(),
  openPage: (url) => void desktop.openExternal(url),
});
// Packages are looked for on the same schedule as cadflow itself, so one setting turns both off.
const checkAll = async ({ asked = false }: { asked?: boolean } = {}) => {
  const [result] = await Promise.all([updates.check({ asked }), installs.checkUpdates()]);
  return result;
};
const schedule = new UpdateSchedule(checkAll);
powerMonitor.on('resume', () => schedule.woke());

// Each source's problems are listed on its own screen, which clicking one in the toolbar opens.
const problems = (): ShellProblem[] => [
  ...settings.problems.map((p) => ({ ...p, screen: 'settings' as const })),
  ...keymap.problems.map((p) => ({ ...p, screen: 'keys' as const })),
  ...packages.problems.map((p) => ({ ...p, screen: 'packages' as const })),
];

function state(window: ShellWindow): ShellState {
  return {
    platform: process.platform,
    // The strip; a package's tab in a window of its own is out of it.
    tabs: window.tabs.list().filter((tab) => !tab.window),
    hidden: window.hidden,
    screen: window.screen,
    search: window.search,
    update: updates.state,
    problems: problems(),
    commands: commands.list(keymap.bindings),
    settings: settings.list(),
    bindings: keymap.bindings,
    packages: packages.list(),
    installs: installs.waiting,
    github: gh.state,
    programs: programs.list(),
    pairing: programs.waiting,
    approval: approvals.waiting,
    notice: packages.notice,
    tour: tour.step,
    tourAnchor,
    topRow: packages.pages.topRow(),
    progress: packages.pages.step(),
  };
}

// Many changes come at once, such as a page loading; the shell gets one state for them.
let pushQueued = false;
let screenPushed: ShellState['screen'] = null;
function push(): void {
  if (pushQueued) return;
  pushQueued = true;
  setImmediate(() => {
    pushQueued = false;
    if (!shell || shell.window.isDestroyed()) return;
    // A package that stopped takes its own tabs with it, restored ones included.
    shell.tabs.closeWhere((url) => {
      const tab = readPackageTabUrl(url);
      return tab !== null && !packages.runs(tab.id);
    });
    // Every change the shell shows comes through here, so the tour sees each step done.
    tour.see({ tabs: shell.tabs.list().map((tab) => tab.id), screen: shell.screen });
    // The person may have signed in or out of the GitHub CLI elsewhere, so the Packages screen asks it again.
    if (shell.screen === 'packages' && screenPushed !== 'packages') void gh.refresh();
    screenPushed = shell.screen;
    const now = state(shell);
    shell.push(now);
    updateMenu(now.commands, now.packages);
  });
}

// The menu shows which commands can run and their keys, so it is built again when either changes.
let lastMenu = '';
let menuCommands: ShellState['commands'] = [];
let menuPackages: ShellState['packages'] = [];
function updateMenu(list: ShellState['commands'], installed: ShellState['packages']): void {
  if (!mac) return;
  const names = new Map(installed.map((p) => [p.id, p.name]));
  const text = JSON.stringify([list, [...names]]);
  if (text === lastMenu) return;
  lastMenu = text;
  menuCommands = list;
  menuPackages = installed;
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(list, (id) => runCommand(id, 'shell'), names)));
}

// What to reopen next run, written whenever it changes, so a crash loses nothing.
let lastSaved = '';
// An unseen run keeps the place it was given, so a person's next start comes back where it was.
let placeAtStart: { bounds: Rectangle; maximized: boolean } | undefined;
// Its package windows stand off screen too, so each page keeps where its window stood at start.
let placesAtStart = new Map<string, Rectangle | undefined>();
// Quitting closes every window, a package's own first on macOS: the tabs are saved as they were
// before, not as each window closing leaves them.
let quitting = false;
app.on('before-quit', () => {
  if (shell) saveSession(shell);
  quitting = true;
});

function saveSession(window: ShellWindow): void {
  if (quitting) return;
  const { tabs, active, places } = window.tabs.saved();
  const place = unseen ? placeAtStart : { bounds: window.normalBounds, maximized: window.window.isMaximized() };
  const kept = unseen ? places.map(({ page }) => ({ page, ...(placesAtStart.get(page) ? { bounds: placesAtStart.get(page) } : {}) })) : places;
  const text = JSON.stringify({ ...(place ? { window: place } : {}), tabs, active, places: kept });
  if (text === lastSaved) return;
  lastSaved = text;
  try {
    writeWhole(sessionFile, text);
  } catch (error) {
    log.write('warn', 'cadflow', `The open tabs could not be saved: ${String(error)}`);
  }
}

// A key or a menu item runs a command with nobody waiting on the answer: sayFailures shows a failure.
function runCommand(id: string, source: 'key' | 'shell'): void {
  void commands.run(id, { source }).catch(() => {});
}

const keys = new KeyInput({
  dispatcher: () => keymap.dispatcher,
  run: (id) => runCommand(id, 'key'),
  // A key whose command cannot run here, such as a package's outside its place, reaches the page.
  available: (id) => commands.available(id),
  isShell: (contents) => shell?.isShell(contents) ?? false,
});

// The tabs as last listed, so a change to them can be told to outside control as events.
let listed: Tab[] = [];

function openWindow(): ShellWindow {
  const screens = screen.getAllDisplays().map((display) => display.bounds);
  const saved = readSessionFile(sessionFile, screen.getAllDisplays().map((display) => display.workArea));
  placeAtStart = saved?.window;
  placesAtStart = new Map((saved?.places ?? []).map((place) => [place.page, place.bounds]));
  const opened = new ShellWindow({
    bounds: unseen ? undefined : saved?.window?.bounds,
    maximized: unseen ? undefined : saved?.window?.maximized,
    // A run an agent starts works off screen, so it never covers or takes the focus from a person.
    ...(unseen ? { unseen: offScreenBounds({ width: 1280, height: 800 }, screens) } : {}),
    hidden: settings.get('shell.hidden') === true,
    onContents: (contents) => {
      keys.attach(contents);
      contents.on('did-finish-load', push);
    },
    onPage: (contents) => {
      const id = contents.id;
      // A tab under the tour's dimmed page gives the focus to the tour, as after an address typed
      // in the tabs step, so the tour's keys keep working and nothing types into a page out of sight.
      // A turn later, once the tab has finished taking the focus, and only if it still holds it:
      // the address bar may have taken it since.
      contents.on('focus', () => {
        setImmediate(() => {
          if (!contents.isDestroyed() && contents.isFocused()) shell?.focusTour();
        });
      });
      // A reload that stops a package's code must happen: a page asking to stay is not asked.
      let reloading = false;
      packages.pages.attach({
        id,
        url: () => (contents.isDestroyed() ? '' : contents.getURL()),
        send: (message) => {
          if (!contents.isDestroyed()) contents.send(channels.page, message);
        },
        reload: () => {
          if (contents.isDestroyed()) return;
          reloading = true;
          contents.reload();
        },
      });
      contents.on('will-prevent-unload', (event) => {
        if (reloading) event.preventDefault();
      });
      contents.on('did-navigate', (_event, url) => {
        reloading = false;
        void signBackIn.navigated(id, url);
      });
      contents.on('did-fail-load', (_event, _code, _description, _url, isMainFrame) => {
        if (isMainFrame) reloading = false;
      });
      contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
        if (!isMainFrame) return;
        packages.pages.navigated(id);
        void signBackIn.navigated(id, url);
      });
      signBackIn.attach(id, signInTab(contents));
      contents.once('destroyed', () => {
        packages.pages.detach(id);
        signBackIn.detach(id);
      });
    },
    onChange: () => {
      push();
      if (shell === opened) saveSession(opened);
      const now = opened.tabs.list();
      for (const event of tabEvents(listed, now)) outsideEvents.add(event.name, event.data, event.tab);
      listed = now;
    },
    // No address: one can carry private details, and the log is kept for days.
    onPageClosed: () => log.write('info', 'cadflow', 'A page closed its own tab.'),
    closing: (contents, id) => packages.pages.before(contents.id, 'tab.closing', { tab: id }, async () => undefined),
  });
  shell = opened;
  // A package's tab is left out if its package no longer runs, so nothing opens only to close, and
  // `active` counts the strip tabs kept before the one that was on screen. Where windows stood is
  // kept even when tabs are not, or the next save would forget it.
  const kept = (tab: { url: string }) => {
    const own = readPackageTabUrl(tab.url);
    return own === null || packages.runs(own.id);
  };
  const tabs = settings.get('tabs.restore') === true && saved ? saved.tabs.filter(kept) : [];
  const active = saved ? saved.tabs.filter((tab) => !tab.window).slice(0, saved.active).filter(kept).length : 0;
  opened.tabs.restore(tabs, active, saved?.places);
  if (!tabs.some((tab) => !tab.window)) void opened.tabs.open(String(settings.get('tabs.home')));
  opened.window.on('close', () => saveSession(opened));
  opened.window.on('closed', () => {
    if (shell !== opened) return;
    shell = null;
    // macOS keeps running with no window; its menu then offers only what can run without one.
    updateMenu(withoutWindow(menuCommands), menuPackages);
  });
  return opened;
}

const browser = {
  shell: () => shell ?? openWindow(),
  log,
  quit: () => app.quit(),
  commands,
  settings,
  keymap,
  updates,
  packages,
  installs,
  programs,
  approvals,
  checkAll,
  say: (text: string) => packages.pages.say(text, 'info'),
  documentOf: (page: number) => packages.pages.documentOf(page),
  tour,
  signBackIn,
  gh,
  copyBookmarklet: () => {
    clipboard.writeText(bookmarklet);
    packages.pages.say('Bookmarklet copied. Paste it as a bookmark’s address.', 'info');
  },
  panels: {
    moved: () => panelPlaces.list().length > 0,
    reset: () => {
      panelPlaces.clear();
      packages.pages.panelsChanged();
      push();
    },
  },
  chooseFolder: async (title = 'Choose a package folder') => {
    const window = (shell ?? openWindow()).window;
    const picked = await dialog.showOpenDialog(window, { title, properties: ['openDirectory'] });
    return picked.canceled ? null : (picked.filePaths[0] ?? null);
  },
};
registerBrowserCommands(commands, browser);
sayFailures(commands, {
  log: (text) => log.write('warn', 'cadflow', text),
  // A package's failing command may have said so already.
  warn: (text) => {
    if (packages.notice?.text !== text) packages.pages.say(text, 'warning');
  },
});
packages.ownTabs = {
  show: (url) => browser.shell().tabs.show(url),
  close: async (url) => {
    const id = shell?.tabs.find(url);
    if (id !== undefined) await shell!.tabs.close(id);
  },
  isOpen: (url) => shell?.tabs.find(url) !== undefined,
};
registerBrowserOperations(operations, browser);
registerDocs(operations, app.getVersion());
operations.handle(eventsRead, (args) => outsideEvents.read(args));
operations.handle(shellNotify, ({ text, system }) => {
  packages.pages.say(`An outside program: ${text}`, 'info');
  if (system) systemNotice('cadflow', text);
  return {};
});

// A mistake in a file the person edits is logged once each time it appears.
let lastProblems = '';
function fileChanged(): void {
  const text = problems().map(problemText).join('\n');
  if (text && text !== lastProblems) log.write('warn', 'settings', text);
  lastProblems = text;
  push();
}
settings.onChange((ids) => {
  for (const id of ids) outsideEvents.add('setting.changed', { id, value: settings.get(id) });
  log.write('info', 'settings', `Changed: ${ids.join(', ')}.`);
  if (ids.includes('shell.hidden')) shell?.setHidden(settings.get('shell.hidden') === true);
  if (ids.includes('updates.mode')) schedule.setMode(settings.get('updates.mode') as UpdateMode);
});
keymap.onChange(fileChanged);
settings.load();
keymap.load();
packages.load();
fileChanged();
const watcher = watchFiles(folder, ['settings.json', 'keys.json', 'packages.json'], (name) => {
  if (name === 'settings.json') settings.load();
  else if (name === 'keys.json') keymap.load();
  else packages.load();
  fileChanged();
});
// A package dropped in, changed or rebuilt is read again and restarted in every tab.
const packageWatcher = packages.watch(fileChanged);

// Every message from a page is checked here for who sent it, by one of two rules: the shell's own
// page (isShellFrame) or a tab's own page (isTabFrame), never a frame inside either.
ipcMain.on(channels.page, (event, message: unknown) => {
  if (shell?.isTabFrame(event)) packages.pages.receive(event.sender.id, message);
});
ipcMain.on(channels.awake, (event, message: unknown) => {
  const awake = tabAwake.safeParse(message);
  if (shell?.isTabFrame(event) && awake.success) keepAwake(event.sender, 'step', awake.data);
});
ipcMain.on(channels.signIn, (event, message: unknown) => {
  const login = typedSignIn.safeParse(message);
  if (shell?.isTabFrame(event) && login.success) signBackIn.typed(event.sender.id, login.data);
});
ipcMain.on(channels.holding, (event, holding: unknown) => {
  if (shell?.isTabFrame(event)) keys.holding(event.sender.id, holding === true);
});
ipcMain.on(channels.editable, (event, inText: unknown) => {
  if (shell?.isTabFrame(event) || shell?.isShellFrame(event)) keys.inText(event.sender.id, inText === true);
});
ipcMain.on(channels.recording, (event, recording: unknown) => {
  if (shell?.isShellFrame(event)) keys.recording(recording === true);
});
ipcMain.on(channels.tourAnchor, (event, value: unknown) => {
  const parsed = tourAnchorSchema.nullable().safeParse(value);
  if (!shell?.isShellFrame(event) || !parsed.success || JSON.stringify(parsed.data) === JSON.stringify(tourAnchor)) return;
  tourAnchor = parsed.data;
  push();
});

// Only cadflow's own pages call operations; a tab's page cannot reach this, and is refused if it tries.
ipcMain.handle(channels.call, async (event, request: unknown): Promise<CallAnswer> => {
  const parsed = shellCall.safeParse(request);
  if (!shell?.isShellFrame(event) || !parsed.success) return { error: { code: 'not-allowed', message: 'Refused.' } };
  try {
    return { result: await operations.call(parsed.data.name, parsed.data.args, { access: 'full', via: 'shell' }) };
  } catch (error) {
    const failure = error instanceof OperationError ? error : new OperationError('internal', 'Failed inside cadflow.');
    if (failure.code === 'internal') log.write('error', 'cadflow', `${parsed.data.name} failed: ${String(failure.cause ?? error)}`);
    return { error: { code: failure.code, message: failure.message } };
  }
});

let control: ControlServer | null = null;

void app.whenReady().then(async () => {
  limitPermissions(session.defaultSession);
  startPackageTabs(packages);
  // Onshape opens even if this fails.
  if (encrypting) {
    await encryptStoredCookies(session.defaultSession, app.getPath('userData'), encrypting, (message) => log.write('warn', 'cadflow', message)).catch((error: unknown) =>
      log.write('error', 'cadflow', `Stored cookies could not be encrypted: ${String(error)}`),
    );
  }
  keepSessionCookies(session.defaultSession, (message) => log.write('warn', 'cadflow', message));
  session.defaultSession.webRequest.onCompleted(SignBackIn.requests, (details) => signBackIn.requested(details.method, details.url, details.statusCode, details.webContentsId));
  openWindow();
  if (firstRun) tour.start();
  if (app.isPackaged) registerLinkScheme(app, (message) => log.write('warn', 'cadflow', message));
  started = true;
  if (waitingLink) openLink(waitingLink);
  schedule.setMode(settings.get('updates.mode') as UpdateMode);
  try {
    control = await startControlServer({
      operations,
      userFolder: folder,
      programs,
      functions: () => packages.outsideFunctions(),
      log: (level, message) => log.write(level, 'control', message),
    });
  } catch (error) {
    // Onshape keeps working without outside control.
    log.write('error', 'control', `Outside control could not start: ${String(error)}`);
  }
});

app.on('second-instance', (_event, args) => linkArrived(linkIn(args)));

// A start or link that comes before the first window waits for it, and brings nothing forward: the
// window comes up as its own start asked, on screen or off.
function linkArrived(link: string | undefined): void {
  if (!started) {
    waitingLink = link ?? waitingLink;
    return;
  }
  bringForward();
  if (link) openLink(link);
}

function bringForward(): void {
  // A person starting cadflow on a profile an unseen run holds gets that window as their own.
  const wasUnseen = unseen;
  unseen = false;
  const window = shell?.window;
  if (!window) return void openWindow();
  if (window.isMinimized()) window.restore();
  if (wasUnseen) {
    shell!.takeOver(placesAtStart);
    window.setSkipTaskbar(false);
    window.center();
  }
  window.focus();
}

// Held until clicked or closed, or Electron could let one go and its click would do nothing.
const notifications = new Set<Notification>();

/**
 * The computer's own notification, for a package to reach the person while cadflow is not in front;
 * a click on it brings cadflow forward. A run an agent started shows none, and logs it instead.
 */
function systemNotice(title: string, body: string): void {
  const window = shell?.window;
  if (window && !window.isDestroyed() && window.isFocused()) return;
  if (unseen) return log.write('info', 'cadflow', `A notification, not shown since this run is unseen: ${title}: ${body}`);
  if (!Notification.isSupported()) return;
  const shown = new Notification({ title, body });
  notifications.add(shown);
  shown.on('click', () => {
    notifications.delete(shown);
    bringForward();
  });
  shown.on('close', () => notifications.delete(shown));
  shown.show();
}

/** Opens the Onshape page a cadflow link names in a new tab, or says why it did not. */
function openLink(link: string): void {
  const read = readLink(link);
  if ('problem' in read) {
    log.write('info', 'cadflow', `A cadflow link was refused: ${read.problem}`);
    return packages.pages.say(read.problem, 'warning');
  }
  // The page goes on screen, not under the palette or a screen left open.
  browser.shell().setScreen(null);
  void browser.shell().tabs.open(read.url).catch((error: unknown) => log.write('warn', 'cadflow', `A cadflow link did not open: ${String(error)}`));
}

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) openWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Closes outside control and the log before the process ends, so the control file is gone, the
// cookies are on disk and the last lines are written.
let closed = false;
app.on('will-quit', (event) => {
  if (closed) return;
  event.preventDefault();
  log.write('info', 'cadflow', 'cadflow is closing.');
  schedule.stop();
  watcher?.close();
  packageWatcher?.close();
  packages.closeWatchers();
  packages.hosts.stopAll();
  // A program waiting for the next event is answered now, so closing does not wait on it.
  outsideEvents.close();
  void Promise.allSettled([control?.close(), session.defaultSession.cookies.flushStore()]).then(async () => {
    await log.close();
    closed = true;
    app.quit();
  });
});
