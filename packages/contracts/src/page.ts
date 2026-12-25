import { z } from 'zod';
import { pagePlace } from './operations.ts';
import { eventKinds, settingLimits, toolkitCheck, type Manifest } from './package.ts';
import type { WatchedOutside } from './events.ts';
import { filletAsked, type ProposalKind } from './proposals.ts';
import type { SettingValue } from './shell.ts';

// The messages between the main process and the page runtime in each tab (channels.page). The page
// trusts the main process, so what it sends has types only; what a page sends is checked here,
// because a page is where Onshape's code and every package's code run.

export type PagePlace = z.infer<typeof pagePlace>;

/** A package that is on, as a page gets it. */
export interface PagePackage {
  id: string;
  name: string;
  /** Counts up each time the package is read again, so a page knows to restart it. */
  revision: number;
  code: string;
  /** The page code's file inside the user folder, for errors: packages/views/page.js. */
  file: string;
  /** The package's own settings and nothing else's, but for its secrets. */
  settings: Record<string, SettingValue>;
  /** The ids of its secrets, without their values, so asking settings for one can say how to read it. */
  secrets: string[];
  /** The functions it offers, as its manifest declares them. */
  functions: Manifest['functions'];
  /** The events it sends, as its manifest declares them. */
  events: Manifest['events'];
  needs: Manifest['needs'];
  /** Its commands, with their titles, for what it puts in Onshape's toolbar and menu. */
  commands: { id: string; title: string }[];
  /** The panels its page code draws. */
  panels: Manifest['panels'];
  /** The kinds of change its page code may propose, when it proposes any. */
  proposes?: ProposalKind[];
  /** What its page code may reach, from its manifest, which its world's policy and the check of its styles are made from. */
  asks: Pick<NonNullable<Manifest['asks']>, 'network' | 'onshape' | 'workspaces'>;
}

/** A place in a package's page file that an error's stack names, counted from 1. */
const frame = z.object({ line: z.number().int().positive(), column: z.number().int().positive() });
export type Frame = z.infer<typeof frame>;

export type EventName = keyof typeof eventKinds;
export type BeforeEvent = { [N in EventName]: (typeof eventKinds)[N] extends 'before' ? N : never }[EventName];

/** Who asked for a command: a key, the shell (the palette or one of its buttons), or an outside program. */
const commandSource = z.enum(['key', 'shell', 'outside']);
export type CommandSource = z.infer<typeof commandSource>;
export type JsonObject = Record<string, z.core.util.JSONType>;

/** The event a command's chain carries. Only `args` can be changed on the way. */
export interface CommandEvent {
  command: string;
  args: JsonObject;
  /** Who asked for it at first: a key, the shell, or outside programs, as the work that ran it was for. */
  source: CommandSource;
  /** The package whose code ran it with cadflow.commands.run. `source` is then `outside` while the package works for a paired program, and otherwise `shell`. */
  package?: string;
}

/** A package whose host runs, as a page gets it: the host functions its page code and others can call. */
export interface RunningHost {
  id: string;
  name: string;
  functions: Manifest['functions'];
}

