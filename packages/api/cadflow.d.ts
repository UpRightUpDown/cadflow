// The types of cadflow's package api: the global `cadflow` that a package's page code and host code
// use. Save this file beside your code, and your editor and TypeScript check every call.

/**
 * A place a function or command works in. `onshape` is any Onshape document. `partStudio`,
 * `assembly`, `variableStudio`, `featureStudio` and `drawing` are the kind of tab the document
 * shows. `app` is your host code, which runs in your package's host with or without a document open: a command in the app place runs there. `tab` is
 * a page of your package's own tab, which the manifest's `tabs` declares; a command never runs
 * there, so a manifest does not name it.
 */
export type Place = 'app' | 'onshape' | 'partStudio' | 'assembly' | 'variableStudio' | 'featureStudio' | 'drawing' | 'tab';

/** A setting's value: `true` or `false` for an on/off setting, a number for a number, a list of texts for several choices and a list, and text for the rest. */
export type SettingValue = boolean | string | number | string[];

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

/** How Onshape draws the model: the render modes of its view menu. */
export type RenderMode = 'shaded' | 'shadedWithoutEdges' | 'shadedWithHiddenEdges' | 'hiddenEdgesRemoved' | 'hiddenEdgesVisible' | 'translucent';

/** Where the 3D view looks from, in the model's coordinates, in millimeters. */
export interface Camera {
  /** The point it looks from. */
  eye: Point;
  /** The direction it looks in. */
  direction: [number, number, number];
  /** The direction that is up on screen. */
  up: [number, number, number];
  /** Whether the view is in perspective. */
  perspective: boolean;
  /** How much of the model it shows top to bottom, or null in perspective, which shows more the further away. */
  height: number | null;
}

/** What `view.picture` draws. Left out, the picture is the view as the person sees it. */
export interface PictureOptions {
  /**
   * Where the picture looks from, as `view.setCamera` takes a camera. Without `eye`, the picture
   * looks along `direction` from where everything it shows fits, as `fit` does. Left out, the
   * view's own camera.
   */
  camera?: { eye?: Point; direction: [number, number, number]; up: [number, number, number]; height?: number };
  /**
   * The only parts, in a Part Studio, or instances, in an Assembly, the picture shows, as
   * `view.highlight` takes items. A face or edge of an instance shows the whole instance. A
   * Part Studio's sketches and planes, the origin, and mates and mate connectors stay out
   * too. Left out, everything the view shows.
   */
  items?: ViewItem[];
  /** Moves the camera, keeping its direction and up, to show what the picture shows, as Onshape's Fit does. */
  fit?: boolean;
}

/** A picture of the 3D view. */
export interface Picture {
  /** The file type of `data`. */
  format: 'png';
  /** The picture as a PNG file, in base64. Where nothing is drawn it is see-through. */
  data: string;
  /** Its width in pixels, the view's own. */
  width: number;
  /** Its height in pixels, the view's own. */
  height: number;
}

/** A plane that cuts the 3D view, as Onshape's section view does, keeping what is on the side its normal points to. */
export interface SectionPlane {
  /** A point on the plane, in millimeters. */
  point: Point;
  /** The direction square to the plane, toward the side that stays. */
  normal: [number, number, number];
}

/**
 * The error every `cadflow` function throws. `code` says what went wrong, as listed with each
 * function, and `message` says it in words a person can read.
 */
export interface CadflowError extends Error {
  /** Such as `wrong-place` or `not-available`. */
  code: string;
}

/**
 * A file the person picked in a dialog, as `files.pick` answers it. Give it to `files.read` or
 * `files.write` in place of a path. It reaches only that file, and only until your host stops.
 */
export interface PickedFile {
  /** cadflow's number for it, in your host. */
  readonly picked: number;
  /** The file's name, without its folder, such as `parts.csv`. */
  readonly name: string;
}

