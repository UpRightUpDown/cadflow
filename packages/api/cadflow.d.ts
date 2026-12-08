// The types of cadflow's package api: the global `cadflow` that a package's page code and host code
// use. Save this file beside your code, and your editor and TypeScript check every call.
//
// In cadflow's repository, `npm run docs` makes the reference from these doc comments, and
// scripts/api-declarations.ts reads them: keep each item a doc comment and then one line, and give
// every function @places and an @example that runs in the made-up package acme.

/**
 * A place a function or command works in. `onshape` is any Onshape document. `partStudio` and
 * `assembly` are the kind of tab the document shows. `app` is your host code, which runs in your
 * package's host with or without a document open: a command in the app place runs there.
 */
export type Place = 'app' | 'onshape' | 'partStudio' | 'assembly';

/** A setting's value: `true` or `false` for an on/off setting, and text for the rest. */
export type SettingValue = boolean | string;

/** A value that travels as JSON, as a command's arguments and answer do. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/**
 * Who asked for a command: a key, cadflow's shell (the palette, or one of its buttons), or an
 * outside program.
 */
export type CommandSource = 'key' | 'shell' | 'outside';

/** A feature's state in the feature list. `info`, `warning` and `error` match Onshape's marks. */
export type FeatureState = 'ok' | 'info' | 'warning' | 'error' | 'suppressed';

/** A standard view of the model. `top`, `front` and `right` look along the model's Z, Y and X axes. */
export type StandardView = 'isometric' | 'dimetric' | 'trimetric' | 'top' | 'front' | 'right';

/**
 * The error every `cadflow` function throws. `code` says what went wrong, as listed with each
 * function, and `message` says it in words a person can read.
 */
export interface CadflowError extends Error {
  /** Such as `wrong-place` or `not-available`. */
  code: string;
}

/** A file or folder inside a folder, as `files.list` answers it. */
export interface FileEntry {
  /** Its name, such as `parts.csv`. */
  name: string;
  /** Whether it is a folder. */
  folder: boolean;
}

/** What a request answered, as `net.fetch` gives it. */
export interface FetchAnswer {
  /** The status, such as 200. */
  status: number;
  /** Whether the status is from 200 to 299. */
  ok: boolean;
  /** The headers, by lowercase name. */
  headers: { [name: string]: string };
  /** The body, read as UTF-8 text. */
  text: string;
}

/** What a request sends, beside its address. */
export interface FetchOptions {
  /** Such as `POST`. Without it, `GET`. */
  method?: string;
  /** The headers to send, by name. */
  headers?: { [name: string]: string };
  /** The body, as text. Send JSON with `JSON.stringify`. */
  body?: string;
}

/** What a program did, as `programs.run` answers it. */
export interface ProgramAnswer {
  /** Its exit code, or null when it was stopped. */
  code: number | null;
  /** What it wrote to its output, read as UTF-8 text. */
  stdout: string;
  /** What it wrote to its error output. */
  stderr: string;
}

/** The document open in the tab, and the tab of it on screen. */
export interface DocumentInfo {
  /** The document's id, as in its address after `/documents/`. */
  documentId: string;
  /** The workspace's id, as in the address after `/w/`. */
  workspaceId: string;
  /** The id of the tab of the document on screen, as in the address after `/e/`. */
  elementId: string;
  /** The name of that tab, such as `Part Studio 1`. */
  elementName: string;
  /** The kind of tab on screen. */
  place: Place;
  /** Whether the person can change this document. */
  canEdit: boolean;
}

/** One feature in a Part Studio's feature list. */
export interface Feature {
  /** The feature's id, which stays the same when it is renamed. */
  id: string;
  /** The name shown in the feature list, such as `Extrude 1`. */
  name: string;
  /** The kind of feature, such as `extrude` or `newSketch`. */
  type: string;
  /** Whether it built, built with a warning, failed or is suppressed. */
  state: FeatureState;
}

/**
 * Geometry a change points at: one of the default planes, an item by Onshape's id for it (the ids
 * `selection.changed` gives, such as `JHK` for a face), or every region of a sketch, by its feature
 * id or by the `ref` an earlier change in the same step gave it.
 */
export type Geometry = { plane: 'top' | 'front' | 'right' } | { id: string } | { sketchRegions: string };

/**
 * A feature parameter's value. `true` or `false` for a check box. Text for a choice, such as
 * `'THROUGH_ALL'`, for a name, or for a number as an expression with its unit, such as `'25 mm'`,
 * `'30 deg'` or `'#depth * 2'`. A list of geometry for a parameter that takes a selection.
 */
export type ParameterValue = boolean | string | Geometry[];

/** A feature's parameters, by the ids Onshape's FeatureScript gives them, such as `depth` for an extrude. */
export type Parameters = { [id: string]: ParameterValue };

/**
 * A feature to add at the end of the feature list, before the rollback bar. `type` is Onshape's
 * name for the kind of feature, such as `extrude`, `revolve`, `fillet` or `cPlane`. Parameters left
 * out keep the defaults Onshape's own dialog starts with. Give a `ref` to point at the feature from
 * a later change in the same step.
 */
export interface NewFeature {
  /** Onshape's name for the kind of feature, such as `extrude`. */
  type: string;
  /** The name in the feature list. Left out, Onshape numbers it, such as `Extrude 2`. */
  name?: string;
  /** A name later changes in the same step use for this feature, and the answer's `refs` key. */
  ref?: string;
  /** The parameters to set. */
  parameters?: Parameters;
}

/**
 * A line, circle or rectangle in a sketch. Positions are millimetres in the sketch's own plane. Each
 * entity has an `id` that constraints use, and its points are named after it: `<id>.start` and
 * `<id>.end` for a line, `<id>.center` for a circle. A rectangle is four lines, `<id>.bottom`,
 * `<id>.right`, `<id>.top` and `<id>.left`, joined at the corners, two level and two upright.
 */
