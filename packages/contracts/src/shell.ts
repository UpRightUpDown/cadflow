import { z } from 'zod';
import { defineOperation } from './operation.ts';
import { layout } from './layout.ts';
import { problem, screenshot, tab, tabId, tabNotFound } from './operations.ts';
import { packageInfo, packageState, place, settingType } from './package.ts';
import { topRowItem } from './page.ts';
import { approvalInfo, pairingInfo, programInfo } from './programs.ts';
import { fieldProblems, valueType } from './value-type.ts';

// Commands, bindings, settings and the shell's own screens: the operations the shell and outside
// control share, and the messages between the main process and the shell.

const menuPlace = z.object({
  in: z
    .enum([
      'app.updates',
      'app.screens',
      'app.quit',
      'file.tabs',
      'file.close',
      'file.packages',
      'view.screens',
      'view.page',
      'view.stop',
      'view.sidebar',
      'view.bars',
      'go.page',
      'go.tabs',
      'go.windows',
      'layout.spaces',
      'layout.panes',
      'layout.zoom',
      'layout.arrange',
      'help.tour',
    ])
    .describe("The group of items it joins, named by its menu: app is the menu named cadflow. A group's commands keep the order they were added in"),
  onlyWhenAvailable: z.boolean().optional().describe('Whether it shows only while it can run, rather than grayed out'),
  opensWindow: z.boolean().optional().describe('Whether it opens the window to do its work, so the menu offers it with the window closed'),
});
export type MenuPlace = z.infer<typeof menuPlace>;

const palettePlace = z
  .enum(['typed', 'never'])
  .describe(
    "How the palette offers one of cadflow's own commands while it can run: typed only once you search for it, since it has a control of its own or is seldom wanted; never when its own control is the only place for it. Without it, the palette lists the command as it opens",
  );
export type PalettePlace = z.infer<typeof palettePlace>;

const commandInfo = z.object({
  id: z.string().describe('Such as tabs.new'),
  title: z.string(),
  keys: z.array(z.string()).describe('The keys that run it, as shown on screen'),
  available: z.boolean().describe('Whether it can run now. The palette hides the rest'),
  package: z.string().optional().describe('The package it came from'),
  takes: z
    .string()
    .optional()
    .describe(
      "What it must be given as its arguments, such as a package id as id. The palette and keys do not offer one of cadflow's own commands that takes something; for a package's, the palette asks for it and a key needs a preset that gives it",
    ),
  accepts: z.string().optional().describe("What it may also be given as its arguments, such as a tab's id as id. Without them it acts on what is on screen"),
  palette: palettePlace.optional(),
  menu: menuPlace.optional().describe("Where one of cadflow's own commands sits in macOS's menu bar. A package's commands sit under Packages instead"),
});
export type CommandInfo = z.infer<typeof commandInfo>;

/**
 * The arguments a binding saves for its command, its preset: plain values, never a selection, which
 * is read when the key is pressed. keys.json is plain text, so a preset holds nothing secret.
 */
export const presetArgs = z
  .record(z.string(), z.json())
  .refine((args) => Object.keys(args).length > 0, 'A preset needs at least one argument.')
  .refine((args) => JSON.stringify(args).length <= 4096, 'A preset holds at most 4 KB of arguments, written as JSON.');

const binding = z.object({
  keys: z.string().describe('Such as Ctrl+Shift+T, or a sequence such as Ctrl+K Ctrl+S'),
  command: z.string(),
  source: z
    .enum(['cadflow', 'you'])
    .describe("'cadflow' for a suggested binding, from cadflow or from the package named in `package`; 'you' for the person's own"),
  inText: z.boolean().describe('Whether it runs while typing in a text box'),
  runs: z.boolean().describe('Whether pressing its keys runs it, outside text boxes'),
  runsInText: z.boolean().describe('Whether pressing its keys runs it while typing in a text box'),
  clashesWith: z.array(z.string()).describe('The commands of the bindings it clashes with'),
  entry: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("For one of your bindings, its place in keys.json's list. keys.change and keys.remove take it to pick this one"),
  package: z.string().optional().describe('For a suggested binding, the package that suggested it'),
  args: presetArgs.optional().describe('The arguments it runs its command with, its preset. Only the person and programs with full access see them'),
  argsHidden: z.literal(true).optional().describe('It has a preset this caller may not see'),
});
export type Binding = z.infer<typeof binding>;