/** What `files.pick` asks for. */
export interface FilePickOptions {
  /** Ask where to save a file, which you may then write and read, in place of which file to open, which you may only read. */
  save?: boolean;
  /** The dialog's title, after your package's name. */
  title?: string;
  /** The kinds of file it offers, such as `{ name: 'Lists', extensions: ['csv'] }`; `*` is any. */
  filters?: { name: string; extensions: string[] }[];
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

/** What a request answered when you asked for `as: 'base64'`. */
export interface FetchBytes {
  /** The status, such as 200. */
  status: number;
  /** Whether the status is from 200 to 299. */
  ok: boolean;
  /** The headers, by lowercase name. */
  headers: { [name: string]: string };
  /** The body's bytes, as base64. Page code can show a picture as `data:image/png;base64,` and this; `new TextDecoder().decode(Uint8Array.fromBase64(data))` reads text from it. */
  data: string;
}

/** What a request sends, beside its address. */
export interface FetchOptions {
  /** Such as `POST`. Without it, `GET`. */
  method?: string;
  /** The headers to send, by name. */
  headers?: { [name: string]: string };
  /** The body, as text, or as base64 with `as: 'base64'`. Send JSON with `JSON.stringify`. */
  body?: string;
  /** `text`, the default, or `base64` for bytes such as a picture or an STL file: `body` is then base64, and the answer comes as base64 in `data`. */
  as?: 'text' | 'base64';
}

/** What a program did, as `programs.run` answers it. */
export interface ProgramAnswer {
  /** Its exit code, or null when it was stopped, as after ten minutes. */
  code: number | null;
  /** What it wrote to its output, read as UTF-8 text. Only the first 10 MB, counted with `stderr`, is kept: the rest is left out. */
  stdout: string;
  /** What it wrote to its error output. Only the first 10 MB, counted with `stdout`, is kept: the rest is left out. */
  stderr: string;
}

/** The document open in the tab, and the tab of it on screen. */
export interface DocumentInfo {
  /** The document's id, as in its address after `/documents/`. */
  documentId: string;
  /** The workspace's id, as in the address after `/w/`. A saved version has one of its own, which its address does not name. */
  workspaceId: string;
  /** The saved version's id, as in the address after `/v/`, or null in a workspace. Nothing can change a saved version. */
  versionId: string | null;
  /** The id of the tab of the document on screen, as in the address after `/e/`. */
  elementId: string;
  /** The name of that tab, such as `Part Studio 1`. */
  elementName: string;
  /** The kind of tab on screen. */
  place: Exclude<Place, 'tab'>;
  /** Whether the person can change this document here. Never in a saved version. */
  canEdit: boolean;
}

/** A tab of the open workspace. */
export interface DocumentTab {
  /** Its id, as in the address after `/e/`. */
  elementId: string;
  /** Its name, such as `Part Studio 1`. */
  name: string;
  /** What kind of tab it is. `other` is an imported file or another app's tab. */
  type: 'partStudio' | 'assembly' | 'drawing' | 'variableStudio' | 'featureStudio' | 'other';
}

/** A workspace of the open document, as Onshape's Versions and history panel lists it. */
export interface DocumentWorkspace {
  /** Its id, as in the address after `/w/`. */
  id: string;
  /** Its name, such as `Main`. */
  name: string;
}

/**
 * Where an instance or a row of a Bill of Materials comes from: Onshape's ids, and the tab's name
 * when the tab is in this workspace. A part's id is unique only within its tab, so two sources are
 * of the same part only when all their ids match, though maybe in different configurations:
 * `assembly.configuration` reads an instance's. A row of an Onshape item, such as glue, comes from
 * no tab: its ids are `''`.
 */
export interface PartSource {
  /** The document's id. */
  documentId: string;
  /** The version's id, or `''` when it follows a tab of this workspace. */
  versionId: string;
  /** The tab's id. */
  elementId: string;
  /**
   * The tab's name, such as `Part Studio 1`, when it is a tab of this workspace. It is null for a
   * version or another document, and for a tab this workspace no longer has. `documents.contents`
   * names a version's tabs.
   */
  tab: string | null;
  /** The part's id, or `''` for an Assembly. */
  partId: string;
}

/**
 * The units a workspace shows and takes values in, by the names Onshape gives them, as its Workspace
 * units dialog sets them.
 */
export interface Units {
  /** The unit of length. */
  length: 'millimeter' | 'centimeter' | 'meter' | 'inch' | 'foot' | 'yard';
  /** The unit of angle. */
  angle: 'degree' | 'radian';
  /** The unit of mass. */
  mass: 'kilogram' | 'gram' | 'pound' | 'ounce';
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
 * A feature with its parameters, as `partStudio.feature` reads it. Each parameter holds the value a
 * change would set it to, so a value read can be given back to `partStudio.change`.
 */
export interface FeatureDetails extends Feature {
  /** Whether it is a custom feature, from a Feature Studio. `partStudio.change` edits one as it edits Onshape's own. */
  custom: boolean;
  /**
   * Its parameters, by id. A quantity is its expression as it was typed, such as `'25 mm'` or
   * `'#depth * 2'`. Geometry is Onshape's ids for it, or `sketchRegions` for every region of a
   * sketch. A parameter cadflow cannot read so that setting it back keeps it, such as a reference to
   * another document or a list whose items' selections Onshape does not give, is left out.
   */
  parameters: Parameters;
}

/**
 * Geometry a change points at: one of the default planes, an item by Onshape's id for it (the ids
 * `selection.changed` gives, such as `JHK` for a face), or every region of a sketch, named as
 * `Change` names a feature.
 */
export type Geometry = { plane: 'top' | 'front' | 'right' } | { id: string } | { sketchRegions: string };

/** A feature in a feature list, such as the features a pattern copies, named as `Change` names a feature. */
export type FeatureReference = { feature: string };

/**
 * A feature parameter's value. Its form depends on the kind `partStudio.featureTypes` gives the
 * parameter:
 * - `boolean`: `true` or `false`.
 * - `choice`: the option's id, such as `'THROUGH_ALL'`, or the name its dialog shows, such as `'Through all'`.
 * - `text`, and `quantity`: an expression with its unit, such as `'25 mm'`, `'30 deg'` or `'#depth * 2'`.
 * - `geometry`: a list of geometry.
 * - `features`: a list of features, such as `[{ feature: 'F1' }]`.
 * - `lookup`: the choices of a lookup table by name, as its dialog's dropdowns set them, such as a
 *   hole's `{ holeType: 'Tapped', size: '#8' }`. Choices left out keep what the parameter holds.
 * - `list`: the items of an array, each with its own parameters, such as a fillet's points on edges
 *   `[{ edge: [{ id: 'JHl' }], pointOnEdgeRadius: '2 mm' }]`. Each item's parameters left out keep
 *   their defaults; an empty list has no items.
 * - `partStudio`: the configuration a reference to another Part Studio, such as a Derived feature's,
 *   takes its parts in: a `ConfigurationValue` for each input of that Part Studio, by its id or
 *   name, such as `{ Size: 'Large', Length: '12.5 in' }`. cadflow reads that Part Studio's inputs
 *   to check each value before anything is sent, and refuses the step when Onshape does not offer
 *   that Part Studio. A feature an earlier change in the same part of a step adds is not there yet,
 *   so its reference takes its inputs by id.
 *   Inputs left out keep their values. An input passed through from this Part Studio's
 *   configuration takes the value and follows it no more. cadflow sets only a reference that
 *   points at a Part Studio already, as Onshape's dialog makes one.
 */
export type ParameterValue = ItemValue | { [id: string]: ItemValue }[];

/** A value an array's item holds in one of its parameters: any value but another list of items. */
export type ItemValue = boolean | string | (Geometry | FeatureReference)[] | { [choice: string]: ConfigurationValue };

/**
 * The value a configuration input is set to. Its form depends on the input's type:
 * - `list`: an option, by its id or its name.
 * - `checkbox`: `true` or `false`.
 * - `length` and `angle`: an expression with its units, such as `'12.5 in'` or `'30 deg'`, or a
 *   number in the input's own units.
 * - `integer` and `real`: a number, or an expression with no units.
 * - `text`: its text.
 */
export type ConfigurationValue = string | number | boolean;

/** A parameter of a kind of feature, as `partStudio.featureTypes` lists it. */
export interface FeatureTypeParameter {
  /** The id a change sets it by. */
  id: string;
  /** The name Onshape's dialog shows. */
  name: string;
  /** The kind of value it takes. cadflow cannot set an `other` one. */
  kind: 'boolean' | 'choice' | 'quantity' | 'text' | 'geometry' | 'features' | 'lookup' | 'list' | 'partStudio' | 'other';
  /** A choice's options, by the id that sets it and the name Onshape shows. */
  options?: { id: string; name: string }[];
  /** A list's parameters, which each of its items has. */
  items?: FeatureTypeParameter[];
}

/** A kind of feature a Part Studio offers, as its toolbar and dialogs know it. */
export interface FeatureType {
  /** The type a change adds it by, such as `extrude`. */
  type: string;
  /** The name Onshape shows, such as `Extrude`. */
  name: string;
  /** The Feature Studio a custom feature is from, or null for one of Onshape's own. */
  from: StudioReference | null;
  /** Its parameters, in the order of its dialog. */
  parameters: FeatureTypeParameter[];
}

/** The Feature Studio a custom feature or a custom table is from. */
export interface StudioReference {
  /** Its tab's id, which a change's `from` takes. */
  elementId: string;
  /** Its tab's name, which `from` takes too, or null when it is in another document. */
  name: string | null;
}

/** A place in FeatureScript, as Onshape's FeatureScript notices panel names it. */
export interface ScriptLocation {
  /** The Feature Studio's name, or the path of a file of Onshape's standard library, such as `onshape/std/extrude.fs`. */
  file: string;
  /** The Feature Studio's tab id, or null for a file that is not a tab of this document. */
  elementId: string | null;
  /** The function, feature or table it is in, or `''`. */
  within: string;
  /** Its line, from 1. */
  line: number;
  /** Its column, from 1. */
  column: number;
  /** The line it ends on. */
  endLine: number;
  /** The column it ends before. */
  endColumn: number;
}

/** What Onshape says of a script: an error its compiler found, or one the script reported as it ran. */
export interface ScriptProblem {
  /** An `error` stops the script. */
  level: 'error' | 'warning' | 'info';
  /** Onshape's own message. */
  message: string;
  /** Where it is, then what called that, innermost first. A problem of the whole script has none. */
  at: ScriptLocation[];
}

/** A Feature Studio's text and what Onshape says of it. */
export interface FeatureStudioText {
  /** The id of the Feature Studio's tab. */
  elementId: string;
  /** The whole text. */
  text: string;
  /** Names this text, for `featureStudio.write` to check that nothing changed since. */
  version: string;
  /** Whether it is committed. Part Studios use the text that was committed last. */
  committed: boolean;
  /** What Onshape's compiler says of the text. It can name the call around a mistake before the mistake itself, so show every error. */
  problems: ScriptProblem[];
}

/** What `featureStudio.write` answers. */
export type FeatureStudioWritten = Omit<FeatureStudioText, 'text'>;

/** A custom table a Part Studio offers, as its Custom tables pane lists it. */
export interface TableType {
  /** The type `partStudio.table` reads it by, which is its name in the Feature Studio's code. */
  type: string;
  /** The name Onshape shows. */
  name: string;
  /** The Feature Studio it is from. */
  from: StudioReference;
  /** Its parameters. `partStudio.table` sets those that are a `boolean`, `choice`, `quantity` or `text`. */
  parameters: FeatureTypeParameter[];
}

/** How `partStudio.table` reads a table. */
export interface TableOptions {
  /** The Feature Studio it is from, by its tab's name or id, when several have a table of that type. */
  from?: string;
  /** Its parameters, by id, as a change gives a feature's. Those left out keep their defaults. */
  parameters?: { [id: string]: boolean | string };
}

/** One table a custom table made. */
export interface TableContents {
  /** The title shown above it. */
  title: string;
  /** Its columns, in order. */
  columns: { id: string; name: string }[];
  /** Its rows: each cell's text as Onshape shows it, such as `'1.22 in³'`, by its column's id. */
  rows: { [column: string]: string }[];
}

/** What a custom table worked out. */
export interface TableResult {
  /** The tables it made: most make one. */
  tables: TableContents[];
  /** What the script printed with `println`. */
  console: string;
  /** What went wrong as it ran. A table that failed has no tables and says why here. */
  problems: ScriptProblem[];
}

/** A feature's parameters, by the ids Onshape's FeatureScript gives them, such as `depth` for an extrude. */
export type Parameters = { [id: string]: ParameterValue };

/**
 * A feature to add at the end of the feature list, before the rollback bar. `type` is Onshape's
 * name for the kind of feature, such as `extrude`, `revolve`, `fillet` or `cPlane`: a type
 * `partStudio.featureTypes` lists. A custom feature takes `from` too, the Feature Studio it is
 * from. Parameters left out are what Onshape's own dialog fills in,
 * which can depend on the model: an extrude over a part adds to it unless its `operationType` is
 * `'NEW'`. Give a `ref` to point at the feature from a later change in the same step.
 */
export interface NewFeature {
  /** The kind of feature, such as `extrude`, or a custom feature's name in its Feature Studio's code. */
  type: string;
  /** The Feature Studio a custom feature is from, by its tab's name or id. Left out, the feature is one of Onshape's own. */
  from?: string;
  /** The name in the feature list. Left out, Onshape numbers it, such as `Extrude 2`. */
  name?: string;
  /** A name later changes in the same step use for this feature, and the answer's `refs` key. */
  ref?: string;
  /** The parameters to set. */
  parameters?: Parameters;
}

/** What a variable holds: a length, an angle, a plain number, or any value FeatureScript allows. */
export type VariableType = 'length' | 'angle' | 'number' | 'any';

/** A variable of a Variable Studio, as its table lists it. */
export interface Variable {
  /** Its name, without the `#`. */
  name: string;
  /** What it holds. */
  type: VariableType;
  /** Its expression, as Onshape keeps it, such as `'40 mm'`. */
  expression: string;
  /** Its description, or `''`. */
  description: string;
}

/**
 * One change to the variables of the Variable Studio on screen, as `variableStudio.change` takes
 * it. A variable is named without its `#`, and a name an earlier change in the step adds or deletes
 * is named as that change leaves it.
 *
 * `add` adds a row to the table, as typing a name in its last row does, then gives it its type,
 * a length unless you give another, and its expression. Its name is letters, digits and `_`, not
 * starting with a digit. `set` sets a variable's expression, as typing in its row does, and
 * `delete` deletes it, as Delete on its row does.
 */
export type VariableStudioChange =
  | { add: { name: string; expression: string; type?: VariableType } }
  | { set: string; expression: string }
  | { delete: string };

/**
 * A configuration input of a Part Studio, as its configuration panel lists it: a list, a checkbox,
 * a number or text, with its default as `Configuration` gives values.
 */
export interface ConfigurationInput {
  /** Its id, which configurations name it by. */
  id: string;
  /** The name shown in the configuration panel, such as `Size`. */
  name: string;
  /**
   * What kind of input it is, in the words a new input takes: a number is an `integer`, a `real`
   * number, a `length` or an `angle`.
   */
  type: 'list' | 'checkbox' | 'text' | 'integer' | 'real' | 'length' | 'angle';
  /** A list's options, by the id that sets it and the name shown. */
  options?: { id: string; name: string }[];
  /** A number's units, as Onshape names them, such as `inch`, or `''` for an integer or a real number. */
  units?: Units['length'] | Units['angle'] | '';
  /** The smallest value a number takes, in its units. */
  min?: number;
  /** The largest value a number takes, in its units. */
  max?: number;
  /** Its default: a list's option id, a checkbox's `true` or `false`, a number's expression or a text's text. */
  default: string | boolean;
}

/** A configuration: the inputs, and the value each is set to. */
export interface Configuration {
  /** The inputs, in the order of the configuration panel. */
  inputs: ConfigurationInput[];
  /**
   * The value each input is set to, by the input's id: a list's option id, a checkbox's `true` or
   * `false`, a number's expression such as `'4 in'`, or a text's text.
   */
  values: { [input: string]: string | boolean };
}

/**
 * An entity of a new sketch. Positions are millimeters in the sketch's own plane.
 *
 * Lines, circles, rectangles, arcs, points and ellipses have an `id` that constraints use, and their
 * points are named after it: `<id>.start` and `<id>.end` for a line or an arc, `<id>.center` for a
 * circle, an arc or an ellipse. A rectangle is four lines, `<id>.bottom`, `<id>.right`, `<id>.top`
 * and `<id>.left`, joined at the corners, two horizontal and two vertical.
 *
 * - An arc is centered on `center` and runs from `from` round to the direction of `to`,
 *   counter-clockwise unless `clockwise`. Its radius is the distance from `center` to `from` unless
 *   `radius` gives another.
 * - An ellipse's `radius` is its larger one. `angle` turns that axis from the sketch's x, in degrees
 *   counter-clockwise.
 *
 * Splines, slots and text take no `id`: Onshape names what they draw, and adds the constraints its
 * own sketch tools add. `partStudio.sketch` reads the names Onshape gave them.
 *
 * - A spline runs through its points, at least 2, with the end slopes Onshape's spline tool gives
 *   it. A closed one goes through at least 3.
 * - A slot of `width` goes round a line or arc of the same sketch, named by its id. The path is
 *   often a construction line.
 * - Text starts `at` its lower left corner and is `height` tall, as wide as its letters make it,
 *   in a font Onshape offers, such as `OpenSans-Regular.ttf`, the one it uses unless you give
 *   another. A font Onshape does not offer is refused, and the message lists the ones it does.
 */
export type SketchEntity =
  | { line: string; from: [number, number]; to: [number, number]; construction?: boolean }
  | { circle: string; center: [number, number]; radius: number; construction?: boolean }
  | { rectangle: string; from: [number, number]; to: [number, number] }
  | { arc: string; center: [number, number]; from: [number, number]; to: [number, number]; radius?: number; clockwise?: boolean; construction?: boolean }
  | { point: string; at: [number, number]; construction?: boolean }
  | { ellipse: string; center: [number, number]; radius: number; minorRadius: number; angle?: number; construction?: boolean }
  | { spline: [number, number][]; closed?: boolean; construction?: boolean }
  | { slot: string; width: number; construction?: boolean }
  | { text: string; at: [number, number]; height: number; font?: string; construction?: boolean };

/**
 * A constraint or dimension in a sketch, naming the entities or points it holds. A dimension's
 * `value` is an expression with its unit, such as `'40 mm'`. `distance` measures between two points
 * or entities, at the shortest, or only across (`horizontal`) or up (`vertical`).
 *
 * To hold a sketch to its origin, give it a point at `[0, 0]`, `fix` that point, and constrain the
 * rest to it.
 */
export type SketchConstraint = { coincident: [string, string] } | { parallel: [string, string] } | { perpendicular: [string, string] } | { equal: [string, string] } | { concentric: [string, string] } | { tangent: [string, string] } | { horizontal: string } | { vertical: string } | { fix: string } | { length: string; value: string } | { radius: string; value: string } | { diameter: string; value: string } | { distance: [string, string]; value: string; direction?: 'minimum' | 'horizontal' | 'vertical' };

/**
 * An entity of a sketch, as `partStudio.sketch` reads it, where Onshape solved it to. Positions are
 * millimeters in the sketch's own plane, as the 3D view draws them, to a ten-thousandth of a
 * millimeter. A line and a circle read as a new sketch takes them. An arc runs from `from` to `to`,
 * counter-clockwise unless `clockwise`. A point is a point of its own, not an end of a curve.
 * Ellipses, splines, conics, text and images are `other`, with their kind and no positions.
 */
export type SketchEntityRead =
  | { line: string; from: [number, number]; to: [number, number]; construction: boolean }
  | { circle: string; center: [number, number]; radius: number; construction: boolean }
  | { arc: string; center: [number, number]; radius: number; from: [number, number]; to: [number, number]; clockwise: boolean; construction: boolean }
  | { point: string; at: [number, number] }
  | { other: string; kind: 'ellipse' | 'spline' | 'conic' | 'text' | 'image' | 'curve'; construction: boolean };

/**
 * A constraint or dimension of a sketch, as `partStudio.sketch` reads it. A dimension has a `value`.
 */
export interface SketchConstraintRead {
  /** Its id in the sketch. */
  id: string;
  /**
   * Onshape's kind of constraint, such as `coincident`, `tangent`, `distance`, `angle` or
   * `diameter`. One cadflow does not know is `other`.
   */
  type: string;
  /** The entities and points of the sketch it holds, such as `line1` or `line1.start`. */
  holds: string[];
  /** Onshape's ids for what it holds outside the sketch, such as an edge of a part. */
  external?: string[];
  /** A dimension's expression, as it was typed, such as `'40 mm'` or `'#width'`. */
  value?: string;
  /** Which way a distance measures: `minimum`, `horizontal` or `vertical`. */
  direction?: string;
}

/** A sketch, as `partStudio.sketch` reads it. */
export interface SketchRead {
  /** The sketch's feature id. */
  id: string;
  /** Its name in the feature list. */
  name: string;
  /**
   * Its plane in the model: where its origin is, in millimeters, and which way its x and y point.
   * A point `[a, b]` of the sketch is at `origin + a * x + b * y`.
   */
  plane: { origin: [number, number, number]; x: [number, number, number]; y: [number, number, number] };
  /** Its entities, in the order Onshape keeps them. */
  entities: SketchEntityRead[];
  /** Its constraints and dimensions, in the order Onshape keeps them. */
  constraints: SketchConstraintRead[];
}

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
  /** What it draws. */
  entities: SketchEntity[];
  /** Its constraints and dimensions. */
  constraints?: SketchConstraint[];
}

/**
 * A part's material, as Onshape's material dialog sets one. It takes one of these forms:
 *
 * - `{ name }` picks a material from Onshape's Material Library by the name the dialog shows, such
 *   as `'Aluminum - 6061'`.
 * - `{ name, library }` picks one from another material library your account has, by the library's
 *   name.
 * - `{ name, density }` makes one of your own, in kilograms per cubic meter, as the dialog's Custom
 *   tab does.
 * - `{ from }` copies another part's material, by that part's id.
 *
 * A library material comes from the library's latest version, with every property it defines.
 */
export type Material = { name: string } | { name: string; library: string } | { name: string; density: number } | { from: string };

/**
 * A part's properties to set. Each one given is one entry in Onshape's undo list, and the step's one
 * undo takes them all back. A property left out stays as it is.
 */
export interface PartChange {
  /** The part's id, as `partStudio.parts` gives it. */
  part: string;
  /** Its name in the parts list, without spaces around it, as Onshape keeps it. */
  name?: string;
  /** Its material. */
  material?: Material;
  /** Its color, as `#rrggbb`. */
  color?: string;
  /** How opaque it is, from 0, clear, to 1. */
  opacity?: number;
}

/**
 * A folder in the feature list, around features that sit together in it, and folders in it. Give a
 * `ref` to point at the folder from a later change in the same step.
 */
export interface NewFolder {
  /** The folder's name. */
  name: string;
  /** The features and folders it holds. They must sit together in the feature list. */
  holds: string[];
  /** A name later changes in the same step use for this folder, and the answer's `refs` key. */
  ref?: string;
}

/**
 * One change to the Part Studio. A feature, folder, part, configuration input or option is named by
 * name, id or ref: the `ref` an earlier change in the same step gave it, Onshape's id for it, as
 * `partStudio.features`, `partStudio.parts` and `partStudio.configuration` give it, or the name
 * Onshape shows, when exactly one has it. Names are read when the step starts, so something an
 * earlier change in the step made or renamed is named by its ref or id. A name none or several have
 * throws `not-found`, which lists the names there are or the ids of the several.
 *
 * - `move` puts a feature after another feature or a whole folder, or first with `after: null`,
 *   or last `into` a folder. After a feature in a folder is in that folder.
 * - `rename` renames a feature or a folder.
 * - `part` sets a part's name, material, color and opacity.
 * - `folder` makes a folder, and `unpack` takes a folder away, leaving what it held where it was.
 * - `insert` adds a part from another Part Studio of this document, or from
 *   a tab in a version of another document, by the ids in its address, as a Derived feature, the
 *   way Onshape's Insert dialog does. `name` renames the feature. A part from a configured Part
 *   Studio is inserted in the `configuration` asked for, as an Assembly's `insert` is, and `part`
 *   can be left out as it can there.
 *
 * A Part Studio's configuration: `addInput` adds an input, as `NewInput` says; `addOption` adds an
 * option to a list input; `renameInput` and `deleteInput` rename and delete one; `configuration`
 * shows the Part Studio with each input named set to a `ConfigurationValue`. Onshape makes an
 * option's id from its name, such as `Extra_large`. An input or option an earlier change in the
 * step adds or renames is named by its new name too, as an option has no ref.
 *
 * `passThrough` makes a feature's reference to another Part Studio, such as a Derived feature's,
 * follow an input of this Part Studio's configuration: the input of the same name in the Part
 * Studio it points at takes this input's value, as Onshape's Input propagation dialog sets it.
 * Onshape matches two lists only when every option of this one is an option of that one, and says
 * why when it cannot. Setting the reference's value with `edit` makes it follow no more.
 * `passThrough` works only on a reference made in Onshape's dialog, not on one `insert` made.
 *
 * A tab of this document is named by the name it shows or its id. `useVariableStudio` makes the Part
 * Studio use every variable of a Variable Studio, as the variable table's Insert Variable Studio does.
 * Two Variable Studios with the same name are refused: the Part Studio tells them apart only by name.
 *
 * A variable of the Part Studio is a Variable feature, of type `assignVariable`, added, edited and
 * deleted as any feature is. Its `name` parameter is the variable's name without its `#`, its
 * `variableType` what it holds, a length unless given, and the parameter that type picks, such as
 * `lengthValue` or `numberValue`, its expression. A feature uses the variable only if the Variable
 * feature comes before it: put it first with `{ move: ref, after: null }` in the same step.
 */
export type Change =
  | { add: NewFeature }
  | { sketch: NewSketch }
  | { edit: string; parameters: Parameters }
  | { rename: string; name: string }
  | { move: string; after: string | null }
  | { move: string; into: string }
  | { suppress: string }
  | { unsuppress: string }
  | { delete: string }
  | PartChange
  | { folder: NewFolder }
  | { unpack: string }
  | { addInput: NewInput }
  | { addOption: string; name: string }
  | { renameInput: string; name: string }
  | { deleteInput: string }
  | { configuration: { [input: string]: ConfigurationValue } }
  | { passThrough: string; to: string }
  | { useVariableStudio: string }
  | { insert: { from: string | OtherDocumentTab; part?: string; configuration?: { [input: string]: ConfigurationValue }; name?: string; ref?: string } };

/**
 * A configuration input to add, by its name, with a `ref` a later change can name it by. It is one
 * of these:
 * - a list, with its `options` by name, the first its default;
 * - a `checkbox`, with its `default`, `false` if left out;
 * - `text`, with its `default`, empty if left out;
 * - a `length` or `angle`, with its `default`, `min` and `max` in its `units`, millimeters or
 *   degrees if left out;
 * - an `integer` or a `real` number, with its `default`, `min` and `max`.
 *
 * An input that is not a list takes its id from its name, as Onshape's dialog does, such as
 * `Shaft_length`.
 */
export type NewInput = { name: string; ref?: string } & (
  | { options: string[] }
  | { type: 'checkbox'; default?: boolean }
  | { type: 'text'; default?: string }
  | { type: 'length'; default: number; min: number; max: number; units?: Units['length'] }
  | { type: 'angle'; default: number; min: number; max: number; units?: Units['angle'] }
  | { type: 'integer' | 'real'; default: number; min: number; max: number }
);

/** A part in the Part Studio on screen. */
export interface Part {
  /** Its id, which stays the same when it is renamed. */
  id: string;
  /** The name shown in the parts list, such as `Part 1`. */
  name: string;
  /**
   * Its material, or null when it has none. `library` is the library it came from, null for one of
   * your own, and `density` is in kilograms per cubic meter, null when Onshape keeps it in another unit.
   */
  material: { name: string; library: string | null; density: number | null } | null;
  /** Its own color, as `#rrggbb`, or null when Onshape draws it in a color of its choosing. */
  color: string | null;
  /** How opaque it is, from 0, clear, to 1. */
  opacity: number;
  /** Whether it is hidden, as the parts list's Hide sets it. */
  hidden: boolean;
}

/** A folder in the feature list, or in the Assembly's instance list. */
export interface Folder {
  /** Its id, which stays the same when it is renamed. */
  id: string;
  /** Its name. */
  name: string;
  /** The id of the folder it is in, or null at the top. */
  folder: string | null;
  /** The ids of the features, instances and folders directly in it, in order. */
  holds: string[];
}

/**
 * What a step in parts gives its function. Each `change` sends one part of the step and answers
 * what that part added. A ref an earlier part gave works in a later one.
 */
export interface Step<C> {
  /**
   * Sends one part of the step: the changes, in order, through the `model.changing` chain as any
   * step's are. Send the next part only once this one answered.
   * @places onshape
   * @throws busy The last part has not answered yet.
   * @throws failed The step has ended.
   * @example
   * await cadflow.partStudio.change(async (step) => {
   *   const { added } = await step.change([{ add: { type: 'assignVariable', parameters: { name: 'gap', lengthValue: '2 mm' } } }]);
   *   cadflow.log(`The first part added ${added.join(', ')}.`);
   * });
   */
  change(changes: C[]): Promise<ChangeResult>;
}

/** Where a step of `partStudio.change`, `assembly.change` or `variableStudio.change` goes. */
export interface StepOptions {
  /**
   * The tab the step is for, by the name it shows or its id, as in its address after `/e/`. A step
   * changes only the tab on screen: one for another tab fails with `wrong-place` and changes
   * nothing. Without it, the step goes to the tab on screen.
   */
  tab?: string;
}

/** What `partStudio.change`, `assembly.change` and `variableStudio.change` answer: what the step added. */
export interface ChangeResult {
  /** The ids of the features, sketches and folders, or the instances, mates, mate connectors and folders, or the names of the variables, the step added, in order. */
  added: string[];
  /** The id of each thing the step gave a `ref`, by its ref. */
  refs: { [ref: string]: string };
}

/** A point in a Part Studio or an Assembly, in millimeters from its origin: `[x, y, z]`. */
export type Point = [number, number, number];

/** A line of sight into the model: a point of it nearest the eye, in millimeters, and the way it runs from there, as a unit vector. */
export interface Ray {
  /** The point it starts from. */
  from: Point;
  /** The way it runs, away from the eye. */
  direction: [number, number, number];
}

/** The kinds of mate `assembly.change` makes between two connectors. Tangent and width mates take other sides: see `AssemblyChange`. */
export type MateType = 'fastened' | 'revolute' | 'slider' | 'cylindrical' | 'pinSlot' | 'planar' | 'ball' | 'parallel';

/** The kinds of mate relation `assembly.change` makes. */
export type RelationType = 'gear' | 'rackAndPinion' | 'screw' | 'linear';

/**
 * Where a mate holds its instances, by the moves it allows: `x`, `y` and `z` along its own axes, in
 * millimeters, and `angle` about its z axis, in degrees. A slider moves by z, a revolute by angle, a
 * cylindrical by z and angle, a pin slot by x and angle, a planar by x, y and angle, and a parallel
 * by all four. A fastened mate moves by none.
 */
export interface MateValues {
  /** Along the mate's x axis, in millimeters. */
  x?: number;
  /** Along the mate's y axis, in millimeters. */
  y?: number;
  /** Along the mate's z axis, in millimeters. */
  z?: number;
  /** About the mate's z axis, in degrees. */
  angle?: number;
}

/**
 * A point Onshape infers on a face, edge or vertex of an instance, as its mate and mate connector
 * dialogs offer them. A connector there has its z along the face's normal or the edge's axis.
 *
 * - `center`: the center of a round edge, such as a hole's rim.
 * - `centroid`: the middle of a flat face.
 * - `point`: a vertex, or the tip of a conical face, such as where a chamfer's sides would meet.
 * - `midpoint`: the middle of a straight edge.
 * - `axisTop`, `axisMiddle` and `axisBottom`: the ends and middle of a round face's axis, such as a bore's.
 * - `loopCenter`: the center of a hole's loop of straight edges in a flat face, such as a square
 *   hole's. Give the face as `id` and one edge of the loop as `second`. A round hole's is `center`
 *   on its rim.
 * - `virtualSharp`: on a flat face, the corner a rounded edge cut off, where the straight edges either
 *   side of it would meet. Give the face as `id` and the rounded edge as `second`.
 */
export type InferredPoint = 'center' | 'centroid' | 'point' | 'midpoint' | 'axisTop' | 'axisMiddle' | 'axisBottom' | 'loopCenter' | 'virtualSharp';

/**
 * Where a mate or mate connector attaches, as Onshape's own mate dialog lets you pick it. An
 * instance or connector is named as `AssemblyChange` names it.
 *
 * - `{ origin }`: an instance's own origin.
 * - `{ instance, id, at }`: a point Onshape infers on a face, edge or vertex of an instance, by
 *   Onshape's id of it, as `selection.changed` gives it. It follows the face or edge when the part
 *   changes, as a bolt mated to a hole's rim moves with the hole.
 * - `{ path, id, at }`: the same, by the ids of the instances from the top down to it, which reaches
 *   inside sub-assemblies, as an `Item`'s `path` names it.
 * - `{ instance, partConnector }`: a mate connector of the part's own, by the id of its feature in
 *   the part's Part Studio, which `partStudio.features()` there gives with its name. Its name does not
 *   work here.
 * - `{ instance, connector }`: a mate connector made in the Assembly the instance is of, by the id
 *   `assembly.tree()` there gives it.
 * - `{ assemblyOrigin }`: the Assembly's own origin, with the connector's z along its x, y or z axis.
 * - `{ connector }`: a mate connector made in the Assembly on screen.
 */
export type Connector =
  | { origin: string }
  | { instance: string; id: string; at: InferredPoint; second?: string }
  | { path: string[]; id: string; at: InferredPoint; second?: string }
  | { instance: string; partConnector: string }
  | { instance: string; connector: string }
  | { assemblyOrigin: 'x' | 'y' | 'z' }
  | { connector: string };

/** A turn about one of a connector's or mate's own axes, in degrees. */
export interface Rotation {
  /** The axis it turns about. */
  axis: 'x' | 'y' | 'z';
  /** How far, in degrees. */
  angle: number;
}

/**
 * How a mate connector is turned and moved from where it sits, as the settings of Onshape's mate
 * connector dialog. A setting left out stays as it is.
 */
export interface ConnectorSettings {
  /** Moves it along its own x, y and z, in millimeters. */
  offset?: Point;
  /** Turns it about one of its own axes. `null` turns it back, as a read gives for one not turned. */
  rotation?: Rotation | null;
  /** Turns its z axis round, as Flip primary axis does. */
  flip?: boolean;
  /** Where its x axis points, as Reorient secondary axis sets it: along `+x`, `+y`, `-x` or `-y` of where it sits. */
  reorient?: '+x' | '+y' | '-x' | '-y';
  /** Lines its z axis up with `primary` and its x axis with `secondary`, faces or edges of instances, as Realign does. In an edit, an axis left out stays as it is. `null` takes that away. */
  align?: { primary?: InstanceEntity; secondary?: InstanceEntity } | null;
  /** Puts it halfway between where it sits and this face, as the dialog's Between entities does. `null` takes that away. */
  between?: InstanceEntity | null;
}

/**
 * The least and most a mate may move along or about one axis, in millimeters or degrees. An end
 * left out or `null` is no limit that way, except in an edit to a mate whose limits are already on,
 * where an end left out stays as it is. An end given alone is checked against the one it keeps.
 */
export interface MateLimit {
  /** The least, or `null` for none. */
  min?: number | null;
  /** The most, or `null` for none. */
  max?: number | null;
}

/**
 * The settings of a mate between two connectors, as Onshape's mate dialog has them. A setting left
 * out stays as it is. Onshape offers each only on the kinds of mate it fits, and a setting a kind
 * does not have is refused before anything is sent:
 *
 * - `offset` along x and y: fastened and slider; along z: fastened, revolute, planar and pin slot.
 * - `rotation`: fastened, slider, revolute, planar and pin slot, but never about an axis the mate
 *   turns freely about, such as a revolute's z: Onshape leaves such a mate failing. An edit to a
 *   mate already turned so, such as one made by hand, goes through.
 * - `limits`: `x` on a pin slot, planar or parallel; `y` on a planar or parallel; `z` on a slider,
 *   cylindrical or parallel; `angle` on a revolute, cylindrical, pin slot, planar or parallel;
 *   `cone`, the most a ball tilts, on a ball.
 */
export interface MateSettings {
  /** Turns the first side round, as Flip primary axis does. */
  flip?: boolean;
  /** Where the first side's x axis points against the second's, as Reorient secondary axis sets it. */
  reorient?: '+x' | '+y' | '-x' | '-y';
  /** Moves the first side from the second along the mate's own x, y and z, in millimeters. */
  offset?: Point;
  /** Turns the first side about one of the mate's own axes. `null` turns it back, as a read gives for one not turned. */
  rotation?: Rotation | null;
  /** How far the mate may move, in millimeters and degrees. `null` takes its limits away. */
  limits?: { x?: MateLimit; y?: MateLimit; z?: MateLimit; angle?: MateLimit; cone?: number } | null;
}

/** The settings of a tangent mate. A setting left out stays as it is. */
export interface TangentSettings {
  /** Turns which side of the face or edge the other touches, as Flip primary axis does. */
  flip?: boolean;
  /** Carries the touch on across faces tangent to the one given, as Tangent propagation does. */
  propagate?: boolean;
}

/**
 * A face, edge or vertex of an instance of a part in an Assembly, with Onshape's id for it on the
 * part. Name the instance at the top as `AssemblyChange` names it, as `{ instance, id }`, or by the ids of the instances from the top down to it, as `{ path, id }`,
 * which reaches inside sub-assemblies; a path of one id is an instance at the top. Name it one way,
 * not both. An `Item` that `screen.pick` or `cadflow.selection` gives in an Assembly is one as it
 * is, since it has its `path`.
 */
export type InstanceEntity = { instance: string; id: string } | { path: string[]; id: string } | Item;

/**
 * An instance in an Assembly: by its name or id at the top, as `tree` gives them, or as
 * `{ path }`, the ids of the instances from the top down to it, which reaches inside sub-assemblies.
 */
export type InstanceRef = string | { path: string[] };

/**
 * One of Onshape's measurements of what `measure` was given, as its Measure tool lists them. A
 * distance's `value` is in millimeters, with `from` and `to` the two points it runs between; a
 * length, diameter or radius is in millimeters, an angle in degrees and an area in square
 * millimeters. Which measurements come depends on what is measured: two parallel faces give their
 * minimum, maximum and parallel distances and their areas, two faces at an angle give that angle.
 */
export type Measurement =
  | { type: 'minDistance' | 'maxDistance' | 'parallelDistance' | 'perpendicularDistance' | 'centerDistance' | 'axisPerpendicularDistance' | 'parallelAxisDistance' | 'centerAxisDistance'; value: number; from: Point; to: Point }
  | { type: 'length' | 'diameter' | 'radius' | 'maxRadius' | 'minRadius' | 'area' | 'angle' | 'perpendicularPlaneAngle' | 'perpendicularAxisAngle' | 'perpendicularLineAngle' | 'tangentAngle' | 'intersectionAngle'; value: number };

/**
 * The mass properties of parts or instances together, as Onshape's Mass properties tool works them
 * out from each part's material.
 */
export interface MassProperties {
  /** The mass in kilograms, or null when a part has no material. */
  mass: number | null;
  /** The volume in cubic millimeters. */
  volume: number;
  /** The surface area in square millimeters. */
  area: number;
  /** The center of mass, in millimeters, or the center of volume when `mass` is null. */
  centroid: Point;
  /** The inertia tensor about the centroid, in kg·mm², as three rows, or null when `mass` is null. */
  inertia: [Point, Point, Point] | null;
  /** The parts, or in an Assembly the instances, that have no material. One inside a sub-assembly is its path, joined with dots. */
  withoutMaterial: string[];
}

/** A row of an Assembly's Bill of Materials: a part in one configuration, or an Onshape item such as glue. */
export interface BillOfMaterialsRow {
  /** The row's id. */
  id: string;
  /** The part's or item's name. */
  name: string;
  /** Its part number in this row's configuration, or `''` when it has none. */
  partNumber: string;
  /**
   * Where the part comes from, as an instance's `source` says, and its configuration as Onshape
   * encodes it, such as `List_size=Large`, or `''` for the default one. An instance's source has no
   * configuration, so when one part is in the Bill of Materials in two configurations, its rows
   * cannot be told apart by an instance's source alone.
   */
  source: PartSource & { configuration: string };
}

/** A tab in a version of another document, by Onshape's ids, as in its address: `/documents/<documentId>/v/<versionId>/e/<elementId>`. */
export interface OtherDocumentTab {
  /** The document's id. */
  documentId: string;
  /** The id of the version to insert from: Onshape inserts from another document only at a version. */
  versionId: string;
  /** The tab's id: a Part Studio or an Assembly. */
  elementId: string;
}

/**
 * A component of Onshape's standard content, by the four choices of the Insert dialog's Standard
 * content tab, as Onshape names them: `{ standard: 'ISO', category: 'Nuts', type: 'Hex nuts',
 * component: 'Hex flange nut ISO 4161' }`.
 */
export interface StandardContent {
  /** The standard, such as `ISO` or `ANSI inch`. */
  standard: string;
  /** The category in that standard, such as `Nuts`. */
  category: string;
  /** The type in that category, such as `Hex nuts`. */
  type: string;
  /** The component of that type, as the dialog lists it. */
  component: string;
}

/** A file format Onshape's Export dialog makes: a mesh (`stl`) or a CAD file. */
export type ExportFormat = 'stl' | 'step' | 'parasolid' | 'iges';

/** What to export and how. */
export interface ExportOptions {
  /** The file's format. */
  format: ExportFormat;
  /** Save the file where the person chooses, as Onshape's dialog downloads it, instead of answering it. */
  save?: boolean;
  /** An STL file's units, millimeters if left out. Only STL takes units. */
  units?: 'millimeter' | 'centimeter' | 'meter' | 'inch' | 'foot';
  /** How finely an STL file follows curves, as the dialog's Resolution sets it: medium if left out. Only STL takes it. */
  resolution?: 'coarse' | 'medium' | 'fine';
}

/** What to export of a Part Studio and how. */
export interface PartStudioExportOptions extends ExportOptions {
  /** The parts to export, by id, as `partStudio.parts` gives them. Every part if left out. */
  parts?: string[];
}

/** An exported file. */
export interface ExportedFile {
  /** The file's name, as Onshape named it. */
  name: string;
  /** The file's contents in base64. Left out when the file was saved. */
  data?: string;
}

/** A file to import: its name, whose extension tells Onshape what kind of file it is, and its contents. */
export interface FileToImport {
  /** The file's name, such as `bracket.step`. Onshape names the new tabs after it. */
  name: string;
  /** The file's contents in base64, as an export gives them, at most 50 MB. */
  data: string;
}

/** The choices Onshape's Import dialog offers for a file imported into a document. Each is left as the dialog first shows it when left out. */
export interface ImportOptions {
  /** Combine an assembly's parts into a single Part Studio, with no Assembly, as the dialog's "Combine to a single Part Studio" does. */
  singlePartStudio?: boolean;
  /** A mesh file's units, such as an STL file's, which the file does not say. Millimeters if left out, or meters for OBJ, as the dialog first offers. Only a mesh file takes units. */
  units?: Units['length'];
  /** Orient the model with its Y axis up, for a file from a program that works that way. */
  yAxisUp?: boolean;
  /** Import the appearances the file gives its parts. On if left out. */
  appearances?: boolean;
  /** Import the material density the file gives its parts, where its kind of file can say it. */
  materialDensity?: boolean;
  /** Make a composite part of the bodies in each Part Studio. Not with `singlePartStudio`. */
  composite?: boolean;
  /** Join surfaces whose edges meet into one. Not with `singlePartStudio`. */
  joinSurfaces?: boolean;
  /** Clean up an IGES file's shapes, which can take longer. */
  igesPostprocessing?: boolean;
}

/** A Part Studio or Assembly an import made. */
export interface ImportedTab {
  /** The tab's id, as in its address after `/e/`, which an Assembly's `insert` takes as `from`. */
  elementId: string;
  /** The tab's name. */
  name: string;
  /** The kind of tab. */
  type: 'partStudio' | 'assembly';
}

/** What an import made. */
export interface ImportResult {
  /** The tab that holds the file itself, which Onshape makes for every file it imports. */
  file: { elementId: string; name: string };
  /** The Part Studios and Assemblies Onshape made from the file. Empty for a file it does not translate into a model, such as an image or a PDF. */
  tabs: ImportedTab[];
}

/**
 * What an Assembly's `insert` brings in, and what `replace` puts in an instance's place: a tab of
 * this document, a tab in a version of another document, or standard content; the part, for a Part
 * Studio; and its `configuration`, a `ConfigurationValue` for each input. Leave `part` out to take the
 * only part a Part Studio offers in that configuration, whose name and id can both change with the
 * configuration; one that offers several must have it named.
 */
export type InsertSource = { from: string | OtherDocumentTab | StandardContent; part?: string; configuration?: { [input: string]: ConfigurationValue } };

/**
 * One change to the Assembly. An instance, mate, mate connector, relation, pattern or folder is
 * named by name, id or ref: the `ref` an earlier change in the same step gave it, Onshape's id for
 * it, as `assembly.tree` gives it, or the name Onshape shows, such as `Bolt <1>`, when exactly one
 * of that kind in the Assembly's own tree or mate list has it, not inside a sub-assembly. A tab, part, configuration input or option is
 * named by the name Onshape shows or its id too. Names are read when the step starts, so something
 * an earlier change in the step made is named by its ref. A name none or several have throws
 * `not-found`, which lists the names there are or the ids of the several.
 *
 * - `insert` puts a part from a Part Studio of this document, or a whole Assembly of this
 *   document, `at` a point (the origin if left out) or
 *   `onto` a connector, which fastens the new instance's origin to it. `from` can also be a tab in a
 *   version of another document, by the ids in its address, as Onshape's Insert dialog inserts from
 *   other documents, or a component of Onshape's standard content, inserted whole.
 * - `replace` puts what `with` names in an instance's place, as Onshape's Replace instance does:
 *   `with` takes what `insert` takes. The instance keeps its id, where it is and the mates on it, so
 *   a longer bolt or another motor stays mated. With `all`, every instance of the same part in the
 *   same configuration is replaced too. A mate on a face or edge the new part does not have is left
 *   failing, so the step is taken back.
 * - `mate` joins two connectors with a mate of a kind, with the settings of `MateSettings`, and
 *   Onshape moves instances to solve it: a fastened mate between two origins brings them together,
 *   whatever their `at`. A connector can sit anywhere `Connector` names, so a bolt mated to the
 *   center of a hole's rim follows the hole when the part changes.
 * - A `tangent` mate holds a face, edge or vertex of one instance touching one of another, with no
 *   connectors, and a `width` mate centers the `tab` pair of connectors between the `width` pair.
 * - `connector` makes a mate connector where `on` names: an instance's origin, by the instance,
 *   or anywhere `Connector` names, another connector too, turned and moved by the settings
 *   of `ConnectorSettings`.
 * - `edit` sets a mate's or mate connector's `settings`, as the mate or connector dialog does, such
 *   as `{ edit: hinge, settings: { offset: [0, 0, 10] } }`. A mate's settings can change its `type`
 *   too. A relation is edited by its `parameters`, Onshape's ids for them, such as
 *   a screw's `relationLength: '2 mm'`; a number there is a number with its unit (mm, cm, m, in, ft, deg or rad),
 *   not an expression with variables. A mate or mate connector given `parameters` is refused: give it
 *   `settings`. A width mate has no settings to edit: make it again to change it.
 * - `rename` renames a mate, a mate connector or a folder. Onshape does not rename an instance.
 * - `move` takes an instance to a point, keeping how it is turned. Mates and fixing can hold it.
 *   With `into` it puts an instance or mate last in a folder, and with `after` right after another
 *   instance, mate or folder, in the same folder as that one.
 * - `folder` makes a folder holding instances and folders, or one in the mate list holding mates,
 *   mate connectors and relations, and `unpack` takes a folder away, leaving what it held where it
 *   was. A folder holds things of one list only.
 * - `fix`, `unfix`, `hide` and `show` act on an instance; `delete` takes out any of the three.
 *   An instance of an Assembly cannot be fixed or unfixed: Onshape offers no fix for one.
 *   `hide` and `show` also take a mate, a mate connector, or `'origin'` for the Assembly's own
 *   origin, as the eye of its row does: saved in the workspace and seen by everyone in it.
 *   Delete a mate and the connectors on an instance before the instance.
 * - `configure` sets the configuration an instance uses: a `ConfigurationValue` for each input
 *   named, as `assembly.configuration` gives them. Inputs left out keep their values.
 * - `suppress` and `unsuppress` act on an instance, a mate, a group, a pattern or a mirror.
 * - `group` makes the instances it holds move as one, as Onshape's Group does.
 * - `pattern` copies instances `count` times in all, seeds included: `linear` along an edge of an
 *   instance, `distance` apart, or `circular` round an edge, over `angle`, a full turn if left out.
 * - `mirror` copies instances across a plane through a face of an instance.
 * - `relation` ties mates together, as Onshape's Mate relation does: `gear` turns one revolute or
 *   cylindrical mate with another, `ratio` times as far; `linear` slides one mate with another,
 *   `ratio` times as far; `rackAndPinion` turns a revolute with a slider, which moves `perTurn` for
 *   each turn; and `screw` makes one cylindrical mate move `perTurn` along for each turn. The
 *   second mate moves against the first, as meshed gears turn, and a screw moves back as it turns
 *   forward; `reverse` turns that round. A relation is a mate in `delete`, `suppress`, `rename`
 *   and `edit`, and `assembly.tree` lists it in `relations`.
 * - `replicate` copies `seeds` onto each face of the `targets` that matches the face `mate` holds
 *   the seeds to, mated as the seeds are, as Onshape's Replicate does with faces in parts. `mate`
 *   must hold a face, so it is a mate made in Onshape: a mate `assembly.change` makes holds origins
 *   and connectors, and Onshape refuses to replicate from it.
 * - `drive` moves a mate to the values `to` gives, as typing a value on a mate in the 3D view does,
 *   and Onshape moves instances to solve it. Values left out stay as they are. A suppressed mate is
 *   refused; unsuppress it earlier in the same step to drive it.
 * - `update` moves an instance that is `outOfDate` to the newest version of the document it comes
 *   from, as the Reference manager's selective update does. An instance already at the newest
 *   version is left as it is. One that follows a tab of this workspace, standard content, or one
 *   from a revision is refused.
 *
 * A pattern, mirror or replicate is known by its id, which the step answers in `added` and under its
 * `ref`, and `assembly.tree` lists in `patterns`; `delete` and `suppress` take it.
 *
 * A part from a configured Part Studio is inserted in the `configuration` asked for: a
 * `ConfigurationValue` for each input; inputs left out take their defaults.
 *
 * Standard content takes its `configuration` by the dialog's names or Onshape's ids for its
 * parameters, such as `{ Size: 'M8', Finish: 'Zinc' }`. cadflow sets the lists and text; the rest,
 * such as material, keep the component's defaults. Its lengths are lists too, so a number names
 * the option written as that number, such as `{ Length: 3 }`. A name Onshape does not offer at any level is
 * refused before anything is made, with the names it does offer.
 *
 * A step reads what it inserts or replaces with from Onshape once, however many times it uses it, so
 * forty bolts of one size cost the reads of one. Onshape limits how often an account reads standard
 * content. When it answers that this account has asked too much, the step throws `busy` at once,
 * and the message says how long Onshape asks you to wait.
 */
export type AssemblyChange =
  | { insert: InsertSource & { at?: Point; onto?: Connector; ref?: string } }
  | { replace: string; with: InsertSource; all?: boolean }
  | { suppress: string }
  | { unsuppress: string }
  | { group: { holds: string[]; name?: string; ref?: string } }
  | { pattern: { type: 'linear'; seeds: string[]; direction: InstanceEntity; distance: string; count: number; ref?: string } }
  | { pattern: { type: 'circular'; seeds: string[]; axis: InstanceEntity; angle?: string; count: number; ref?: string } }
  | { mirror: { seeds: string[]; plane: InstanceEntity; ref?: string } }
  | { mate: { type: MateType; between: [Connector, Connector]; name?: string; ref?: string } & MateSettings }
  | { mate: { type: 'tangent'; between: [InstanceEntity, InstanceEntity]; name?: string; ref?: string } & TangentSettings }
  | { mate: { type: 'width'; tab: [Connector, Connector]; width: [Connector, Connector]; name?: string; ref?: string } }
  | { relation: { type: RelationType; mates: string[]; ratio?: number; perTurn?: string; reverse?: boolean; name?: string; ref?: string } }
  | { replicate: { seeds: string[]; mate: string; targets: string[]; ref?: string } }
  | { drive: string; to: MateValues }
  | { connector: { on: string | Connector; name?: string; ref?: string } & ConnectorSettings }
  | { edit: string; parameters: Parameters }
  | { edit: string; settings: (MateSettings & { type?: MateType }) | TangentSettings | ConnectorSettings }
  | { rename: string; name: string }
  | { move: string; to: Point }
  | { move: string; into: string }
  | { move: string; after: string }
  | { fix: string }
  | { unfix: string }
  | { hide: string }
  | { show: string }
  | { delete: string }
  | { configure: string; values: { [input: string]: ConfigurationValue } }
  | { update: string }
  | { folder: { name: string; holds: string[]; ref?: string } }
  | { unpack: string };

/**
 * An instance in the Assembly on screen: at its top, in one of its folders, or inside an instance
 * of another Assembly. Every instance's `position` and `axes` are in the frame of the Assembly on
 * screen, wherever it sits.
 */
export interface Instance {
  /** Its id, which stays the same when it moves. */
  id: string;
  /**
   * The ids of the instances from the top of the Assembly down to it, ending with its own, as an
   * `Item`'s `path` names them. Folders are not in it.
   */
  path: string[];
  /** The name shown in the instance list, such as `Part 1 <1>`. */
  name: string;
  /** Where it comes from. `assembly.configuration` reads the configuration it is in. */
  source: PartSource;
  /**
   * Whether it comes from a version of a document that has a newer version, as Onshape's instance
   * list marks it. Onshape checks a moment after the Assembly opens, and false until then.
   * `assembly.change` with `update` moves it to the newest version.
   */
  outOfDate: boolean;
  /** Where its origin is, in millimeters. */
  position: Point;
  /**
   * Which way its own x, y and z axes point, as unit vectors. With `position` they place every
   * point of its part: a point `p` of the part is at `position + p[0] * x + p[1] * y + p[2] * z`.
   */
  axes: { x: Point; y: Point; z: Point };
  /** Whether it is fixed where it is. */
  fixed: boolean;
  /** Whether it is hidden in the 3D view. */
  hidden: boolean;
  /** Whether it is suppressed. */
  suppressed: boolean;
  /** The id of the folder it is in, or null at the top. */
  folder: string | null;
  /** For an instance of an Assembly, the instances in it, in the order of its instance list. An instance of a part has none: check that it is there before going through it. */
  instances?: Instance[];
}

/** A mate in the Assembly on screen. */
export interface Mate {
  /** Its feature id, which stays the same when it is renamed. */
  id: string;
  /** The name shown in the mate list, such as `Fastened 1`. */
  name: string;
  /** Its kind, or `other` for a kind of Onshape's that cadflow does not name. */
  type: MateType | 'tangent' | 'width' | 'other';
  /** Whether it solved, with a warning, failed or is suppressed. */
  state: FeatureState;
  /** Onshape's message about it, if it has one. */
  message?: string;
  /** The ids of the instances each of its two connectors sits on, or null where Onshape does not say. */
  instances: (string | null)[];
  /** Whether it is hidden, as the eye of its row in the mate list sets it. */
  hidden: boolean;
  /** The id of the mate list's folder it is in, or null at the top. */
  folder: string | null;
}

/** A mate connector at the top of the Assembly on screen. */
export interface MateConnector {
  /** Its feature id, which stays the same when it is renamed. */
  id: string;
  /** The name shown in the mate list, such as `Mate connector 1`. */
  name: string;
  /** The id of the instance it sits on, or null on the Assembly's origin or where Onshape does not say. */
  instance: string | null;
  /** Whether it built, built with a warning, failed or is suppressed. */
  state: FeatureState;
  /** Onshape's message about it, if it has one. */
  message?: string;
  /** Whether it is hidden, as the eye of its row in the mate list sets it. */
  hidden: boolean;
  /** The id of the mate list's folder it is in, or null at the top. */
  folder: string | null;
}

/** A mate relation in the Assembly on screen. */
export interface MateRelation {
  /** Its feature id, which stays the same when it is renamed. */
  id: string;
  /** The name shown in the mate list, such as `Relation 1`. */
  name: string;
  /** Its kind. */
  type: RelationType;
  /** The ids of the mates it ties together. */
  mates: string[];
  /** Whether it solved, with a warning, failed or is suppressed. */
  state: FeatureState;
  /** Onshape's message about it, if it has one. */
  message?: string;
  /** The id of the mate list's folder it is in, or null at the top. */
  folder: string | null;
}

/** What `assembly.tree` answers: what is in the Assembly, at the top and in folders. */
export interface AssemblyTree {
  /** The Assembly's own origin: whether it is hidden, as the eye of its row in the instance list sets it. */
  origin: { hidden: boolean };
  /** The instances at the top and in its folders, in the order of the instance list. */
  instances: Instance[];
  /** The mates, in the order of the mate list. */
  mates: Mate[];
  /** The mate connectors made in the Assembly itself. */
  connectors: MateConnector[];
  /** The mate relations, in the order of the mate list. */
  relations: MateRelation[];
  /** The folders of the instance list. */
  folders: Folder[];
  /** The folders of the mate list. */
  mateFolders: Folder[];
  /** The patterns, mirrors and replicates, which `suppress`, `unsuppress` and `delete` take by their ids. */
  patterns: AssemblyPattern[];
}

/**
 * A face or edge of an instance as `assembly.mate` and `assembly.connector` read it back: the
 * instance's id, or for one inside a sub-assembly its path from the top. Onshape answers no id for
 * the face or edge, so only its instance is known.
 */
export type EntityRead = { instance: string } | { path: string[] };

/**
 * Where a mate or mate connector attaches, as `assembly.mate` and `assembly.connector` read it
 * back: a `Connector`, but a point Onshape infers comes back as its instance, or the path to it
 * inside a sub-assembly, and `at` only, as Onshape answers no id for the face, edge or vertex.
 */
export type ConnectorRead = Exclude<Connector, { at: InferredPoint }> | { instance: string; at: InferredPoint } | { path: string[]; at: InferredPoint };

/**
 * What `assembly.mate` answers: a mate's sides and settings, in the shapes `assembly.change` takes
 * them. A side Onshape holds in a way cadflow does not name is null.
 */
export type MateDetails =
  | ({ id: string; name: string; type: MateType; between: [ConnectorRead | null, ConnectorRead | null] } & Required<Pick<MateSettings, 'flip' | 'reorient' | 'offset'>> & { rotation: Rotation | null; limits: { x?: MateLimit; y?: MateLimit; z?: MateLimit; angle?: MateLimit; cone?: number } | null })
  | ({ id: string; name: string; type: 'tangent'; between: [EntityRead | null, EntityRead | null] } & Required<TangentSettings>)
  | { id: string; name: string; type: 'width'; tab: [ConnectorRead | null, ConnectorRead | null]; width: [ConnectorRead | null, ConnectorRead | null] };

/** What `assembly.connector` answers: where a mate connector made in the Assembly sits, and its settings. */
export interface ConnectorDetails {
  /** Its feature id. */
  id: string;
  /** Its name. */
  name: string;
  /** Where it sits, or null where Onshape holds it in a way cadflow does not name. */
  on: ConnectorRead | null;
  /** How far it is moved along its own axes, in millimeters. */
  offset: Point;
  /** How it is turned, or null when it is not. */
  rotation: Rotation | null;
  /** Whether its z axis is turned round. */
  flip: boolean;
  /** Where its x axis points. */
  reorient: '+x' | '+y' | '-x' | '-y';
  /** The faces or edges its axes are lined up with, or null when they are not. */
  align: { primary?: EntityRead; secondary?: EntityRead } | null;
  /** The face it sits halfway to, or null. */
  between: EntityRead | null;
}

/** A pattern, mirror or replicate in an Assembly. */
export interface AssemblyPattern {
  /** Its id. */
  id: string;
  /** Its name, such as `Linear pattern 1`. */
  name: string;
  /** Whether it builds, is suppressed or fails. */
  state: FeatureState;
  /** Onshape's message when it has one. */
  message?: string;
}

/**
 * A step about to be sent to Onshape, as `model.changing` carries it: the changes, as the package
 * wrote them, for the place they go to. A handler can pass on changed ones.
 */
export type ModelChangingEvent =
  | { place: 'partStudio'; changes: Change[]; package: string }
  | { place: 'assembly'; changes: AssemblyChange[]; package: string }
  | { place: 'variableStudio'; changes: VariableStudioChange[]; package: string };

/** Who ran one of your commands, as the second argument of its code tells. */
export interface CommandInfo {
  /** The package whose code ran it with `commands.run`, such as `initech.report`. Absent when the person or an outside program ran it. */
  package?: string;
}

/** What `commands.run` answers once the command ran, or once a package in its chain stopped it. */
export interface CommandRun {
  /** What the command answered, or the answer of the package that stopped it. Absent when it answered nothing. */
  result?: Json;
  /** The package that stopped the command before it ran, if one did. */
  stoppedBy?: string;
}

/**
 * Your package's commands. The manifest declares each one, with its id, title, places and keys,
 * and your code hands cadflow the code that runs it. Your code can run a command too: one of yours,
 * or another package's that your manifest's `needs` lists.
 */
export interface Commands {
  /**
   * Gives cadflow the code to run for one of your package's commands. cadflow runs it when the
   * person presses the command's key or picks it in the palette, when an outside program runs it,
   * or when a package's code runs it with `commands.run`: page code in the active tab, the tab its
   * caller named, or the tab the calling package's code runs in; host code in your host. The code
   * gets the command's arguments: those its caller gave, as changed by any package on the way, or
   * an empty object, and who ran it. When the manifest gives the command `args`, cadflow fills in
   * its `defaults` and checks the arguments first, so the code gets only arguments that fit. What
   * the code returns, as JSON, is the command's answer to outside control; when the manifest gives
   * a `result`, an answer that does not fit fails the command with `invalid-result`. If it throws,
   * the command fails with the error's message. A command in page code has no time limit. It ends
   * when its code returns or throws, when its tab closes or loads again, when your package stops,
   * or when the person runs Stop what is running, which fails it with `canceled`: cadflow does not
   * stop its code then, and drops what it returns later. Handing over the same id again replaces
   * the code. A command that is not in the manifest never runs.
   * @places onshape, app
   * @throws not-yours The id does not start with your package's id.
   * @throws invalid-args The id is a panel's show or close command, which cadflow runs itself: draw the panel with `screen.panel`.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.commands.handle('acme.count', async () => {
   *   const features = await cadflow.partStudio.features();
   *   cadflow.notify(`This Part Studio has ${features.length} features.`);
   *   return { features: features.length };
   * });
   *
   * cadflow.commands.handle('acme.turn', async (args, info) => {
   *   const view = typeof args.view === 'string' ? args.view : cadflow.settings.get('acme.view');
   *   await cadflow.view.turnTo(view === 'top' ? 'top' : 'isometric');
   *   if (info.package) cadflow.log(`${info.package} turned the view.`);
   *   return { view };
   * });
   */
  handle(id: string, run: (args: { [key: string]: Json }, info: CommandInfo) => unknown): void;
  /**
   * Runs a command as the palette would, through its chain, and answers what it answered. It runs
   * one of your package's own commands, with the show and close commands cadflow makes for your
   * panels and tabs, or another package's command that your manifest's `needs` lists under that
   * package's `commands`. The person sees each such command before turning your package on, and a
   * release that runs one more waits for them to agree. It runs for whoever your code works for, an
   * outside program or the person, and the command's code learns that your package ran it.
   *
   * Arguments and the answer are checked against the command's manifest, as they are for anyone
   * who runs it. A package that stops the command in its chain does not make the call fail: the
   * answer names it in `stoppedBy`, with its answer in `result`.
   *
   * A command for an Onshape document runs in a tab. From page code it runs in the tab your code
   * runs in, whichever is on screen. From host code and your own tab it runs in the tab `tab` names,
   * or else the document in the focused pane of cadflow's main window: while your own tab is the
   * one in that pane there is none, even with a document on screen in another pane, and the call
   * fails with `not-available`. A command that works anywhere takes no tab and runs in its
   * package's host. Packages hear of it in the active tab, wherever your code runs. A call your
   * code makes for an outside program waits until the command's package has started in the tab
   * and Onshape has opened the document; one made for the person runs at once or fails.
   *
   * Use a command for an action, something the person could ask for themselves. To ask another
   * package for data, call one of its functions with `functions.call`.
   * @places onshape, app, tab
   * @throws command-not-found Your package declares no command with that id.
   * @throws not-needed The command is another package's, and your manifest's `needs` does not list it.
   * @throws protected The command is one no package may run: cadflow's own, or one only the person runs.
   * @throws package-off The package the command belongs to is off, or stopped in the tab before the command finished. What the command did before that stays done.
   * @throws cycle Your package's earlier call of the command from the same Onshape tab, or from your host for the same tab, is still running, as when commands run each other in a loop. Calls from your own tab are never refused this way.
   * @throws revoked Your package was turned off or reloaded before the command ran.
   * @throws invalid-args The arguments do not fit the command, or `tab` is not a tab's id or was given from page code. The message names each that is wrong.
   * @throws missing-args The command needs arguments you did not give. The message names each.
   * @throws invalid-result The command's code answered something its manifest does not allow.
   * @throws wrong-place The command does not work in the tab it would run in. The message names where it works.
   * @throws not-in-tab You named a tab for a command that works anywhere.
   * @throws not-available There is no tab for it to run in, or its package's host is off. Or, for a call made for the person, the document has not opened or the command's package has not started there; for any call, that package failed to start there or waits for another package, or another tab came on screen while a call that named no tab waited.
   * @throws target-changed The tab loaded again, or moved to another element, while the command's chain ran.
   * @throws command-changed The command changed while it waited to run, as when its package reloads.
   * @throws refused You refused a change it would make for an outside program.
   * @throws canceled A package's handler stopped the command's step of changes, or the person ran Stop what is running. The message names which.
   * @throws off From page code: your package was turned off or stopped while it waited.
   * @throws failed The command's code failed, or its tab closed, loaded again or crashed, or its package's host stopped, before it finished. The message says why.
   * @example
   * // The manifest: "needs": [{ "id": "acme.edges", "commands": ["acme.edges.short"] }]
   * const { result, stoppedBy } = await cadflow.commands.run('acme.edges.short', { under: 2 });
   * if (stoppedBy) cadflow.notify(`${stoppedBy} stopped the search.`);
   * else cadflow.log('Short edges:', result);
   */
  run(id: string, args?: { [key: string]: Json }, options?: { tab?: number }): Promise<CommandRun>;
}

/** Your package's settings, which the manifest declares and the person changes, and your code can change too. */
export interface Settings {
  /**
   * Answers a setting's value now: the person's value, or the manifest's default. A package sees
   * only its own settings. In your own tab, read it with `cadflow.settings.read`.
   * @places onshape, app
   * @throws setting-not-found Your manifest declares no setting with that id.
   * @throws not-available You called it in your package's own tab, or the setting is a secret, which only `cadflow.secrets.get` reads, in host code.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const view = cadflow.settings.get('acme.view');
   * cadflow.log(`The view to turn to is ${view}.`);
   */
  get(id: string): SettingValue;
  /**
   * Answers a setting's value, as `cadflow.settings.get` does in page code and host code: the
   * person's value, or the manifest's default. A package sees only its own settings.
   * @places tab
   * @throws setting-not-found Your manifest declares no setting with that id.
   * @throws package-off Your package stopped while the tab was open.
   * @throws not-available You called it outside your package's own tab, or the setting is a secret, which only `cadflow.secrets.get` reads, in host code.
   * @example
   * const view = await cadflow.settings.read('acme.view');
   * cadflow.log(`The view to turn to is ${view}.`);
   */
  read(id: string): Promise<SettingValue>;
  /**
   * Changes one of your settings, as the person would on the **Settings** screen, and answers the
   * value saved. It is saved to `settings.json` and the **Settings** screen shows it. Once this
   * answers, `settings.get` reads the new value in every Onshape document tab and your host,
   * `settings.read` reads it in your own tab, and every tab hears `setting.changed`. A folder
   * setting gives your host that folder, so only the person chooses one. A secret is set with
   * `cadflow.secrets.set`.
   * @places onshape, app
   * @throws setting-not-found Your manifest declares no setting with that id.
   * @throws invalid-value The value is not one the setting takes.
   * @throws not-allowed The setting is a folder setting or a secret.
   * @throws not-saved `settings.json` could not be written. The message says why.
   * @throws invalid-args The value is not true or false, a number, a text or a list of texts.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const on = await cadflow.settings.set('acme.announce', !cadflow.settings.get('acme.announce'));
   * cadflow.notify(on ? 'Acme announces again.' : 'Acme stays quiet.');
   */
  set(id: string, value: SettingValue): Promise<SettingValue>;
}

/**
 * Your package's secrets: an API key or a token the person gives it. A setting of type `secret`
 * in your manifest is one. cadflow keeps it encrypted with the system's key store, never in
 * `settings.json`, and only your host reads it back. `cadflow.settings.get` and `setting.changed`
 * never carry it, and the **Settings** screen shows only whether one is saved. No event follows a
 * change to a secret, so read it with `cadflow.secrets.get` each time you use it: the person may
 * have replaced or cleared it since.
 */
export interface Secrets {
  /**
   * Answers your secret, or null while none is saved.
   * @places app
   * @throws setting-not-found Your manifest declares no secret with that id.
   * @throws not-available Page code called it, since only your host reads a secret, or cadflow could not open the saved secrets when it started. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const token = await cadflow.secrets.get('acme.token');
   * if (!token) cadflow.notify('Acme needs its token: add it on the Settings screen.');
   */
  get(id: string): Promise<string | null>;
  /**
   * Saves your secret, as host code does with a token it gets from signing in, or clears it with
   * null. Page code can only clear one, say from a "Sign out" button in your panel: anything typed
   * in a tab, Onshape's code and every other package's can hear, so the person types a secret on
   * the **Settings** screen instead.
   * @places onshape, app
   * @throws setting-not-found Your manifest declares no secret with that id.
   * @throws not-allowed Page code gave a value rather than null.
   * @throws invalid-args The value is not a text of at most 4000 characters, or null.
   * @throws not-saved The system has no key store, it would not save the secret, or cadflow could not open the saved secrets when it started. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * await cadflow.secrets.set('acme.token', null);
   * cadflow.notify('Acme forgot its token.');
   */
  set(id: string, value: string | null): Promise<null>;
}

/** Your package's own tabs, each showing a page you want the person to see. */
export interface Tabs {
  /**
   * Opens an HTTP or HTTPS address in a new tab, shows it, and answers the tab's id, as `tab.closing`
   * names it. An Onshape document's address opens the document, with your package's code in it.
   * @places onshape, app
   * @throws invalid-args The address cannot be read, or is not HTTP or HTTPS.
   * @throws not-allowed Ten tabs your package opened are still open. Code that opens a document as
   * your package starts runs again in that document's tab, so it would open another, and another.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const tab = await cadflow.tabs.open('https://example.com/quote');
   * cadflow.log(`The quote opened in tab ${tab}.`);
   */
  open(url: string): Promise<number>;
}

/** A command about to run, as `command.running` carries it. */
export interface CommandEvent {
  /** The command's id, such as `acme.count` or `tabs.new`. */
  command: string;
  /** The arguments it runs with. A handler can pass on changed ones. Most of cadflow's own take none; the rest take an id, such as a tab's. */
  args: { [key: string]: Json };
  /** Who asked for it at first. */
  source: CommandSource;
  /** The package whose code ran it with `commands.run`. `source` is then `outside` while the package works for a paired program, and otherwise `shell`. */
  package?: string;
}

/** A command that finished, as `command.finished` carries it. */
export interface CommandFinishedEvent {
  /** The command's id. */
  command: string;
  /** The arguments it was asked to run with, before any handler changed them. */
  args: { [key: string]: Json };
  /** Who asked for it at first. */
  source: CommandSource;
  /** The package whose code ran it with `commands.run`. `source` is then `outside` while the package works for a paired program, and otherwise `shell`. */
  package?: string;
  /** What it answered, if it answered anything. */
  result?: Json;
  /** Why it failed, if it failed. */
  error?: { code: string; message: string };
  /** The package that stopped it before it ran, if one did. Then `result` is that package's answer. */
  stoppedBy?: string;
}

/**
 * The events, by name, with what each carries: cadflow's, and those of the packages whose types you
 * saved beside your code, which `packages.docs` makes. A before-event, one of `BeforeEventName`,
 * happens just before something, and its handlers run as a chain that can change or stop it. The
 * rest happened already, and each handler is told.
 */
export interface EventMap extends PackageEvents {
  /** Before: a command is about to run, asked for by a key, the shell, an outside program or a package's code. A command for an Onshape document runs in the active tab, the tab its caller named or, from a package's page code, that code's tab; one that works anywhere is heard in the active tab. The commands that manage packages, such as `packages.turnOff`, skip it, and so do Stop what is running, `app.stop`, and closing a tab, reopening one and quitting cadflow, so no package can stop one; and so do those only the person runs. */
  'command.running': CommandEvent;
  /** After: a command finished, with its result or its error. Told where its `command.running` was: for a command for an Onshape document, the active tab, the tab its caller named or a package's page code's tab, and for one that works anywhere, the active tab. For every command but those only the person runs. */
  'command.finished': CommandFinishedEvent;
  /** After: the tab is closing, because the person or a program asked. Nothing a package does keeps it open, so save what matters as the person works. `tab` is its id in `tabs.list`. */
  'tab.closing': { tab: number };
  /** After: the person moved to another kind of tab of the document, such as from a Part Studio to an Assembly. `none` is before Onshape has the document open. */
  'place.changed': { place: Exclude<Place, 'tab'> | 'none'; previous: Exclude<Place, 'tab'> | 'none' };
  /** After: a tab finished opening a document. Told in every tab; `inThisTab` says whether it was this one. */
  'document.opened': { documentId: string; inThisTab: boolean };
  /** After: another tab left a document, by going elsewhere or closing. Told in every other tab, so `inThisTab` is false. */
  'document.closed': { documentId: string; inThisTab: boolean };
  /** After: one of your package's settings changed, on the **Settings** screen, in `settings.json`, or by your own code with `settings.set`. */
  'setting.changed': { id: string; value: SettingValue };
  /** After: a package was turned on or off. A package turned off has stopped in every tab first, so it does not hear this itself. */
  'package.changed': { package: string; on: boolean };
  /** After: what is selected in the Part Studio or Assembly on screen changed. `ids` are Onshape's ids of what is selected. */
  'selection.changed': { ids: string[] };
  /** After: what is under the pointer in the 3D view changed, at most once a frame. `over` is Onshape's id of it, or null. */
  'pointer.moved': { over: string | null };
  /** Before: a package, or an outside program as the package `outside`, is about to change the Part Studio, Assembly or Variable Studio on screen, with `partStudio.change`, `assembly.change` or `variableStudio.change`; `place` says which. Pass on changed `changes`, or stop the step, which then fails with `canceled`. */
  'model.changing': ModelChangingEvent;
  /** After: the model on screen changed: an edit or an undo, by anyone and in any tab of the document, as one an Assembly uses, or a configuration switch. */
  'model.changed': { elementId: string };
  /**
   * After: one of Onshape's feature dialogs opened in the Part Studio or Assembly on screen, for a
   * new feature or an edit, such as Extrude, a sketch or a mate, and its rows show. A dialog with no
   * rows is not told. To add a row of your own to it, use `screen.dialogRow`, which cadflow places
   * and checks. cadflow checks each dialog that opens and tells it only once it is as cadflow
   * expects. If one never is, or stops being so, the event stops coming and the person is told
   * once that part of cadflow is off; Onshape's dialog stays open and works as before.
   */
  'dialog.opened': OpenDialog;
}

/** The name of one of cadflow's events. */
export type EventName = keyof EventMap;

/** The events whose handlers run as a chain, just before something happens. */
export type BeforeEventName = 'command.running' | 'model.changing' | keyof PackageBeforeEvents;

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
  /** The same as `cadflow.document.name()`. */
  'cadflow.document.name': { args: Record<string, never>; result: string };
  /** The same as `cadflow.document.units()`. */
  'cadflow.document.units': { args: Record<string, never>; result: Units };
  /** The same as `cadflow.document.tabs()`. */
  'cadflow.document.tabs': { args: Record<string, never>; result: DocumentTab[] };
  /** The same as `cadflow.document.workspaces()`. */
  'cadflow.document.workspaces': { args: Record<string, never>; result: DocumentWorkspace[] };
  /** The same as `cadflow.document.switchWorkspace(workspace)`. */
  'cadflow.document.switchWorkspace': { args: { workspace: string }; result: { workspaceId: string } };
  /** The same as `cadflow.document.branch(version, name)`. */
  'cadflow.document.branch': { args: { version: string; name: string }; result: { workspaceId: string } };
  /** The same as `cadflow.document.deleteWorkspace(workspace)`. */
  'cadflow.document.deleteWorkspace': { args: { workspace: string }; result: void };
  /** The same as `cadflow.document.addVariableStudio()`. */
  'cadflow.document.addVariableStudio': { args: Record<string, never>; result: { elementId: string; name: string } };
  /** The same as `cadflow.document.addFeatureStudio(name)`. */
  'cadflow.document.addFeatureStudio': { args: { name?: string }; result: { elementId: string; name: string } };
  /** The same as `cadflow.document.showTab(tab)`. */
  'cadflow.document.showTab': { args: { tab: string }; result: DocumentTab };
  /** The same as `cadflow.documents.find(options)`. */
  'cadflow.documents.find': { args: { search?: string; limit?: number }; result: OtherDocument[] };
  /** The same as `cadflow.documents.versions(document)`. */
  'cadflow.documents.versions': { args: { document: string }; result: DocumentVersion[] };
  /** The same as `cadflow.documents.contents(document, version)`. */
  'cadflow.documents.contents': { args: { document: string; version: string }; result: VersionTab[] };
  /** The same as `cadflow.document.import(file, options)`. */
  'cadflow.document.import': { args: ImportOptions & { file: FileToImport }; result: ImportResult };
  /** The same as `cadflow.variableStudio.variables()`. */
  'cadflow.variableStudio.variables': { args: Record<string, never>; result: Variable[] };
  /** The same as `cadflow.variableStudio.change(changes, { tab })`. */
  'cadflow.variableStudio.change': { args: { changes: VariableStudioChange[]; tab?: string }; result: ChangeResult };
  /** The same as `cadflow.featureStudio.read()`. */
  'cadflow.featureStudio.read': { args: Record<string, never>; result: FeatureStudioText };
  /** The same as `cadflow.featureStudio.write(text, options)`. */
  'cadflow.featureStudio.write': { args: { text: string; version?: string; tab?: string }; result: FeatureStudioWritten };
  /** The same as `cadflow.partStudio.features()`. */
  'cadflow.partStudio.features': { args: Record<string, never>; result: Feature[] };
  /** The same as `cadflow.partStudio.feature(id)`. */
  'cadflow.partStudio.feature': { args: { id: string }; result: FeatureDetails };
  /** The same as `cadflow.partStudio.sketch(id)`. */
  'cadflow.partStudio.sketch': { args: { id: string }; result: SketchRead };
  /** The same as `cadflow.partStudio.parts()`. */
  'cadflow.partStudio.parts': { args: Record<string, never>; result: Part[] };
  /** The same as `cadflow.partStudio.geometry(ids)`. */
  'cadflow.partStudio.geometry': { args: { ids: string[] }; result: (Item | null)[] };
  /** The same as `cadflow.partStudio.partGeometry(part)`. */
  'cadflow.partStudio.partGeometry': { args: { part: string }; result: PartGeometry };
  /** The same as `cadflow.partStudio.folders()`. */
  'cadflow.partStudio.folders': { args: Record<string, never>; result: Folder[] };
  /** The same as `cadflow.partStudio.configuration()`. */
  'cadflow.partStudio.configuration': { args: Record<string, never>; result: Configuration };
  /** The same as `cadflow.partStudio.featureTypes()`. */
  'cadflow.partStudio.featureTypes': { args: Record<string, never>; result: FeatureType[] };
  /** The same as `cadflow.partStudio.source()`. */
  'cadflow.partStudio.source': { args: Record<string, never>; result: string };
  /** The same as `cadflow.partStudio.problems()`. */
  'cadflow.partStudio.problems': { args: Record<string, never>; result: { problems: ScriptProblem[]; console: string } };
  /** The same as `cadflow.partStudio.tableTypes()`. */
  'cadflow.partStudio.tableTypes': { args: Record<string, never>; result: TableType[] };
  /** The same as `cadflow.partStudio.table(type, options)`. */
  'cadflow.partStudio.table': { args: TableOptions & { type: string }; result: TableResult };
  /** The same as `cadflow.partStudio.measure(ids)`. */
  'cadflow.partStudio.measure': { args: { ids: string[] }; result: Measurement[] };
  /** The same as `cadflow.partStudio.massProperties(parts)`. */
  'cadflow.partStudio.massProperties': { args: { parts?: string[] }; result: MassProperties };
  /** The same as `cadflow.partStudio.change(changes, { tab })`. */
  'cadflow.partStudio.change': { args: { changes: Change[]; tab?: string }; result: ChangeResult };
  /** The same as `cadflow.partStudio.export(options)`. */
  'cadflow.partStudio.export': { args: PartStudioExportOptions; result: ExportedFile };
  /** The same as `cadflow.assembly.tree()`. */
  'cadflow.assembly.tree': { args: Record<string, never>; result: AssemblyTree };
  /** The same as `cadflow.assembly.configuration(instance)`. */
  'cadflow.assembly.configuration': { args: { instance: string }; result: Configuration };
  /** The same as `cadflow.assembly.mateValues(mate)`. */
  'cadflow.assembly.mateValues': { args: { mate: string }; result: MateValues };
  /** The same as `cadflow.assembly.mate(mate)`. */
  'cadflow.assembly.mate': { args: { mate: string }; result: MateDetails };
  /** The same as `cadflow.assembly.connector(connector)`. */
  'cadflow.assembly.connector': { args: { connector: string }; result: ConnectorDetails };
  /** The same as `cadflow.assembly.billOfMaterials()`. */
  'cadflow.assembly.billOfMaterials': { args: Record<string, never>; result: BillOfMaterialsRow[] };
  /** The same as `cadflow.assembly.measure(entities)`. */
  'cadflow.assembly.measure': { args: { entities: InstanceEntity[] }; result: Measurement[] };
  /** The same as `cadflow.assembly.geometry(items)`. */
  'cadflow.assembly.geometry': { args: { items: InstanceEntity[] }; result: (Item | null)[] };
  /** The same as `cadflow.assembly.partGeometry(instance)`. */
  'cadflow.assembly.partGeometry': { args: { instance: string } | { path: string[] }; result: PartGeometry };
  /** The same as `cadflow.assembly.massProperties(instances)`. */
  'cadflow.assembly.massProperties': { args: { instances?: InstanceRef[] }; result: MassProperties };
  /** The same as `cadflow.assembly.change(changes, { tab })`. */
  'cadflow.assembly.change': { args: { changes: AssemblyChange[]; tab?: string }; result: ChangeResult };
  /** The same as `cadflow.assembly.export(options)`. */
  'cadflow.assembly.export': { args: ExportOptions; result: ExportedFile };
  /** The same as `cadflow.view.turnTo(view)`. */
  'cadflow.view.turnTo': { args: { view: StandardView }; result: void };
  /** The same as `cadflow.view.fit()`. */
  'cadflow.view.fit': { args: Record<string, never>; result: void };
  /** The same as `cadflow.view.camera()`. */
  'cadflow.view.camera': { args: Record<string, never>; result: Camera };
  /** The same as `cadflow.view.setCamera(camera)`. */
  'cadflow.view.setCamera': { args: { camera: Partial<Pick<Camera, 'perspective' | 'height'>> & Pick<Camera, 'eye' | 'direction' | 'up'> }; result: Camera };
  /** The same as `cadflow.view.namedViews()`. */
  'cadflow.view.namedViews': { args: Record<string, never>; result: string[] };
  /** The same as `cadflow.view.showNamedView(name)`. */
  'cadflow.view.showNamedView': { args: { name: string }; result: void };
  /** The same as `cadflow.view.renderMode()`. */
  'cadflow.view.renderMode': { args: Record<string, never>; result: RenderMode | 'analysis' };
  /** The same as `cadflow.view.setRenderMode(mode)`. */
  'cadflow.view.setRenderMode': { args: { mode: RenderMode }; result: RenderMode };
  /** The same as `cadflow.view.section()`. */
  'cadflow.view.section': { args: Record<string, never>; result: SectionPlane[] };
  /** The same as `cadflow.view.setSection(planes)`. */
  'cadflow.view.setSection': { args: { planes: SectionPlane[] }; result: SectionPlane[] };
  /** The same as `cadflow.selection.items()`. */
  'cadflow.selection.items': { args: Record<string, never>; result: Selected[] };
  /** The same as `cadflow.selection.pointer()`. */
  'cadflow.selection.pointer': { args: Record<string, never>; result: { item: Selected | null; at: Point | null; ray: Ray | null } };
  /** The same as `cadflow.selection.edgeLengths()`. */
  'cadflow.selection.edgeLengths': { args: Record<string, never>; result: SelectedEdgeLengths };
  /** The same as `cadflow.model.observation()`. */
  'cadflow.model.observation': { args: Record<string, never>; result: Observation };
  /** The same as `cadflow.model.edgeLengths(edges, { observation })`. */
  'cadflow.model.edgeLengths': { args: { edges: EdgeRef[]; observation?: Observation }; result: EdgeLengths };
  /** The same as `cadflow.selection.set(ids, { add })`. */
  'cadflow.selection.set': { args: { ids: string[]; add?: boolean }; result: Selected[] };
  /** The same as `cadflow.view.highlight(items, options)`. */
  'cadflow.view.highlight': { args: { items: ViewItem[] | HighlightGroup[]; outline?: boolean; color?: string }; result: void };
  /** The same as `cadflow.view.isolate(items, options)`. */
  'cadflow.view.isolate': { args: { items: ViewItem[]; opacity?: number; internal?: boolean; selectable?: boolean }; result: void };
  /** The same as `cadflow.view.picture(options)`. */
  'cadflow.view.picture': { args: PictureOptions; result: Picture };
  /** The same as `cadflow.view.addShapes(shapes, { frame })`. The shapes end when the caller stops or the tab leaves its place. */
  'cadflow.view.addShapes': { args: { shapes: Shape | Shape[]; frame?: Frame }; result: { id: string } };
  /** The same as `cadflow.view.updateShapes(id, shapes, { frame })`. */
  'cadflow.view.updateShapes': { args: { id: string; shapes: Shape | Shape[]; frame?: Frame }; result: void };
  /** The same as `cadflow.view.moveShapes(id, frame)`. */
  'cadflow.view.moveShapes': { args: { id: string; frame: Frame }; result: void };
  /** The same as `cadflow.view.removeShapes(id)`. */
  'cadflow.view.removeShapes': { args: { id: string }; result: void };
  /** The same as `cadflow.onshape.commands()`. */
  'cadflow.onshape.commands': { args: Record<string, never>; result: OnshapeCommand[] };
  /** The same as `cadflow.onshape.run(id)`. */
  'cadflow.onshape.run': { args: { id: string }; result: { dialog: boolean } };
  /** The same as `cadflow.onshape.closeDialog()`. */
  'cadflow.onshape.closeDialog': { args: Record<string, never>; result: { closed: boolean } };
  /** The same as `cadflow.onshape.undo({ tab })`. */
  'cadflow.onshape.undo': { args: { tab?: string }; result: { entries: string[] } };
  /** The same as `cadflow.onshape.redo({ tab })`. */
  'cadflow.onshape.redo': { args: { tab?: string }; result: { entries: string[] } };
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
 * cadflow's toolkit, and cadflow checks each call's caller, arguments and answer against the
 * manifests.
 */
export interface Functions {
  /**
   * Gives cadflow the code for one of the functions your manifest declares. The code gets the
   * arguments, already checked against the manifest, and who called. What it returns, as JSON, is
   * the answer, and must fit the manifest. To fail on purpose, throw an error whose `code` is one of
   * the function's errors in the manifest: the caller gets that code. Any other error reaches the
   * caller as `failed`, except `refused`, the person refusing a change an outside program asked
   * for, which reaches the caller as it is. Handing over the same id again replaces the code.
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
   * such as `cadflow.view.fit`. One that needs the document, the tab on screen or anything else of
   * Onshape's page, called before Onshape has opened the document, waits for it however long that takes, and fails with `failed` if the tab
   * closes, loads again or leaves the documents first. Any other belongs to a package, which your manifest must list in
   * `needs`. cadflow checks the arguments against that package's manifest before its code runs.
   * A function in page code runs in this tab, and one in host code in its package's host. From
   * your own tab's page, a function in page code runs in the Onshape document on screen in
   * cadflow's main window, and a function of `cadflow` is not available. A function in page code
   * that host code or your own tab calls has no time limit: it runs until it answers, its tab
   * ends, its package stops, or the person runs Stop what is running, which fails the call with
   * an error whose code is `canceled`.
   * @places onshape, app, tab
   * @throws package-off The package is off, missing or broken, or has not started in the tab on screen.
   * @throws not-needed The calling package's manifest does not list the package in `needs`.
   * @throws function-not-found The package, or cadflow, offers no function with that id.
   * @throws invalid-args The arguments do not fit the function's manifest. The message names the field.
   * @throws no-handler The package runs, but its code has not handed cadflow the function.
   * @throws failed The function failed, or answered something its manifest does not allow.
   * @throws host-stopped The package's host stopped before it answered: it stopped by itself, stopped answering, or used too much memory. The next call starts it again.
   * @throws host-off The package's host stopped twice, or its code failed as it started, so cadflow left it off until the package changes or is turned off and on.
   * @throws not-available The tab on screen is not an Onshape document, the part of Onshape's page the function needs is off, or host code or a package's own tab called a toolkit function, which runs only in page code.
   * @throws off The calling package was turned off or stopped while its code still ran.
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
 * Any other file it reaches only when the person picks it, with `files.pick`.
 */
export interface Files {
  /**
   * Answers the full path of your data folder, `data/<your id>` in the user folder, or null when
   * your manifest does not ask for `data`. The folder stays when your package updates, and when
   * the person removes your package.
   * @places app
   * @throws not-available Page code called it: files exist only in host code.
   * @example
   * cadflow.log(`Acme keeps its files in ${cadflow.files.dataFolder()}.`);
   */
  dataFolder(): string | null;
  /**
   * Asks the person to pick a file in a dialog, titled with your package's name, and answers it, or
   * null when they cancel. A file picked to open you may only read; one picked to save you may write
   * and read. Files in cadflow's own user folder and browser profile are refused.
   * @places app
   * @throws not-allowed The person picked a file in cadflow's own folders. The message says which.
   * @throws busy A dialog of your package already shows.
   * @throws invalid-args A filter is not `{ name, extensions }`.
   * @throws not-available Page code called it: files exist only in host code.
   * @example
   * const file = await cadflow.files.pick({ title: 'Choose a parts list', filters: [{ name: 'Lists', extensions: ['csv'] }] });
   * if (file) cadflow.log(`${file.name} has ${(await cadflow.files.read(file)).split('\n').length} lines.`);
   */
  pick(options?: FilePickOptions): Promise<PickedFile | null>;
  /**
   * Reads a file, by path or as the person picked it, and answers its text, or its bytes as base64
   * when you give `{ as: 'base64' }`.
   * @places app
   * @throws not-allowed The file is outside your data folder and the folders the person chose.
   * @throws file-not-found There is no such file, or it was picked before your host last stopped.
   * @throws too-large The file is larger than 50 MB.
   * @throws invalid-args The path is not text, or `as` is not `text` or `base64`.
   * @throws not-available Page code called it: files exist only in host code.
   * @example
   * const folder = cadflow.settings.get('acme.folder');
   * if (folder) {
   *   const text = await cadflow.files.read(`${folder}/parts.csv`);
   *   cadflow.log(`parts.csv has ${text.split('\n').length} lines.`);
   * }
   */
  read(path: string | PickedFile, options?: { as?: 'text' | 'base64' }): Promise<string>;
  /**
   * Writes a file, by path or as the person picked it to save, replacing one that is there and
   * making the folders a path needs. Give `{ as: 'base64' }` to write bytes, such as a .glb or .stl,
   * from base64.
   * @places app
   * @throws not-allowed The file is outside your data folder and the folders the person chose, or in a folder you may only read, or the person picked it to open.
   * @throws file-not-found It was picked before your host last stopped.
   * @throws too-large The file would be larger than 50 MB.
   * @throws invalid-args The path is not text, `as` is not `text` or `base64`, or the text is not base64 when you said it is.
   * @throws not-available Page code called it: files exist only in host code.
   * @example
   * await cadflow.files.write('counts/today.json', JSON.stringify({ parts: 12 }));
   */
  write(path: string | PickedFile, text: string, options?: { as?: 'text' | 'base64' }): Promise<void>;
  /**
   * Lists the files and folders in a folder: your data folder, without a path.
   * @places app
   * @throws not-allowed The folder is outside your data folder and the folders the person chose.
   * @throws file-not-found There is no such folder.
   * @throws invalid-args The path is not text.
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
   * @throws file-not-found There is no such file.
   * @throws invalid-args The path is not text.
   * @throws not-available Page code called it: files exist only in host code.
   * @example
   * await cadflow.files.write('old.txt', 'Made to be removed.');
   * await cadflow.files.remove('old.txt');
   */
  remove(path: string): Promise<void>;
}

/** What `browser.signIn` answers: the code the site gave, and what its token endpoint asks for beside it. */
export interface SignInCode {
  /** The authorization code. It works once and not for long, so exchange it at once. */
  code: string;
  /** The PKCE verifier, for the token endpoint's `code_verifier`. */
  codeVerifier: string;
  /** The address the site sent the browser back to, for the token endpoint's `redirect_uri`. */
  redirectUri: string;
}

/**
 * The person's own browser, where they are signed in to other sites, for host code. It opens
 * only the sites your manifest names in `asks.browser`, over HTTPS, or over HTTP at `127.0.0.1` and
 * `localhost`. A package may ask for ten pages a minute, counting any that did not open.
 */
export interface Browser {
  /**
   * Opens a page in the person's own browser, such as a thread or an order your package made for
   * them. For a page inside cadflow, use `cadflow.tabs.open`.
   * @places app
   * @throws not-allowed Your manifest does not name the address's host in `asks.browser`, the address is not HTTPS or HTTP on this computer, or your package asked for ten pages in the last minute.
   * @throws invalid-args The address cannot be read.
   * @throws failed The browser could not open.
   * @throws not-available Page code called it: the browser opens only from host code.
   * @example
   * await cadflow.browser.open('https://example.com/orders/12');
   */
  open(url: string): Promise<null>;
  /**
   * Signs the person in to a site in their own browser with OAuth, and answers the code to exchange
   * for a token. Give the site's authorization address with your `client_id` and whatever else it
   * asks for, such as `scope`. cadflow adds `response_type`, `redirect_uri`, `state` and a PKCE
   * challenge, listens on a port of this computer for the site's one answer, and stops listening
   * once it has it. Register `http://127.0.0.1/callback` as your redirect address: the port differs
   * each time, which such sites allow for an address on this computer.
   *
   * The person has ten minutes. A new sign-in of your package ends the one before it, and so does
   * your package stopping. Never put a client secret in a package: anyone can read its code.
   * @places app
   * @throws declined The person refused the sign-in.
   * @throws canceled Another sign-in of your package began.
   * @throws timed-out The person did not finish within ten minutes.
   * @throws not-allowed Your manifest does not name the address's host in `asks.browser`, the address is not HTTPS or HTTP on this computer, or your package asked for ten pages in the last minute.
   * @throws invalid-args The address cannot be read.
   * @throws failed The browser could not open, or the site could not sign the person in. The message says why.
   * @throws not-available Page code called it: the browser opens only from host code.
   * @example
   * const { code, codeVerifier, redirectUri } = await cadflow.browser.signIn('https://example.com/authorize?client_id=acme');
   * const fields = { grant_type: 'authorization_code', client_id: 'acme', code, code_verifier: codeVerifier, redirect_uri: redirectUri };
   * const answer = await cadflow.net.fetch('https://example.com/token', {
   *   method: 'POST',
   *   headers: { 'content-type': 'application/x-www-form-urlencoded' },
   *   body: Object.entries(fields).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&'),
   * });
   * if (answer.ok) await cadflow.secrets.set('acme.token', JSON.parse(answer.text).access_token);
   */
  signIn(url: string): Promise<SignInCode>;
}

/** The network, in host code. Your host code reaches only the hosts your manifest's `asks` names in `network`. */
export interface Network {
  /**
   * Sends a request over HTTP or HTTPS to a host your manifest names, and answers what came back.
   * A redirect is followed only to a host your manifest names. It carries no cookies: the person's
   * Onshape session never leaves their tabs.
   * @places app
   * @throws not-allowed Your manifest does not name the address's host, or the address is not HTTP or HTTPS.
   * @throws invalid-args The address cannot be read.
   * @throws too-large The answer is larger than 50 MB.
   * @throws failed The request could not be sent, or got no answer within a minute.
   * @throws not-available Page code called it: page code uses the web's own `fetch`, for the sites your manifest names.
   * @example
   * const answer = await cadflow.net.fetch('https://example.com/');
   * cadflow.log(`example.com answered ${answer.status} with ${answer.text.length} characters.`);
   * const picture = await cadflow.net.fetch('https://example.com/bolt.png', { as: 'base64' });
   * cadflow.log(`The picture is ${picture.data.length} characters of base64.`);
   */
  fetch(url: string, options: FetchOptions & { as: 'base64' }): Promise<FetchBytes>;
  fetch(url: string, options?: FetchOptions & { as?: 'text' }): Promise<FetchAnswer>;
  fetch(url: string, options?: FetchOptions): Promise<FetchAnswer | FetchBytes>;
}

/** Programs, in host code. Your host code runs only the programs your manifest's `asks` names in `programs`. */
export interface Programs {
  /**
   * Runs a program on the person's computer by its name, as their command line finds it, with the
   * arguments as given and no shell, and answers once it ends. It runs in your data folder, or the
   * person's home folder. A program that runs for ten minutes is stopped. Of its output, only the
   * first 10 MB is kept.
   * @places app
   * @throws not-allowed Your manifest does not name the program.
   * @throws program-not-found The program is not installed, or not in a folder the PATH names.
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
   * @throws not-available Onshape's page has changed and cadflow cannot read it.
   * @throws failed Onshape refused the call, or the tab left the documents before Onshape opened it. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const info = await cadflow.document.info();
   * cadflow.notify(`${info.elementName} is open${info.canEdit ? '' : ', read only'}.`);
   */
  info(): Promise<DocumentInfo>;
  /**
   * Answers the open document's name, as Onshape's top bar shows it.
   * @places onshape
   * @throws not-available Onshape has not finished loading the document's details, or its page has changed and cadflow cannot read the name.
   * @throws failed Onshape refused the call, or the tab left the documents before Onshape opened it. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const name = await cadflow.document.name();
   * cadflow.notify(`${name} is open.`);
   */
  name(): Promise<string>;
  /**
   * Answers the tabs of the open workspace, in the order of the tab bar.
   * @places onshape
   * @throws failed The tab left the documents before Onshape opened it.
   * @throws not-available Onshape's page has changed and cadflow cannot read its tabs.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const studios = (await cadflow.document.tabs()).filter((tab) => tab.type === 'partStudio');
   * cadflow.log(`Part Studios: ${studios.map((tab) => tab.name).join(', ')}.`);
   */
  tabs(): Promise<DocumentTab[]>;
  /**
   * Answers the open document's workspaces, as Onshape's Versions and history panel lists them.
   * @places onshape
   * @throws not-allowed The person cannot read this document's workspaces.
   * @throws busy Onshape says the person's account has asked too much for now. The message says how long Onshape asks you to wait.
   * @throws rejected Onshape refused the call. The message says why.
   * @throws failed Onshape did not answer in time, or the tab left the documents before Onshape opened it.
   * @throws not-available Onshape's page has changed and cadflow cannot read workspaces.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const workspaces = await cadflow.document.workspaces();
   * cadflow.log(`Workspaces: ${workspaces.map((workspace) => workspace.name).join(', ')}.`);
   */
  workspaces(): Promise<DocumentWorkspace[]>;
  /**
   * Answers the units of the open workspace: the ones its parts and features show, and an
   * expression without a unit takes.
   * @places onshape
   * @throws not-available Onshape's page has changed and cadflow cannot find its units.
   * @throws failed Onshape refused the call, or the tab left the documents before Onshape opened it. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const units = await cadflow.document.units();
   * cadflow.log(`Lengths are in ${units.length}.`);
   */
  units(): Promise<Units>;
  /**
   * Opens another workspace of the open document in this tab, by its name or id, as Onshape's
   * Versions and history panel does, and answers once Onshape shows one of its tabs. Onshape also
   * makes it the workspace the document opens in next time.
   * @places onshape
   * @throws invalid-args `workspace` is not text, or is empty.
   * @throws not-found The document has no workspace by that name or id, or several have that name. The message lists the workspaces, or the ids of those that share the name. Nothing is opened.
   * @throws not-allowed The person cannot read this document's workspaces.
   * @throws busy Onshape says the person's account has asked too much for now. The message says how long Onshape asks you to wait.
   * @throws rejected Onshape refused to list the workspaces. The message says why.
   * @throws failed Onshape opened another workspace, which the message names, or did not list or open the workspaces in time, or the tab left the documents before Onshape opened it.
   * @throws wrong-place Another document opened in the tab after you asked, or the workspace you asked from was deleted. Nothing is opened.
   * @throws not-available Onshape's page has changed and cadflow cannot open workspaces.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { workspaceId } = await cadflow.document.info();
   * await cadflow.document.switchWorkspace('Main');
   * await cadflow.document.switchWorkspace(workspaceId);
   */
  switchWorkspace(workspace: string): Promise<{ workspaceId: string }>;
  /**
   * Makes a branch: a new workspace from a version of the open document, by the version's name or
   * id, as Onshape's Versions and history panel does, then opens it in this tab, as
   * `switchWorkspace` does, and answers its id. Making a workspace has no entry in Onshape's undo
   * list: delete it with `deleteWorkspace`.
   * @places onshape
   * @throws invalid-args `version` or `name` is not text, or is empty.
   * @throws not-found The document has no version by that name or id, or several have that name. The message lists the versions, or the ids of those that share the name. Nothing is made.
   * @throws cannot-edit The person can only view this document.
   * @throws not-allowed The person cannot read this document's workspaces or versions, or make a workspace in it.
   * @throws busy Onshape says the person's account has asked too much for now. The message says how long Onshape asks you to wait.
   * @throws rejected Onshape refused to make the workspace. The message says why.
   * @throws failed Onshape did not answer, or open the new workspace, in time, or opened another one, which the message names. Once the workspace is made, the message names it and its id, for you to open or delete.
   * @throws wrong-place Another document or workspace opened in the tab after you asked, or the workspace you asked from was deleted. Before the workspace is made, nothing is made; after, the message names it and its id and nothing is opened.
   * @throws not-available Onshape has not opened the document yet, or its page has changed and cadflow cannot make workspaces.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { documentId, workspaceId } = await cadflow.document.info();
   * const [first] = await cadflow.documents.versions(documentId);
   * const tried = await cadflow.document.branch(first.id, 'Try a thinner wall');
   * cadflow.log(`Branched ${first.name} into ${tried.workspaceId}.`);
   * await cadflow.document.switchWorkspace(workspaceId);
   * await cadflow.document.deleteWorkspace(tried.workspaceId);
   */
  branch(version: string, name: string): Promise<{ workspaceId: string }>;
  /**
   * Deletes a workspace of the open document, by its name or id, as Onshape's Versions and
   * history panel does. Deleting has no entry in Onshape's undo list, and cadflow cannot bring a
   * deleted workspace back, so your manifest must ask for it with `asks.workspaces`, which the
   * person sees before turning your package on. Main, the workspace open in this tab and any
   * workspace open or opening in another cadflow tab are never deleted. When a paired outside program asks,
   * the person is asked first, by the workspace's name and id, unless they let that program change
   * models freely. A delete that would be refused, as of Main, is refused before the person is asked.
   * @places onshape
   * @throws invalid-args `workspace` is not text, or is empty.
   * @throws not-found The document has no workspace by that name or id, or several have that name. The message lists the workspaces, or the ids of those that share the name. Nothing is deleted.
   * @throws wrong-place The workspace is the one open in this tab, or open or opening in another cadflow tab, or another workspace opened in the tab after you asked. Nothing is deleted.
   * @throws cannot-edit The person can only view this document.
   * @throws not-allowed Your manifest does not ask for `workspaces`, or Onshape does not let the workspace be deleted, as Main never can be, or the person cannot read this document's workspaces or delete this one.
   * @throws busy Onshape says the person's account has asked too much for now. The message says how long Onshape asks you to wait.
   * @throws rejected Onshape refused to delete the workspace. The message says why.
   * @throws failed Onshape did not answer in time.
   * @throws not-available Onshape has not opened the document yet, or Onshape's page has changed and cadflow cannot delete workspaces.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { documentId, workspaceId } = await cadflow.document.info();
   * const [first] = await cadflow.documents.versions(documentId);
   * const scratch = await cadflow.document.branch(first.id, 'Scratch');
   * await cadflow.document.switchWorkspace(workspaceId);
   * await cadflow.document.deleteWorkspace(scratch.workspaceId);
   */
  deleteWorkspace(workspace: string): Promise<void>;
  /**
   * Adds a Variable Studio to the document, as the tab bar's Variable Studio button does, keeping
   * the tab on screen, and answers its id and name. A new tab is not a step: Onshape keeps it in no
   * undo list, as it keeps no workspace, so delete the tab in Onshape to take it back.
   * @places onshape
   * @throws cannot-edit The person can only view this document.
   * @throws wrong-place No workspace was open when you asked, or another workspace opened in the tab before the Variable Studio was made. Nothing was made.
   * @throws rejected Onshape refused the call or made no Variable Studio.
   * @throws failed Onshape did not answer or show the new tab in time. The message says why.
   * @throws not-available Onshape's page has changed and cadflow cannot add tabs.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const studio = await cadflow.document.addVariableStudio();
   * cadflow.log(`Made ${studio.name}.`);
   */
  addVariableStudio(): Promise<{ elementId: string; name: string }>;
  /**
   * Adds a Feature Studio to the document, as the tab bar's Create Feature Studio does, keeping the
   * tab on screen, and answers its id and name. Onshape numbers its name unless you give one. A new
   * tab is not a step: Onshape keeps it in no undo list, so delete the tab in Onshape to take it back.
   * @places onshape
   * @throws invalid-args `name` is not text, or is empty.
   * @throws cannot-edit The person can only view this document.
   * @throws wrong-place No workspace was open when you asked, or another workspace opened in the tab before the Feature Studio was made. Nothing was made.
   * @throws rejected Onshape refused the call or made no Feature Studio.
   * @throws failed Onshape did not answer, or show the new tab or its name, in time. The message says what was made.
   * @throws not-available Onshape's page has changed and cadflow cannot add tabs.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const studio = await cadflow.document.addFeatureStudio('Brackets');
   * cadflow.log(`Made ${studio.name}.`);
   */
  addFeatureStudio(name?: string): Promise<{ elementId: string; name: string }>;
  /**
   * Shows a tab of the open workspace, by its name or id, as a click on it does, and answers it once
   * Onshape has loaded it, so the next call works in that tab.
   * @places onshape
   * @throws invalid-args `tab` is not text, or is empty.
   * @throws not-found The document has no tab by that name or id, or several have that name. The message lists the tabs, or the ids of those that share the name.
   * @throws busy A feature, sketch or mate is open for editing, which leaving the tab would close, or Onshape is still working on the tab on screen or loading the one it now shows. The message says which.
   * @throws wrong-place No workspace was open when you asked, or another workspace or tab was opened meanwhile.
   * @throws failed Onshape did not show the tab in time.
   * @throws not-available Onshape's page has changed and cadflow cannot show tabs.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const studio = (await cadflow.document.tabs()).find((tab) => tab.type === 'partStudio');
   * if (studio) await cadflow.document.showTab(studio.elementId);
   */
  showTab(tab: string): Promise<DocumentTab>;
  /**
   * Imports a file into the open workspace, as Onshape's Import dialog does: a STEP, Parasolid,
   * IGES, SOLIDWORKS or other CAD file, a mesh such as STL or OBJ, an image, a PDF or any other
   * file. Onshape keeps the file in a tab of its own, and translates a model into new Part Studios
   * and, for an assembly, an Assembly; an assembly of one instance comes in as a Part Studio alone. The tab on screen stays, and Onshape's own notification shows
   * the import. It answers once Onshape has made the tabs, naming them.
   * The file can come from your host, or from a file the person dropped on the
   * page, which your page code hears and reads. Adding tabs has no entry in Onshape's undo list.
   * Imports run one at a time, so each answers only the tabs its own file made; a tab someone else
   * adds while one runs is counted with them. After an import that did not finish in time, the next
   * waits for Onshape to finish it, up to 10 minutes more; tabs it adds after that are counted with
   * the import running then. An outside program's call is one message of at most
   * 1 MB, so it can send a file of about 750 KB; a larger file comes through a package.
   * @places onshape
   * @throws invalid-args The file has no name or its data is not base64, a choice is not one this function takes, units were given for a file that is not a mesh, or `composite` or `joinSurfaces` came with `singlePartStudio`.
   * @throws too-large The file is larger than 50 MB.
   * @throws cannot-edit The person can only view this document.
   * @throws wrong-place No workspace was open when you asked, or another workspace opened in the tab before the file was sent. Nothing was imported.
   * @throws rejected Onshape refused the file or could not translate it. The message is Onshape's own. A file it could not translate keeps its tab, as Onshape leaves it.
   * @throws failed Onshape did not finish in time, or its new tabs did not reach the page in time. Onshape may still finish: its notifications say when.
   * @throws not-available Onshape's page has changed and cadflow cannot import. Onshape's own Import may still work.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const step = await cadflow.partStudio.export({ format: 'step' });
   * const made = await cadflow.document.import({ name: step.name, data: step.data ?? '' });
   * cadflow.log(`${made.file.name} made ${made.tabs.map((tab) => tab.name).join(', ')}.`);
   */
  import(file: FileToImport, options?: ImportOptions): Promise<ImportResult>;
}

/**
 * Other documents the person can open, read as Onshape's Insert dialog reads them. Part of the
 * toolkit. Each read asks Onshape's server as the person, and every tab and computer signed in to
 * their account shares one allowance of such calls, so read what you need once rather than often.
 */
export interface DocumentsTools {
  /**
   * Answers documents the person can open that have something to insert, as the Insert dialog's
   * list shows them: the most recently changed first, or those matching `search` by name. The
   * document open in the tab is among them.
   * @places onshape
   * @throws invalid-args `search` is not text, or `limit` is not a whole number from 1 to 100.
   * @throws busy Onshape says the person's account has asked too much for now. The message says how long Onshape asks you to wait.
   * @throws rejected Onshape refused the call. The message says why.
   * @throws failed Onshape did not answer in time.
   * @throws not-available Onshape's page has changed and cadflow cannot list documents.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const found = await cadflow.documents.find({ search: 'bracket', limit: 5 });
   * cadflow.log(found.map((d) => d.name).join(', '));
   */
  find(options?: { search?: string; limit?: number }): Promise<OtherDocument[]>;
  /**
   * Answers a document's versions, oldest first, or `[]` when it has none. Only a version of another
   * document can be read with `contents` or inserted.
   * @places onshape
   * @throws invalid-args `document` is not a document id, 24 letters and digits as in its address after `/documents/`.
   * @throws not-allowed The person cannot open that document, or it does not exist.
   * @throws busy Onshape says the person's account has asked too much for now. The message says how long Onshape asks you to wait.
   * @throws rejected Onshape refused the call. The message says why.
   * @throws failed Onshape did not answer in time.
   * @throws not-available Onshape's page has changed and cadflow cannot read versions.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const [first] = await cadflow.documents.find();
   * const versions = await cadflow.documents.versions(first.id);
   * cadflow.log(`${first.name} has ${versions.length} versions.`);
   */
  versions(document: string): Promise<DocumentVersion[]>;
  /**
   * Answers the Part Studios and Assemblies in a version of a document, with each Part Studio's
   * parts. A configured Part Studio's parts are those of its default configuration. Each configured
   * Part Studio takes two more calls to Onshape.
   * @places onshape
   * @throws invalid-args `document` or `version` is not an id, 24 letters and digits.
   * @throws not-allowed The person cannot open that document or version, or it does not exist.
   * @throws busy Onshape says the person's account has asked too much for now. The message says how long Onshape asks you to wait.
   * @throws rejected Onshape refused the call. The message says why.
   * @throws failed Onshape did not answer in time.
   * @throws not-available Onshape's page has changed and cadflow cannot read other documents.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const [first] = await cadflow.documents.find();
   * if (first.latestVersion) {
   *   const tabs = await cadflow.documents.contents(first.id, first.latestVersion.id);
   *   for (const tab of tabs) cadflow.log(`${tab.name}: ${tab.type === 'partStudio' ? tab.parts.length : 0} parts`);
   * }
   */
  contents(document: string, version: string): Promise<VersionTab[]>;
}

/** A document the person can open, as `cadflow.documents.find` answers it. */
export interface OtherDocument {
  /** Its id, as in its address after `/documents/`. */
  id: string;
  /** Its name. */
  name: string;
  /** When it last changed, as an ISO 8601 time. */
  modifiedAt: string;
  /** Its newest version, which the Insert dialog offers first, or null when it has none. */
  latestVersion: { id: string; name: string } | null;
}

/** A version of a document. */
export interface DocumentVersion {
  /** Its id, as in the address after `/v/`. */
  id: string;
  /** Its name, such as `V1`. */
  name: string;
  /** When it was made, as an ISO 8601 time. */
  createdAt: string;
  /** Its description, or `''`. */
  description: string;
}

/** A Part Studio in a version of a document. */
export interface VersionPartStudio {
  /** The tab's id, as in the address after `/e/`. */
  elementId: string;
  /** Its name, such as `Part Studio 1`. */
  name: string;
  /** What kind of tab it is. */
  type: 'partStudio';
  /** Its parts, by id and name. */
  parts: { id: string; name: string }[];
}

/** An Assembly in a version of a document. */
export interface VersionAssembly {
  /** The tab's id, as in the address after `/e/`. */
  elementId: string;
  /** Its name, such as `Assembly 1`. */
  name: string;
  /** What kind of tab it is. */
  type: 'assembly';
}

/** A Part Studio or Assembly in a version of a document. */
export type VersionTab = VersionPartStudio | VersionAssembly;

/** Read and change the variables of the Variable Studio on screen. */
export interface VariableStudioTools {
  /**
   * Answers the variables of the Variable Studio on screen, as its table lists them.
   * @places variableStudio
   * @throws wrong-place The tab on screen is not a Variable Studio.
   * @throws failed Onshape did not send the variables in time, or refused the call. The message says why.
   * @throws not-available Onshape's page has changed and cadflow cannot read the variable table.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const variables = await cadflow.variableStudio.variables();
   * cadflow.log(variables.map((v) => `#${v.name} = ${v.expression}`).join(', ') || 'No variables.');
   */
  variables(): Promise<Variable[]>;
  /**
   * Changes the variables of the Variable Studio on screen with one step: the changes, in order,
   * each sent as its table sends it. One Ctrl+Z takes the whole step back and one Ctrl+Y puts it
   * back, while nothing else was changed since. Before anything is sent, the step goes through the
   * `model.changing` chain, and every change is checked against the table's variables as the changes
   * before it leave them, so a name that is not there, or is there already, fails with nothing sent.
   *
   * Each change counts once the table shows it, and an expression once its Variable feature is
   * built with it. If Onshape refuses a change, or the step leaves a variable failing that did not
   * fail before, as an expression Onshape cannot read does, cadflow takes back what the step made,
   * and the call fails with Onshape's own message. It takes back only the step's own entries in
   * Onshape's undo list: if you edited the model meanwhile, it takes back nothing and says so. A
   * variable set to the expression it holds sends nothing, even one that fails already.
   *
   * With `tab`, the step is for that Variable Studio, and fails with nothing changed when it is not
   * the tab on screen. Given a function in place of the changes, the step comes in parts, as
   * `partStudio.change`'s does. The answer's `added` is the names of the variables the step added.
   * @places variableStudio
   * @throws invalid-args A change is not in a shape this function takes, a name is not one, or a variable to add is there already. The message names it.
   * @throws not-found A variable to set or delete is not there by that name, or a tab is not there by the name or id given. The message lists what is there.
   * @throws canceled A package's `model.changing` handler stopped the step, or the person ran Stop what is running, which stops it before its next change and takes back what it made. The message says which, and how far the step got.
   * @throws busy Onshape is busy with an earlier change. Try again in a moment. In a step's function, you called `change` again: send those changes with `step.change`.
   * @throws cannot-edit The person can only view this document.
   * @throws rejected Onshape refused a change, or the step left a variable failing. Nothing of the step is left. The message is Onshape's own.
   * @throws wrong-place The tab on screen is not a Variable Studio, or not the tab `tab` names. No workspace was open when you asked, or the tab on screen changed during the step and nothing of it is left.
   * @throws not-available Onshape's page has changed and cadflow cannot reach the variable table.
   * @throws failed Onshape did not answer or show a change in time, or cadflow could not take back a failed step or tell whether a change was made, such as when the tab on screen changed after a change was sent. A step's function sent no next part, nor ended, within a minute of the last part's answer. The message says what to undo.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { added } = await cadflow.variableStudio.change([
   *   { add: { name: 'tilt', expression: '5 deg', type: 'angle' } },
   *   { add: { name: 'depth', expression: '12 mm' } },
   * ]);
   * await cadflow.variableStudio.change([{ set: 'depth', expression: '#tilt / (1 deg) * 2 mm' }]);
   * cadflow.log((await cadflow.variableStudio.variables()).map((v) => `#${v.name} = ${v.expression}`).join(', '));
   * await cadflow.variableStudio.change(added.toReversed().map((name) => ({ delete: name })));
   */
  change(changes: VariableStudioChange[] | ((step: Step<VariableStudioChange>) => Promise<void>), options?: StepOptions): Promise<ChangeResult>;
}

/** Read and write the FeatureScript of the Feature Studio on screen. */
export interface FeatureStudioTools {
  /**
   * Answers the text of the Feature Studio on screen, whether it is committed, and what Onshape's
   * compiler says of it, once Onshape has checked it. `elementId` says which studio that was.
   * @places featureStudio
   * @throws wrong-place The tab on screen is not a Feature Studio, or changed before Onshape had loaded and checked its text.
   * @throws failed Onshape did not load or check the text in time.
   * @throws not-available Onshape's page has changed and cadflow cannot read Feature Studios.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { text, problems } = await cadflow.featureStudio.read();
   * cadflow.log(`${text.split('\n').length} lines, ${problems.length} problems`);
   */
  read(): Promise<FeatureStudioText>;
  /**
   * Writes the whole text of the Feature Studio on screen, waits for Onshape's compiler, and commits
   * it when the compiler finds no error, so the Part Studios that use it are built again with it. A
   * text with an error is written but not committed, and those Part Studios keep what they had. Only
   * the part of the text that differs is sent, so the person's cursor and others' edits elsewhere in
   * it stay. One Ctrl+Z in the Feature Studio takes the text back; it does not take a commit back.
   *
   * With the `version` `read` answered, the write fails with nothing written when the text changed since.
   * With `tab`, the name or id of the Feature Studio the text is for, it fails with nothing written
   * when another tab is on screen. Give it whenever anything ran since you showed the tab: the person
   * may have opened another studio meanwhile.
   * @places featureStudio
   * @throws invalid-args `text`, `version` or `tab` is not text, or the options hold anything else.
   * @throws not-found No Feature Studio of the document has the name or id `tab` gives, or several have the name.
   * @throws stale The text is not the one `version` names, and nothing was written, or someone edited the text right after it was written, and it was not committed. The message says which. Read it again.
   * @throws cannot-edit The person can only view this document.
   * @throws wrong-place The tab on screen is not a Feature Studio, is not the one `tab` names, or was left for another tab or workspace before Onshape had written and committed the text. The message says how far it got.
   * @throws rejected Onshape refused the text or the commit. The message says why, and whether the text was written.
   * @throws busy Onshape is still opening the tab. Try again in a moment.
   * @throws failed Onshape did not show, check or commit the text in time. The message says what is known.
   * @throws not-available Onshape's page has changed and cadflow cannot write Feature Studios.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { text, version, elementId } = await cadflow.featureStudio.read();
   * const { committed, problems } = await cadflow.featureStudio.write(`${text}\n// Checked by cadflow.\n`, { version, tab: elementId });
   * cadflow.log(committed ? 'Committed.' : problems.map((p) => `${p.at[0]?.line}: ${p.message}`).join(' '));
   */
  write(text: string, options?: { version?: string; tab?: string }): Promise<FeatureStudioWritten>;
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
   * Answers a feature of the Part Studio on screen, Onshape's own or a custom one, with its
   * parameters, by the values a change sets them to. Name the feature by the name the feature list
   * shows or its id.
   * @places partStudio
   * @throws not-found The Part Studio has no feature by that name or id, or several by that name. The message lists them.
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-available Onshape's page has changed and cadflow cannot find the feature list.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const extrude = (await cadflow.partStudio.features()).find((feature) => feature.type === 'extrude');
   * if (extrude) {
   *   const { parameters } = await cadflow.partStudio.feature(extrude.name);
   *   cadflow.log(`${extrude.name} is ${parameters.depth} deep.`);
   * }
   */
  feature(feature: string): Promise<FeatureDetails>;
  /**
   * Answers a sketch of the Part Studio on screen: its lines, circles, arcs and points where
   * Onshape solved them to, and its constraints and dimensions. cadflow reads where they are as the
   * 3D view drew them, and waits for the view to show the model as it is now. With a feature open
   * for editing in Onshape, the view shows its preview, and cadflow reads that as drawn.
   * @places partStudio
   * @throws not-found The Part Studio has no feature by that name or id, or several by that name. The message lists them.
   * @throws invalid-args The feature is not a sketch.
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-available Onshape's page has changed and cadflow cannot find the feature list or where the 3D view draws sketches.
   * @throws failed Onshape has not built the sketch, as when it is suppressed or below the rollback bar, so cadflow cannot say where its entities are, or the 3D view did not catch up with the model in time.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const first = (await cadflow.partStudio.features()).find((feature) => feature.type === 'newSketch');
   * if (first) {
   *   const sketch = await cadflow.partStudio.sketch(first.id);
   *   const dimensions = sketch.constraints.filter((c) => c.value !== undefined);
   *   cadflow.log(`${sketch.name} has ${sketch.entities.length} entities and ${dimensions.length} dimensions.`);
   * }
   */
  sketch(sketch: string): Promise<SketchRead>;
  /**
   * Answers the parts of the Part Studio on screen, hidden ones too, with each one's name,
   * material, color, opacity and whether it is hidden, in the order of its parts list.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-available Onshape's page has changed and cadflow cannot find the parts list.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const parts = await cadflow.partStudio.parts();
   * const bare = parts.filter((part) => part.material === null);
   * cadflow.log(`${bare.length} of ${parts.length} parts have no material.`);
   */
  parts(): Promise<Part[]>;
  /**
   * Answers what each face, edge and vertex is, by Onshape's id for it, in the order of `ids`: a
   * face's surface, position, normal or axis and radius, whether a cylinder is a hole and where it
   * starts and stops, a straight edge's ends and length, a circle's center, axis and radius, and a
   * vertex's point. An id that is not a face, edge or vertex of a part of the Part Studio on screen,
   * such as a default plane's, answers null. cadflow reads them as the 3D view drew them, and waits
   * for the view to show the model as it is now.
   * @places partStudio
   * @throws invalid-args `ids` is not a list of text.
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view's geometry.
   * @throws failed The 3D view did not catch up with the model in time. The message says so.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.events.on('selection.changed', async ({ ids }) => {
   *   for (const item of await cadflow.partStudio.geometry(ids)) {
   *     if (item?.kind === 'face' && item.hole && item.radius !== undefined && item.ends) {
   *       const [top, bottom] = item.ends;
   *       const depth = Math.hypot(top[0] - bottom[0], top[1] - bottom[1], top[2] - bottom[2]);
   *       cadflow.log(`A hole ${item.radius * 2} mm across and ${depth} mm deep, along ${item.axis?.join(', ')}.`);
   *     }
   *   }
   * });
   */
  geometry(ids: string[]): Promise<(Item | null)[]>;
  /**
   * Answers every face, edge and vertex of a part of the Part Studio on screen, as `geometry` answers
   * each, with how they meet: the faces each edge bounds, and each face's loops of edges in order.
   * Name the part as the parts list shows it, or by the id `parts` gives. A flat face's outline
   * comes first. cadflow works out how
   * they meet from the points the 3D view drew them with, and waits for the view to show the model
   * as it is now.
   * @places partStudio
   * @throws not-found The Part Studio on screen does not draw a part by that name or id, or draws several by that name.
   * @throws invalid-args `part` is not text.
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view's geometry.
   * @throws failed The 3D view did not catch up with the model in time, or Onshape has not drawn the part yet. The message says so.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * // A sketch on the top of the part named Part 1: its highest face that faces straight up.
   * const { faces } = await cadflow.partStudio.partGeometry('Part 1');
   * const [top] = faces.filter((face) => face.surface === 'plane' && face.normal?.[2] === 1).sort((a, b) => (b.origin?.[2] ?? 0) - (a.origin?.[2] ?? 0));
   * if (top) await cadflow.partStudio.change([{ sketch: { on: { id: top.id }, entities: [{ circle: 'pin', center: [0, 0], radius: 2 }] } }]);
   */
  partGeometry(part: string): Promise<PartGeometry>;
  /**
   * Answers the folders of the feature list of the Part Studio on screen, in its order, with what
   * each holds.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-available Onshape's page has changed and cadflow cannot find the feature list.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const folders = await cadflow.partStudio.folders();
   * cadflow.log(folders.map((folder) => `${folder.name}: ${folder.holds.length}`).join(', '));
   */
  folders(): Promise<Folder[]>;
  /**
   * Answers the configuration inputs of the Part Studio on screen, and the value each is set to in
   * the configuration it shows. A Part Studio with no inputs answers none.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-available Onshape's page has changed and cadflow cannot find its configurations.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { inputs, values } = await cadflow.partStudio.configuration();
   * for (const input of inputs) cadflow.log(`${input.name}: ${values[input.id] ?? input.type}`);
   */
  configuration(): Promise<Configuration>;
  /**
   * Answers the kinds of feature the Part Studio on screen offers, with each one's parameters and
   * the kind of value each takes in a change: Onshape's own, and the custom features of the Feature
   * Studios of this document and of those its toolbar was given.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio, or changed before Onshape had loaded what it offers.
   * @throws not-available Onshape's page has changed and cadflow cannot find what the Part Studio offers.
   * @throws failed Onshape is still loading what the Part Studio offers, or refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const types = await cadflow.partStudio.featureTypes();
   * const fillet = types.find((t) => t.type === 'fillet' && t.from === null);
   * cadflow.log(fillet ? fillet.parameters.map((p) => `${p.id} (${p.kind})`).join(', ') : 'No fillet here.');
   */
  featureTypes(): Promise<FeatureType[]>;
  /**
   * Answers the FeatureScript of the Part Studio on screen, as its Show code pane does: the whole
   * Part Studio as one function, with a call for each feature in its list.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio, or changed before Onshape sent the code.
   * @throws not-allowed The person may not copy and export the document, so Onshape does not show them its code.
   * @throws busy Onshape is still opening the tab. Try again in a moment.
   * @throws not-available Onshape's page has changed and cadflow cannot read the code.
   * @throws failed Onshape did not send the code in time, or refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const code = await cadflow.partStudio.source();
   * cadflow.log(code.split('\n').filter((line) => line.includes('#') || line.includes('mm')).join('\n'));
   */
  source(): Promise<string>;
  /**
   * Answers what the features of the Part Studio on screen reported as it was last built, as
   * Onshape's FeatureScript notices panel lists it, and the text of the panel's console, where
   * `println` prints. Use it to find why a custom feature failed.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio, or changed before Onshape had built it.
   * @throws busy Onshape is still building the Part Studio. Try again in a moment.
   * @throws not-available Onshape's page has changed and cadflow cannot read the notices.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { problems, console } = await cadflow.partStudio.problems();
   * for (const p of problems) cadflow.log(`${p.level}: ${p.message} at ${p.at[0]?.file}:${p.at[0]?.line}`);
   * cadflow.log(console);
   */
  problems(): Promise<{ problems: ScriptProblem[]; console: string }>;
  /**
   * Answers the custom tables the Part Studio on screen offers: those the Feature Studios of this
   * document define with `defineTable`, and those its toolbar was given.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio, or changed before Onshape had loaded it.
   * @throws busy Onshape is still loading the Part Studio. Try again in a moment.
   * @throws not-available Onshape's page has changed and cadflow cannot find the custom tables.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const tables = await cadflow.partStudio.tableTypes();
   * cadflow.log(tables.map((t) => `${t.name}, from ${t.from.name}`).join('; ') || 'No custom tables.');
   */
  tableTypes(): Promise<TableType[]>;
  /**
   * Works out a custom table on the Part Studio on screen and answers it. A table is FeatureScript
   * that reads the model and changes nothing, so it is the way to ask the model anything
   * FeatureScript can work out: write a table in a Feature Studio, then read it here. What the
   * Custom tables pane shows stays as it was.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio, or changed before Onshape had worked out the table.
   * @throws invalid-args `type`, `from` or a parameter's value is not in a shape this function takes, or the table has no such parameter. The message names it.
   * @throws not-found The Part Studio offers no such table, or several Feature Studios have one: give `from`. The message lists what is there.
   * @throws busy Onshape is still loading the Part Studio. Try again in a moment.
   * @throws not-available Onshape's page has changed and cadflow cannot read custom tables.
   * @throws rejected Onshape refused to work out the table. The message says why.
   * @throws failed Onshape did not work out the table in time. The message says so.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const [first] = await cadflow.partStudio.tableTypes();
   * if (first) {
   *   const { tables, problems } = await cadflow.partStudio.table(first.type, { from: first.from.elementId });
   *   cadflow.log(problems.length ? problems[0].message : JSON.stringify(tables[0]?.rows));
   * }
   */
  table(type: string, options?: TableOptions): Promise<TableResult>;
  /**
   * Measures faces, edges and points of the Part Studio on screen, by Onshape's ids for them, as
   * Onshape's Measure tool does for what is selected, and answers each of its measurements.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws invalid-args `ids` is not a list of at least one id.
   * @throws rejected An id is of a whole part, or Onshape measured nothing. Onshape leaves out an id it cannot find and measures the rest.
   * @throws not-available Onshape's page has changed and cadflow cannot measure.
   * @throws failed Onshape did not answer in time, or refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const first = await cadflow.screen.pick({ kind: 'face', prompt: 'Pick a face' });
   * const second = await cadflow.screen.pick({ kind: 'face', prompt: 'Pick another face' });
   * if (first !== null && second !== null) {
   *   const gap = (await cadflow.partStudio.measure([first.id, second.id])).find((m) => m.type === 'minDistance');
   *   if (gap) cadflow.notify(`The faces are ${gap.value} mm apart.`);
   * }
   */
  measure(ids: string[]): Promise<Measurement[]>;
  /**
   * Answers the mass properties of parts of the Part Studio on screen together, by their names or
   * ids as `parts` gives them, or of every part when you give none, as Onshape's Mass properties tool
   * works them out.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-found A part is not in it by that name or id, or several have that name.
   * @throws rejected Onshape could not work them out.
   * @throws not-available Onshape's page has changed and cadflow cannot read mass properties.
   * @throws failed Onshape did not answer in time, or refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { mass, volume, withoutMaterial } = await cadflow.partStudio.massProperties();
   * cadflow.log(mass === null ? `${withoutMaterial.length} parts have no material; the volume is ${volume} mm³.` : `The parts weigh ${mass} kg.`);
   */
  massProperties(parts?: string[]): Promise<MassProperties>;
  /**
   * Changes the Part Studio on screen with one step: the changes, in order. One Ctrl+Z takes the
   * whole step back and one Ctrl+Y puts it back, while nothing else was changed since. Others in
   * the document see each change, and the document's history shows it. Before anything is sent, the step goes through the
   * `model.changing` chain, and every change is checked against Onshape's own description of the
   * feature, so a misspelled parameter fails with nothing sent.
   *
   * If Onshape refuses a change, or the step leaves a feature failing that did not fail before,
   * cadflow takes back what the step made, and the call fails with Onshape's own message. It takes
   * back only the step's own entries in Onshape's undo list: if you edited the model meanwhile, it
   * takes back nothing and says so. A change the model already shows, such as a rename to the same
   * name, sends nothing. The step goes to the Part Studio on screen when you call, and to no other.
   * It answers once the model shows the step, so a read right after sees it.
   *
   * With `tab`, the step is for that Part Studio, and fails with nothing changed when it is not the
   * tab on screen.
   *
   * Given a function in place of the changes, the step comes in parts, so your code can read the
   * model between them: the function sends each part with `step.change`, and every part stays one
   * step that one Ctrl+Z takes back. If Onshape refuses a part or the function throws, cadflow takes
   * back every part, and the call fails, with your error's code and message when the function threw.
   * Each part goes through `model.changing` on its own, and the step holds the tab while it runs, so
   * each next part must come within a minute of the last one's answer. The answer is what every part
   * added.
   * @places partStudio
   * @throws invalid-args A change is not in a shape this function takes, a feature type is not one of Onshape's own and has no `from`, a parameter does not exist, a value does not fit its parameter, or a sketch's font is not one Onshape offers. The message names it.
   * @throws not-found A custom feature is not from the Feature Studio `from` names, or a feature, folder, part, material, configuration input or option, choice parameter's option, Variable Studio or tab is not there by the name or id given, or more than one has that name. The message lists what is there.
   * @throws canceled A package's `model.changing` handler stopped the step, or the person ran Stop what is running, which stops it before its next change and takes back what it made. The message says which, and how far the step got.
   * @throws busy A feature or sketch is open for editing in Onshape, or Onshape is still loading the Part Studio or busy with an earlier change, or Onshape is limiting how often your account reads material libraries. Close it, or try again in a moment. In a step's function, you called `change` again: send those changes with `step.change`.
   * @throws cannot-edit The person can only view this document.
   * @throws rejected Onshape refused a change, or the step left a feature failing. Nothing of the step is left. The message is Onshape's own.
   * @throws wrong-place The tab on screen is not a Part Studio, or not the tab `tab` names. No workspace was open when you asked, or the tab on screen changed during the step and nothing of it is left.
   * @throws not-available Onshape's page has changed and cadflow cannot find what changing needs. Reading still works.
   * @throws failed Onshape did not answer in time, or cadflow could not take back a failed step or tell whether a change was made, such as when the tab on screen changed after a change was sent. A step's function sent no next part, nor ended, within a minute of the last part's answer. The message says what to undo.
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
  change(changes: Change[] | ((step: Step<Change>) => Promise<void>), options?: StepOptions): Promise<ChangeResult>;
  /**
   * Exports the Part Studio on screen, or some of its parts, to a file, as Onshape's Export dialog
   * does, in the configuration it shows. By default it answers the file in base64, so your code can
   * read it or hand it to your host. With `save`, Onshape downloads it as its dialog does, the
   * person chooses where in the system's Save dialog, and the answer is only the file's name.
   * A STEP, Parasolid or IGES file is made by Onshape's translation, which can take a while.
   * @places partStudio
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws invalid-args A format, part id, unit or resolution is not one this function takes, or units or a resolution were given for a format other than STL.
   * @throws rejected Onshape refused the export or could not make the file, such as for a part that is not there. The message is Onshape's own.
   * @throws too-large The file is larger than 50 MB.
   * @throws busy Onshape says the person's account has asked too much for now. The message says how long Onshape asks you to wait.
   * @throws not-available Onshape's page has changed and cadflow cannot export. Onshape's own Export dialog may still work.
   * @throws failed Onshape did not make the file in time. A file Onshape makes later is in its notifications, to download there.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { name, data } = await cadflow.partStudio.export({ format: 'stl', units: 'millimeter' });
   * cadflow.log(`${name}: ${data?.length ?? 0} characters of base64`);
   */
  export(options: PartStudioExportOptions): Promise<ExportedFile>;
}

/** The Assembly on screen. Part of the toolkit. Reading never changes the model. */
export interface AssemblyTools {
  /**
   * Answers what is in the Assembly on screen: its instances, with where each comes from, where it
   * is and which way it is turned, whether it is fixed or hidden and the folder it is in, and for an
   * instance of an Assembly the instances inside it; its mates, with the instances each joins; its
   * mate connectors; its mate relations; and the folders of its instance and mate lists.
   * @places assembly
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot read the Assembly.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const tree = await cadflow.assembly.tree();
   * const failing = tree.mates.filter((mate) => mate.state === 'error');
   * cadflow.log(`${tree.instances.length} instances, ${failing.length} failing mates.`);
   * @example
   * // Two gears mesh only if their axles are parallel and their centers sit in one plane across them.
   * const all = [...(await cadflow.assembly.tree()).instances];
   * for (let n = 0; n < all.length; n++) all.push(...(all[n]?.instances ?? []));
   * const [a, b] = all.filter((instance) => instance.name.startsWith('Gear'));
   * if (a && b) {
   *   const turn = a.axes.z.reduce((sum, n, k) => sum + n * b.axes.z[k], 0);
   *   const offset = b.position.reduce((sum, n, k) => sum + (n - a.position[k]) * a.axes.z[k], 0);
   *   cadflow.log(Math.abs(Math.abs(turn) - 1) < 1e-6 && Math.abs(offset) < 0.01 ? 'The gears are coplanar.' : 'The gears are not coplanar.');
   * }
   */
  tree(): Promise<AssemblyTree>;
  /**
   * Answers the configuration an instance at the top of the Assembly on screen uses: the
   * configuration inputs of the tab it comes from, and the value each is set to. Name the instance
   * as `AssemblyChange` does, such as `Bolt <1>`.
   * @places assembly
   * @throws not-found The Assembly has no instance at its top by that name or id, or several by that name.
   * @throws invalid-args What `instance` names is not an instance.
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot read the Assembly.
   * @throws rejected Onshape refused the call. The message says why.
   * @throws failed Onshape did not answer in time.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const tree = await cadflow.assembly.tree();
   * for (const instance of tree.instances) {
   *   const { values } = await cadflow.assembly.configuration(instance.id);
   *   cadflow.log(`${instance.name}: ${JSON.stringify(values)}`);
   * }
   */
  configuration(instance: string): Promise<Configuration>;
  /**
   * Answers where a mate in the Assembly on screen attaches and its settings, in the shapes
   * `assembly.change` takes them. A side or face Onshape names by a face, edge or vertex reads back
   * without its id, as `ConnectorRead` and `EntityRead` say: add the id again before you send it
   * back to `assembly.change`. Name the mate by its name or id.
   * @places assembly
   * @throws not-found The Assembly has no mate by that name or id, or several by that name.
   * @throws invalid-args What `mate` names is not a mate.
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot read the Assembly.
   * @throws rejected Onshape refused the call. The message says why.
   * @throws failed Onshape did not answer in time.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const [first] = (await cadflow.assembly.tree()).mates;
   * if (first) {
   *   const mate = await cadflow.assembly.mate(first.id);
   *   if ('limits' in mate) cadflow.log(`${mate.name}: limits ${JSON.stringify(mate.limits)}`);
   * }
   */
  mate(mate: string): Promise<MateDetails>;
  /**
   * Answers where a mate connector made in the Assembly on screen sits and its settings, in the
   * shapes `assembly.change` takes them. A place or face Onshape names by a face, edge or vertex
   * reads back without its id, as `ConnectorRead` and `EntityRead` say: add the id again before you
   * send it back to `assembly.change`. Name the connector by its name or id.
   * @places assembly
   * @throws not-found The Assembly has no mate connector made in it by that name or id, or several by that name.
   * @throws invalid-args What `connector` names is not a mate connector.
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot read the Assembly.
   * @throws rejected Onshape refused the call. The message says why.
   * @throws failed Onshape did not answer in time.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const [first] = (await cadflow.assembly.tree()).connectors;
   * if (first) cadflow.log(JSON.stringify((await cadflow.assembly.connector(first.id)).on));
   */
  connector(connector: string): Promise<ConnectorDetails>;
  /**
   * Answers where a mate at the top of the Assembly on screen holds its instances: the value of each
   * move it allows, as Onshape shows them on the mate in the 3D view. An angle reads between -180
   * and 180 degrees. A fastened or ball mate answers no values. Name the mate by its name or id.
   * @places assembly
   * @throws not-found The Assembly has no mate by that name or id, or several by that name.
   * @throws invalid-args What `mate` names is not a mate.
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot read mates.
   * @throws rejected The mate fails to solve or is suppressed, or Onshape refused the call. The message says why.
   * @throws failed Onshape did not answer in time.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const tree = await cadflow.assembly.tree();
   * for (const mate of tree.mates.filter((m) => m.type === 'revolute' && m.state === 'ok')) {
   *   const { angle } = await cadflow.assembly.mateValues(mate.id);
   *   cadflow.log(`${mate.name} is turned ${angle} degrees.`);
   * }
   */
  mateValues(mate: string): Promise<MateValues>;
  /**
   * Answers the rows of the Assembly's Bill of Materials, as its pane lists them: each part in each
   * configuration it is used in, with its part number.
   * @places assembly
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot read the Bill of Materials.
   * @throws failed Onshape did not send the Bill of Materials in time, or refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const rows = await cadflow.assembly.billOfMaterials();
   * cadflow.log(rows.map((row) => `${row.name}: ${row.partNumber || 'no number'}`).join(', '));
   */
  billOfMaterials(): Promise<BillOfMaterialsRow[]>;
  /**
   * Measures faces, edges and points of instances in the Assembly on screen, those inside
   * sub-assemblies too, each by its instance, as `InstanceEntity` names it, and Onshape's id for it
   * on the instance's part, as Onshape's Measure tool does for what is selected, and answers each of its measurements.
   * @places assembly
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws invalid-args `entities` is not a list of at least one `InstanceEntity`.
   * @throws not-found An instance, or the first of a path, is not at the Assembly's top by that name or id, or several have that name.
   * @throws rejected An id is of a whole part, or Onshape measured nothing. Onshape leaves out an id it cannot find on its instance and measures the rest.
   * @throws not-available Onshape's page has changed and cadflow cannot measure.
   * @throws failed Onshape did not answer in time, or refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * // How far apart the tops of the first two instances of parts are: each one's highest face that faces up.
   * const instances = (await cadflow.assembly.tree()).instances.filter((instance) => instance.source.partId !== '' && !instance.suppressed).slice(0, 2);
   * const [a, b] = await Promise.all(
   *   instances.map(async (instance) => {
   *     const { faces } = await cadflow.assembly.partGeometry({ path: instance.path });
   *     return faces.filter((face) => face.surface === 'plane' && face.normal?.[2] === 1).sort((x, y) => (y.origin?.[2] ?? 0) - (x.origin?.[2] ?? 0))[0];
   *   }),
   * );
   * if (a && b) {
   *   const measured = await cadflow.assembly.measure([a, b]);
   *   cadflow.log(measured.map((m) => `${m.type}: ${m.value}`).join(', '));
   * }
   */
  measure(entities: InstanceEntity[]): Promise<Measurement[]>;
  /**
   * Answers what each face, edge and vertex is, as `partStudio.geometry` does, on any instance of a
   * part in the Assembly on screen, those inside sub-assemblies too, in the order of `items`.
   * Positions and directions are
   * the Assembly's, where the instance puts them, and each item has the `part` it is on and its
   * `path`. An id that is not a face, edge or vertex of that instance's part answers null. cadflow
   * reads them as the 3D view drew them, and waits for the view to show the model as it is now.
   * @places assembly
   * @throws invalid-args `items` is not a list of `InstanceEntity`, or an instance is of an Assembly.
   * @throws not-found An instance is not in the Assembly, or is suppressed.
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view's geometry.
   * @throws failed The 3D view did not catch up with the model in time, or Onshape has not drawn an instance's part yet. The message names the instances.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const edges = (await cadflow.selection.items()).filter((item) => item.kind === 'edge');
   * for (const edge of await cadflow.assembly.geometry(edges)) {
   *   if (edge?.kind === 'edge' && edge.curve === 'circle') cadflow.log(`A circle ${(edge.radius ?? 0) * 2} mm across, centered at ${edge.center?.join(', ')}.`);
   * }
   */
  geometry(items: InstanceEntity[]): Promise<(Item | null)[]>;
  /**
   * Answers every face, edge and vertex of an instance's part, as `partStudio.partGeometry` does,
   * on any instance of a part in the Assembly on screen, by its name or id, `{ instance }`, or by
   * its path from the top, `{ path }`, as `tree` gives it. Positions and directions are the
   * Assembly's, where the instance puts them, and each item has the `part` it is on and the
   * instance's `path`, so `geometry` takes it back.
   * @places assembly
   * @throws invalid-args The instance is of an Assembly.
   * @throws not-found The instance is not in the Assembly, or is suppressed.
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view's geometry.
   * @throws failed The 3D view did not catch up with the model in time, or Onshape has not drawn the instance's part yet. The message names the instance.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { instances } = await cadflow.assembly.tree();
   * const plate = instances.find((instance) => instance.source.partId !== '' && !instance.suppressed);
   * if (plate) {
   *   const { faces, vertices } = await cadflow.assembly.partGeometry({ path: plate.path });
   *   // The flat face with the most loops, and the corners of its outline in order around it.
   *   const [face] = faces.filter((f) => f.surface === 'plane').sort((a, b) => b.loops.length - a.loops.length);
   *   const at = new Map(vertices.map((vertex) => [vertex.id, vertex.point]));
   *   if (face?.loops[0]) cadflow.log(`Corners: ${face.loops[0].vertices.map((id) => at.get(id)?.join(', ')).join(' / ')}. Holes: ${face.loops.length - 1}.`);
   * }
   */
  partGeometry(instance: { instance: string } | { path: string[] }): Promise<PartGeometry>;
  /**
   * Answers the mass properties of instances of the Assembly on screen together, those at its top
   * by their names or ids and those inside a sub-assembly by their paths, or of the whole Assembly
   * when you give none, as Onshape's Mass properties tool works them out. Suppressed instances count
   * for nothing.
   * @places assembly
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws not-found The Assembly does not show an instance by that name, id or path, or several have that name.
   * @throws rejected Onshape could not work them out.
   * @throws not-available Onshape's page has changed and cadflow cannot read mass properties.
   * @throws failed Onshape did not answer in time, or refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { mass, centroid } = await cadflow.assembly.massProperties();
   * if (mass !== null) cadflow.log(`The Assembly weighs ${mass} kg, centered at ${centroid.join(', ')} mm.`);
   */
  massProperties(instances?: InstanceRef[]): Promise<MassProperties>;
  /**
   * Changes the Assembly on screen with one step: the changes, in order. It works as
   * `partStudio.change` does: one Ctrl+Z takes the whole step back and one Ctrl+Y puts it back,
   * the step goes through the `model.changing` chain first, and a step Onshape refuses, or one that leaves a mate failing that
   * did not fail before, is taken back whole. Parts and Assemblies come from this document. With
   * `tab`, the step is for that Assembly alone, and given a function the step comes in parts, as `partStudio.change` does: read where an inserted part landed, then mate it.
   * It answers once the model shows the step, so a read right after sees it.
   * @places assembly
   * @throws invalid-args A change is not in a shape this function takes, a parameter does not exist or a value does not fit it, or a thing named is of the wrong kind, such as a mate where an instance goes. The message names it.
   * @throws not-found A tab, part, configuration input or option, choice parameter's option, instance, mate, connector or folder is not there by the name or id given, or more than one has that name. The message lists what is there.
   * @throws canceled A package's `model.changing` handler stopped the step, or the person ran Stop what is running, which stops it before its next change and takes back what it made. The message says which, and how far the step got.
   * @throws busy A mate or other feature is open for editing in Onshape, Onshape is still busy with an earlier change, Onshape has not yet checked an instance's versions, or Onshape asks this account to wait before it reads more standard content or another document's tabs. Close it, or try again in a moment. In a step's function, you called `change` again: send those changes with `step.change`.
   * @throws cannot-edit The person can only view this document.
   * @throws rejected Onshape refused a change, such as a move that mates hold or a mate value it cannot reach, or the step left a mate or relation failing, or a drive named a suppressed mate. Nothing of the step is left. The message says why.
   * @throws wrong-place The tab on screen is not an Assembly, or not the tab `tab` names. No workspace was open when you asked, or the tab on screen changed during the step and nothing of it is left.
   * @throws not-available Onshape's page has changed and cadflow cannot find what changing needs. Reading still works.
   * @throws failed Onshape did not answer in time, or cadflow could not take back a failed step or tell whether a change was made, such as when the tab on screen changed after a change was sent. A step's function sent no next part, nor ended, within a minute of the last part's answer. The message says what to undo.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { refs } = await cadflow.assembly.change([
   *   { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'base' } },
   *   { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'lid', at: [0, 0, 60] } },
   *   { mate: { type: 'fastened', between: [{ origin: 'lid' }, { origin: 'base' }], ref: 'joint' } },
   * ]);
   * await cadflow.assembly.change([{ edit: refs.joint, settings: { offset: [0, 0, 25] } }]);
   * cadflow.log(`Fastened ${refs.lid} to ${refs.base}.`);
   * await cadflow.assembly.change([{ delete: refs.joint }, { delete: refs.lid }, { delete: refs.base }]);
   */
  change(changes: AssemblyChange[] | ((step: Step<AssemblyChange>) => Promise<void>), options?: StepOptions): Promise<ChangeResult>;
  /**
   * Exports the Assembly on screen to a file, as `partStudio.export` exports a Part Studio. An
   * Assembly is exported whole, leaving out hidden instances, as Onshape's dialog does.
   * @places assembly
   * @throws wrong-place The tab on screen is not an Assembly.
   * @throws invalid-args A format, unit or resolution is not one this function takes, units or a resolution were given for a format other than STL, or parts were given: an Assembly is exported whole.
   * @throws rejected Onshape refused the export or could not make the file, such as for an Assembly with nothing visible in it. The message is Onshape's own.
   * @throws too-large The file is larger than 50 MB.
   * @throws busy Onshape says the person's account has asked too much for now. The message says how long Onshape asks you to wait.
   * @throws not-available Onshape's page has changed and cadflow cannot export. Onshape's own Export dialog may still work.
   * @throws failed Onshape did not make the file in time. A file Onshape makes later is in its notifications, to download there.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { name } = await cadflow.assembly.export({ format: 'step' });
   * cadflow.log(`Exported ${name}.`);
   */
  export(options: ExportOptions): Promise<ExportedFile>;
}

/**
 * Something in the 3D view: in a Part Studio, a part by its name or id, or a face or edge by its
 * id, as `selection.changed` and `partStudio.parts` give them; in an Assembly, an instance as an
 * `InstanceRef`, or a face or edge of one as an `InstanceEntity`, a picked `Item` included. A
 * text that is no part's or instance's name is read as an id, such as a face's, and one that
 * several have throws `not-found`. The answer gives ids.
 */
export type ViewItem = InstanceRef | InstanceEntity;

/** How `view.highlight` draws its items. */
export interface HighlightOptions {
  /** Draws only the edges around each item. */
  outline?: boolean;
  /**
   * The color to draw in, as `#rrggbb`. Without it, the highlight is the blue of Onshape's
   * comments. A tab shows at most five colors at once, besides that blue, across every package.
   */
  color?: string;
}

/** Items that `view.highlight` draws in one look, beside groups in other looks. */
export interface HighlightGroup extends HighlightOptions {
  /** The items to draw in this group's look. */
  items: ViewItem[];
}

/**
 * How `view.isolate` shows the rest of the model, as the controls of Onshape's Isolate panel set it.
 * What you leave out stays as the person last set it in that panel.
 */
export interface IsolateOptions {
  /** How much of the rest shows, from 0, unseen, to 1, as solid as Onshape's slider allows. */
  opacity?: number;
  /** Shows the inside of the rest, as the panel's Show internal geometry does. */
  internal?: boolean;
  /** Lets the person pick the rest, as the panel's Select transparent geometry does. */
  selectable?: boolean;
}

/**
 * How a shape `view.addShapes` draws looks. Without a color, a line or mesh is amber, `#f5a524`, and a
 * copy keeps its part's colors. A color is for a copy's faces, and its edges keep their own; a
 * see-through copy's edges are drawn faint, as Onshape draws a see-through part's.
 */
export interface ShapeLook {
  /** Its color, as `#rrggbb`. */
  color?: string;
  /** How opaque it is, from 0, clear, to 1, the default. */
  opacity?: number;
  /** How many pixels wide its lines and points are drawn, from 1 to 20. 2 by default. */
  width?: number;
}

/**
 * One shape `view.addShapes` draws, in millimeters in its group's own frame: a line, a copy of a
 * part, or a mesh of triangles, lines and points.
 *
 * - `copy` draws a copy of something in the model by its id, where it is, moved by the frame: a part
 *   in a Part Studio, as `partStudio.parts` lists it, or an instance in an Assembly, as
 *   `assembly.tree` lists it. A sub-assembly's instance is copied with all that is inside it. An
 *   instance inside a sub-assembly is copied by its path, as a selected instance's `path` gives it,
 *   such as `[subAssemblyId, instanceId]`. It draws it as the model has it, so it follows each
 *   rebuild; one deleted since has no copy until it is back.
 * - A mesh has `triangles`, three points to each, `lines`, two points to each, and `points`.
 */
export type Shape =
  | (ShapeLook & { line: { from: Point; to: Point } })
  | (ShapeLook & { copy: string | string[] })
  | (ShapeLook & { triangles?: Point[]; lines?: Point[]; points?: Point[] });

/**
 * Where a group of shapes sits in the model, as a mate connector does: its own origin, and its own
 * z and x directions. Its shapes are given in this frame, so a bolt drawn once along z is moved onto
 * a hole by its frame alone. Without one, the group sits at the model's origin, in the model's axes.
 * Without `x`, the model's x is taken, or its y when `z` is along x; an `x` not square to `z` is
 * made square.
 */
export interface Frame {
  /** Where its origin is in the model, in millimeters. */
  origin: Point;
  /** Its z direction, `[0, 0, 1]` by default. */
  z?: Point;
  /** Its x direction. */
  x?: Point;
}

/**
 * The 3D view: where it looks from, how it draws the model, and what stands out in it. Part of the
 * toolkit. Nothing here changes the model, or the person's own settings: a change to the view
 * lasts in this tab until something else changes it. A highlight or isolate is yours until you replace it or clear it with an empty
 * list, and shapes until you remove them. These three also end by themselves when your package
 * stops or another tab shows.
 *
 * Onshape draws the model a moment after a tab opens or a change, and again after each change. A
 * turn, a fit, a named view or a picture waits until it has, however long that takes, and so does
 * a highlight, isolate or copy of an item it has not drawn yet, such as a part a change just made.
 * While a feature's dialog is open, the view draws its preview, and nothing waits for the model.
 * A call that waits fails with `wrong-place` if another tab comes on screen first.
 */
export interface ViewTools {
  /**
   * Turns the view to a standard view, as Onshape's view cube does, and answers once Onshape
   * shows it.
   * @places partStudio, assembly
   * @throws invalid-args `view` is not one of the standard views.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or another tab came on screen before Onshape drew the model.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view.
   * @throws failed Onshape did not show the view in time.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * await cadflow.view.turnTo('top');
   */
  turnTo(view: StandardView): Promise<void>;
  /**
   * Zooms the view so the whole model fits, as Onshape's own zoom to fit does. It fits once the view
   * has drawn the model as it is, so what a change just moved is in the fit, and answers once the
   * view has stopped.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or another tab came on screen before Onshape drew the model.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view.
   * @throws failed Onshape refused the call, or the view did not stop in time. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * await cadflow.view.fit();
   */
  fit(): Promise<void>;
  /**
   * Answers where the view looks from.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const camera = await cadflow.view.camera();
   * cadflow.log(`Looking from ${camera.eye.join(', ')} mm.`);
   */
  camera(): Promise<Camera>;
  /**
   * Turns the view to look from a camera, as a named view does, and answers the camera once Onshape
   * shows it. `up` need not be square to `direction`: the view keeps as much of it as it can. Left
   * out, `perspective` and `height` stay as the view has them. A view that is not in perspective
   * looks the same from anywhere along its direction, and Onshape may move its eye there: the answer
   * says where it is.
   * @places partStudio, assembly
   * @throws invalid-args A direction is `[0, 0, 0]`, `up` is along `direction`, or a field is not a camera's.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or another tab came on screen before Onshape drew the model.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view.
   * @throws failed Onshape did not show the view in time.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const before = await cadflow.view.camera();
   * await cadflow.view.setCamera({ eye: [0, -300, 0], direction: [0, 1, 0], up: [0, 0, 1], height: 150 });
   * await cadflow.view.setCamera(before);
   */
  setCamera(camera: Partial<Pick<Camera, 'perspective' | 'height'>> & Pick<Camera, 'eye' | 'direction' | 'up'>): Promise<Camera>;
  /**
   * Answers the names of the tab's named views, as Onshape's Named views dialog lists them.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find its named views.
   * @throws failed Onshape did not answer in time.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const names = await cadflow.view.namedViews();
   * cadflow.log(`This tab has ${names.length} named views.`);
   */
  namedViews(): Promise<string[]>;
  /**
   * Turns the view to one of the tab's named views, with its section planes, as Onshape's Named
   * views dialog does, and answers once Onshape shows it.
   * @places partStudio, assembly
   * @throws invalid-args `name` is not text.
   * @throws not-found The tab has no named view by that name.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or another tab came on screen before Onshape drew the model.
   * @throws not-available Onshape's page has changed and cadflow cannot find its named views.
   * @throws failed Onshape did not answer, or show the view, in time.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const [first] = await cadflow.view.namedViews();
   * if (first !== undefined) await cadflow.view.showNamedView(first);
   */
  showNamedView(name: string): Promise<void>;
  /**
   * Answers how Onshape draws the model now. `analysis` means one of its analyses, such as zebra
   * stripes, has the view.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find the 3D view.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const mode = await cadflow.view.renderMode();
   * cadflow.log(`The view is ${mode}.`);
   */
  renderMode(): Promise<RenderMode | 'analysis'>;
  /**
   * Draws the model in a render mode, as Onshape's view menu does, without changing the mode the
   * person set as their default, and answers the mode the view is drawn in.
   * @places partStudio, assembly
   * @throws invalid-args `mode` is not one of the render modes.
   * @throws rejected Onshape kept its mode, as it does while an analysis such as interference detection is on.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find its render modes.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * await cadflow.view.setRenderMode('translucent');
   * await cadflow.view.setRenderMode('shaded');
   */
  setRenderMode(mode: RenderMode): Promise<RenderMode>;
  /**
   * Answers the planes that cut the view, none when it is not cut. All the tabs of a document share
   * them, so a cut made in one shows in the next.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find its section view.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const planes = await cadflow.view.section();
   * cadflow.log(planes.length === 0 ? 'The view is not cut.' : `${planes.length} planes cut the view.`);
   */
  section(): Promise<SectionPlane[]>;
  /**
   * Cuts the view with planes, as Onshape's section view does, in place of any before, and answers
   * the planes that cut it then, as `section` does. With none, the view is whole again. Onshape cuts
   * with at most three. The cut stays when the person goes to another of the document's tabs.
   * @places partStudio, assembly
   * @throws invalid-args There are more planes than Onshape takes, or a normal is `[0, 0, 0]`.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find its section view.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * await cadflow.view.setSection([{ point: [0, 0, 10], normal: [0, 0, -1] }]);
   * await cadflow.view.setSection([]);
   */
  setSection(planes: SectionPlane[]): Promise<SectionPlane[]>;
  /**
   * Highlights items in the 3D view in Onshape's own highlight: the blue Onshape uses for a
   * comment's items, or the `color` you give. To show items in several looks at once, give a list
   * of groups instead, each with its own `color` and `outline`, and no `options`. Each call takes the place of your
   * package's last highlight, every color of it, and an empty list clears it. The person's
   * selection draws over it, and while the pointer is on an item of yours in a color, Onshape's
   * hover shows there instead. Each package's highlight shows beside the others'.
   * @places partStudio, assembly
   * @throws invalid-args An item is not one Onshape shows in this tab, or is not in a shape this function takes, a list mixes items and groups, or `color` is not `#rrggbb`. Nothing of the call shows.
   * @throws not-found Several parts or instances have the name given. The message gives their ids.
   * @throws busy The tab already shows five colors of highlight and yours is not one of them. Nothing of the call shows.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or another tab came on screen before Onshape drew the model.
   * @throws not-available Onshape's page has changed and cadflow cannot find its highlights.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const [part] = await cadflow.partStudio.parts();
   * await cadflow.view.highlight([part.id], { outline: true });
   * cadflow.log(`Outlined ${part.name}.`);
   * const parts = await cadflow.partStudio.parts();
   * await cadflow.view.highlight(parts.map((p, i) => ({ items: [p.id], color: i % 2 ? '#9b6fe6' : '#e6a23c', outline: i % 2 === 1 })));
   * await cadflow.view.highlight([]);
   */
  highlight(items: ViewItem[] | HighlightGroup[], options?: HighlightOptions): Promise<void>;
  /**
   * Isolates items with Onshape's own Isolate: they show as they are, and the rest of the model
   * fades, with Onshape's Isolate panel open. Give parts in a Part Studio and instances in an
   * Assembly. Each call replaces your last isolate, and an empty list ends it. The person can change
   * the panel's controls or close it, which ends your isolate. What you set of the panel's controls
   * lasts only while your isolate shows and is never saved to the person's account.
   * @places partStudio, assembly
   * @throws invalid-args An item is not one Onshape shows in this tab, or an option is not in the shape this function takes.
   * @throws not-found Several parts or instances have the name given. The message gives their ids.
   * @throws busy The person, or another package, is isolating something in this tab.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or another tab came on screen before Onshape drew the model.
   * @throws not-available Onshape's page has changed and cadflow cannot find its isolate.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const [part] = await cadflow.partStudio.parts();
   * await cadflow.view.isolate([part.id], { opacity: 0.3 });
   * cadflow.log(`Isolated ${part.name}.`);
   * await cadflow.view.isolate([]);
   */
  isolate(items: ViewItem[], options?: IsolateOptions): Promise<void>;
  /**
   * Takes a picture of the model as the view draws it, from a camera of its own and with only some
   * parts or instances, and leaves the view as it is: the person never sees the picture's camera or
   * the parts it leaves out. It shows the view's render mode, section, looks and highlights, and
   * leaves out Onshape's view cube. Nothing is sent to Onshape.
   * @places partStudio, assembly
   * @throws invalid-args A camera, item or option is not in the shape this function takes, or an item is not one Onshape shows in this tab.
   * @throws not-found Several parts or instances have the name given. The message gives their ids.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or another tab came on screen before Onshape drew the model.
   * @throws not-available Onshape's page has changed and cadflow cannot find how its view draws a picture.
   * @throws failed Onshape could not draw the picture.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const above = await cadflow.view.picture({ camera: { direction: [0, 0, -1], up: [0, 1, 0] } });
   * cadflow.log(`A ${above.width} by ${above.height} picture from above.`);
   */
  picture(options?: PictureOptions): Promise<Picture>;
  /**
   * Draws shapes in the 3D view and answers their group's id, to change, move or take them away. They
   * turn with the view, and the model hides whatever of them is behind it.
   * They are in this tab's view alone: never part of the model, nothing is sent to Onshape, and
   * clicks pass through them to the model. Use them to show what a change will make before it is
   * made, such as a bolt following the pointer before it is placed. Each package's shapes show
   * beside the others'.
   * @places partStudio, assembly
   * @throws invalid-args A shape is not in a shape this function takes, a point is not three numbers, the shapes hold more than a million points, or a frame's `z` is `[0, 0, 0]` or along its `x`. Nothing of the call shows.
   * @throws not-found A copy names a part or instance the tab on screen does not show.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or another tab came on screen before Onshape drew the model.
   * @throws not-available Onshape's page has changed and cadflow cannot draw in the view, or cannot draw copies of parts.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * // A bolt's axis along z, its head at the origin, drawn once and placed by its frame.
   * const bolt = [{ line: { from: [0, 0, 4], to: [0, 0, -20] }, width: 3 }];
   * const { id } = await cadflow.view.addShapes(bolt, { frame: { origin: [0, 0, 20] } });
   * await cadflow.view.moveShapes(id, { origin: [10, 0, 20], z: [0, 0, 1] });
   * await cadflow.view.updateShapes(id, bolt.map((shape) => ({ ...shape, color: '#3cb371' })));
   * await cadflow.view.removeShapes(id);
   */
  addShapes(shapes: Shape | Shape[], options?: { frame?: Frame }): Promise<{ id: string }>;
  /**
   * Draws other shapes in place of a group's. With `frame` the group moves there too; without one it
   * stays where it is.
   * @places partStudio, assembly
   * @throws not-found The group has ended: it was removed, your package stopped or another tab showed.
   * @throws invalid-args A shape or the frame is not as `addShapes` takes them; the group stays as it was.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or another tab came on screen before Onshape drew the model.
   * @throws not-available Onshape's page has changed and cadflow cannot draw in the view, or cannot draw copies of parts.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { id } = await cadflow.view.addShapes({ points: [[0, 0, 0]] });
   * await cadflow.view.updateShapes(id, { points: [[0, 0, 0], [0, 0, 10]], color: '#3cb371' });
   * await cadflow.view.removeShapes(id);
   */
  updateShapes(id: string, shapes: Shape | Shape[], options?: { frame?: Frame }): Promise<void>;
  /**
   * Puts a group in another frame, without drawing its shapes again: cheap enough to follow the
   * pointer.
   * @places partStudio, assembly
   * @throws not-found The group has ended: it was removed, your package stopped or another tab showed.
   * @throws invalid-args The frame is not as `addShapes` takes it.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { id } = await cadflow.view.addShapes({ line: { from: [0, 0, 0], to: [0, 0, 10] } });
   * await cadflow.view.moveShapes(id, { origin: [5, 0, 0], z: [1, 0, 0] });
   * await cadflow.view.removeShapes(id);
   */
  moveShapes(id: string, frame: Frame): Promise<void>;
  /**
   * Takes a group out of the view. Taking it away twice does nothing.
   * @places partStudio, assembly
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { id } = await cadflow.view.addShapes({ line: { from: [0, 0, 0], to: [10, 10, 10] } });
   * await cadflow.view.removeShapes(id);
   */
  removeShapes(id: string): Promise<void>;
}

/** What is selected in the Part Studio or Assembly on screen, and what is under the pointer. Part of the toolkit. Only `set` changes the selection, and selecting never changes the model. */
export interface SelectionTools {
  /**
   * Answers what is selected, in the order it was selected, each by its kind.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find the selection.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const items = await cadflow.selection.items();
   * const faces = items.filter((item) => item.kind === 'face');
   * cadflow.log(`${items.length} selected, ${faces.length} of them faces.`);
   */
  items(): Promise<Selected[]>;
  /**
   * Answers what is under the pointer in the 3D view, or null, and `at`, the point in the model
   * under the pointer, or null over empty space and before the pointer has moved over the page.
   * `ray` is the line of sight through the pointer, over empty space too, or null off the 3D view:
   * meet it with a plane of your own to place something where nothing is drawn.
   * `selection.changed` says when the selection changes, and `pointer.moved` when the pointer
   * moves onto another item; `at` changes as it moves over one item, so read again to follow it.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws not-available Onshape's page has changed and cadflow cannot find what is under the pointer.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { item, at } = await cadflow.selection.pointer();
   * if (item && at) cadflow.log(`Over a ${item.kind} at ${at.map((n) => n.toFixed(1)).join(', ')} mm.`);
   */
  pointer(): Promise<{ item: Selected | null; at: Point | null; ray: Ray | null }>;
  /**
   * Selects faces, edges, vertices and parts by Onshape's ids for them, such as `selection.items`
   * and `partStudio.parts` give, in place of what was selected, as clicking each would. With `add`,
   * adds them to what is selected. No ids clears the selection. Answers what is selected then. A
   * selection fills the box of an open dialog that takes one, as a click would, and an item the box
   * does not take is left out of it and of the answer.
   * @places partStudio
   * @throws invalid-args An id is not one this Part Studio has drawn, or `ids` is not a list of ids. Nothing was selected.
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws not-available Onshape's page has changed and cadflow cannot find the selection.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const [part] = await cadflow.partStudio.parts();
   * if (part) {
   *   const selected = await cadflow.selection.set([part.id]);
   *   cadflow.log(`Selected ${selected.length} item.`);
   *   await cadflow.selection.set([]);
   * }
   */
  set(ids: string[], options?: { add?: boolean }): Promise<Selected[]>;
  /**
   * Measures the edges among what is selected, against the model as it is when you call: each
   * edge's length as Onshape's Measure tool works it out, never as the 3D view draws it. What is
   * selected that is not an edge is in `skipped`, so an answer with no edges tells "nothing
   * selected" from "no edges selected". Nothing selected answers no edges, complete.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or it shows a version.
   * @throws stale The model changed, or another configuration showed, before the read finished. Read again.
   * @throws wrong-target Another tab showed before the read finished. cadflow reads nothing in its place.
   * @throws not-available Onshape's page has changed and cadflow cannot read the selection or measure, or the Assembly is configured, which cadflow cannot yet observe.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const read = await cadflow.selection.edgeLengths();
   * const under = cadflow.lengths.parse('2 mm');
   * const short = read.edges.filter((e) => 'length' in e && cadflow.lengths.compare(e.length, under) < 0);
   * cadflow.log(`${short.length} of ${read.edges.length} edges are shorter than 2 mm${read.complete ? '' : ', and some could not be measured'}.`);
   */
  edgeLengths(): Promise<SelectedEdgeLengths>;
}

/** A unit a `Length` is in. */
export type LengthUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft' | 'yd';

/**
 * A length as plain data, such as `{ value: 2, unit: 'mm' }`, the same in page code, host code and
 * an outside program. A measured length is in millimeters. Compare lengths with
 * `cadflow.lengths.compare`, which works across units.
 */
export interface Length {
  /** The number, finite. */
  value: number;
  /** Its unit. */
  unit: LengthUnit;
}

/**
 * Lengths as plain data, in page code and host code. Two lengths compare in millimeters rounded to
 * 12 significant figures, the precision cadflow reads Onshape's measurements to: 1.9999999999999 mm
 * is 2 mm, 1.99999999999 mm is less than 2 mm, and 0.0787401574803 in is 2 mm.
 */
export interface Lengths {
  /**
   * Reads a length from text, such as `'2 mm'`, `'2mm'` or `'0.08 in'`, or checks one given as
   * `{ value, unit }`, and answers it as a `Length`. With `positive`, it must be more than zero.
   * @places onshape, app
   * @throws invalid-args It is not a finite number with one of the units `LengthUnit` lists, or not more than zero with `positive`.
   * @example
   * const limit = cadflow.lengths.parse('0.08 in', { positive: true });
   * cadflow.log(`${limit.value} ${limit.unit}`);
   */
  parse(given: string | Length, options?: { positive?: boolean }): Length;
  /**
   * Answers -1 when `a` is shorter than `b`, 0 when they are the same length and 1 when `a` is
   * longer, in any units. Say which you mean: `< 0` is strictly shorter, `<= 0` shorter or the same.
   * @places onshape, app
   * @throws invalid-args A length is not one `parse` reads.
   * @example
   * const edge = cadflow.lengths.parse('0.0787401574803 in');
   * cadflow.log(cadflow.lengths.compare(edge, '2 mm') < 0, cadflow.lengths.compare(edge, '2 mm') <= 0); // false true
   */
  compare(a: string | Length, b: string | Length): -1 | 0 | 1;
  /**
   * Answers the length in another unit, rounded to 12 significant figures.
   * @places onshape, app
   * @throws invalid-args The length is not one `parse` reads, or the unit is not a `LengthUnit`.
   * @example
   * const inches = cadflow.lengths.convert('25.4 mm', 'in');
   * cadflow.log(inches.value); // 1
   */
  convert(given: string | Length, unit: LengthUnit): Length;
}

/**
 * The model a read was made against: one Part Studio or Assembly tab of a document, in one
 * workspace and configuration, at one microversion of the document. Onshape moves the document's
 * microversion with every change in the workspace, in any tab and by anyone, so an observation of
 * an Assembly goes stale when one of its Part Studios changes. An undo puts the model back and may
 * give back its old microversion too, so an observation from before the edit may hold again. Give it
 * to a later read to make that read see the same model: if the tab on screen no longer shows it,
 * the read fails instead of reading what shows now.
 */
export interface Observation {
  /** The document's id. */
  documentId: string;
  /** The workspace's id. */
  workspaceId: string;
  /** The tab's id. */
  elementId: string;
  /** Whether the tab is a Part Studio or an Assembly. */
  place: 'partStudio' | 'assembly';
  /** The value of each of the tab's configuration inputs, as JSON sorted by input id, such as `{"List_size":"Small"}`, or `''` for a tab without inputs. */
  configuration: string;
  /** Onshape's id of the version of the document the read saw. */
  microversion: string;
}

/**
 * An edge by Onshape's id for it, and in an Assembly the path of its instance from the top, as
 * `cadflow.selection` gives it. An `Item` is one as it is: only its `id` and `path` are read.
 */
export interface EdgeRef {
  /** Onshape's id of the edge. */
  id: string;
  /** In an Assembly, the ids of the instances from the top down to the edge's. */
  path?: string[];
}

/**
 * One edge's length, or why it has none: `not-an-edge` for a face, vertex or part, `not-found` for
 * an id the model does not have, `limit` for an edge past what one read measures, and `failed` when
 * Onshape did not answer.
 */
export type EdgeLength = { edge: EdgeRef; length: Length } | { edge: EdgeRef; error: { code: 'not-an-edge' | 'not-found' | 'limit' | 'failed'; message: string } };

/**
 * The lengths of edges, read against one observation. `edges` has one entry for each edge asked
 * for, in order: none is left out. A read measures at most 100 edges and starts none after 30 seconds;
 * the rest answer `limit`. `complete` is true only when every edge has its length.
 */
export interface EdgeLengths {
  /** The model the lengths were read against. */
  observation: Observation;
  /** Each edge with its length or why it has none. */
  edges: EdgeLength[];
  /** Whether every edge has its length. */
  complete: boolean;
}

/** The lengths of the edges among what is selected, and what else is selected. */
export interface SelectedEdgeLengths extends EdgeLengths {
  /** What is selected that is not an edge, each by its id and kind, as `Selected` names it. */
  skipped: { id: string; kind: string }[];
}

/** The model on screen, as reads are made against it. Part of the toolkit. Nothing here changes the model. */
export interface ModelTools {
  /**
   * Answers the model the Part Studio or Assembly on screen shows now, which a later read can be
   * made against.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or it shows a version.
   * @throws not-available Onshape's page has changed and cadflow cannot read the model, or the Assembly is configured, which cadflow cannot yet observe.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const seen = await cadflow.model.observation();
   * cadflow.log(`Read at ${seen.microversion} in ${seen.place}.`);
   */
  observation(): Promise<Observation>;
  /**
   * Measures edges, each by Onshape's Measure tool, and answers each one's length. Given the
   * `observation` an earlier read answered, it reads that model or fails: it never reads another
   * tab, a changed model or another configuration in its place. Without one, it reads the model
   * on screen as you call.
   * @places partStudio, assembly
   * @throws invalid-args An edge is not an `EdgeRef`, there are more than 10,000, or the observation is not one `observation` answers.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or it shows a version.
   * @throws stale The model changed, or another configuration showed, since the observation, or before the read finished. Read again.
   * @throws wrong-target The tab on screen is not the one the observation is of, or another showed before the read finished.
   * @throws not-available Onshape's page has changed and cadflow cannot measure, or the Assembly is configured, which cadflow cannot yet observe.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const picked = (await cadflow.selection.items()).filter((item) => item.kind === 'edge');
   * const seen = await cadflow.model.observation();
   * const read = await cadflow.model.edgeLengths(picked, { observation: seen });
   * for (const e of read.edges) cadflow.log(e.edge.id, 'length' in e ? `${e.length.value} mm` : e.error.code);
   */
  edgeLengths(edges: EdgeRef[], options?: { observation?: Observation }): Promise<EdgeLengths>;
}

/** Where a `Live` read is: stopped, reading with the last answer if there is one, ready with its answer, or failed with its error's code and message. */
export type LiveState<T> = { status: 'stopped' } | { status: 'reading'; value?: T } | { status: 'ready'; value: T } | { status: 'failed'; error: { code: string; message: string } };

/** A read kept up to date, as `cadflow.live` answers it. */
export interface Live<T> {
  /** Starts listening and reads at once. Starting it while it runs does nothing, so it never listens twice. */
  readonly start: () => void;
  /** Stops listening and drops a read still under way: nothing more is told until it starts again. Stopping it twice does nothing. */
  readonly stop: () => void;
  /** Reads again now, while it runs, as an event would make it. */
  readonly refresh: () => void;
  /** What it last told. */
  readonly state: LiveState<T>;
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
  /** For one of Onshape's own Part Studio features, its kind, which an `add` in `partStudio.change` takes as its `type` to make the feature with no dialog, such as `extrude`. */
  feature?: string;
}

/**
 * Onshape's own commands: what its toolbar and tool search offer. Part of the toolkit. Running one
 * does what its button does, so most open Onshape's dialog for the person to finish, and the model
 * changes only when they do.
 */
export interface OnshapeTools {
  /**
   * Lists the commands Onshape's tool search offers in the tab on screen: a Part Studio's features,
   * an Assembly's tools, or a sketch's tools while one is open.
   * @places partStudio, assembly
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly.
   * @throws busy Onshape is still loading the tab.
   * @throws not-available Onshape's page has changed and cadflow cannot find its commands.
   * @throws failed Onshape refused the call. The message says why.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const commands = await cadflow.onshape.commands();
   * cadflow.log(commands.map((command) => command.label).join(', '));
   */
  commands(): Promise<OnshapeCommand[]>;
  /**
   * Runs one of Onshape's commands by its id, as its toolbar button does, and answers once its
   * dialog shows, or says that it opened none, as a mode does. The dialog stays open for the person
   * to fill in and finish. If they have a selection, it is already in the dialog, as with Onshape's
   * own button. A dialog still open when its tab closes or loads again is kept as it stands, as
   * Onshape does for a person, so close any dialog your package does not mean to leave to the person.
   * @places partStudio, assembly
   * @throws invalid-args `id` is not text of 1 to 500 characters.
   * @throws not-found Onshape offers no command with that id in the tab on screen.
   * @throws rejected Onshape has the command turned off here, or did not open its dialog.
   * @throws busy A dialog is open in Onshape, which running another command would commit: close it first. Inside an open sketch, only the sketch's own tools run. Also while Onshape still loads the tab or answers an earlier call, or when another dialog took the place of the one the command opened, which cadflow then leaves as it is.
   * @throws cannot-edit The person can only view this document.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or it changed while Onshape loaded or opened the dialog. cadflow leaves the other tab as it is.
   * @throws not-available Onshape's page has changed and cadflow cannot find its commands.
   * @throws failed Onshape did not finish opening the dialog in time. The message says whether cadflow closed the dialog.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { dialog } = await cadflow.onshape.run('extrude');
   * // The person fills in the extrude and presses OK. To take the dialog back instead:
   * if (dialog) await cadflow.onshape.closeDialog();
   */
  run(id: string): Promise<{ dialog: boolean }>;
  /**
   * Closes the dialog open in Onshape without its changes, as its own Cancel does: a feature's, a
   * sketch's or an operation's. It never changes the model. It closes the dialog open when it was
   * asked for, and leaves alone one opened after, and answers whether it closed one.
   * @places partStudio, assembly
   * @throws busy Onshape is still answering an earlier call, or the open dialog changed while it waited. Nothing was closed.
   * @throws wrong-place The tab on screen is not a Part Studio or an Assembly, or it changed while Onshape answered. Nothing was closed.
   * @throws not-available Onshape's page has changed and cadflow cannot find its dialogs.
   * @throws failed cadflow sent Onshape the cancel, but Onshape did not answer it, or take out the feature the dialog started, in time. The message says what to check.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { closed } = await cadflow.onshape.closeDialog();
   * if (closed) cadflow.notify('Closed the open dialog.');
   */
  closeDialog(): Promise<{ closed: boolean }>;
  /**
   * Undoes as Onshape's Ctrl+Z does, in the tab on screen when it was asked for: the newest entry
   * in Onshape's undo list, or the whole step a package's `change` made when that step is on top,
   * whoever made it. Answers once the model shows the undo, so a read right after sees it, with the
   * entries it took back, newest first, as the undo list shows them. With `tab`, the name or id of
   * the tab you mean, it undoes nothing when another tab is on screen.
   * @places partStudio, assembly, variableStudio
   * @throws rejected There is nothing to undo.
   * @throws busy A feature, sketch or mate is open for editing in Onshape, or Onshape is still busy with an earlier change. Nothing was undone.
   * @throws cannot-edit The person can only view this document.
   * @throws wrong-place The tab on screen is not a Part Studio, an Assembly or a Variable Studio, or not the `tab` you gave, or it changed before the undo was sent. Nothing was undone.
   * @throws not-found The document has no Part Studio, Assembly or Variable Studio by the `tab` you gave, or several by its name.
   * @throws invalid-args `tab` is not a text.
   * @throws not-available Onshape's page has changed and cadflow cannot find what undoing needs.
   * @throws failed Onshape did not show the undo in time. The message says what to check.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { entries } = await cadflow.onshape.undo();
   * cadflow.notify(`Undid ${entries.join(', ')}.`);
   */
  undo(options?: { tab?: string }): Promise<{ entries: string[] }>;
  /**
   * Redoes as Onshape's Ctrl+Y does: the newest entry in Onshape's redo list, or a whole step that
   * one undo took back. Answers once the model shows the redo, so a read right after sees it, with
   * the entries it put back, newest first, as the undo list shows them. With `tab`, the name or id
   * of the tab you mean, it redoes nothing when another tab is on screen.
   * @places partStudio, assembly, variableStudio
   * @throws rejected There is nothing to redo.
   * @throws busy A feature, sketch or mate is open for editing in Onshape, or Onshape is still busy with an earlier change. Nothing was redone.
   * @throws cannot-edit The person can only view this document.
   * @throws wrong-place The tab on screen is not a Part Studio, an Assembly or a Variable Studio, or not the `tab` you gave, or it changed before the redo was sent. Nothing was redone.
   * @throws not-found The document has no Part Studio, Assembly or Variable Studio by the `tab` you gave, or several by its name.
   * @throws invalid-args `tab` is not a text.
   * @throws not-available Onshape's page has changed and cadflow cannot find what redoing needs.
   * @throws failed Onshape did not show the redo in time. The message says what to check.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * await cadflow.onshape.undo();
   * await cadflow.onshape.redo();
   */
  redo(options?: { tab?: string }): Promise<{ entries: string[] }>;
}

/** What React made with `createElement`. */
export interface ScreenElement {
  /** The element's kind: a tag name such as `div`, or a component. */
  readonly type: unknown;
  /** What it was given. */
  readonly props: unknown;
  /** The key that tells it apart from its neighbors in a list. */
  readonly key: string | null;
}

/** What React draws: an element, text, a number, or nothing (`null`, `false`, `true` or `undefined`), or a list of them. */
export type ScreenNode = ScreenElement | string | number | boolean | null | undefined | ScreenNode[];

/** A component: a function that takes its props and answers what to draw. */
export type Component<P> = (props: P) => ScreenNode;

/**
 * A press, move or release of the pointer on one of your elements. For a drag, call `currentTarget.setPointerCapture(pointerId)` on the press, so the moves
 * and the release still come while the pointer is outside the element.
 */
export interface ElementPointerEvent {
  /** Across the page, in pixels. */
  readonly clientX: number;
  /** Down the page, in pixels. */
  readonly clientY: number;
  /** The button that changed: 0 is the main one. */
  readonly button: number;
  /** The buttons held, one bit each: 1 is the main one. */
  readonly buttons: number;
  /** Which pointer it is, for `setPointerCapture`. */
  readonly pointerId: number;
  /** Whether Shift was held. */
  readonly shiftKey: boolean;
  /** Whether Ctrl was held. */
  readonly ctrlKey: boolean;
  /** Whether Alt was held. */
  readonly altKey: boolean;
  /** Whether the Windows or Command key was held. */
  readonly metaKey: boolean;
  /** The element the handler is on. */
  readonly currentTarget: { setPointerCapture(pointerId: number): void; releasePointerCapture(pointerId: number): void; getBoundingClientRect(): { left: number; top: number; width: number; height: number } };
  /** Stops the browser's own reaction, such as selecting text while dragging. */
  readonly preventDefault: () => void;
}

/** What a plain element such as `div`, `span` or `img` takes. `className` takes the layout classes the guide lists. An `img` shows a `data:` or `blob:` address in `src`, or a picture from a site your manifest names; an `option` takes its `value`. `onPointerCancel` comes when the pointer is lost mid-drag, as when the window loses it: end the drag there as on a release. `onKeyDown` hears each key pressed in what the element holds. */
export type ElementProps = { className?: string; title?: string; src?: string; alt?: string; value?: string; key?: string | number; role?: string; style?: { [name: string]: string | number }; onClick?: () => void; onPointerDown?: (event: ElementPointerEvent) => void; onPointerMove?: (event: ElementPointerEvent) => void; onPointerUp?: (event: ElementPointerEvent) => void; onPointerCancel?: (event: ElementPointerEvent) => void; onKeyDown?: (event: InputKeyEvent) => void; [attribute: `aria-${string}`]: string | boolean | undefined };

/**
 * React 19, as `cadflow.screen.React`. Your package's page code gets its own copy, apart from every
 * other package's. These are the parts most packages use; the rest of React's API is there too.
 */
export interface ReactApi {
  /** Makes an element: a tag name such as `'div'` with its props, or a component with its props, and its children. */
  readonly createElement: { (type: string, props?: ElementProps | null, ...children: ScreenNode[]): ScreenElement; <P>(type: Component<P>, props?: P | null, ...children: ScreenNode[]): ScreenElement };
  /** Groups children without adding an element around them, as `createElement(React.Fragment, null, ...)`. */
  readonly Fragment: Component<{ children?: ScreenNode }>;
  /** State a component keeps between draws, and the function that changes it and draws again. */
  readonly useState: <T>(initial: T | (() => T)) => [T, (next: T | ((previous: T) => T)) => void];
  /** Runs `effect` after a draw when one of `deps` changed, and the function it answers before the next run or when the component goes. */
  readonly useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => void;
  /** A box that keeps a value between draws without drawing again when it changes. */
  readonly useRef: <T>(initial: T) => { current: T };
  /** A value worked out again only when one of `deps` changed. */
  readonly useMemo: <T>(make: () => T, deps: readonly unknown[]) => T;
}

/** A button's props. Pick a `variant` and `size`. */
export interface ButtonProps {
  /** `default` for the one main action, `outline` for the others, `ghost` and `quiet` for buttons in toolbars and lists. */
  variant?: 'default' | 'outline' | 'ghost' | 'quiet';
  /** `default` is 28 pixels tall; `icon` and `icon-sm` are square, for a button with only an icon. */
  size?: 'default' | 'sm' | 'icon' | 'icon-sm';
  /** Runs when the person clicks the button or presses Enter or Space on it. */
  onClick?: () => void;
  /** Grays the button out and stops clicks. */
  disabled?: boolean;
  /** The tooltip. */
  title?: string;
  /** What a screen reader says, for a button with only an icon. */
  'aria-label'?: string;
  /** Focuses the button when it first shows, as in a box of choices a key opened. */
  autoFocus?: boolean;
  /** What the button shows: a label that names its action, and an icon if you like. */
  children?: ScreenNode;
}

/** A text box's props. */
export interface InputProps {
  /** The text in the box, when your component keeps it in state. */
  value?: string;
  /** Runs on each change; read the text from `event.target.value`. */
  onChange?: (event: { target: { value: string } }) => void;
  /** Gray text shown while the box is empty. */
  placeholder?: string;
  /** `text` or `number`. */
  type?: 'text' | 'number';
  /** Grays the box out. */
  disabled?: boolean;
  /** What a screen reader says the box is for. */
  'aria-label'?: string;
  /**
   * Runs on each key that reaches the box, before the box takes it, such as Enter to choose or the
   * arrow keys to move through a list of your own. Call `event.preventDefault()` to keep a key from
   * the box. A key that types a character types it here rather than running a cadflow command,
   * unless the person set that key to run in text boxes too. A key bound to a command that types
   * nothing, such as Ctrl+Tab, still runs its command and does not reach you. Onshape's shortcuts
   * never run from the box, and Esc reaches you unless the person bound it, so your panel can
   * close on it.
   */
  onKeyDown?: (event: InputKeyEvent) => void;
  /** Puts the cursor in the box when it first shows, so the person can type at once, as after a key opens your panel. */
  autoFocus?: boolean;
}

/** A key pressed in a text box or in an element, as `onKeyDown` gets it. */
export interface InputKeyEvent {
  /** The key, as the browser names it, such as `a`, `Enter`, `Escape` or `ArrowDown`. */
  key: string;
  /** Whether Shift was held. */
  shiftKey: boolean;
  /** Whether Alt, or Option on a Mac, was held. */
  altKey: boolean;
  /** Whether Ctrl was held. */
  ctrlKey: boolean;
  /** Whether the Command key on a Mac, or the Windows key, was held. */
  metaKey: boolean;
  /** The browser's own event. While `isComposing`, the key belongs to the person's input method, as an Enter that picks a Japanese word does. */
  nativeEvent: { isComposing: boolean };
  /** Keeps the key from a text box, so an arrow key does not move the cursor and a character key types nothing. */
  preventDefault: () => void;
}

/** A text box for several lines' props. Enter starts a new line, unless your `onKeyDown` keeps it. */
export interface TextareaProps {
  /** The text in the box, when your component keeps it in state. */
  value?: string;
  /** Runs on each change; read the text from `event.target.value`. */
  onChange?: (event: { target: { value: string } }) => void;
  /** Gray text shown while the box is empty. */
  placeholder?: string;
  /** How many lines tall it starts. It grows with its text, up to about twelve lines, then scrolls. */
  rows?: number;
  /** Grays the box out. */
  disabled?: boolean;
  /** What a screen reader says the box is for. */
  'aria-label'?: string;
  /** Runs on each key that reaches the box, before the box takes it, as `InputProps.onKeyDown` does. To save on Enter and start a new line on Shift+Enter, call `event.preventDefault()` for an Enter without Shift. */
  onKeyDown?: (event: InputKeyEvent) => void;
  /** Puts the cursor in the box when it first shows, after any text it holds, so the person can type at once, as after a key opens a box beside the pointer. */
  autoFocus?: boolean;
}

/** A switch's props. */
export interface SwitchProps {
  /** Whether it is on. */
  checked?: boolean;
  /** Runs when the person turns it on or off. */
  onCheckedChange?: (checked: boolean) => void;
  /** Grays the switch out. */
  disabled?: boolean;
  /** What a screen reader says the switch turns on and off. */
  'aria-label'?: string;
}

/** A list's props: the system's own select, with `option` elements as its children. */
export interface NativeSelectProps {
  /** The value of the chosen option. */
  value?: string;
  /** Runs when the person chooses another; read the value from `event.target.value`. */
  onChange?: (event: { target: { value: string } }) => void;
  /** The `option` elements, made with `createElement('option', { value }, label)`. */
  children?: ScreenNode;
  /** Grays the list out. */
  disabled?: boolean;
  /** What a screen reader says the list is for. */
  'aria-label'?: string;
}

/** cadflow's components, the same ones the shell uses, in Onshape's theme. */
export interface Components {
  /** A button. */
  readonly Button: Component<ButtonProps>;
  /** A one-line text box. */
  readonly Input: Component<InputProps>;
  /** Keys as cadflow writes them, such as `Ctrl+Shift+T`. */
  readonly Kbd: Component<{ keys: string }>;
  /** The system's own list to choose from. While it has the focus, the arrow keys and letters move it rather than running a cadflow command or an Onshape shortcut. */
  readonly NativeSelect: Component<NativeSelectProps>;
  /** How much of a task is done, from 0 to 1. */
  readonly Progress: Component<{ value: number }>;
  /** An on and off switch. */
  readonly Switch: Component<SwitchProps>;
  /** A text box for several lines, such as notes or a longer prompt. */
  readonly Textarea: Component<TextareaProps>;
}

/**
 * Where `screen.show` puts something: `point` pins a label to a point in the model, and it follows the
 * view as it turns; `pointer` keeps a label by the pointer over the view; `beside` opens a box. A panel is declared in your
 * manifest and drawn with `screen.panel`.
 */
export type Where = { place: 'point'; at: Point } | { place: 'pointer' } | Beside;

/**
 * A box that opens beside something in the view, for what the person types or chooses there. It
 * stands to the right of it, or on another side where there is more room, and stays where it opened
 * as the view turns. It is as wide as a panel beside the document, grows with what you draw, and never
 * leaves the view: a taller one scrolls.
 */
export interface Beside {
  /** Opens a box. */
  place: 'beside';
  /**
   * What it opens beside: a point in the model, a selected thing as `selection.items` answers it, a
   * list of them, which it stands clear of together, or the pointer. It opens by the pointer too when
   * the view shows none of them or has no room at their sides, and for an empty list. Of what is
   * selected, only a point, a vertex and a straight edge say where all of them is, so with anything
   * else it opens by the pointer. So `await cadflow.selection.items()` opens it by what the person
   * clicked, or where they point with nothing selected.
   */
  at: Point | Selected | (Point | Selected)[] | 'pointer';
  /** What a screen reader says the box is for, such as `Note`. */
  label: string;
  /**
   * Runs when the person closes the box with Esc, or it goes because another tab of the document
   * shows. It does not run when your own code closes it. Esc closes the box while the focus is in
   * it, unless something inside it kept the key with `event.preventDefault()`; pressed anywhere
   * else, Esc is Onshape's. Every key pressed in the box is its own, on a button too: Onshape does
   * not hear it, and only a binding with Ctrl, Alt or Command, of a function key, or that the person
   * set to run in text boxes too, runs. The box takes the focus only when something in it has
   * `autoFocus` or the person clicks in it, and keeps it as you draw it again. As it goes, the focus
   * returns to where it was, except to another package's text box.
   */
  onClose?: () => void;
}

/**
 * A panel your manifest declares, as `screen.panel` answers it. Its show and close commands, and its
 * close button, work on it too. The person moves a `float` panel by its title and sizes it from its
 * lower right corner, or with the arrow keys on its title, and cadflow shows it where they last left
 * it, in every tab, until they choose Put panels back.
 */
export interface Panel {
  /**
   * Shows it, drawing what your function answers. Showing it while it shows does nothing; showing it
   * while another answer of `screen.panel` for the same id shows it fails with `invalid-args`.
   */
  readonly show: () => void;
  /** Takes it away, without calling `onClose`. Closing it twice does nothing. */
  readonly close: () => void;
  /** Calls your function again and draws what it answers, while it shows. */
  readonly render: () => void;
  /** Whether it shows now. */
  readonly shown: boolean;
}

/** Something `screen.show` put on screen. */
export interface Shown {
  /** Draws it again with what you give, in place of what it showed. */
  readonly render: (node: ScreenNode) => void;
  /** Moves a `point` label to another point. */
  readonly move: (at: Point) => void;
  /** Takes it off the screen. Closing it twice does nothing. */
  readonly close: () => void;
}

/** A progress note that `screen.progress` showed. */
export interface ProgressNote {
  /** Changes its text, and how much of the task is done, from 0 to 1. Without `done`, no bar shows. */
  readonly update: (text: string, done?: number) => void;
  /** Takes the note away, when the task is done or stopped. */
  readonly end: () => void;
}

/** The kinds of item `screen.pick` asks for. */
export type PickKind = 'face' | 'edge' | 'vertex';

/**
 * A face, edge or vertex, as `screen.pick`, `cadflow.selection` and `partStudio.geometry` answer it,
 * with Onshape's id for it, such as `selection.changed` gives. The same face, edge or vertex has the
 * same fields however you found it, except that only `screen.pick` adds `at`, and only `partGeometry`
 * adds a face's `loops` and an edge's `faces` and `vertices`. Positions are points in the model,
 * directions are unit vectors, and a radius or length is in millimeters. A field cadflow does not
 * know for the item is left out. `part` is the part it is on, by the id `partStudio.parts` gives; a
 * plane or a sketch is on no part. `feature` is the feature that made it. A face's or an edge's `box` is
 * the smallest and the largest x, y and z of it, worked out from the points Onshape draws it with.
 *
 * In an Assembly, every instance of a part has the same ids, so `path` says which instance the item
 * is on: the ids of the instances from the top of the Assembly down to the part's. Positions and
 * directions are where the instance puts them. Such an item is an `InstanceEntity` as it is, so
 * `assembly.change`, `assembly.measure`, `assembly.geometry` and `view.highlight` take it.
 *
 * A round face's `axis` runs through `origin`. A cylinder's `hole` is true when the part is outside
 * it, as in a hole, and false when the part is inside it, as in a boss or a shaft; its `ends` are the
 * two points on its axis where the face starts and stops, so a hole's depth is the distance between
 * them. A torus, such as the face a fillet leaves round a boss, has the radius of its ring as `radius`
 * and of its tube as `minorRadius`: that is the fillet's. A circle's `axis` points along its plane's normal, one way or the other: Onshape keeps no
 * direction for it.
 */
export type Item = (
  | { kind: 'face'; id: string; surface: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'other'; origin?: Point; normal?: Point; axis?: Point; radius?: number; minorRadius?: number; hole?: boolean; ends?: [Point, Point]; box?: [Point, Point] }
  | { kind: 'edge'; id: string; curve: 'line' | 'circle' | 'other'; from?: Point; to?: Point; length?: number; center?: Point; axis?: Point; radius?: number; box?: [Point, Point] }
  | { kind: 'vertex'; id: string; point?: Point }
) & { part?: string; feature?: string; path?: string[] };

/**
 * Every face, edge and vertex of one part, each an `Item`, with how they meet. An edge has the
 * `faces` it bounds and its `vertices`, a line's from its start to its end. A face has its `loops`.
 *
 * A `box` is the smallest and the largest x, y and z of what it is on, in millimeters, so a part's
 * size is one minus the other. It is worked out from the points Onshape draws with, so on a curve
 * it can fall short by as much as the 3D view does.
 */
export interface PartGeometry {
  /** The part's faces, each with its loops. */
  faces: (ItemOf<'face'> & { loops: Loop[] })[];
  /** The part's edges, each with the faces it bounds and its vertices. */
  edges: (ItemOf<'edge'> & { faces: string[]; vertices: string[] })[];
  /** The part's vertices. */
  vertices: ItemOf<'vertex'>[];
  /** The box round the whole part. */
  box?: [Point, Point];
}

/**
 * A run of a face's edges joined end to end, by their ids, with the vertex each edge starts at. An
 * edge that closes on itself, such as a whole circle, is a loop alone, with no vertex. A face's
 * largest loop comes first. On a flat face that is its outline, which runs counterclockwise seen from
 * the side the face faces, and the loops inside it, its holes and cutouts, run clockwise.
 */
export interface Loop {
  /** The edges in order around the loop. */
  edges: string[];
  /** The vertex each edge starts at, in the same order. */
  vertices: string[];
}

/** How many items `screen.pick` asks for: exactly a number, or at least `min` and at most `max`. */
export type PickCount = number | { min?: number; max?: number };

/** The item of a kind: a face for `face`, and so on. */
export type ItemOf<K extends PickKind> = Extract<Item, { kind: K }>;

/**
 * Something selected in the Part Studio or Assembly on screen, or under the pointer, by its kind,
 * with Onshape's id for it. A face, edge or vertex is an `Item`. A `point` is one Onshape finds on
 * an edge, such as its midpoint, by the edge's id. A `part` has the id `partStudio.parts` gives,
 * and an `instance` or a `pattern` (a pattern, mirror or replicate) the id `assembly.tree` gives;
 * an instance's `path` is its own path from the top of the Assembly, ending with its id. A `feature` is
 * one of the feature list's or an Assembly's mates, mate connectors and groups, by its id, with
 * Onshape's `type` for it, such as `extrude` or `mate`.
 */
export type Selected = Item | { kind: 'point'; id: string; point?: Point; path?: string[] } | { kind: 'part'; id: string; name: string } | { kind: 'instance'; id: string; name: string; path: string[] } | { kind: 'pattern'; id: string; name: string } | { kind: 'feature'; id: string; type: string } | { kind: 'folder'; id: string } | { kind: 'other'; id: string };

/** A key the person pressed while your package held input. */
export interface KeyPress {
  /** The key as typed, such as `a`, `A` or `ArrowUp`. */
  key: string;
  /** The key's place on the keyboard, whatever it types, such as `KeyA`. */
  code: string;
  /** Whether Shift was held. */
  shift: boolean;
  /** Whether Ctrl was held. */
  ctrl: boolean;
  /** Whether Alt was held. */
  alt: boolean;
  /** Whether the Windows or Command key was held. */
  meta: boolean;
  /** Whether the key is held down and repeating. */
  repeat: boolean;
}

/**
 * The pointer over the 3D view while your package held input: a press, a move, a release, or a
 * click (a press and release in one place).
 */
export interface PointerInput {
  /** What happened. */
  type: 'down' | 'move' | 'up' | 'click';
  /** Across the page, in pixels. */
  x: number;
  /** Down the page, in pixels. */
  y: number;
  /** Onshape's id of what is under the pointer, or null. */
  over: string | null;
  /** For a click: the point in the model under the pointer, or null over empty space. */
  at?: Point | null;
}

/** A button or readout in the shell's top row, beside the address bar, while a tab where your code runs is on screen. */
export interface TopRowItem {
  /** What it says, at most 40 characters, such as `3 holes`. */
  text: string;
  /** A Lucide icon's name, such as `ruler`, as lucide.dev lists it. */
  icon?: string;
  /** One of your commands, which a click runs. Without it, the item is a readout. */
  command?: string;
  /** The tooltip. */
  title?: string;
}

/** One of Onshape's feature dialogs, as `dialog.opened` and `screen.dialogRow` tell of it. */
export interface OpenDialog {
  /** Its feature's kind, such as `extrude` or `mate`. */
  feature: string;
  /**
   * The feature's id, as `partStudio.features` or `assembly.tree` gives it. A new feature keeps
   * this id once the person accepts it, so it is how you find what you kept for the feature.
   */
  featureId: string;
  /** Whether the dialog makes a new feature, not edits one. */
  isNew: boolean;
  /** The ids of the rows it shows as it opens, such as `depth`, which change as the person works. */
  parameters: string[];
}

/** A row `screen.dialogRow` puts in Onshape's dialogs. */
export interface DialogRow {
  /** Calls your function again for each dialog it shows in, and draws what it answers. */
  readonly render: () => void;
  /** Takes it out of the dialogs it shows in, and out of the dialogs that open later. Removing it twice does nothing. */
  readonly remove: () => void;
}

/** An entry in Onshape's toolbar or right-click menu: one of your commands, which a click runs, named by its title. */
export interface OnshapeEntry {
  /** One of your commands. */
  command: string;
  /** A Lucide icon's name, such as `ruler`. A toolbar entry needs one. */
  icon?: string;
}

/**
 * Your package's interface: React, cadflow's components and Lucide's icons, the places to show
 * them, and ready-made messages, a pick and input over the view. What you put inside Onshape's page
 * takes Onshape's light or dark theme and the page's zoom. If one of your components throws while
 * it draws, your interface turns off in that tab, the person is told once, and your commands and
 * Onshape carry on; reloading the tab brings it back.
 */
export interface ScreenTools {
  /** React, for your components. */
  readonly React: ReactApi;
  /** cadflow's components. */
  readonly ui: Components;
  /** A Lucide icon by its name, such as `ruler` or `panel-right`, 16 pixels by default. An unknown name draws an empty space. */
  readonly Icon: Component<{ name: string; size?: number }>;
  /**
   * Shows `node` as a label or in a box at a place on screen, and answers a handle to draw it again,
   * move it or close it. What you show goes when your package is turned off, and when its tab loads again.
   * @places onshape
   * @throws invalid-args The place is not `point`, `pointer` or `beside`, a point is not three numbers, or a box has no `label`.
   * @throws screen-off Your interface was turned off in this tab after one of its components threw.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const label = cadflow.screen.show({ place: 'point', at: [0, 0, 0] }, 'Origin');
   * label.move([10, 0, 0]);
   * label.render('Moved');
   * label.close();
   * const { React, ui } = cadflow.screen;
   * const box = cadflow.screen.show(
   *   { place: 'beside', at: 'pointer', label: 'Note' },
   *   React.createElement(ui.Textarea, { autoFocus: true, 'aria-label': 'Note' }),
   * );
   * box.close();
   */
  show(where: Where, node: ScreenNode): Shown;
  /**
   * Gives a panel your manifest declares what it draws, and answers the panel. cadflow draws its
   * title and close button; a `side` panel stacks in the column beside the document, which makes
   * room for it, and a `float` panel sits over a corner of the 3D view. Its show command, such as
   * `acme.panel.show`, calls `draw` and shows what it answers; its close command and close button take
   * it away and call `onClose`. It goes when your package is turned off, and when its tab loads again.
   * @places onshape
   * @throws invalid-args Your manifest declares no panel with that id, or `draw` or `onClose` is not a function.
   * @throws screen-off Your interface was turned off in this tab after one of its components threw.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * // manifest.json: "panels": [{ "id": "acme.panel", "title": "Acme", "place": "side" }]
   * const { React, ui } = cadflow.screen;
   * const h = React.createElement;
   * let done = false;
   * const panel = cadflow.screen.panel('acme.panel', () => h('div', { className: 'flex flex-col gap-2' }, h('p', null, done ? 'Done.' : 'Ready.'), h(ui.Button, { onClick: () => panel.close() }, 'Close Acme')), {
   *   onClose: () => cadflow.log('Acme closed.'),
   * });
   * panel.show();
   * done = true;
   * panel.render();
   */
  panel(id: string, draw: () => ScreenNode, options?: { onClose?: () => void }): Panel;
  /**
   * Shows a progress note at the bottom of the 3D view, with a Cancel button when you give
   * `onCancel`, and answers the note. Cancel takes the note away and calls `onCancel`, where your
   * code stops its task. In host code, the note shows at the bottom of every tab, after your package's
   * name, and your host keeps running until you end it; the person can also cancel the newest such
   * note with the command Stop what is running, when no change of the model is running in the tab on screen.
   * @places onshape, app
   * @throws invalid-args `text` is not text, or `onCancel` is not a function.
   * @throws screen-off Your interface was turned off in this tab after one of its components threw.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * let stopped = false;
   * const note = cadflow.screen.progress('Checking 3 parts', { onCancel: () => (stopped = true) });
   * for (let part = 1; part <= 3 && !stopped; part++) {
   *   note.update(`Checking part ${part} of 3`, part / 3);
   *   await cadflow.document.info();
   * }
   * note.end();
   */
  progress(text: string, options?: { onCancel?: () => void }): ProgressNote;
  /**
   * Asks the person a question with one to four choices, each a label that names its action, and
   * answers the one they picked, or null when they press Esc. The first choice is the main one.
   * While the question shows, your package holds the keyboard and pointer over the view.
   * @places onshape
   * @throws invalid-args There is no question, or not one to four different choices.
   * @throws busy Another package holds the keyboard and pointer.
   * @throws screen-off Your interface was turned off in this tab after one of its components threw.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const choice = await cadflow.screen.ask('Replace the 3 bolts?', ['Replace bolts', 'Keep them']);
   * cadflow.log(choice === null ? 'The person pressed Esc.' : `The person chose ${choice}.`);
   */
  ask(question: string, choices: string[]): Promise<string | null>;
  /**
   * Asks the person to pick an item in the 3D view, and answers it, typed, with `at`, the point in
   * the model they clicked. `kind` is one kind or a list of them. The prompt shows at the top of
   * the view once the pick is listening: from then on a click counts, unless the pick is still
   * checking the click before. As the pointer moves, a label by it says what a click would pick. Give `filter` to
   * allow only some items: it gets each item under the pointer and answers whether it can be
   * picked. In an Assembly, positions and directions are the assembly's, where the instance is.
   *
   * Give `count` to ask for several items and answer them as a list, in the order picked: a number
   * for exactly that many, or `{ min, max }`, each 1 or more. Each item picked shows its number where
   * it was clicked, and clicking it again takes it off. The pick answers once `max` are picked, or
   * when the person presses Enter with at least `min`. While picking, your package holds the
   * keyboard and pointer over the view. It answers null when the person presses Esc or moves to
   * another place, as `ask` does.
   * @places partStudio, assembly
   * @throws invalid-args A kind is not face, edge or vertex, there is no prompt, `filter` is not a function, or `count` is not a whole number or `{ min, max }` with 1 <= min <= max.
   * @throws busy Another package holds the keyboard and pointer.
   * @throws wrong-place There is no 3D view on screen.
   * @throws screen-off Your interface was turned off in this tab, before or during the pick, after one of its components threw.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * // A face cadflow could not read fully has no radius: the filter leaves it out.
   * const face = await cadflow.screen.pick({ kind: 'face', prompt: 'Pick a round face', filter: (item) => item.surface === 'cylinder' && item.radius !== undefined });
   * if (face?.radius !== undefined) cadflow.notify(`That face is ${(face.radius * 2).toFixed(1)} mm across.`);
   * const ends = await cadflow.screen.pick({ kind: ['edge', 'vertex'], prompt: 'Pick 2 to 4 edges or vertices', count: { min: 2, max: 4 } });
   * if (ends !== null) cadflow.notify(`You picked ${ends.length}.`);
   */
  pick<K extends PickKind, C extends PickCount | undefined = undefined>(options: { kind: K | K[]; prompt: string; filter?: (item: ItemOf<K>) => boolean | Promise<boolean>; count?: C }): Promise<(C extends PickCount ? (ItemOf<K> & { at: Point | null })[] : ItemOf<K> & { at: Point | null }) | null>;
  /**
   * Takes the keyboard, and presses, drags and clicks of the left button over the 3D view, for
   * your package, and answers the function that gives them back. Onshape gets none of them
   * meanwhile; the other buttons still turn and move the view, and keys typed into your own
   * interface still reach it. The keys bound to closing a tab, reopening one and quitting still
   * reach cadflow. One package holds input at a time. Esc always gives it back, and so
   * does moving to another place; then `end` runs.
   * @places partStudio, assembly
   * @throws invalid-args A handler is not a function.
   * @throws busy Another package, or yours, already holds the keyboard and pointer.
   * @throws wrong-place There is no 3D view on screen.
   * @throws screen-off Your interface was turned off in this tab after one of its components threw.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * await new Promise((done) => {
   *   const release = cadflow.screen.takeInput({
   *     key: (press) => {
   *       if (press.key === 'Enter') release();
   *       cadflow.log(`The person pressed ${press.key}.`);
   *     },
   *     pointer: (event) => {
   *       if (event.type === 'click') cadflow.log(`Clicked ${event.over ?? 'empty space'}.`);
   *     },
   *     end: () => done(undefined),
   *   });
   * });
   */
  takeInput(handlers: { key?: (press: KeyPress) => void; pointer?: (event: PointerInput) => void; end?: () => void }): () => void;
  /**
   * Puts a button or readout in the shell's top row, beside the address bar, while this tab is on
   * screen, in place of the one you put there before. Give null to take it away.
   * @places onshape
   * @throws invalid-args The text is empty or longer than 40 characters, the icon is not one of Lucide's, or the command is not yours.
   * @throws screen-off Your interface was turned off in this tab after one of its components threw.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const features = await cadflow.partStudio.features();
   * cadflow.screen.topRow({ text: `${features.length} features`, icon: 'list', command: 'acme.count', title: 'Count the features' });
   * cadflow.screen.topRow(null);
   */
  topRow(item: TopRowItem | null): void;
  /**
   * Adds a section of your commands to Onshape's toolbar, in place of the one you added before.
   * Each entry shows its icon in Onshape's own look, with the command's title as its tooltip, and
   * a click runs it. Give an empty list to take the section away; it also goes when your package
   * is turned off. At most eight entries. If Onshape's page has changed and cadflow cannot find its
   * toolbar, the entries do not show and the person is told once that part of cadflow is off.
   * @places onshape
   * @throws invalid-args An entry's command is not yours, its icon is not one of Lucide's or is missing, or there are more than eight.
   * @throws screen-off Your interface was turned off in this tab after one of its components threw.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.screen.toolbar([{ command: 'acme.count', icon: 'list' }, { command: 'acme.turn', icon: 'rotate-3d' }]);
   * cadflow.screen.toolbar([]);
   */
  toolbar(entries: OnshapeEntry[]): void;
  /**
   * Adds your commands to the 3D view's right-click menu, in place of those you added before, named
   * by their titles; a click runs one. Give an empty list to take them away; they also go when
   * your package is turned off. At most eight entries.
   * @places onshape
   * @throws invalid-args An entry's command is not yours, its icon is not one of Lucide's, or there are more than eight.
   * @throws screen-off Your interface was turned off in this tab after one of its components threw.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.screen.menu([{ command: 'acme.count' }]);
   * cadflow.screen.menu([]);
   */
  menu(entries: OnshapeEntry[]): void;
  /**
   * Puts a row of yours in each of Onshape's feature dialogs of the kind `feature` that opens, such
   * as `extrude`, or of any kind in a list, or in every feature dialog without it. The row goes
   * after the row of the parameter `after`, or after the dialog's last row when it has no such row,
   * below rows of other packages put there before. `draw` gets the dialog and answers what the row
   * shows, drawn with cadflow's components in Onshape's light or dark theme; it runs as each
   * dialog's rows show. A row also shows in a dialog already open when you call this.
   *
   * Onshape keeps nothing of yours in its feature: keep what the person chooses in the row
   * yourself, by the feature's id, and show it again when the dialog opens for that feature. The row
   * goes with its dialog, when you call `remove`, and when your package is turned off. At most eight
   * rows. cadflow checks each dialog that opens: if one is not as it expects, rows stop showing and
   * the person is told once that part of cadflow is off.
   * @places partStudio, assembly
   * @throws invalid-args `feature` is not a feature's kind or a list of 1 to 50 of them, `after` is not a parameter's id, `draw` is not a function, or your package has eight rows already.
   * @throws screen-off Your interface was turned off in this tab after one of its components threw.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const { React, ui } = cadflow.screen;
   * const h = React.createElement;
   * const suppliers = new Map();
   * const row = cadflow.screen.dialogRow({ feature: 'extrude', after: 'depth' }, (dialog) =>
   *   h('label', { className: 'flex items-center justify-between gap-2 text-xs' }, 'Supplier',
   *     h(ui.NativeSelect, {
   *       value: suppliers.get(dialog.featureId) ?? 'Misumi',
   *       onChange: (event) => {
   *         suppliers.set(dialog.featureId, event.target.value);
   *         row.render();
   *       },
   *     }, h('option', { value: 'Misumi' }, 'Misumi'), h('option', { value: 'McMaster' }, 'McMaster'))),
   * );
   */
  dialogRow(options: { feature?: string | string[]; after?: string }, draw: (dialog: OpenDialog) => ScreenNode): DialogRow;
}

/**
 * Changes to the model your package proposes as data. A proposal changes nothing: cadflow keeps it,
 * with the model it was made against, so outside programs, and the person through outside control,
 * can read it, check it against the model and discard it with the `proposals` operations. cadflow
 * does not apply one: the person applies it in Onshape. List each kind your code proposes in your manifest's `proposes`.
 */
export interface ProposeTools {
  /**
   * Proposes rounding edges of the Part Studio on screen with one fillet of one radius. cadflow reads
   * the model, checks that each id is an edge of a part there, reads the model again, and keeps the
   * proposal if the model did not change meanwhile. Given the `observation` the edges were named in,
   * it keeps the proposal only against that model. Nothing is sent to Onshape, and the
   * model and the selection stay as they are. Answers the proposal, as `proposals.get` answers it.
   * @places partStudio
   * @throws not-allowed Your manifest's `proposes` does not list `fillet`.
   * @throws invalid-args There are no edges or more than 500, an edge is given twice or is not an edge of a part in the Part Studio, or the radius is not above zero in mm, cm, m, in, ft or yd. The message names which.
   * @throws wrong-place The tab on screen is not a Part Studio.
   * @throws stale The model changed while cadflow checked the edges, or since the observation given, or another configuration shows. Propose it again.
   * @throws wrong-target The tab on screen is not the one the observation given is of.
   * @throws not-available Onshape's page has changed and cadflow cannot read the model or its geometry.
   * @throws failed The 3D view did not catch up with the model in time.
   * @throws canceled The person ran Stop what is running before cadflow had checked the edges.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.commands.handle('acme.round', async () => {
   *   const edges = (await cadflow.selection.items()).filter((item) => item.kind === 'edge').map((item) => item.id);
   *   if (edges.length === 0) return cadflow.notify('Select the edges to round first.');
   *   const proposal = await cadflow.propose.fillet({ edges, radius: { value: 2, unit: 'mm' } });
   *   cadflow.notify(`${proposal.title}. Apply it with Onshape's Fillet.`);
   * });
   */
  fillet(fillet: { edges: string[]; radius: Length; observation?: Observation }): Promise<Proposal>;
}

/** A change to the model a package proposed, as cadflow keeps it. It says what the change would do, never that it was made. */
export interface Proposal {
  /** The id cadflow gave it, which the `proposals` operations take. */
  id: string;
  /** What kind of change it is. */
  kind: 'fillet';
  /** What it would do, in words, such as `Fillet 3 edges at 2 mm`. */
  title: string;
  /** The package that proposed it, as it was then. */
  package: { id: string; name: string; version: string };
  /** The model it was made against, as `model.observation` reads it, and cadflow's tab it was proposed in. */
  target: Observation & { tab: number };
  /** The edges to round, by Onshape's ids, and the radius. */
  fillet: { edges: string[]; radius: Length };
  /** `proposed` while it matched the model when cadflow last checked; `stale` once anything in its document changed, in any tab, its tab closed, or its package went off or changed; `discarded` once someone discarded it. */
  state: 'proposed' | 'stale' | 'discarded';
  /** Why it is stale or discarded. */
  reason?: string;
  /** When it was proposed, as an ISO time. */
  made: string;
  /** When cadflow last checked it against the model, as an ISO time. */
  checked: string;
}

/** The system's clipboard, for a copy button. cadflow writes to it and never reads it. */
export interface Clipboard {
  /**
   * Puts text on the system's clipboard in place of what was there, as the person's own copy does,
   * so they can paste it in any program.
   * @places onshape
   * @throws invalid-args `text` is not text, or is longer than a million characters.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const info = await cadflow.document.info();
   * await cadflow.clipboard.writeText(JSON.stringify(info, null, 2));
   * cadflow.log('Copied the document info.');
   */
  writeText(text: string): Promise<void>;
}

/**
 * What a package's code gets as the global `cadflow`. Page code runs in every Onshape document tab
 * while its package is on, each package apart from Onshape's code and every other package's. Host
 * code runs in the package's host, a process of its own, with files, the network and programs as
 * far as its manifest asks. A function that does not work where it is called throws
 * `not-available`. A package's own tab, which its manifest's
 * `tabs` declares, gets only `settings.read`, `functions.call`, `commands.run`,
 * `notify` and `log`.
 */
export interface Cadflow {
  /** Hand cadflow the code for the commands your manifest declares. */
  readonly commands: Commands;
  /** Read and change your package's settings. */
  readonly settings: Settings;
  /** Keep an API key or a token, encrypted. */
  readonly secrets: Secrets;
  /** Open a page in a new tab. */
  readonly tabs: Tabs;
  /** Hear what happens, and change or stop what is about to. */
  readonly events: Events;
  /** Offer functions to other packages, and call theirs and cadflow's. */
  readonly functions: Functions;
  /** Read the document open in the tab. */
  readonly document: DocumentTools;
  /** Read other documents the person can open. */
  readonly documents: DocumentsTools;
  /** Read and change the Part Studio on screen. */
  readonly partStudio: PartStudioTools;
  /** Read and change the Assembly on screen. */
  readonly assembly: AssemblyTools;
  /** Read and change the variables of the Variable Studio on screen. */
  readonly variableStudio: VariableStudioTools;
  /** Read and write the FeatureScript of the Feature Studio on screen. */
  readonly featureStudio: FeatureStudioTools;
  /** Turn and fit the 3D view, read and set its camera, named views, render mode, section, and highlight or isolate what is in it. */
  readonly view: ViewTools;
  /** Read what is selected and what is under the pointer, measure the selected edges, and select by id. */
  readonly selection: SelectionTools;
  /** Observe the model on screen, and measure edges against what you observed. */
  readonly model: ModelTools;
  /** Read, compare and convert lengths given as plain data. */
  readonly lengths: Lengths;
  /** Run Onshape's own commands. */
  readonly onshape: OnshapeTools;
  /** Propose changes to the model as data, which cadflow keeps for the person and outside programs to check, and which change nothing. */
  readonly propose: ProposeTools;
  /** Show your interface: React, cadflow's components and icons, in places on screen, with ready-made messages, a pick and input over the view. In page code, and `progress` in host code too. */
  readonly screen: ScreenTools;
  /** Read and write files, in host code. */
  readonly files: Files;
  /** Send requests to the hosts your manifest names, in host code. */
  readonly net: Network;
  /** Run the programs your manifest names, in host code. */
  readonly programs: Programs;
  /** Open pages of the sites your manifest names in the person's own browser, and sign them in there, in host code. */
  readonly browser: Browser;
  /** Copy text to the system's clipboard, in page code. */
  readonly clipboard: Clipboard;
  /**
   * Shows the person a short notice in cadflow's shell, after your package's name. Text past 300
   * characters is cut.
   * @places onshape, app, tab
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.notify('Acme is ready.');
   */
  notify(text: string): void;
  /**
   * Writes a line to cadflow's log under your package's id, with the parts joined by spaces. The
   * person never sees it. A developer reads it through outside control, with `cadflow logs`.
   * `console` writes here too, in page code and host code, with `console.warn` and `console.error`
   * at their own levels.
   * @places onshape, app, tab
   * @example
   * cadflow.log('acme counted', 12, 'features');
   */
  log(...parts: unknown[]): void;
  /**
   * Keeps a read up to date, such as what a panel shows, and answers it stopped. Once started, it
   * calls `read`, then again after each of the `events`: by default a change of the selection, the
   * model, the place or one of your settings. It tells `onState` each state: reading, with the
   * last answer while there is one, so what shows need not blank, then the answer or the error. One read runs at a time: events during a read make one more read after
   * it, and the answer they made out of date is dropped, never told. A read that fails `stale` or
   * `wrong-target` waits a moment for the change it saw to be told, and reads again then; only if
   * none comes is the failure told. Stopped, it listens to
   * nothing and tells nothing, and it stops when your package does. Each tab's code reads its own
   * tab, so a slow read in one tab never shows in another. Start it when your panel shows and stop
   * it when it closes; a read that should go on with no panel is yours to start and stop.
   * @places onshape
   * @throws invalid-args `read` or `onState` is not a function, or `events` is not a non-empty list of event names.
   * @throws unknown-event `start` was given an event cadflow does not have.
   * @example
   * const { React } = cadflow.screen;
   * const lengths = cadflow.live(() => cadflow.selection.edgeLengths(), () => panel.render());
   * const panel = cadflow.screen.panel('acme.panel', () => {
   *   lengths.start();
   *   const { state } = lengths;
   *   return React.createElement('p', null, state.status === 'ready' ? `${state.value.edges.length} edges` : state.status);
   * }, { onClose: () => lengths.stop() });
   */
  live<T>(read: () => T | Promise<T>, onState: (state: LiveState<T>) => void, options?: { events?: EventName[] }): Live<T>;
}

declare global {
  /** The api, in a package's page code and host code. */
  const cadflow: Cadflow;
  // Filled by the types of other packages that `packages.docs` makes, saved beside your code.
  interface PackageFunctions {}
  interface PackageEvents {}
  interface PackageBeforeEvents {}
}