export type SketchEntity = { line: string; from: [number, number]; to: [number, number]; construction?: boolean } | { circle: string; center: [number, number]; radius: number; construction?: boolean } | { rectangle: string; from: [number, number]; to: [number, number] };

/**
 * A constraint or dimension in a sketch, naming the entities or points it holds. A dimension's
 * `value` is an expression with its unit, such as `'40 mm'`. `distance` measures between two points
 * or entities, at the shortest, or only across (`horizontal`) or up (`vertical`).
 */
export type SketchConstraint = { coincident: [string, string] } | { parallel: [string, string] } | { perpendicular: [string, string] } | { equal: [string, string] } | { concentric: [string, string] } | { tangent: [string, string] } | { horizontal: string } | { vertical: string } | { fix: string } | { length: string; value: string } | { radius: string; value: string } | { diameter: string; value: string } | { distance: [string, string]; value: string; direction?: 'minimum' | 'horizontal' | 'vertical' };

/**
 * A sketch to add at the end of the feature list. It goes `on` a default plane or a planar face.
 * On a face, the sketch's origin is where the model's origin falls on the face's plane, and its
 * axes are Onshape's choice for that plane.
 */
export interface NewSketch {
  /** The plane or planar face it is drawn on. */
  on: Geometry;
  /** The name in the feature list. Left out, Onshape numbers it, such as `Sketch 2`. */
  name?: string;
  /** A name later changes in the same step use for this sketch, and the answer's `refs` key. */
  ref?: string;
  /** Its lines, circles and rectangles. */
  entities: SketchEntity[];
  /** Its constraints and dimensions. */
  constraints?: SketchConstraint[];
}

/**
 * One change to the Part Studio. A feature is named by its id, as `partStudio.features` gives it, or
 * by the `ref` an earlier change in the same step gave it. `move` puts a feature after another, or
 * first with `after: null`.
 */
export type Change = { add: NewFeature } | { sketch: NewSketch } | { edit: string; parameters: Parameters } | { rename: string; name: string } | { move: string; after: string | null } | { suppress: string } | { unsuppress: string } | { delete: string };

/** What `partStudio.change` and `assembly.change` answer: what the step added. */
export interface ChangeResult {
  /** The ids of the features and sketches, or the instances, mates and mate connectors, the step added, in order. */
  added: string[];
  /** The id of each thing the step gave a `ref`, by its ref. */
  refs: { [ref: string]: string };
}

/** A point in an Assembly, in millimetres from its origin: `[x, y, z]`. */
export type Point = [number, number, number];

/** The kinds of mate `assembly.change` makes. */
export type MateType = 'fastened' | 'revolute' | 'slider' | 'cylindrical' | 'planar' | 'parallel';

/**
 * Where a mate attaches: an instance's own origin, by the instance's id or ref, or a mate connector
 * in the Assembly, by its id or ref.
 */
export type Connector = { origin: string } | { connector: string };

/**
 * One change to the Assembly. An instance, mate or mate connector is named by its id, as
 * `assembly.tree` gives it, or by the `ref` an earlier change in the same step gave it.
 *
 * - `insert` puts a part from a Part Studio of this document, by the part's name or id, or a whole
 *   Assembly of this document, by the tab's name or id, `at` a point (the origin if left out) or
 *   `onto` a connector, which fastens the new instance's origin to it.
 * - `mate` joins two connectors with a mate of a kind, and Onshape moves instances to solve it: a
 *   fastened mate between two origins brings them together, whatever their `at`. To keep a gap,
 *   mate onto a connector placed there, or give the mate an offset with `edit`.
 * - `connector` makes a mate connector at an instance's origin, moved by `offset`. `on` takes the
 *   instance's id or ref.
 * - `edit` sets a mate's or mate connector's parameters, by Onshape's ids for them, such as
 *   `mateType: 'REVOLUTE'` or `mateOffsetDistanceZ: '10 mm'`. A number here is a number with its
 *   unit (mm, cm, m, in, ft, deg or rad), not an expression with variables.
 * - `rename` renames a mate or mate connector.
 * - `move` takes an instance to a point, keeping how it is turned. Mates and fixing can hold it.
 * - `fix`, `unfix`, `hide` and `show` act on an instance; `delete` takes out any of the three.
 *   Delete a mate and the connectors on an instance before the instance.
 */
export type AssemblyChange =
  | { insert: { from: string; part?: string; at?: Point; onto?: Connector; ref?: string } }
  | { mate: { type: MateType; between: [Connector, Connector]; name?: string; ref?: string } }
  | { connector: { on: string; offset?: Point; name?: string; ref?: string } }
  | { edit: string; parameters: Parameters }
  | { rename: string; name: string }
  | { move: string; to: Point }
  | { fix: string }
  | { unfix: string }
  | { hide: string }
  | { show: string }
  | { delete: string };

/** An instance at the top of the Assembly on screen. */
export interface Instance {
  /** Its id, which stays the same when it moves. */
  id: string;
  /** The name shown in the instance list, such as `Part 1 <1>`. */
  name: string;
  /** Where it comes from: the document and tab, and the part's id, empty for an Assembly. */
  source: { documentId: string; elementId: string; partId: string };
  /** Where its origin is, in millimetres. */
  position: Point;
  /** Whether it is fixed where it is. */
  fixed: boolean;
  /** Whether it is hidden in the 3D view. */
  hidden: boolean;
  /** Whether it is suppressed. */
  suppressed: boolean;
}

/** A mate in the Assembly on screen. */
export interface Mate {
  /** Its feature id, which stays the same when it is renamed. */
  id: string;
  /** The name shown in the mate list, such as `Fastened 1`. */
  name: string;
  /** Its kind, such as `fastened` or `pinSlot`. */
  type: string;
  /** Whether it solved, with a warning, failed or is suppressed. */
  state: FeatureState;
  /** Onshape's message about it, if it has one. */
  message?: string;
  /** The ids of the instances each of its two connectors sits on, or null where Onshape does not say. */
  instances: (string | null)[];
}