/** Which of your bindings, when several have the same keys and command. */
const entry = z
  .number()
  .int()
  .nonnegative()
  .describe('For one of yours, which one, by its entry from keys.list. Refused if that place in keys.json no longer holds those keys and that command');

const settingValue = z.union([z.boolean(), z.string(), z.number(), z.array(z.string())]);
export type SettingValue = z.infer<typeof settingValue>;

/** Whether two values are the same: a list arrives new each time, so it is compared by what it holds. */
export const sameValue = (a: SettingValue | undefined, b: SettingValue | undefined): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => v === b[i]) : a === b;

const settingInfo = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  group: z.string(),
  type: settingType.describe(
    "choices: any number of the options. key: keys as the Keys screen writes them. color: #rrggbb. list: texts. folder: a full path the person chooses, or empty while none is chosen. secret: kept in the system's key store; its value is always empty here, and changed says whether one is kept",
  ),
  options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  unit: z.string().optional(),
  section: z.string().optional().describe('A heading inside its group'),
  when: z
    .object({ setting: z.string(), is: z.union([z.boolean(), z.string(), z.number()]) })
    .optional()
    .describe('Shown on the Settings screen only while that setting has this value, or holds it among several'),
  default: settingValue,
  value: settingValue,
  changed: z.boolean().describe('Whether the value differs from the default'),
  package: z.string().optional().describe('The package it belongs to'),
});
export type SettingInfo = z.infer<typeof settingInfo>;

const screen = z.enum(['palette', 'keys', 'settings', 'packages', 'programs']);
export type Screen = z.infer<typeof screen>;

/** A mistake in a file the person edits, with the screen that lists it. */
const shellProblem = problem.extend({
  screen: screen.extract(['keys', 'settings', 'packages', 'programs']).describe('The screen that lists it, which clicking it opens'),
});
export type ShellProblem = z.infer<typeof shellProblem>;

/** The first-run tour's steps, in order: a welcome, four the person does, and a last one that says so. */
export const tourSteps = ['welcome', 'tabs', 'palette', 'keys', 'packages', 'done'] as const;
const tourStep = z.enum(tourSteps);
export type TourStep = z.infer<typeof tourStep>;

/** Where the control a tour step points at sits relative to the page area. */
export const tourAnchor = z.object({ step: tourStep, x: z.number(), y: z.number(), width: z.number(), height: z.number() });
export type TourAnchor = z.infer<typeof tourAnchor>;

const pixel = z.int32().nonnegative();
export const previewBounds = z.object({ x: pixel, y: pixel, width: pixel, height: pixel }).nullable();
export type PreviewBounds = z.infer<typeof previewBounds>;

/** A failure the shell's screen could not show, which the address bar says instead: one short line. */
export const unshownText = z
  .string()
  .trim()
  .min(1)
  .transform((text) => text.slice(0, 300));

const updateState = z.object({
  state: z.enum(['idle', 'checking', 'available', 'downloading', 'ready', 'failed']),
  version: z.string().optional(),
  percent: z.number().int().min(0).max(100).optional().describe('How much of the update has downloaded'),
  install: z.enum(['restart', 'download']).optional().describe('How the update is put in: by restarting cadflow, or from its release page'),
  checked: z
    .enum(['current', 'unavailable'])
    .optional()
    .describe('What the last check found with no update to offer: this version is the newest, or this copy cannot update itself'),
  failed: z.enum(['check', 'download', 'install']).optional().describe('What failed: a check someone asked for, the download, or the install'),
});
export type UpdateState = z.infer<typeof updateState>;

