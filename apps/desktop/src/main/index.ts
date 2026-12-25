import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  powerMonitor,
  protocol,
  screen,
  session,
  shell as desktop,
  webContents,
  type Rectangle,
} from 'electron';
import { channels } from '@cadflow/contracts/channels';
import { eventsRead } from '@cadflow/contracts/events';
import { problemText, type Tab } from '@cadflow/contracts/operations';
import { readPackageTabUrl } from '@cadflow/contracts/package-tab';
import { backgroundSwitch } from '@cadflow/contracts/launch';
import { readTestRun } from '@cadflow/contracts/test-run';
import type { JsonObject } from '@cadflow/contracts/page';
import {
  previewBounds,
  shellCall,
  unshownText,
  shellNotify,
  tourAnchor as tourAnchorSchema,
  type CallAnswer,
  type ShellProblem,
  type ShellState,
  type TourAnchor,
} from '@cadflow/contracts/shell';
import { Approvals } from '@cadflow/control/approvals';
import { Programs } from '@cadflow/control/programs';
import { startControlServer, type ControlServer } from '@cadflow/control/server';
import { Commands } from '@cadflow/runtime/commands';
import { GitHub } from '@cadflow/runtime/github';
import { forkHost } from '@cadflow/runtime/host-process';
import { watchFiles, writeWhole } from '@cadflow/runtime/jsonc-file';
import { Keymap } from '@cadflow/runtime/keymap';
import { Log } from '@cadflow/runtime/log';
import { afterAnswer, OperationError, Operations } from '@cadflow/runtime/operations';
import { OutsideEvents } from '@cadflow/runtime/outside-events';
import { PackageInstalls } from '@cadflow/runtime/package-installs';
import { Packages } from '@cadflow/runtime/packages';
import { PanelPlaces } from '@cadflow/runtime/panel-places';
import { Settings } from '@cadflow/runtime/settings';
import { holdUserFolder, isNew, userFolder } from '@cadflow/runtime/user-folder';
import { pageAddress } from './address.ts';
import { menuTemplate, withoutWindow } from './app-menu.ts';
import { registerBrowserCommands, sayFailures } from './browser-commands.ts';
import { browserSettings } from './browser-settings.ts';
import { linkLauncher } from './command-line.ts';
import { keepSessionCookies } from './cookies.ts';
import { registerDocs } from './docs.ts';
import { pickInDialog } from './host-pick.ts';
import { Background } from './background.ts';
import { openBrowser } from './open-browser.ts';
import { KeyInput } from './keys.ts';
import { registerBrowserOperations } from './operations.ts';
import { registerRuns } from './runs.ts';
import { limitPermissions } from './permissions.ts';
import { profileDir } from './profile.ts';
import { packageTabSchemeEntry, startPackageTabs } from './package-tabs.ts';
import { offScreenBounds, reachable, readSessionFile } from './session-state.ts';
import { serveShellPages, shellSchemeEntry } from './shell-pages.ts';
import { ShellWindow } from './shell-window.ts';
import { tabOf } from './tabs.ts';
import { tabEvents } from './tab-events.ts';
import { secretStore } from './secrets.ts';
import { Tour } from './tour.ts';
import { UpdateSchedule } from './update-schedule.ts';
import { Updates } from './updates.ts';

app.setPath('userData', profileDir(process.env, app.getPath('appData'), app.isPackaged));
// The installer's shortcuts carry this id, so a pinned shortcut and the window share one taskbar button; a run from source has no shortcut.
if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId('com.upright.cadflow');