/** A mate connector at the top of the Assembly on screen. */
export interface MateConnector {
  /** Its feature id, which stays the same when it is renamed. */
  id: string;
  /** The name shown in the mate list, such as `Mate connector 1`. */
  name: string;
  /** The id of the instance it sits on, or null where Onshape does not say. */
  instance: string | null;
  /** Whether it built, built with a warning, failed or is suppressed. */
  state: FeatureState;
  /** Onshape's message about it, if it has one. */
  message?: string;
}

/** What `assembly.tree` answers: what is at the top of the Assembly. */
export interface AssemblyTree {
  /** The instances, in the order of the instance list. */
  instances: Instance[];
  /** The mates, in the order of the mate list. */
  mates: Mate[];
  /** The mate connectors made in the Assembly itself. */
  connectors: MateConnector[];
}

/**
 * A step about to be sent to Onshape, as `model.changing` carries it: the changes, as the package
 * wrote them, for the place they go to. A handler can pass on changed ones.
 */
export type ModelChangingEvent = { place: 'partStudio'; changes: Change[]; package: string } | { place: 'assembly'; changes: AssemblyChange[]; package: string };

/**
 * Commands. A command is declared in the manifest, which gives its id, title, places and keys.
 * The page code hands cadflow the code that runs it.
 */
export interface Commands {
  /**
   * Gives cadflow the code to run for one of your package's commands. cadflow runs it in the tab
   * on screen when the person presses the command's key or picks it in the palette, or when an
   * outside program runs it. The code gets the command's arguments: those an outside program gave,
   * as changed by any package on the way, or an empty object. What the code returns, as JSON, is
   * the command's answer to outside control. If it throws, the command fails with the error's
   * message. Handing over the same id again replaces the code. A command that is not in the
   * manifest never runs.
   * @places onshape, app
   * @throws not-yours The id does not start with your package's id.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.commands.handle('acme.count', async () => {
   *   const features = await cadflow.partStudio.features();
   *   cadflow.notify(`This Part Studio has ${features.length} features.`);
   *   return { features: features.length };
   * });
   *
   * cadflow.commands.handle('acme.turn', async (args) => {
   *   const view = typeof args.view === 'string' ? args.view : cadflow.settings.get('acme.view');
   *   await cadflow.view.turnTo(view === 'top' ? 'top' : 'isometric');
   *   return { view };
   * });
   */
  handle(id: string, run: (args: { [key: string]: Json }) => unknown): void;
}

/** Your package's settings, which the manifest declares and the person changes. */
export interface Settings {
  /**
   * Answers a setting's value now: the person's value, or the manifest's default. A package sees
   * only its own settings.
   * @places onshape, app
   * @throws setting-not-found Your manifest declares no setting with that id.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const view = cadflow.settings.get('acme.view');
   * cadflow.log(`The view to turn to is ${view}.`);
   */
  get(id: string): SettingValue;
}

/** A command about to run, as `command.running` carries it. */
export interface CommandEvent {
  /** The command's id, such as `acme.count` or `tabs.new`. */
  command: string;
  /** The arguments it runs with. A handler can pass on changed ones. cadflow's own commands take none. */
  args: { [key: string]: Json };
  /** Who asked for it. */
  source: CommandSource;
}

/** A command that finished, as `command.finished` carries it. */
export interface CommandFinishedEvent {
  /** The command's id. */
  command: string;
  /** The arguments it was asked to run with, before any handler changed them. */
  args: { [key: string]: Json };
  /** Who asked for it. */
  source: CommandSource;
  /** What it answered, if it answered anything. */
  result?: Json;
  /** Why it failed, if it failed. */
  error?: { code: string; message: string };
  /** The package that stopped it before it ran, if one did. Then `result` is that package's answer. */
  stoppedBy?: string;
}

/**
 * The events, by name, with what each carries: cadflow's, and those of the packages whose types you
 * saved beside your code, which `packages.docs` makes. `command.running` and `tab.closing` happen
 * just before something, and their handlers run as a chain that can change or stop it. The rest
 * happened already, and each handler is told.
 */
export interface EventMap extends PackageEvents {
  /** Before: a command is about to run, asked for by a key, the shell or an outside program. Runs in the tab on screen. */
  'command.running': CommandEvent;
  /** After: a command finished, with its result or its error. Told in the tab on screen. */
  'command.finished': CommandFinishedEvent;
  /** Before: the tab is about to close, because the person or a program asked. Stop it to keep the tab open. `tab` is its id in `tabs.list`. */
  'tab.closing': { tab: number };
  /** After: the person moved to another kind of tab of the document, such as from a Part Studio to an Assembly. `none` is before Onshape has the document open. */
  'place.changed': { place: Place | 'none'; previous: Place | 'none' };
  /** After: a tab finished opening a document. Told in every tab; `inThisTab` says whether it was this one. */
  'document.opened': { documentId: string; inThisTab: boolean };
  /** After: another tab left a document, by going elsewhere or closing. */
  'document.closed': { documentId: string; inThisTab: boolean };
  /** After: the person changed one of your package's settings, on the **Settings** screen or in `settings.json`. */
  'setting.changed': { id: string; value: SettingValue };
  /** After: a package was turned on or off. A tab where a turned-off package's code ran loads again first, and its packages hear this once they have started. */
  'package.changed': { package: string; on: boolean };
  /** After: no input anywhere on the computer for five minutes. */
  'person.idle': Record<string, never>;
  /** After: input came again after the person was idle. */
  'person.active': Record<string, never>;
  /** After: what is selected in the Part Studio or Assembly on screen changed. `ids` are Onshape's ids of what is selected. */
  'selection.changed': { ids: string[] };
  /** After: what is under the pointer in the 3D view changed, at most once a frame. `over` is Onshape's id of it, or null. */
  'pointer.moved': { over: string | null };
  /** Before: a package is about to change the Part Studio or Assembly on screen, with `partStudio.change` or `assembly.change`; `place` says which. Pass on changed `changes`, or stop the step, which then fails with `cancelled`. */
  'model.changing': ModelChangingEvent;
  /** After: the model changed, by an edit or an undo, by anyone. */
  'model.changed': { elementId: string };
}