export type MainToPage =
  /**
   * The packages that are on, in the person's order, which is the order of every chain,
   * and the packages whose hosts can be called.
   */
  | { type: 'packages'; packages: PagePackage[]; hosts: RunningHost[]; onshape: boolean }
  | { type: 'settings'; package: string; values: Record<string, SettingValue> }
  | { type: 'run'; call: number; package: string; command: string; args: JsonObject; outside?: string[]; from?: string }
  /**
   * Calls a package's function for an outside program, or for a package's host code, named as
   * `caller` once the main process checked it may. The page answers `result` or `error`, as for `run`.
   * `outside` on `run`, `call` and `eval` names the paired programs the work is for, by id: what the
   * model is changed with while it runs waits for the person's answer to `ask`.
   */
  | { type: 'call'; call: number; function: string; args: JsonObject; caller?: string; outside?: string[] }
  /** The answer to a page's `hostCall` or `service`. */
  | { type: 'answer'; call: number; value?: unknown; error?: { code: string; message: string } }
  | { type: 'navigated' }
  /** Runs a before-event's chain in this page. The page answers `proceed` when the chain reaches its end, and `chained` when it is done. */
  | { type: 'chain'; chain: number; name: BeforeEvent; event: object; outside?: string[] }
  /** What the end of a chain gave: the command's result or its failure. */
  | { type: 'proceeded'; chain: number; value?: unknown; error?: { code: string; message: string } }
  /** An after-event that happened outside this page. */
  | { type: 'event'; name: EventName; event: object }
  /**
   * The events an outside program reads that only the page sees: it watches for them and answers
   * `watched`. `packages` are those whose own events it sends as `packageEvent`.
   */
  | { type: 'outside'; events: WatchedOutside[]; packages: string[] }
  /**
   * Runs code in a package's world, for an outside program. The page answers `result`, with what the
   * code returned as `{ result }` or what it threw as `{ error }`, or `error` when the code could not finish.
   */
  | { type: 'eval'; call: number; package: string; code: string; outside?: string[] }
  /** The progress notes packages' hosts show, which the page shows at the bottom of the 3D view. */
  | { type: 'hostTasks'; tasks: HostTaskNote[] }
  /** Stops the step of changes running in this page before its next change. */
  | { type: 'stopStep' }
  /** The person stopped a call of this page: its question to them is taken back, and a toolkit's change not yet made is not made. */
  | { type: 'stopCall'; call: number }
  /** The person's answer to the page's `ask`, or cadflow's for them. */
  | { type: 'answered'; ask: number; allowed: boolean; reason?: string }
  /** Where the person left packages' floating panels, sent when the page says hello and when it changes. */
  | { type: 'panelPlaces'; panels: PlacedPanel[] }
  /** The workspaces open in cadflow's other tabs, by id, as the page's `workspacesOpen` asked. */
  | { type: 'workspacesOpen'; call: number; workspaces: string[] };

/** A progress note of a package's host, as a page shows it: its text names the package. */
export interface HostTaskNote {
  id: string;
  text: string;
  /** How much is done, from 0 to 1, when the host's code says. */
  done?: number;
  /** Whether it has a Cancel. */
  cancelable: boolean;
}

// A package's id as a page names it. The main process looks the package up, so only its length is checked here.
const packageField = z.string().max(60);
// The paired programs whose work runs in a page, by id.
const programIds = z.array(z.string().max(100)).max(100);
/** What a package's listener asks of an event: plain values its fields must have, or null for every event. */
export const listenerFilter = z.record(z.string().max(100), z.union([z.string(), z.number(), z.boolean(), z.null()])).nullable();
/** A text cut to `max` characters, for what a page or a host sends. */
export const text = (max: number) => z.string().transform((s) => s.slice(0, max));
export const frames = z.array(frame).max(20);

/** A button a package puts in the shell's top row: its text, a Lucide icon's name, the command it runs and its tooltip. */
export const topRowItem = z.object({
  text: z.string().min(1).max(40),
  icon: z
    .string()
    .regex(/^[a-z0-9-]{1,60}$/)
    .optional(),
  command: z.string().max(200).optional(),
  title: z.string().max(100).optional(),
});
export type TopRowItem = z.infer<typeof topRowItem>;

/**
 * What a package's code asks of cadflow itself, from page code or host code. The main process
 * checks that it is the package's own to ask, such as one of its own settings.
 */
export const packageRequest = z.discriminatedUnion('name', [
  z.strictObject({
    name: z.literal('settings.set'),
    id: z.string().max(200),
    value: z.union([z.boolean(), z.string().max(10_000), z.number(), z.array(z.string().max(settingLimits.listText)).max(settingLimits.listTexts)]),
  }),
  z.strictObject({ name: z.literal('tabs.open'), url: z.string().max(4000) }),
  z.strictObject({ name: z.literal('browser.open'), url: z.string().max(4000) }),
  z.strictObject({ name: z.literal('browser.signIn'), url: z.string().max(4000) }),
  z.strictObject({ name: z.literal('secrets.get'), id: z.string().max(200) }),
  z.strictObject({ name: z.literal('secrets.set'), id: z.string().max(200), value: z.string().max(settingLimits.secret).nullable() }),
  // The main process reads the model and checks the edges itself: package code can send this too.
  z.strictObject({ name: z.literal('proposals.fillet'), ...filletAsked.shape }),
]);
export type PackageRequest = z.infer<typeof packageRequest>;
const pixels = z.number().int().min(0).max(100_000);
/**
 * Where the person left a floating panel: its distance in CSS pixels from the nearest corner of the
 * 3D view, and the size they gave it, if they did.
 */