// What a test run asks of the app. This is the only place the app reads it; the code that acts on
// a value gets it from here. `cadflow launch` checks it before it starts the app, so a value that
// does not fit gets here only from a hand-made start, whose terminal shows why it stopped.
const testRun = (() => {
  try {
    return readTestRun(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    app.exit(1);
    return process.exit(1);
  }
})();
// A program started this one to work in while nobody has cadflow open.
const inBackground = app.commandLine.hasSwitch(backgroundSwitch);
// A run a test or an agent started keeps its window off screen (see ShellWindow); a person's own
// start never does.
let unseen = testRun.hidden === true || inBackground;
if (testRun.theme) nativeTheme.themeSource = testRun.theme;
// DevTools reach every page, the Onshape session among them, so an installed cadflow never opens
// them, whoever started it. A run from source is a developer's.
const ignoredSwitches = app.isPackaged ? ['remote-debugging-port', 'remote-debugging-pipe'].filter((name) => app.commandLine.hasSwitch(name)) : [];
for (const name of ignoredSwitches) app.commandLine.removeSwitch(name);
// One cadflow per profile: a second start would share its cookies and session file. It hands
// over to the first, which comes to the front, unless it is an unseen run, which only ends.
if (!app.requestSingleInstanceLock({ hidden: unseen })) {
  // Nothing has started yet, so this run ends here, before it opens the log or the user folder.
  app.exit(0);
  process.exit(0);
}

// Set once the first window is up.
let started = false;
// A person opened cadflow while an unseen run was still starting, so its window is theirs.
let wanted = false;

// Electron takes these once, before the app is ready.
protocol.registerSchemesAsPrivileged([packageTabSchemeEntry, shellSchemeEntry]);

const folder = userFolder(process.env, app.getPath('home'));
// Asked before the log is written there: a user folder with nothing in it has not seen the tour.
const firstRun = isNew(folder);
// One cadflow per user folder, whatever profile each runs on: two would save the same files over
// each other. A second start ends here before it reads the folder; a person's hands over to the
// first, which comes to the front as it does for one on the same profile, and an unseen run's only
// looks, so a test never takes over a person's window. If the hold itself fails, cadflow runs.
const held = await holdUserFolder(folder, () => openedByPerson(), !unseen).catch((error: unknown) =>
  error instanceof Error ? error : new Error(String(error)),
);
if (held === null) {
  console.error(`cadflow is already open on the user folder ${folder}${unseen ? '.' : ', so it came to the front.'}`);
  app.exit(0);
  process.exit(0);
}
// Closed on a normal quit, so macOS, where the hold is a file, leaves none behind.
app.on('quit', () => {
  if (!(held instanceof Error)) held.close();
});
const log = Log.open(join(folder, 'logs'), { keepDays: 14 });
log.write('info', 'cadflow', `cadflow ${app.getVersion()} started on the user folder ${folder}.`);
if (held instanceof Error) log.write('warn', 'cadflow', `cadflow could not hold the user folder, so another cadflow could open it too: ${held.message}`);
for (const name of ignoredSwitches) log.write('warn', 'cadflow', `--${name} was ignored: an installed cadflow never opens DevTools.`);
process.on('uncaughtException', (error) => log.write('error', 'cadflow', error.stack ?? String(error)));

// Windows and Linux get no menu row: the shell's own rows hold the controls.
// macOS gets its menu bar from the commands, built with the window (see updateMenu).
const mac = process.platform === 'darwin';
if (!mac) Menu.setApplicationMenu(null);

const commands = new Commands();
// What happened, for outside control to read. Tabs watch the model and selection only while a program reads them.
const outsideEvents = new OutsideEvents({
  onWatch: () => watchOutside(),
});
// Tabs send packages' own events only for the packages the person lets outside programs hear, so
// they are told again when that changes.
let toldOutside = '';
const watchOutside = () => {
  const names = outsideEvents.watching();
  // What a package no longer allowed sent is not read any more, by any program.
  outsideEvents.keepPackageEvents(packages.outsideEvents());
  const ids = outsideEvents.packagesWatched() ? packages.outsideIds() : [];
  const told = JSON.stringify([names, ids]);
  if (told === toldOutside) return;
  toldOutside = told;
  packages.pages.watchOutside(names, ids);
};
commands.onFinished((event) => outsideEvents.add('command.finished', { ...event }));
const settings = new Settings(
  browserSettings,
  join(folder, 'settings.json'),
  secretStore(app.getPath('userData'), (message) => log.write('warn', 'cadflow', message)),
);
const keymap = new Keymap(commands, join(folder, 'keys.json'), process.platform);
const operations = new Operations();
const tabOpen = (tab: number) => shell?.tabs.list().some((t) => t.id === tab) ?? false;
// A tab's page, for a command a caller aimed at the tab; none for a tab not open or never shown.
const tabContents = (tab: number) => (shell && tabOpen(tab) ? shell.tabs.contentsOf(tab) : null);
const packages = new Packages({
  userFolder: folder,
  commands,
  settings,
  keymap,
  log: (level, source, message) => log.write(level, source, message),
  onChange: () => {
    watchOutside();
    push();
  },
  hosts: {
    // A package's host: this app's own binary run as Node, a process of its own, which
    // runs the host runtime in host.js under Node's permission model.
    spawn: (spec) => forkHost(spec.grants, { entry: join(import.meta.dirname, 'host.js'), execPath: process.execPath }),
    profileFolder: app.getPath('userData'),
    pick: pickInDialog(dialog, () => (shell ?? openWindow()).window),
  },
  // A change an outside program asked for waits in its tab for the person's answer.
  ask: (request, ended) => approvals.ask(request, ended),
  desktop: {
    openTab: async (url) => {
      if (!shell) throw new OperationError('not-available', 'cadflow has no window open.');
      return (await shell.tabs.open(url)).id;
    },
    openBrowser: openBrowser(testRun, (url) => desktop.openExternal(url)),
    tabs: () => shell?.tabs.list().map((tab) => tab.id) ?? [],
    pageOf: (tab) => tabContents(tab)?.id ?? null,
    tabOf,
  },
});
packages.pages.setActive(() => shell?.tabs.activeContents()?.id ?? null);
packages.pages.setAddresses(() => shell?.tabs.list().map((tab) => tab.url) ?? []);
packages.pages.setClipboard((text) => clipboard.writeText(text));
const panelPlaces = new PanelPlaces(join(app.getPath('userData'), 'panels.json'));
// The View menu's Put panels back is offered only while a place is kept, so the menu hears each change.
packages.pages.setPanelPlaces({ list: () => panelPlaces.list(), set: (panel) => (panelPlaces.set(panel), push()) });
// Packages know a page by its id; outside control knows its tab.
packages.pages.setOutside((name, event, page) => outsideEvents.add(name, event, page === undefined ? undefined : tabOf(page)));
const installs = new PackageInstalls({
  userFolder: folder,
  packages,
  settings,
  github: new GitHub(testRun.github ? { testServer: testRun.github } : {}),
  log: (level, source, message) => log.write(level, source, message),
  onChange: () => push(),
});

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
    // A document Onshape has not opened yet would hold the person's choice until it opens, so its title names it.
    const named = packages.pages.opened(page)
      ? await packages.callFunction('cadflow.document.name', {}, page).catch(() => ({ result: undefined }))
      : { result: undefined };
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
  ...programs.problems.map((p) => ({ ...p, screen: 'programs' as const })),
];