/** The name of one of cadflow's events. */
export type EventName = keyof EventMap;

/** The events whose handlers run as a chain, just before something happens. */
export type BeforeEventName = 'command.running' | 'tab.closing' | 'model.changing' | keyof PackageBeforeEvents;

/** What a before-event's chain ended with, as `cadflow.events.emit` answers it. */
export interface Emitted {
  /** What the chain answered: what your `final` answered, or what a handler answered in its place. */
  value?: Json;
  /** The package that stopped the event, if one did. Then your `final` did not run. */
  stoppedBy?: string;
}

/** Arguments, or an event's fields, as JSON. */
export type JsonObject = { [key: string]: Json };

/**
 * Passes a before-event on to the rest of its chain, and in the end to what it is about, such as
 * running the command. Give it a changed event to pass that on instead. It answers what the rest
 * answered, or throws its error.
 */
export type Next<E> = (event?: E) => Promise<Json | undefined>;

/**
 * Plain values an event must have for a handler to run, such as `{ command: 'acme.count' }`. A
 * field left out matches anything.
 */
export type Filter<N extends EventName> = { [K in keyof EventMap[N]]?: EventMap[N][K] extends string | number | boolean | null ? EventMap[N][K] : never };

/**
 * What runs for an event. A before-event's handler also gets `next`: call it to let the event go
 * ahead, and return what it answers, or something else in its place. Not calling it stops the
 * event.
 */
export type Handler<N extends EventName> = N extends BeforeEventName ? (event: EventMap[N], next: Next<EventMap[N]>) => unknown : (event: EventMap[N]) => unknown;

/** Hear what happens, and change or stop what is about to. */
export interface Events {
  /**
   * Calls `handler` each time the event happens, while your package is on, and answers a function
   * that stops it. Give a `filter` before the handler to run it only for the events that match.
   * Your page code runs in every Onshape document tab, so each tab's code hears what happens in
   * that tab, and every tab hears what happens to cadflow, such as a setting changing.
   *
   * Handlers of a before-event run one after another, in the order of the packages on the
   * **Packages** screen and then the order your code added them. A handler can act and then call
   * `next`, call it and act on what it answers, pass on a changed event, or not call it, which
   * stops the event. A handler that throws, or takes more than five seconds of its own time, is
   * skipped as if it had passed the event on unchanged, and the person sees one message naming
   * your package. Waiting on `next` does not count toward the five seconds.
   * @places onshape
   * @throws unknown-event cadflow has no event with that name.
   * @throws invalid-args The filter is not an object of plain values, or the handler is not a function.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.events.on('place.changed', (event) => {
   *   cadflow.log(`Moved from ${event.previous} to ${event.place}.`);
   * });
   *
   * cadflow.events.on('command.running', { command: 'acme.turn' }, async (event, next) => {
   *   cadflow.log(`${event.command} is about to run, asked for by ${event.source}.`);
   *   const answer = await next({ ...event, args: { ...event.args, view: 'top' } });
   *   cadflow.log(`It answered ${JSON.stringify(answer)}.`);
   *   return answer;
   * });
   *
   * const stop = cadflow.events.on('setting.changed', (event) => {
   *   cadflow.log(`${event.id} is now ${event.value}.`);
   * });
   * stop();
   */
  on<N extends EventName>(name: N, ...filterAndHandler: [handler: Handler<N>] | [filter: Filter<N>, handler: Handler<N>]): () => void;
  /**
   * Sends one of your package's own events, which its manifest declares, to the packages that listen
   * for it in this tab, with the same filters and the same chain as cadflow's events. `data` must fit
   * the event's manifest. For an after-event, every handler is told, and it answers `{}`. For a
   * before-event, give `final`, the code that does what the event is about: the chain runs first,
   * and `final` runs with the event as the last handler passed it on, unless a handler stopped it.
   * It answers what the chain answered, and which package stopped it, if one did.
   * @places onshape
   * @throws not-yours The event is one of cadflow's, which only cadflow sends.
   * @throws unknown-event Your manifest declares no event with that name.
   * @throws invalid-args `data` does not fit the event's manifest, or a before-event has no `final`.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.commands.handle('acme.turn', async (args) => {
   *   const view = args.view === 'top' ? 'top' : 'isometric';
   *   await cadflow.view.turnTo(view);
   *   await cadflow.events.emit('acme.turned', { view });
   *   return { view };
   * });
   */
  emit<N extends string>(name: N, data: N extends keyof EventMap ? EventMap[N] : JsonObject, final?: (event: N extends keyof EventMap ? EventMap[N] : JsonObject) => unknown): Promise<Emitted>;
}

/**
 * The functions you can call with `cadflow.functions.call`, by id, with the arguments each takes and
 * what it answers: cadflow's toolkit, under the name `cadflow`, and the functions of the packages
 * whose types you saved beside your code, which `packages.docs` makes.
 */