/** What each key types with nothing held, by its `code`, as Chromium's keyboard layout map gives it. */
export const keyboardLayout = z.record(z.string(), z.string());

/** Everything the shell draws, sent whole from the main process on every change. */
export const shellState = z.object({
  platform: z.string(),
  version: z.string().describe('The version of cadflow that runs'),
  keyboardLayout: keyboardLayout.describe("What each key types in the person's layout, so the keys recorded are named as they are when they run"),
  tabs: z.array(tab),
  layout,
  hidden: z.boolean().describe('The shell is hidden for a full-height view'),
  screen: screen.nullable(),
  search: z.string().describe('What the screen on show opened with in its search box'),
  update: updateState,
  problems: z.array(shellProblem),
  commands: z.array(commandInfo),
  settings: z.array(settingInfo),
  bindings: z.array(binding),
  packages: z.array(packageInfo),
  installs: z.array(packageInfo).describe('Packages waiting for the person to review and agree to install'),
  programs: z.array(programInfo).describe('The outside programs the person paired'),
  pairing: pairingInfo.nullable().describe('The program waiting for the person to approve it, if one is'),
  approval: approvalInfo.nullable().describe('The first change outside programs asked for that waits for the person, if one does'),
  notice: z
    .object({ text: z.string(), tone: z.enum(['info', 'warning']) })
    .nullable()
    .describe('One quiet message, such as a package saying something or part of the toolkit turning off'),
  tour: tourStep.nullable().describe('The step of the first-run tour on show, or null when it is not running'),
  tourAnchor: tourAnchor.nullable().describe("Where the control the tour's step points at sits, or null when the step points at none"),
  topRow: z
    .array(z.object({ package: z.string(), item: topRowItem }))
    .describe("What packages show in the toolbar row for the tab on screen, in the person's order of packages"),
  progress: z
    .object({ text: z.string(), done: z.number().min(0).max(1) })
    .nullable()
    .describe('What is running for the tab on screen and how much of it is done, from 0 to 1, or null when nothing runs'),
});
export type ShellState = z.infer<typeof shellState>;

/** One-off requests from the main process to the shell. */
export const shellEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('focus-address') }),
  // To the shell: open the box that names the space on screen.
  z.object({ type: z.literal('rename-space') }),
  // To the overlay: it shows over a page only as a dragged tab's drop target.
  z.object({ type: z.literal('preview'), on: z.boolean() }),
]);
export type ShellEvent = z.infer<typeof shellEvent>;

/**
 * What the shell sends on `channels.call`: an operation's name and its arguments, which the operation
 * checks, and whether the screen that asked shows the answer, a failure included.
 */
export const shellCall = z.object({ name: z.string(), args: z.unknown(), shows: z.boolean().optional() });
export type ShellCall = z.infer<typeof shellCall>;

/** What the main process answers on `channels.call`. */
export const callAnswer = z.union([
  z.object({ result: z.unknown() }),
  z.object({ error: z.object({ code: z.string(), message: z.string(), fields: fieldProblems.optional() }) }),
]);
export type CallAnswer = z.infer<typeof callAnswer>;

const commandNotFound = { 'command-not-found': 'There is no command with that id.' };

export const commandsList = defineOperation({
  name: 'commands.list',
  description: 'List every command, with its keys and whether it can run now: in the tab on screen, or in the tab named.',
  access: 'read',
  args: z.object({
    tab: tabId
      .optional()
      .describe("Answer available for this tab. Only a command that acts in a tab, such as a package's command in Onshape, can run in a tab named"),
  }),
  result: z.object({ commands: z.array(commandInfo) }),
  errors: tabNotFound,
});