function state(window: ShellWindow): ShellState {
  return {
    platform: process.platform,
    version: app.getVersion(),
    keyboardLayout: keys.layout ?? {},
    // The tabs in the layout; a package's tab in a window of its own is out of it.
    tabs: window.tabs.list().filter((tab) => !tab.window),
    layout: window.tabs.layoutState,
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
function push(): void {
  if (pushQueued) return;
  pushQueued = true;
  setImmediate(() => {
    pushQueued = false;
    if (!shell || shell.window.isDestroyed()) return;
    // Every change the shell shows comes through here, so the tour sees each step done.
    tour.see({ tabs: shell.tabs.list().map((tab) => tab.id), screen: shell.screen });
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

// What to reopen next run, written soon after it changes, so a crash loses little.
let lastSaved = '';
// A divider being dragged changes the layout many times a second, so the file is written once
// changes rest, and at once as the window closes or cadflow quits. A page whose title never rests
// still has its changes written within a few seconds.
let saveTimer: NodeJS.Timeout | undefined;
let saveBy = 0;
function saveSoon(window: ShellWindow): void {
  if (saveTimer === undefined) saveBy = Date.now() + 5000;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(
    () => {
      saveTimer = undefined;
      if (shell === window) saveSession(window);
    },
    Math.max(0, Math.min(500, saveBy - Date.now())),
  );
}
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
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (quitting) return;
  const { tabs, active, layout, places } = window.tabs.saved();
  const place = unseen ? placeAtStart : { bounds: window.normalBounds, maximized: window.window.isMaximized() };
  const kept = unseen ? places.map(({ page }) => ({ page, ...(placesAtStart.get(page) ? { bounds: placesAtStart.get(page) } : {}) })) : places;
  const text = JSON.stringify({ ...(place ? { window: place } : {}), tabs, active, layout, places: kept });
  if (text === lastSaved) return;
  lastSaved = text;
  try {
    writeWhole(sessionFile, text);
  } catch (error) {
    log.write('warn', 'cadflow', `The open tabs could not be saved: ${String(error)}`);
  }
}

// A key or a menu item runs a command with nobody waiting on the answer: sayFailures shows a failure.
function runCommand(id: string, source: 'key' | 'shell', args?: JsonObject): void {
  void commands.run(id, { source, ...(args ? { args } : {}) }).catch(() => {});
}

const keys = new KeyInput({
  dispatcher: () => keymap.dispatcher,
  run: (id, args) => runCommand(id, 'key', args),
  // A key whose command cannot run here, such as a package's outside its place, reaches the page.
  available: (id) => commands.available(id),
  isShell: (contents) => shell?.isShell(contents) ?? false,
  // Only a page can ask Chromium for the keyboard layout, so the shell's own page does.
  layout: () =>
    shell?.window.webContents.executeJavaScript('navigator.keyboard.getLayoutMap().then((map) => Object.fromEntries(map))') ?? Promise.resolve(null),
  layoutChanged: () => push(),
});

// The tabs as last listed, so a change to them can be told to outside control as events.
let listed: Tab[] = [];

const workAreas = () => screen.getAllDisplays().map((display) => display.workArea);
const offScreen = () =>
  offScreenBounds(
    { width: 1280, height: 800 },
    screen.getAllDisplays().map((display) => display.bounds),
  );

function openWindow(): ShellWindow {
  const saved = readSessionFile(sessionFile);
  const { window: place, places } = reachable({ window: saved?.window, places: saved?.places ?? [] }, workAreas());
  placeAtStart = saved?.window;
  placesAtStart = new Map((saved?.places ?? []).map((place) => [place.page, place.bounds]));
  const opened = new ShellWindow({
    bounds: unseen ? undefined : place?.bounds,
    maximized: unseen ? undefined : place?.maximized,
    // A run an agent starts works off screen, so it never covers or takes the focus from a person.
    ...(unseen ? { unseen: offScreen() } : {}),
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
      // A tab's address changes only once a load replaces its page, and Electron names no load under
      // way, so the tab keeps the one it started until loading stops, whether it opened or not.
      let going: string | null = null;
      contents.on('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument) going = url;
      });
      contents.on('did-redirect-navigation', ({ url, isMainFrame }) => {
        if (isMainFrame) going = url;
      });
      contents.on('did-stop-loading', () => (going = null));
      packages.pages.attach({
        id,
        url: () => (contents.isDestroyed() ? '' : pageAddress(contents)),
        going: () => going,
        send: (message) => {
          if (!contents.isDestroyed()) contents.send(channels.page, message);
        },
        // Out of sight a tab is throttled: its page reads Onshape's socket seconds late and its timers
        // stretch. So it stays awake while cadflow waits on work in it.
        awake: (on) => {
          if (!contents.isDestroyed()) contents.setBackgroundThrottling(!on);
        },
      });
      contents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
        if (isMainFrame) packages.pages.navigated(id);
      });
      contents.on('render-process-gone', () => packages.pages.gone(id));
      contents.once('destroyed', () => packages.pages.detach(id));
    },
    onChange: () => {
      push();
      packages.pages.tabsChanged();
      if (shell === opened) saveSoon(opened);
      const now = opened.tabs.list();
      for (const event of tabEvents(listed, now)) outsideEvents.add(event.name, event.data, event.tab);
      listed = now;
    },
    // No address: one can carry private details, and the log is kept for days.
    onPageClosed: () => log.write('info', 'cadflow', 'A page closed its own tab.'),
    closing: (contents, id) => packages.pages.tell(contents.id, 'tab.closing', { tab: id }),
  });
  shell = opened;
  // A package's tab is left out if its package no longer runs, so nothing opens only to close; the
  // layout closes up around it. Where windows stood is kept even when tabs are not, or the next
  // save would forget it.
  const kept = (tab: { url: string }) => {
    const own = readPackageTabUrl(tab.url);
    return own === null || packages.runs(own.id);
  };
  const restoring = settings.get('tabs.restore') === true && saved !== null;
  opened.tabs.restore(restoring ? saved.tabs.filter(kept) : [], restoring ? saved.layout : undefined, places);
  if (opened.tabs.count === 0) void opened.tabs.open(String(settings.get('tabs.home')));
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
  // An outside program that asked hears its answer before cadflow starts closing.
  quit: () => afterAnswer(() => app.quit()),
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
// A package's failing command may have said so already.
const warnPerson = (text: string) => {
  if (packages.notice?.text !== text) packages.pages.say(text, 'warning');
};
sayFailures(commands, { log: (text) => log.write('warn', 'cadflow', text), warn: warnPerson });
packages.ownTabs = {
  show: (url) => browser.shell().tabs.show(url),
  close: (url) => {
    const id = shell?.tabs.find(url);
    if (id !== undefined) shell!.tabs.close(id);
  },
  isOpen: (url) => shell?.tabs.find(url) !== undefined,
  closeAll: (id) => shell?.tabs.closeWhere((url) => readPackageTabUrl(url)?.id === id),
};
registerBrowserOperations(operations, browser);
registerRuns(operations, { commands, programs, log, tabOpen, off: (id) => packages.describeCommand(id)?.unavailable ?? packages.unusableOwner(id) });
registerDocs(operations, app.getVersion());
operations.handle(eventsRead, (args) => outsideEvents.read(args));
operations.handle(shellNotify, ({ text }) => {
  packages.pages.say(`An outside program: ${text}`, 'info');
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
  if (ids.includes('updates.automatic')) schedule.turn(settings.get('updates.automatic') === true);
});
keymap.onChange(fileChanged);
settings.load();
keymap.load();
packages.load();
fileChanged();
const watcher = watchFiles(folder, ['settings.json', 'keys.json', 'packages.json', 'programs.json'], (name) => {
  if (name === 'settings.json') settings.load();
  else if (name === 'keys.json') keymap.load();
  else if (name === 'programs.json') programs.load();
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
ipcMain.on(channels.holding, (event, holding: unknown) => {
  if (shell?.isTabFrame(event)) keys.holding(event.sender.id, holding === true);
});
ipcMain.on(channels.editable, (event, inText: unknown) => {
  if (shell?.isTabFrame(event) || shell?.isShellFrame(event)) keys.inText(event.sender.id, inText === 'box' || inText === true ? inText : false);
});
ipcMain.on(channels.recording, (event, recording: unknown) => {
  if (shell?.isShellFrame(event)) keys.recording(recording === true);
});
ipcMain.on(channels.preview, (event, value: unknown) => {
  if (!shell?.isShellFrame(event) || event.sender !== shell.window.webContents) return;
  const parsed = previewBounds.safeParse(value);
  if (parsed.success) shell.preview(parsed.data);
});
ipcMain.on(channels.unshown, (event, text: unknown) => {
  const parsed = unshownText.safeParse(text);
  if (shell?.isShellFrame(event) && parsed.success) warnPerson(parsed.data);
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
    return {
      result: await operations.call(parsed.data.name, parsed.data.args, { access: 'full', via: 'shell', ...(parsed.data.shows ? { shows: true } : {}) }),
    };
  } catch (error) {
    const failure = error instanceof OperationError ? error : new OperationError('internal', 'Failed inside cadflow.');
    if (failure.code === 'internal') log.write('error', 'cadflow', `${parsed.data.name} failed: ${String(failure.cause ?? error)}`);
    return { error: { code: failure.code, message: failure.message, ...(failure.fields ? { fields: [...failure.fields] } : {}) } };
  }
});

let control: ControlServer | null = null;
let background: Background | null = null;

void app.whenReady().then(async () => {
  limitPermissions(session.defaultSession);
  serveShellPages(join(import.meta.dirname, '../renderer'));
  startPackageTabs(packages);
  keepSessionCookies(session.defaultSession, (message) => log.write('warn', 'cadflow', message));
  openWindow();
  started = true;
  if (inBackground) {
    background = new Background(() => app.quit());
    // A monitor plugged in later could reach where an unseen window stands.
    const away = () => void (unseen && shell?.moveUnseen(offScreen()));
    screen.on('display-added', away);
    screen.on('display-removed', away);
    screen.on('display-metrics-changed', away);
    if (mac) app.dock?.hide();
  } else if (firstRun) tour.start();
  if (wanted) bringForward();
  schedule.turn(settings.get('updates.automatic') === true);
  try {
    control = await startControlServer({
      operations,
      userFolder: folder,
      programs,
      log: (level, message) => log.write(level, 'control', message),
      onUse: (inUse) => background?.use(inUse),
    });
  } catch (error) {
    // Onshape keeps working without outside control.
    log.write('error', 'control', `Outside control could not start: ${String(error)}`);
  }
  // A Mac has no installer to put the `cadflow` command line on PATH, so cadflow does as it starts,
  // once it is in an Applications folder: a link to a copy on a disk image would soon lead nowhere.
  if (mac && app.isPackaged && app.isInApplicationsFolder()) {
    linkLauncher(join(process.resourcesPath, 'bin', 'cadflow'), ['/usr/local/bin', join(homedir(), '.local', 'bin')]).then(
      (link) => log.write('info', 'cadflow', `The cadflow command line is ${link}. A terminal finds it if that folder is on PATH.`),
      (error: unknown) => log.write('warn', 'cadflow', `The cadflow command line could not be linked: ${String(error)}`),
    );
  }
});

app.on('second-instance', (_event, _argv, _directory, start) => {
  if (!(start as { hidden?: boolean } | null)?.hidden) openedByPerson();
});

function openedByPerson(): void {
  if (!started) wanted = true;
  else if (!quitting) bringForward();
}

function bringForward(): void {
  // A person starting cadflow on a profile an unseen run holds gets that window as their own.
  const wasUnseen = unseen;
  unseen = false;
  background?.end();
  const window = shell?.window;
  if (!window) return void openWindow();
  if (window.isMinimized()) window.restore();
  if (wasUnseen) {
    // A screen may have gone since the start, as when a laptop left its dock.
    const saved = { window: placeAtStart, places: [...placesAtStart].map(([page, bounds]) => ({ page, bounds })) };
    const { window: place, places } = reachable(saved, workAreas());
    shell!.takeOver(place, new Map(places.map((each) => [each.page, each.bounds])));
    if (inBackground) {
      if (mac) void app.dock?.show();
      if (firstRun) tour.start();
    }
  }
  window.focus();
}

// On macOS, opening an app that runs starts no second one: it tells the first.
app.on('activate', () => {
  if (started && !quitting && unseen && inBackground) bringForward();
  else if (BrowserWindow.getAllWindows().length === 0) openWindow();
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
  // A program waiting for the next event is answered now, before outside control closes.
  outsideEvents.close();
  void Promise.allSettled([control?.close(), session.defaultSession.cookies.flushStore()]).then(async () => {
    await log.close();
    closed = true;
    app.quit();
  });
});