export interface FunctionMap extends PackageFunctions {
  /** The same as `cadflow.document.info()`. */
  'cadflow.document.info': { args: Record<string, never>; result: DocumentInfo };
  /** The same as `cadflow.partStudio.features()`. */
  'cadflow.partStudio.features': { args: Record<string, never>; result: Feature[] };
  /** The same as `cadflow.partStudio.change(changes)`. */
  'cadflow.partStudio.change': { args: { changes: Change[] }; result: ChangeResult };
  /** The same as `cadflow.assembly.tree()`. */
  'cadflow.assembly.tree': { args: Record<string, never>; result: AssemblyTree };
  /** The same as `cadflow.assembly.change(changes)`. */
  'cadflow.assembly.change': { args: { changes: AssemblyChange[] }; result: ChangeResult };
  /** The same as `cadflow.view.turnTo(view)`. */
  'cadflow.view.turnTo': { args: { view: StandardView }; result: { view: StandardView } };
  /** The same as `cadflow.view.fit()`. */
  'cadflow.view.fit': { args: Record<string, never>; result: Record<string, never> };
  /** The same as `cadflow.onshape.commands()`. */
  'cadflow.onshape.commands': { args: Record<string, never>; result: OnshapeCommand[] };
  /** The same as `cadflow.onshape.run(id, values)`. */
  'cadflow.onshape.run': { args: { id: string; values?: { [id: string]: string | boolean } }; result: { dialog: boolean } };
  /** The same as `cadflow.onshape.commit(id, values)`. */
  'cadflow.onshape.commit': { args: { id: string; values?: Parameters }; result: ChangeResult };
  /** The same as `cadflow.onshape.closeDialog()`. */
  'cadflow.onshape.closeDialog': { args: Record<string, never>; result: { closed: boolean } };
}

/**
 * The arguments a call to `F` takes: those in `FunctionMap`, or any JSON object for a function it
 * does not list. An id that may be one of several takes none until your code narrows it to one.
 */
export type ArgsOf<F extends string> = string extends F ? JsonObject : (F extends unknown ? (id: F) => void : never) extends (id: infer One) => void ? ([One] extends [never] ? never : F extends keyof FunctionMap ? FunctionMap[F]['args'] : JsonObject) : never;

/** Who called one of your functions: a package's id, or `outside` for an outside program. */
export interface CallInfo {
  /** The calling package's id, such as `initech.report`, or `outside`. */
  caller: string;
}

/**
 * Functions packages offer each other. One package calls another's function the same way it calls
 * cadflow's toolkit, and every call goes through cadflow, which checks who calls and what crosses.
 */
export interface Functions {
  /**
   * Gives cadflow the code for one of the functions your manifest declares. The code gets the
   * arguments, already checked against the manifest, and who called. What it returns, as JSON, is
   * the answer, and must fit the manifest. To fail on purpose, throw an error whose `code` is one of
   * the function's errors in the manifest: the caller gets that code. Any other error reaches the
   * caller as `failed`. Handing over the same id again replaces the code.
   * @places onshape, app
   * @throws not-yours The id does not start with your package's id.
   * @throws function-not-found Your manifest declares no function with that id.
   * @throws invalid-args `run` is not a function.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.functions.handle('acme.features', async (args, info) => {
   *   const features = await cadflow.partStudio.features();
   *   const counted = args.failing ? features.filter((feature) => feature.state === 'error') : features;
   *   cadflow.log(`${info.caller} asked how many features there are.`);
   *   return { features: counted.length };
   * });
   */
  handle(id: string, run: (args: JsonObject, info: CallInfo) => unknown): void;
  /**
   * Calls a function by id, and answers what it answered. A function of `cadflow` is the toolkit's,
   * such as `cadflow.view.fit`. Any other belongs to a package, which your manifest must list in
   * `needs`. cadflow checks the arguments against that package's manifest before its code runs.
   * The function runs in this tab, in that package's code.
   * @places onshape, app
   * @throws package-off The package is off, missing or broken, or has not started in this tab.
   * @throws not-needed Your manifest does not list the package in `needs`.
   * @throws function-not-found The package, or cadflow, offers no function with that id.
   * @throws invalid-args The arguments do not fit the function's manifest. The message names the field.
   * @throws no-handler The package runs, but its code has not handed cadflow the function.
   * @throws failed The function failed, or answered something its manifest does not allow.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { features } = await cadflow.functions.call('acme.features', { failing: true });
   * cadflow.log(`${features} features failed.`);
   *
   * const info = await cadflow.functions.call('cadflow.document.info');
   * cadflow.notify(`${info.elementName} is open.`);
   */
  call<F extends string>(id: F, ...args: {} extends ArgsOf<F> ? [args?: ArgsOf<F>] : [args: ArgsOf<F>]): Promise<F extends keyof FunctionMap ? FunctionMap[F]['result'] : Json>;
}

/**
 * Files, in host code. Your host code reaches only its own data folder, when your
 * manifest's `asks` has `data`, and the folders the person chose in your folder settings, with
 * changes only where the setting has `write`. A full path reaches those folders; any other path is
 * read inside the data folder. A link that leads out of them is refused as if it were outside.
 */
export interface Files {
  /**
   * Answers the full path of your data folder, `data/<your id>` in the user folder, or null when
   * your manifest does not ask for `data`. The folder stays when your package updates.
   * @places app
   * @throws not-available Page code called it: files exist only in host code.
   * @example
   * cadflow.log(`Acme keeps its files in ${cadflow.files.dataFolder()}.`);
   */
  dataFolder(): string | null;
  /**
   * Reads a text file and answers its text.
   * @places app
   * @throws not-allowed The file is outside your data folder and the folders the person chose.
   * @throws not-found There is no such file.
   * @throws too-large The file is larger than 50 MB.
   * @throws not-available Page code called it: files exist only in host code.
   * @example
   * const folder = cadflow.settings.get('acme.folder');
   * if (folder) {
   *   const text = await cadflow.files.read(`${folder}/parts.csv`);
   *   cadflow.log(`parts.csv has ${text.split('\n').length} lines.`);
   * }
   */
  read(path: string): Promise<string>;
  /**
   * Writes a text file, replacing one that is there and making the folders it needs.
   * @places app
   * @throws not-allowed The file is outside your data folder and the folders the person chose, or in a folder you may only read.
   * @throws not-available Page code called it: files exist only in host code.
   * @example
   * await cadflow.files.write('counts/today.json', JSON.stringify({ parts: 12 }));
   */
  write(path: string, text: string): Promise<void>;
  /**
   * Lists the files and folders in a folder: your data folder, without a path.
   * @places app
   * @throws not-allowed The folder is outside your data folder and the folders the person chose.
   * @throws not-found There is no such folder.
   * @throws not-available Page code called it: files exist only in host code.
   * @example
   * const entries = await cadflow.files.list();
   * cadflow.log(`The data folder holds ${entries.filter((entry) => !entry.folder).length} files.`);
   */
  list(path?: string): Promise<FileEntry[]>;
  /**
   * Removes a file, or a folder and everything in it. The folders you were given cannot themselves
   * be removed.
   * @places app
   * @throws not-allowed The file is outside your data folder and the folders the person chose, or in a folder you may only read.
   * @throws not-found There is no such file.
   * @throws not-available Page code called it: files exist only in host code.
   * @example
   * await cadflow.files.write('old.txt', 'Made to be removed.');
   * await cadflow.files.remove('old.txt');
   */
  remove(path: string): Promise<void>;
}