const commandDescription = z.object({
  id: z.string().describe('Such as acme.count'),
  title: z.string(),
  keys: z.array(z.string()).describe('The keys that run it, as shown on screen'),
  available: z.boolean().describe('Whether it can run now, in the active tab'),
  unavailable: z
    .object({
      code: z
        .string()
        .describe(
          'package-off: its package is not on. wrong-place: the active tab is not one of its places. not-available: anything else, such as no document in the active tab or a host that is off',
        ),
      message: z.string().describe('Why, in words for the person'),
    })
    .optional()
    .describe('Why it cannot run now, when it cannot. commands.run fails with the same code'),
  package: z
    .object({
      id: z.string(),
      name: z.string(),
      version: z.string(),
      state: packageState,
      reaches: z.array(z.string()).describe('What the package asks to reach, in plain words'),
    })
    .optional()
    .describe("The package it comes from. None for cadflow's own"),
  places: z.array(place).optional().describe("For a package's command: where it works"),
  args: valueType.optional().describe('The arguments it takes. Without it, it takes any object, unchecked'),
  defaults: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional()
    .describe('The value of each argument a caller may leave out'),
  result: valueType.optional().describe('What it answers. Without it, any JSON'),
  picks: z
    .record(z.string(), z.literal('edges'))
    .optional()
    .describe(
      "The arguments a key or the palette leaves out, for the command's code to read the selection. An outside program gives them, with an observation",
    ),
  takes: z
    .string()
    .optional()
    .describe(
      "What it must be given: words for one of cadflow's own commands, which the palette and keys then do not offer; the required arguments without a default for a package's, which the palette asks for and a key needs a preset to give",
    ),
  accepts: z.string().optional().describe("What it may also be given, such as a tab's id as id. Without it, it acts on what is on screen"),
  access: z.enum(['read', 'act', 'full']).describe('The access an outside program needs to run it'),
  person: z.boolean().describe('Only the person runs it, from a key or the palette'),
  chained: z.boolean().describe("Whether packages' command.running handlers run before it, and can change its arguments or stop it"),
});
export type CommandDescription = z.infer<typeof commandDescription>;

export const commandsDescribe = defineOperation({
  name: 'commands.describe',
  description:
    "Describe one command: who it belongs to, where it works, the arguments it takes with their defaults, what it answers, the access it needs, and why it cannot run now. It describes a package's command while the package is off, from its manifest, and never starts a package or runs its code.",
  access: 'read',
  args: z.object({ id: z.string() }),
  result: z.object({ command: commandDescription }),
  errors: commandNotFound,
});

