// The types of cadflow's package api: the global `cadflow` that a package's page code uses. Save
// this file beside your page code, and your editor and TypeScript check every call.
//
// In cadflow's repository, `npm run docs` makes the reference from these doc comments, and
// scripts/api-declarations.ts reads them: keep each item a doc comment and then one line, and give
// every function @places and an @example that runs in the made-up package acme.

/**
 * A place a function or command works in. `onshape` is any Onshape document. `partStudio` and
 * `assembly` are the kind of tab the document shows.
 */
export type Place = 'onshape' | 'partStudio' | 'assembly';

/** A setting's value: `true` or `false` for an on/off setting, and text for the rest. */
export type SettingValue = boolean | string;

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
 * Commands. A command is declared in the manifest, which gives its id, title, places and keys.
 * The page code hands cadflow the code that runs it.
 */
export interface Commands {
  /**
   * Gives cadflow the code to run for one of your package's commands. cadflow runs it in the tab
   * on screen when the person presses the command's key or picks it in the palette, or when an
   * outside program runs it. What the code returns, as JSON, is the command's answer to outside
   * control. If it throws, the command fails with the error's message. Handing over the same id
   * again replaces the code. A command that is not in the manifest never runs.
   * @places onshape
   * @throws not-yours The id does not start with your package's id.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.commands.handle('acme.count', async () => {
   *   const features = await cadflow.partStudio.features();
   *   cadflow.notify(`This Part Studio has ${features.length} features.`);
   *   return { features: features.length };
   * });
   */
  handle(id: string, run: () => unknown): void;
}

/** Your package's settings, which the manifest declares and the person changes. */
export interface Settings {
  /**
   * Answers a setting's value now: the person's value, or the manifest's default. A package sees
   * only its own settings.
   * @places onshape
   * @throws setting-not-found Your manifest declares no setting with that id.
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * const view = cadflow.settings.get('acme.view');
   * cadflow.log(`The view to turn to is ${view}.`);
   */
  get(id: string): SettingValue;
  /**
   * Calls `listener` with all your package's settings each time the person changes one of them,
   * on the **Settings** screen or in `settings.json`. A change reaches the page within a second.
   * @places onshape
   * @example
   * cadflow.settings.onChange((values) => {
   *   cadflow.log(`The view to turn to is now ${values['acme.view']}.`);
   * });
   */
  onChange(listener: (values: Record<string, SettingValue>) => void): void;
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

/**
 * What a package's page code gets as the global `cadflow`. Page code runs in every Onshape
 * document tab while its package is on, each package apart from Onshape's code and every other
 * package's, and reaches cadflow only through this object.
 */
export interface Cadflow {
  /** Hand cadflow the code for the commands your manifest declares. */
  readonly commands: Commands;
  /** Read your package's settings, and hear when the person changes them. */
  readonly settings: Settings;
  /** Read the document open in the tab. */
  readonly document: DocumentTools;
  /** Read the Part Studio on screen. */
  readonly partStudio: PartStudioTools;
  /** Turn and fit the 3D view. */
  readonly view: ViewTools;
  /**
   * Shows the person a short notice in cadflow's shell, after your package's name. Text past 300
   * characters is cut.
   * @places onshape
   * @throws off Your package was turned off or stopped while its code still ran.
   * @example
   * cadflow.notify('Acme is ready.');
   */
  notify(text: string): void;
  /**
   * Writes a line to cadflow's log under your package's id, with the parts joined by spaces. The
   * person never sees it. A developer reads it through outside control, with `cadflow logs`.
   * @places onshape
   * @example
   * cadflow.log('acme counted', 12, 'features');
   */
  log(...parts: unknown[]): void;
}

declare global {
  /** The api, in a package's page code. */
  const cadflow: Cadflow;
}