/** The network, in host code. Your host code reaches only the hosts your manifest's `asks` names in `network`. */
export interface Network {
  /**
   * Sends a request over http or https to a host your manifest names, and answers what came back.
   * A redirect is followed only to a host your manifest names. It carries no cookies: the person's
   * Onshape session never leaves their tabs.
   * @places app
   * @throws not-allowed Your manifest does not name the address's host, or the address is not http or https.
   * @throws invalid-args The address cannot be read.
   * @throws too-large The answer is larger than 50 MB.
   * @throws failed The request could not be sent, or got no answer within a minute.
   * @throws not-available Page code called it: the network exists only in host code.
   * @example
   * const answer = await cadflow.net.fetch('https://example.com/');
   * cadflow.log(`example.com answered ${answer.status} with ${answer.text.length} characters.`);
   */
  fetch(url: string, options?: FetchOptions): Promise<FetchAnswer>;
}

/** Programs, in host code. Your host code runs only the programs your manifest's `asks` names in `programs`. */
export interface Programs {
  /**
   * Runs a program on the person's computer by its name, as their command line finds it, with the
   * arguments as given and no shell, and answers once it ends. It runs in your data folder, or the
   * person's home folder. A program that runs for ten minutes is stopped.
   * @places app
   * @throws not-allowed Your manifest does not name the program.
   * @throws not-found The program is not installed, or not in a folder the PATH names.
   * @throws invalid-args The arguments are not a list of texts.
   * @throws failed The program could not start.
   * @throws not-available Page code called it: programs exist only in host code.
   * @example
   * const git = await cadflow.programs.run('git', ['--version']);
   * cadflow.log(git.code === 0 ? git.stdout.trim() : `git failed: ${git.stderr}`);
   */
  run(name: string, args?: string[], options?: { input?: string }): Promise<ProgramAnswer>;
}

/** The document open in the tab. Part of the toolkit. */
export interface DocumentTools {
  /**
   * Answers which document, workspace and tab are open, and whether the person can change the
   * document.
   * @places onshape
   * @throws not-available Onshape has not opened the document yet, or its page has changed and cadflow cannot read it.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const info = await cadflow.document.info();
   * cadflow.notify(`${info.elementName} is open${info.canEdit ? '' : ', read only'}.`);
   */
  info(): Promise<DocumentInfo>;
}

/** The Part Studio on screen. Part of the toolkit. Reading never changes the model. */
export interface PartStudioTools {
  /**
   * Answers the features of the Part Studio on screen, in the order of its feature list. The
   * default planes and the origin are left out.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-available Onshape's page has changed and cadflow cannot find the feature list.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const features = await cadflow.partStudio.features();
   * const failing = features.filter((feature) => feature.state === 'error');
   * cadflow.log(`${failing.length} of ${features.length} features failed.`);
   */
  features(): Promise<Feature[]>;
  /**
   * Changes the Part Studio on screen with one step: the changes, in order. One Ctrl+Z takes the
   * whole step back and one Ctrl+Y puts it back, while nothing else was changed since. Each change
   * goes through Onshape's page, as its own dialogs send it, so others in the document see it and
   * it is in the document's history. Before anything is sent, the step goes through the
   * `model.changing` chain, and every change is checked against Onshape's own description of the
   * feature, so a misspelt parameter fails with nothing sent.
   *
   * If Onshape refuses a change, or the step leaves a feature failing that did not fail before,
   * cadflow takes back what the step made, and the call fails with Onshape's own message. It takes
   * back only the step's own entries in Onshape's undo list: if you edited the model meanwhile, it
   * takes back nothing and says so. A change the model already shows, such as a rename to the same
   * name, sends nothing. The step goes to the Part Studio on screen when you call, and to no other.
   * @places partStudio
   * @throws invalid-args A change is not in a shape this function takes, a feature type or parameter does not exist, a value does not fit its parameter, or a name points at no feature. The message names it.
   * @throws cancelled A package's `model.changing` handler stopped the step. The message names it.
   * @throws busy A feature or sketch is open for editing in Onshape. Close it and try again.
   * @throws cannot-edit The person can only view this document.
   * @throws rejected Onshape refused a change, or the step left a feature failing. Nothing of the step is left. The message is Onshape's own.
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-available Onshape's page has changed and cadflow cannot find what changing needs. Reading still works.
   * @throws failed Onshape did not answer in time, the Part Studio on screen changed, or cadflow could not take back a failed step without undoing something else. The message says what to undo.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { refs } = await cadflow.partStudio.change([
   *   { sketch: { on: { plane: 'top' }, ref: 'sketch', entities: [{ rectangle: 'r', from: [0, 0], to: [40, 20] }], constraints: [{ length: 'r.bottom', value: '40 mm' }, { length: 'r.left', value: '20 mm' }] } },
   *   { add: { type: 'extrude', ref: 'block', name: 'Block', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '25 mm' } } },
   * ]);
   * await cadflow.partStudio.change([{ edit: refs.block, parameters: { depth: '50 mm' } }, { rename: refs.block, name: 'Tall block' }]);
   * cadflow.log(`Added ${refs.sketch} and ${refs.block}.`);
   * await cadflow.partStudio.change([{ delete: refs.block }, { delete: refs.sketch }]);
   */
  change(changes: Change[]): Promise<ChangeResult>;
}