export const commandsRun = defineOperation({
  name: 'commands.run',
  description:
    "Run a command, as its key or the palette would, and answer what it gave back. It runs through its chain first, so a package listening for command.running in the tab it runs in can act before it, change its arguments or stop it. The commands that manage packages, such as packages.turnOff, skip the chain, and so do app.stop, Stop what is running, and tabs.close, tabs.reopen and app.quit, so no package can stop them or keep a tab or cadflow open. Those that manage packages need the access of the operation of the same name. A package's command runs in the tab on screen, or in the tab named, without showing it, once the package has started there and Onshape has opened the document. It runs only where it was asked for: if that tab loads again or moves to another element before the command's code starts, it does not run.",
  access: 'act',
  args: z.object({
    id: z.string(),
    args: z
      .record(z.string(), z.json())
      .optional()
      .describe(
        "Arguments for the command, which a package's command gets as an object. For one of cadflow's own commands, takes and accepts in commands.list say what to give",
      ),
    tab: tabId
      .optional()
      .describe("The tab to run it in, instead of the tab on screen. Only a command that acts in a tab, such as a package's command in Onshape, takes one"),
  }),
  result: z.object({
    result: z.json().optional().describe('What the command gave back, if anything'),
    stoppedBy: z.string().optional().describe('The package that stopped the command before it ran, if one did. Then result is what that package answered'),
  }),
  errors: {
    ...commandNotFound,
    ...tabNotFound,
    'package-off':
      "The command's package is installed but turned off, cannot be used because its manifest has a mistake, or stopped before the command finished.",
    'wrong-place': 'The active tab, or the tab named, is not one of the places the command works in.',
    'space-not-found': 'No space has that id.',
    'node-not-found': 'No pane or split has that id.',
    'not-available':
      'The command cannot run now, as when no document is in the active tab or the tab named, its package failed as it started there, or its package is on but waits for another. A tab has its page once it is first shown, or a function is called in it.',
    'not-in-tab': 'The command does not run in a tab, so it cannot be given one.',
    'target-changed': 'The tab loaded again or moved to another element after the command was asked for, so its code did not run.',
    'missing-args':
      'A required argument was not given and has no default, or edges a key or the palette would pick from the selection, or the observation beside given edges. The error names each field.',
    'invalid-args':
      "The arguments do not fit the command, or its manifest, as given or as a package in its chain passed them on. For a manifest's arguments, the error names each field.",
    'invalid-result': "The command, or a package in its chain, answered something the command's manifest does not allow.",
    'command-changed': 'The command changed while it waited to run, as when its package reloaded, so it did not run. Run it again.',
    canceled:
      "The command was stopped before it finished: a package's handler stopped its step of changes, or the person ran Stop what is running. The message names which.",
    stale: 'The model changed, or another configuration showed, since the observation the command was given, or while it read. Read the model again.',
    'wrong-target':
      "The active tab does not show the Part Studio or Assembly the observation is of, or the command's tab moved to another one while the command read. cadflow reads nothing in its place.",
    incomplete:
      'cadflow could not measure every edge the command was to read, so it did not run. The message names the first few edges and why, and counts the rest.',
    'not-allowed':
      "Only the person can run this command, from a key or the palette, or the program lost the access it needs before the command's code started.",
    refused: 'The person refused a change the command made, or the program may only read models in that document. What the command did before that stays done.',
    failed: 'The command ran and failed. The message says why.',
  },
});

export const settingsList = defineOperation({
  name: 'settings.list',
  description: "List cadflow's settings with their values and defaults, and any mistakes in settings.json.",
  access: 'read',
  args: z.object({}),
  result: z.object({ settings: z.array(settingInfo), problems: z.array(problem) }),
  errors: {},
});

const settingErrors = {
  'setting-not-found': 'There is no setting with that id.',
  'not-saved': 'settings.json could not be written.',
};

export const settingsSet = defineOperation({
  name: 'settings.set',
  description:
    "Change a setting. It applies at once and is saved to settings.json, or for a secret, encrypted with the system's key store. An empty secret clears it.",
  access: 'act',
  args: z.object({ id: z.string(), value: settingValue }),
  result: z.object({ setting: settingInfo }),
  errors: {
    ...settingErrors,
    'invalid-value': 'The value does not fit the setting.',
    'not-allowed': 'An outside program needs full access to set a folder or a secret setting.',
  },
});

export const settingsChooseFolder = defineOperation({
  name: 'settings.chooseFolder',
  description:
    "Ask the person to choose a folder for a folder setting in a dialog, and set it. A package's host code may then read the files in it, and change them when the setting allows. Answers no setting when the person cancels.",
  access: 'full',
  args: z.object({ id: z.string() }),
  result: z.object({ setting: settingInfo.optional() }),
  errors: {
    ...settingErrors,
    'not-a-folder': 'The setting is not a folder setting.',
    'invalid-value': 'cadflow cannot give that folder to a package. The message says why.',
  },
});

export const settingsReset = defineOperation({
  name: 'settings.reset',
  description: 'Put a setting back to its default. For a secret, clear it.',
  access: 'act',
  args: z.object({ id: z.string() }),
  result: z.object({ setting: settingInfo }),
  errors: { ...settingErrors, 'not-allowed': 'An outside program needs full access to clear a secret.' },
});

export const keysList = defineOperation({
  name: 'keys.list',
  description: 'List every binding with its command, keys and source, and any mistakes in keys.json.',
  access: 'read',
  args: z.object({}),
  result: z.object({ bindings: z.array(binding), problems: z.array(problem) }),
  errors: {},
});