const panelPlace = z.object({
  corner: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']),
  x: pixels,
  y: pixels,
  width: pixels.optional(),
  height: pixels.optional(),
});
export type PanelPlace = z.infer<typeof panelPlace>;
/** A float panel, known by its id, and where the person left it. */
export const placedPanel = z.object({ panel: z.string().min(1).max(200), place: panelPlace });
export type PlacedPanel = z.infer<typeof placedPanel>;

// One thing a package did in a page, for its log: a handler that ran, a call it made, and what failed.
const traceEntry = z.object({
  package: packageField,
  revision: z.number().int(),
  kind: z.enum(['event', 'command', 'function', 'call', 'sent']),
  name: text(200),
  ms: z.number().nonnegative(),
  error: z.object({ code: text(40).optional(), message: text(2000), frames: frames.optional() }).optional(),
  // The event or arguments a failing handler was given.
  values: z.json().optional(),
});

export const pageMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello') }),
  z.object({ type: z.literal('place'), place: pagePlace }),
  // Every kit's pieces: a page that cannot tell the place reports them all at once.
  // Bounds what a page can send, well past the toolkit's own pieces: page-runtime.test.ts checks the
  // whole report against it.
  z.object({ type: z.literal('checks'), checks: z.array(toolkitCheck).max(1000) }),
  z.object({ type: z.literal('started'), package: packageField, revision: z.number().int(), ms: z.number().nonnegative().optional() }),
  z.object({
    type: z.literal('failed'),
    package: packageField,
    revision: z.number().int(),
    message: text(2000),
    line: z.number().int().positive().optional(),
    frames: frames.optional(),
  }),
  z.object({ type: z.literal('result'), call: z.number().int(), value: z.json().optional() }),
  z.object({ type: z.literal('error'), call: z.number().int(), code: text(40), message: text(2000) }),
  z.object({ type: z.literal('log'), package: packageField, level: z.enum(['info', 'warn', 'error']), message: text(10_000) }),
  // An error a package's page code threw, or a promise of its left failed, that nothing caught.
  z.object({
    type: z.literal('uncaught'),
    package: packageField,
    revision: z.number().int(),
    message: text(2000),
    promise: z.literal(true).optional(),
    frames: frames.optional(),
  }),
  z.object({ type: z.literal('notice'), package: packageField, text: text(300) }),
  z.object({ type: z.literal('copy'), package: packageField, text: z.string().max(1_000_000) }),
  z.object({ type: z.literal('panelPlaced'), package: packageField, panel: z.string().min(1).max(200), place: panelPlace }),
  // The events some package in the page listens for, with their filters, so the main process sends
  // only the events that some handler would run for.
  z.object({
    type: z.literal('listening'),
    listeners: z.array(z.object({ name: z.string().max(100), filter: listenerFilter })).max(500),
  }),
  // An event an outside program reads that only the page sees, which it was asked to watch for.
  z.discriminatedUnion('name', [
    z.object({ type: z.literal('watched'), name: z.literal('model.changed'), event: z.object({ elementId: z.string().max(100) }) }),
    z.object({ type: z.literal('watched'), name: z.literal('selection.changed'), event: z.object({ ids: z.array(z.string().max(200)).max(10_000) }) }),
  ]),
  // A package's own event, for an outside program that reads it, from a package it was told of.
  z.object({ type: z.literal('packageEvent'), package: packageField, name: z.string().max(100), event: z.record(z.string(), z.json()) }),
  // A chain is still running in the page: its handlers are working or waiting on the person.
  z.object({ type: z.literal('chainAlive'), chain: z.number().int() }),
  z.object({ type: z.literal('proceed'), chain: z.number().int(), event: z.record(z.string(), z.json()) }),
  z.object({
    type: z.literal('chained'),
    chain: z.number().int(),
    value: z.json().optional(),
    stoppedBy: packageField.optional(),
    error: z.object({ code: text(40), message: text(2000) }).optional(),
  }),
  z.object({
    type: z.literal('handlerFailed'),
    package: packageField,
    // The code the handler belonged to: a failure of code since replaced is not mapped through the new code's source map.
    revision: z.number().int().optional(),
    name: text(100),
    message: text(2000),
    ms: z.number().nonnegative().optional(),
    frames: frames.optional(),
    event: z.json().optional(),
  }),
  // Entries of the package log, a few at a time.
  z.object({ type: z.literal('trace'), entries: z.array(traceEntry).max(200) }),
  // A package's page code calls a host function. The main process checks the call and answers `answer`.
  // `outside`: the programs whose work runs in the page as it calls, so the call is theirs too.
  z.object({
    type: z.literal('hostCall'),
    call: z.number().int(),
    package: packageField,
    function: z.string().max(200),
    args: z.record(z.string(), z.json()),
    outside: programIds.optional(),
  }),
  // A package's page code runs another package's command, which its manifest's needs list. The main
  // process checks it, runs it in this tab and answers `answer`, with `result` and `stoppedBy`.
  z.object({
    type: z.literal('commandCall'),
    call: z.number().int(),
    package: packageField,
    revision: z.number().int(),
    command: z.string().max(200),
    args: z.record(z.string(), z.json()),
    outside: programIds.optional(),
  }),
  // A package's page code asks cadflow for something. The main process checks it and answers `answer`.
  // `outside` as for `hostCall`.
  z.object({
    type: z.literal('service'),
    call: z.number().int(),
    package: packageField,
    revision: z.number().int(),
    request: packageRequest,
    outside: programIds.optional(),
  }),
  // A package's component threw: its interface is off in this tab, and the rest of it runs on.
  z.object({ type: z.literal('screenFailed'), package: packageField, revision: z.number().int(), message: text(2000), frames: frames.optional() }),
  // What a package shows in the shell's top row for this tab, or null to take it away.
  z.object({ type: z.literal('topRow'), package: packageField, item: topRowItem.nullable() }),
  // A change to the model for outside programs, which waits for the person: what it does, in a few lines.
  // The document's name, when the tab can say it.
  z.object({
    type: z.literal('ask'),
    ask: z.number().int(),
    programs: z.array(z.string().max(100)).min(1).max(20),
    what: z.array(text(300)).min(1).max(20),
    name: text(200).optional(),
  }),
  // The page asks which workspaces cadflow's other tabs have open, so a delete leaves them alone. The main process answers `workspacesOpen`.
  z.object({ type: z.literal('workspacesOpen'), call: z.number().int() }),
  // A change asked about that can no longer happen, as when its step ended: the person is not asked.
  z.object({ type: z.literal('unask'), ask: z.number().int() }),
  // Whether the page waits for Onshape to open the document, holding the calls that need it.
  z.object({ type: z.literal('opening'), waits: z.boolean() }),
  // The panels of a package open in this tab, after each one opens or closes.
  z.object({ type: z.literal('panels'), package: packageField, open: z.array(z.string().max(200)).max(20) }),
  // The person clicked a package's entry in Onshape's toolbar or menu. The main process runs only that package's own command.
  // `outside` as for `hostCall`, since the package's own code can click it.
  z.object({ type: z.literal('runCommand'), package: packageField, command: z.string().max(200), outside: programIds.optional() }),
  // The person pressed Cancel on a progress note of a package's host.
  z.object({ type: z.literal('cancelHostTask'), id: z.string().max(100) }),
  // How far the step of changes running in this page has got, or null once it ends.
  z.object({
    type: z.literal('step'),
    step: z
      .object({
        package: packageField,
        place: z.enum(['partStudio', 'assembly', 'variableStudio']),
        done: z.number().int().nonnegative(),
        of: z.number().int().nonnegative(),
        // The programs a package's step is for, taken as it starts. None is the person's own.
        outside: programIds.optional(),
      })
      .nullable(),
  }),
]);
export type TraceEntry = z.input<typeof traceEntry>;
export type PageMessage = z.infer<typeof pageMessage>;