/** The Assembly on screen. Part of the toolkit. Reading never changes the model. */
export interface AssemblyTools {
  /**
   * Answers what is at the top of the Assembly on screen: its instances, with where each comes
   * from, where it is and whether it is fixed or hidden; its mates, with the instances each joins;
   * and its mate connectors.
   * @places assembly
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot read the Assembly.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const tree = await cadflow.assembly.tree();
   * const failing = tree.mates.filter((mate) => mate.state === 'error');
   * cadflow.log(`${tree.instances.length} instances, ${failing.length} failing mates.`);
   */
  tree(): Promise<AssemblyTree>;
  /**
   * Changes the Assembly on screen with one step: the changes, in order. It works as
   * `partStudio.change` does: one Ctrl+Z takes the whole step back and one Ctrl+Y puts it back,
   * each change goes through Onshape's page as its own tools send it, the step goes through the
   * `model.changing` chain first, and a step Onshape refuses, or one that leaves a mate failing that
   * did not fail before, is taken back whole. Parts and Assemblies come from this document.
   * @places assembly
   * @throws invalid-args A change is not in a shape this function takes, a tab, part, instance, mate or connector is not there, or a parameter does not exist or a value does not fit it. The message names it.
   * @throws cancelled A package's `model.changing` handler stopped the step. The message names it.
   * @throws busy A mate or other feature is open for editing in Onshape. Close it and try again.
   * @throws cannot-edit The person can only view this document.
   * @throws rejected Onshape refused a change, such as a move that mates hold, or the step left a mate failing. Nothing of the step is left. The message is Onshape's own.
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find what changing needs. Reading still works.
   * @throws failed Onshape did not answer in time, the Assembly on screen changed, or cadflow could not take back a failed step without undoing something else. The message says what to undo.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { refs } = await cadflow.assembly.change([
   *   { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'base' } },
   *   { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'lid', at: [0, 0, 60] } },
   *   { mate: { type: 'fastened', between: [{ origin: 'lid' }, { origin: 'base' }], ref: 'joint' } },
   * ]);
   * await cadflow.assembly.change([{ edit: refs.joint, parameters: { mateOffsetEnabled: true, mateOffsetDistanceZ: '25 mm' } }]);
   * cadflow.log(`Fastened ${refs.lid} to ${refs.base}.`);
   * await cadflow.assembly.change([{ delete: refs.joint }, { delete: refs.lid }, { delete: refs.base }]);
   */
  change(changes: AssemblyChange[]): Promise<ChangeResult>;
}

/** The 3D view. Part of the toolkit. Turning the view never changes the model. */
export interface ViewTools {
  /**
   * Turns the view to a standard view, as Onshape's view cube does, and answers once Onshape
   * shows it.
   * @places partStudio, assembly
   * @throws invalid-args `view` is not one of the standard views.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view.
   * @throws failed Onshape did not show the view in time, as while it still loads the model.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const shown = await cadflow.view.turnTo('top');
   * cadflow.log(`Turned to ${shown.view}.`);
   */
  turnTo(view: StandardView): Promise<{ view: StandardView }>;
  /**
   * Zooms the view so the whole model fits, as Onshape's own zoom to fit does.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * await cadflow.view.fit();
   */
  fit(): Promise<Record<string, never>>;
}

/** One of Onshape's own commands, as Onshape's tool search offers it in the tab on screen. */
export interface OnshapeCommand {
  /**
   * The command's id, which stays the same across reloads: Onshape's name for it, such as `extrude`
   * or `fillet`, then its details when it has some, such as `mate:FASTENED` for one of an
   * Assembly's mates, or a custom feature's Feature Studio.
   */
  id: string;
  /** The name Onshape shows for it, such as `Extrude`. */
  label: string;
  /** For one of Onshape's own Part Studio features, its kind, which `partStudio.change` adds and `onshape.commit` makes, such as `extrude`. */
  feature?: string;
}

/**
 * Onshape's own commands: what its toolbar and tool search offer. Part of the toolkit. Running one
 * does what its button does, through Onshape's own code, so most open Onshape's dialog for the
 * person to finish, and the model changes only when they do.
 */