const keysErrors = { 'not-saved': 'keys.json could not be written.' };
const personOnly = { 'not-allowed': 'Only the person can bind a key to this command, on the Keys screen.' };
const noPreset = { 'cannot-take-args': "Only a package's command can have a preset. cadflow's own commands run as their key or the palette gives them." };
// A key runs its command with its preset and the command's defaults, so what it would run with is checked first.
const unfit = {
  'missing-args': 'The command needs an argument that has no default, which the preset does not give. The error names each field.',
  'invalid-args': "The preset does not fit the command's arguments. The error names each field.",
};

export const keysAdd = defineOperation({
  name: 'keys.add',
  description: 'Bind keys to a command. The binding is saved to keys.json. A key runs its command as the person, without asking, so it needs full access.',
  access: 'full',
  args: z.object({
    keys: z.string().describe('Such as Ctrl+Shift+T, or Ctrl+K Ctrl+S'),
    command: z.string(),
    inText: z.boolean().optional().describe('Run it while typing in a text box too'),
    args: presetArgs.optional().describe("Arguments the key runs the command with, its preset. Only for a package's command"),
  }),
  result: z.object({}),
  errors: { ...keysErrors, ...personOnly, ...commandNotFound, ...noPreset, ...unfit, 'invalid-keys': 'cadflow cannot read those keys.' },
});

export const keysRemove = defineOperation({
  name: 'keys.remove',
  description: "Take a binding away, the person's own or one cadflow suggested.",
  access: 'full',
  args: z.object({
    keys: z.string(),
    command: z.string(),
    source: binding.shape.source.optional().describe("Which binding, when yours and cadflow's have the same keys. Without it, yours"),
    entry: entry.optional(),
  }),
  result: z.object({}),
  errors: { ...keysErrors, 'binding-not-found': 'No binding has those keys and that command.' },
});

export const keysChange = defineOperation({
  name: 'keys.change',
  description:
    'Give a binding new keys or a new preset, in one save. Your own binding keeps whether it runs in text boxes, and its preset unless given one. A key runs its command as the person, without asking, so it needs full access.',
  access: 'full',
  args: z.object({
    command: z.string(),
    from: z.string().describe('The keys it has now'),
    to: z.string().optional().describe('The new keys. Without them, the keys stay'),
    args: presetArgs.nullable().optional().describe("Its new preset, or null to take its preset away. Only for a package's command"),
    source: binding.shape.source.describe('Which binding: yours, or the one cadflow suggests'),
    entry: entry.optional(),
  }),
  result: z.object({}),
  errors: {
    ...keysErrors,
    ...personOnly,
    ...noPreset,
    ...commandNotFound,
    ...unfit,
    'invalid-keys': 'cadflow cannot read the new keys.',
    'binding-not-found': 'No binding has those keys and that command.',
  },
});

export const shellShow = defineOperation({
  name: 'shell.show',
  description: 'Show the palette, or the keys, settings, packages or programs screen, or close the one open with null.',
  access: 'act',
  args: z.object({
    screen: screen.nullable(),
    search: z.string().max(200).optional().describe("Text to put in the screen's search box, such as a package's name"),
  }),
  result: z.object({}),
  errors: {},
});

export const shellNotify = defineOperation({
  name: 'shell.notify',
  description: "Tell the person something, as a package's notify does: a short notice in the shell. Use it, for example, when a program waits on the person.",
  access: 'act',
  args: z.object({ text: z.string().min(1).max(300) }),
  result: z.object({}),
  errors: {},
});

export const windowScreenshot = defineOperation({
  name: 'window.screenshot',
  description: 'Take a picture of the whole window, including the shell and every visible pane.',
  access: 'read',
  args: z.object({}),
  result: screenshot,
  errors: {
    'not-on-screen': 'The window is not drawn: it is covered, minimized or on a locked screen, or its page is busy.',
  },
});