export interface OnshapeTools {
  /**
   * Lists the commands Onshape's tool search offers in the tab on screen: a Part Studio's features,
   * an Assembly's tools, or a sketch's tools while one is open.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find its commands.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const commands = await cadflow.onshape.commands();
   * cadflow.log(commands.map((command) => command.label).join(', '));
   */
  commands(): Promise<OnshapeCommand[]>;
  /**
   * Runs one of Onshape's commands by its id, as its toolbar button does, and answers once its
   * dialog shows, or says that it opened none, as a mode does. Give `values` to fill the dialog in,
   * by parameter id: text as the person would type it, such as `'25 mm'` or `'THROUGH_ALL'`, or
   * `true` or `false` for a check box. The dialog stays open for the person to pick geometry and
   * finish. Their selection, if they have one, is already in it, as Onshape's own button does. A
   * dialog still open when its tab closes or loads again is kept as it stands, as Onshape does for a
   * person, so close one your package will not leave to the person.
   * @places partStudio, assembly
   * @throws command-not-found Onshape offers no command with that id in the tab on screen.
   * @throws invalid-args A value is geometry or not text or true or false, the dialog has no parameter with that id, or the command opens no dialog that takes values. cadflow closes the dialog it opened, and the message says so. For a parameter the dialog does not have, the message lists the ids it has.
   * @throws rejected Onshape has the command turned off here, did not open its dialog, or refused a value. The message is Onshape's own, and says whether cadflow closed the dialog.
   * @throws busy A dialog is open in Onshape, which running another command would commit: close it first. Inside an open sketch, only the sketch's own tools run. Also while Onshape still loads the tab or answers an earlier call, or when another dialog took the place of the one the command opened, which cadflow then leaves as it is.
   * @throws cannot-edit The person can only view this document.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or it changed while Onshape loaded or opened the dialog. cadflow leaves the other tab as it is.
   * @throws not-available Onshape's page has changed and cadflow cannot find its commands.
   * @throws failed Onshape did not finish opening the dialog or checking the values in time, or failed as a value went in. The message says whether cadflow closed the dialog.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { dialog } = await cadflow.onshape.run('extrude', { depth: '25 mm', oppositeDirection: true });
   * // The person picks what to extrude and presses OK. To take the dialog back instead:
   * if (dialog) await cadflow.onshape.closeDialog();
   */
  run(id: string, values?: { [id: string]: string | boolean }): Promise<{ dialog: boolean }>;
  /**
   * Makes the feature one of Onshape's own Part Studio feature commands makes, with `values`, as
   * one step of `partStudio.change`, with no dialog: one Ctrl+Z takes it back, the step goes
   * through `model.changing`, and a feature Onshape leaves failing is taken back. `values` are its
   * parameters as `partStudio.change` takes them, geometry included, and parameters left out keep
   * the defaults Onshape's dialog starts with.
   * @places partStudio
   * @throws command-not-found Onshape offers no command with that id in the tab on screen.
   * @throws invalid-args The command is not one of Onshape's own Part Studio features, or a value does not fit. The message names it.
   * @throws cancelled A package's `model.changing` handler stopped the step.
   * @throws busy A feature or sketch is open for editing in Onshape.
   * @throws cannot-edit The person can only view this document.
   * @throws rejected Onshape refused the feature or left it failing. Nothing of it is left. The message is Onshape's own.
   * @throws wrong-place The tab on screen is not a Part Studio, or it changed while cadflow looked the command up.
   * @throws not-available Onshape's page has changed and cadflow cannot find its commands or what changing needs.
   * @throws failed Onshape did not answer in time. The message says what to do.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { refs } = await cadflow.partStudio.change([{ sketch: { on: { plane: 'top' }, ref: 'square', entities: [{ rectangle: 'r', from: [0, 0], to: [10, 10] }] } }]);
   * const { added } = await cadflow.onshape.commit('extrude', { entities: [{ sketchRegions: refs.square }], depth: '5 mm' });
   * await cadflow.partStudio.change([{ delete: added[0] }, { delete: refs.square }]);
   */
  commit(id: string, values?: Parameters): Promise<ChangeResult>;
  /**
   * Closes the dialog open in Onshape without its changes, as its own Cancel does: a feature's, a
   * sketch's or an operation's. It never changes the model. It closes the dialog open when it was
   * asked for, and leaves alone one opened after, and answers whether it closed one.
   * @places partStudio, assembly
   * @throws busy Onshape is still answering an earlier call, or the open dialog changed while it waited. Nothing was closed.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or it changed while Onshape answered. Nothing was closed.
   * @throws failed cadflow sent Onshape the cancel, but Onshape did not answer it, or take out the feature the dialog started, in time. The message says what to check.
   * @throws not-available Onshape's page has changed and cadflow cannot find its dialogs.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { closed } = await cadflow.onshape.closeDialog();
   * if (closed) cadflow.notify('Closed the open dialog.');
   */
  closeDialog(): Promise<{ closed: boolean }>;
}

/**
 * What a package's code gets as the global `cadflow`. Page code runs in every Onshape document tab
 * while its package is on, each package apart from Onshape's code and every other package's. Host
 * code runs in the package's host, a process of its own, with files, the network and programs as
 * far as its manifest asks. Each reaches cadflow only through this object, and a function that does
 * not work where it is called throws `not-available`.
 */
export interface Cadflow {
  /** Hand cadflow the code for the commands your manifest declares. */
  readonly commands: Commands;
  /** Read your package's settings. */
  readonly settings: Settings;
  /** Hear what happens, and change or stop what is about to. */
  readonly events: Events;
  /** Offer functions to other packages, and call theirs and cadflow's. */
  readonly functions: Functions;
  /** Read the document open in the tab. */
  readonly document: DocumentTools;
  /** Read and change the Part Studio on screen. */
  readonly partStudio: PartStudioTools;
  /** Read and change the Assembly on screen. */
  readonly assembly: AssemblyTools;
  /** Turn and fit the 3D view. */
  readonly view: ViewTools;
  /** Run Onshape's own commands and fill in their dialogs. */
  readonly onshape: OnshapeTools;
  /** Read and write files, in host code. */
  readonly files: Files;
  /** Send requests to the hosts your manifest names, in host code. */
  readonly net: Network;
  /** Run the programs your manifest names, in host code. */
  readonly programs: Programs;
  /**
   * Shows the person a short notice in cadflow's shell, after your package's name. Text past 300
   * characters is cut.
   * @places onshape, app
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.notify('Acme is ready.');
   */
  notify(text: string): void;
  /**
   * Writes a line to cadflow's log under your package's id, with the parts joined by spaces. The
   * person never sees it. A developer reads it through outside control, with `cadflow logs`.
   * @places onshape, app
   * @example
   * cadflow.log('acme counted', 12, 'features');
   */
  log(...parts: unknown[]): void;
}

declare global {
  /** The api, in a package's page code and host code. */
  const cadflow: Cadflow;
  // Filled by the types of other packages that `packages.docs` makes, saved beside your code.
  interface PackageFunctions {}
  interface PackageEvents {}
  interface PackageBeforeEvents {}
}
