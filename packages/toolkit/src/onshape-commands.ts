// Onshape's own commands: the toolkit's code that lists them, runs them and fills their dialogs, so
// it names Onshape's internals. docs/internals/02_onshape.md says what it relies on.
//
// Like `onshapePage`, `onshapeCommands` runs in the page's own world, copied there as text: it must
// use nothing from outside its own body. It is a function of its own so that a piece only it needs
// turns off only these functions.

import type { OnshapePage, ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';

export interface OnshapeCommands {
  /** Looks for every piece running commands needs, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /**
   * Runs `onshape.commands`, `onshape.run`, `onshape.closeDialog`, or `onshape.pin`, which only the
   * page runtime calls, as a run or close is asked for. Any other name answers `unknown-function`.
   * Never throws.
   */
  call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
}

export function onshapeCommands(options: { fail: string[] }, root: unknown = globalThis): OnshapeCommands {
  type Any = Record<string, unknown>;
  type Tool = { namespace?: string; command: string; commandDetails?: string | null; name: string; ignoreNamespace?: boolean };
  type Parameter = { gbtParameter?: { value?: unknown }; getParameterId(): string; getIsAQuantity?(): boolean; getIsValidatingExpression?(): boolean; getParameterError?(): string | null; setEditableValueUsingDataString(text: string): string | null };
  type FeatureDialog = { featureModel?: { parameters?: Parameter[]; getParameter(id: string): Parameter | null; get(key: string): unknown }; isSketchFeatureController?(): boolean; getIsNewFeature?(): boolean };
  const any = root as Any;
  class Missing extends Error {}
  class Failure extends Error {}
  const fail = (code: string, message: string) => Object.assign(new Failure(message), { code });
  // An object, or a class such as Onshape's Model, whose methods are static.
  const has = (value: unknown, ...names: string[]) =>
    (typeof value === 'object' || typeof value === 'function') && value !== null && names.every((name) => typeof (value as Record<string, unknown>)[name] === 'function');
  const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
  const btTs = () => any.btTs as Any | undefined;
  const call = (target: unknown, name: string, ...args: unknown[]) => (target as Record<string, (...a: unknown[]) => unknown>)[name]!(...args);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  // Onshape's result for a dialog closed without its changes: its enum's CANCEL.
  const cancel = 0;
  // How long a command may take to open its dialog (Onshape asks its server for the feature's
  // settings first), and how long Onshape may take to check the values put in it.
  const opensWithin = 2000;
  // A feature command always opens its dialog, which waits on Onshape's server, so it gets as long
  // as a step of changes does.
  const featureOpensWithin = 20_000;
  const checksWithin = 5000;
  // How long Onshape may take to take a new feature out again once its dialog closes without it.
  const removesWithin = 5000;
  // How long Onshape may take to load its feature specs after the tab shows.
  const loadsWithin = 15_000;

  const pieces: Record<string, () => unknown> = {
    // The service behind Onshape's toolbar and its tool search.
    toolbar: () => {
      const toolbar = (btTs()?.injector as Any | undefined)?.ElementToolbarService;
      if (toolbar == null) throw new Missing('Not found.');
      if (!has(toolbar, 'getSearchableTools', 'shouldShowTool', 'executeCommand', 'getDisabledCommands') || !has((toolbar as Any).$i18next, 't')) throw shapeless();
      return toolbar;
    },
    // What says which dialog is open: a feature's, a sketch's or an operation's.
    dialogs: () => {
      const found = ((((btTs()?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller as Any | undefined)?.getOpenDocumentController;
      const controller = typeof found === 'function' ? (found as () => unknown)() : undefined;
      if (controller == null) throw new Missing('Not found.');
      if (!has(controller, 'getActiveFeatureController', 'getActiveOperationDialogController')) throw shapeless();
      return controller;
    },
    // The connection the document's dialogs send their calls over. A dialog's own calls are still
    // on their way a moment after it shows, and an answer that comes after the dialog closed can
    // put back in the feature list what closing it took out.
    connection: () => {
      const raw = ((use('dialogs') as Any).elementConnection as Any | undefined)?.connection as Any | undefined;
      if (raw == null) throw new Missing('Not found.');
      if (typeof raw.waitingPromises !== 'object' || raw.waitingPromises === null) throw shapeless();
      return raw;
    },
    // Onshape's command bus, which carries its own event to close every dialog.
    commandBus: () => {
      const dispatcher = has(btTs(), 'getCommandDispatcher') ? call(btTs(), 'getCommandDispatcher') : undefined;
      if (dispatcher == null) throw new Missing('Not found.');
      if (!has(dispatcher, 'trigger')) throw shapeless();
      return dispatcher;
    },
    // Onshape loads its feature specs a while after the tab shows. Until then its tool search
    // offers only some commands, and a feature's dialog does not open.
    featureSpecs: () => {
      const specs = (((btTs()?.elements as Any | undefined)?.featureSpecs as Any | undefined)?.FeatureSpecManager as Any | undefined)?.instance;
      if (specs == null) throw new Missing('Not found.');
      if (!has(specs, 'getAreFeatureSpecsLoadedForCurrentElement')) throw shapeless();
      return specs;
    },
    workspace: () => {
      const model = (((btTs()?.ui as Any | undefined)?.model as Any | undefined)?.document as Any | undefined)?.Model;
      if (model == null) throw new Missing('Not found.');
      if (!has(model, 'getIsInEditableWorkspace')) throw shapeless();
      return model;
    },
  };
  const off = new Map<string, string>();
  function use(piece: string): unknown {
    if (off.has(piece)) throw new Missing(off.get(piece));
    if (options.fail.includes(piece)) throw new Missing('Not found (simulated by CADFLOW_TOOLKIT_FAIL).');
    return pieces[piece]!();
  }

  const lookFor = (piece: string) => {
    try {
      use(piece);
      return true;
    } catch {
      return false;
    }
  };
  const placeNow = (): 'partStudio' | 'assembly' | null => {
    try {
      const model = (((btTs()?.ui as Any | undefined)?.model as Any | undefined)?.document as Any | undefined)?.Model;
      const element = call(call(model, 'getOpenDocumentModel'), 'getActiveElement') as { get(key: string): unknown } | null;
      const type = element?.get('elementType');
      return type === 0 ? 'partStudio' : type === 1 ? 'assembly' : null;
    } catch {
      return null;
    }
  };

  // A command's id: its name, then its details when it has some, as an Assembly's mates share one
  // name and a custom feature's details name the Feature Studio it comes from.
  const idOf = (tool: Tool) => (tool.commandDetails ? `${tool.command}:${tool.commandDetails}` : tool.command);
  // The commands Onshape's own tool search offers in the tab on screen, and in a sketch while one is
  // open. Two with one id would be one name for two things, so the first keeps it.
  function tools(): { tool: Tool; id: string; label: string }[] {
    const toolbar = use('toolbar') as Any;
    const found = call(toolbar, 'getSearchableTools') as Tool[];
    if (!Array.isArray(found)) throw shapeless();
    const seen = new Set<string>();
    return found
      .filter((tool) => typeof tool?.command === 'string' && call(toolbar, 'shouldShowTool', tool) === true)
      .map((tool) => ({ tool, id: idOf(tool), label: String(call(toolbar.$i18next, 't', tool.name)) }))
      .filter(({ id }) => !seen.has(id) && Boolean(seen.add(id)));
  }

  async function loaded(): Promise<void> {
    if (!(await until(() => (call(use('featureSpecs'), 'getAreFeatureSpecsLoadedForCurrentElement') === true ? true : null), loadsWithin))) {
      throw fail('busy', 'Onshape is still loading the tab. Try again in a moment.');
    }
  }

  // Whether no call waits on Onshape's server, so the dialog shows all Onshape has done.
  const idle = () => Object.keys((use('connection') as { waitingPromises: object }).waitingPromises).length === 0;

  const featureDialog = () => call(use('dialogs'), 'getActiveFeatureController') as FeatureDialog | null;
  const operationDialog = () => call(use('dialogs'), 'getActiveOperationDialogController') as { onDialogClosed(result: number): void } | null;
  type Dialog = FeatureDialog | { onDialogClosed(result: number): void };
  const openDialog = (): Dialog | null => operationDialog() ?? featureDialog();
  // A number for each dialog seen, so the page runtime can say which was open when a close was
  // asked for, across the bridge that copies only data.
  const tokens = new WeakMap<object, number>();
  let nextToken = 1;
  const tokenOf = (dialog: Dialog | null) => {
    if (!dialog) return null;
    if (!tokens.has(dialog)) tokens.set(dialog, nextToken++);
    return tokens.get(dialog)!;
  };
  /** The tab and dialog on screen when a run or close was asked for, which it acts on or not at all. */
  type Pin = { tab: unknown; dialog: number | null };
  const pinOf = (args: Any): Pin | null => {
    const pin = args.pin as Pin | undefined;
    return typeof pin === 'object' && pin !== null && 'tab' in pin ? pin : null;
  };
  // Closes what is open without its changes, as each dialog's own cancel does: a feature's or a
  // sketch's through Onshape's event to close every dialog, an operation's through its controller.
  // A new feature's dialog put the feature in the model, and Onshape takes it out once its server
  // answers, so this answers then: when it answers, the model is as it was.
  // It closes only `expected`, the dialog it was asked to close, in the tab it was asked in.
  async function closeDialog(tab: unknown, expected: number | null): Promise<boolean> {
    if (tabNow() !== tab) throw fail('wrong-place', 'The tab on screen changed, so cadflow closed nothing.');
    // Nothing was open when the close was asked for: a dialog opened since is someone's work.
    if (expected === null) return false;
    // A dialog closed while its own calls still wait can come back with their late answers.
    if (!(await until(() => (idle() ? true : null), removesWithin))) throw fail('busy', 'Onshape is still answering an earlier call, so cadflow closed nothing. Try again in a moment.');
    if (tabNow() !== tab) throw fail('wrong-place', 'The tab on screen changed, so cadflow closed nothing.');
    const operation = operationDialog();
    const feature = featureDialog();
    if (tokenOf(operation ?? feature) !== expected) throw fail('busy', 'The dialog open in Onshape changed, so cadflow closed nothing.');
    if (operation) {
      operation.onDialogClosed(cancel);
      return true;
    }
    if (!feature) return false;
    const isNew = feature.getIsNewFeature?.() === true;
    const added = isNew ? feature.featureModel?.get('featureId') : undefined;
    // The feature is looked for in the tab it was closed in, and its calls on that tab's connection,
    // whatever tab is on screen after.
    const element = activeTab() as { getNodeModelFromFeatureId?(id: string): unknown } | null;
    const connection = use('connection') as { waitingPromises: object };
    const quiet = () => Object.keys(connection.waitingPromises).length === 0;
    call(use('commandBus'), 'trigger', 'command:closeAllDialogs', cancel);
    const unconfirmed = 'Onshape was sent the cancel, but cadflow could not confirm the feature it started is gone. Check the feature list.';
    // A close counts only once Onshape answered it: an edit's cancel, or a new feature taken out.
    if (typeof added !== 'string') {
      if (isNew) throw fail('failed', unconfirmed);
      if (!(await until(() => (quiet() ? true : null), removesWithin))) throw fail('failed', 'Onshape was sent the cancel but has not answered it yet. Check the dialog has closed.');
      return true;
    }
    if (typeof element?.getNodeModelFromFeatureId !== 'function') throw fail('failed', unconfirmed);
    const gone = await until(() => (quiet() && !element.getNodeModelFromFeatureId!(added) ? true : null), removesWithin);
    if (!gone) throw fail('failed', `Onshape closed the dialog but has not yet taken out the feature it started. Check the feature list.`);
    return true;
  }

  // Closes the dialog a run opened, on the way to the error the run answers, which it keeps and
  // ends with what became of the dialog.
  const closing = (tab: unknown, dialog: Dialog) =>
    closeDialog(tab, tokenOf(dialog)).then(
      (closed) => (closed ? 'cadflow closed it.' : 'cadflow could not close it, so close it in Onshape.'),
      // Onshape closed it, but has not yet taken its feature out: that message says so.
      (error: unknown) => (error instanceof Failure && (error as Failure & { code: string }).code === 'failed' ? error.message : 'cadflow could not close it, so close it in Onshape.'),
    );

  // Onshape's messages end with a full stop or without one.
  const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

  type Values = Record<string, string | boolean>;
  function checkRun(args: Any): { id: string; values: Values | null } {
    const { id, values } = args;
    if (typeof id !== 'string' || id.length === 0 || id.length > 500) throw new RangeError('Give run the id of one of Onshape\'s commands, as onshape.commands() lists it.');
    if (values === undefined) return { id, values: null };
    if (typeof values !== 'object' || values === null || Array.isArray(values)) throw new RangeError('values is an object of parameter ids and their values, such as { depth: "25 mm" }.');
    const entries = Object.entries(values);
    if (entries.length > 200) throw new RangeError('values holds at most 200 parameters.');
    for (const [key, value] of entries) {
      if (Array.isArray(value)) {
        throw new RangeError(`values.${key} is geometry, and a dialog takes only values a person could type. Select it with cadflow.selection.set before you run the command, let the person pick it in the dialog, or make the feature with it through cadflow.partStudio.change, with the command's feature as an add's type.`);
      }
      if (typeof value === 'boolean') continue;
      if (typeof value !== 'string' || value.length > 2000) throw new RangeError(`values.${key} must be text, such as "25 mm" or "BLIND", or true or false.`);
    }
    return { id, values: values as Values };
  }

  // Answers once `done` gives something, looking every so often, or null when the time runs out.
  async function until<T>(done: () => T | null, within: number): Promise<T | null> {
    const end = Date.now() + within;
    for (;;) {
      const found = done();
      if (found !== null || Date.now() >= end) return found;
      await wait(25);
    }
  }

  // The tab on screen, as the document model has it.
  const activeTab = () => call(call(use('workspace'), 'getOpenDocumentModel'), 'getActiveElement');
  const tabNow = () => (activeTab() as { get(key: string): unknown } | null)?.get('elementId');

  // The kind of dialog a command opens is its own name, but for these, seen live in an Assembly.
  // A command whose dialog's kind cannot be matched is left to the person, never filled or closed.
  const kindOf: Record<string, string> = { assemblyLinearPattern: 'pattern', assemblyCircularPattern: 'pattern', rigidFeature: 'rigid' };
  // Where several Assembly tools open one kind, the choice that holds a tool's details, seen live.
  const variantOf: Record<string, string> = { mate: 'mateType', pattern: 'patternType', mateRelation: 'relationType', load: 'type' };

  async function run(args: Any): Promise<{ dialog: boolean }> {
    const { id, values } = checkRun(args);
    // The command goes to the tab on screen when it was asked for, or nowhere. The page runtime
    // pins it as the run is asked for, since a run waits its turn behind a step.
    const pin = pinOf(args);
    const tab = pin ? pin.tab : tabNow();
    if (tabNow() !== tab) throw fail('wrong-place', 'The tab on screen changed after the run was asked for, so cadflow ran nothing.');
    await loaded();
    if (tabNow() !== tab) throw fail('wrong-place', `The tab on screen changed while Onshape loaded, so cadflow ran nothing.`);
    const listed = tools();
    const found = listed.find((t) => t.id === id);
    if (!found) throw fail('command-not-found', `Onshape offers no command ${id} here. cadflow.onshape.commands() lists the ones it does.`);
    const { tool, label } = found;
    // A sketch's own tools and modes, which leave an open sketch open and open no dialog to fill in.
    const inSketch = ['', 'START_SKETCH_TOOL', 'START_CONSTRAINT_TOOL'].includes(tool.namespace ?? '');
    if (values && inSketch) throw fail('invalid-args', `${label} opens no dialog cadflow can fill in.`);
    // A command started while a call waits, such as a step's edit, would land in the middle of it.
    // A feature dialog, which a dialog to fill in is, waits on Onshape's server to open, so it gets
    // as long as a step does.
    const within = tool.namespace === 'CREATE_FEATURE' || values ? featureOpensWithin : opensWithin;
    if (!(await until(() => (idle() ? true : null), within))) throw fail('busy', 'Onshape is still busy with an earlier call. Try again in a moment.');
    // From here to the command, nothing waits, so what is checked holds when it runs.
    if (tabNow() !== tab) throw fail('wrong-place', 'The tab on screen changed while Onshape loaded, so cadflow ran nothing.');
    if ((call(use('toolbar'), 'getDisabledCommands') as Record<string, boolean>)[tool.command] === true) {
      throw fail('rejected', `Onshape has turned off ${label} here, as it greys out its button.`);
    }
    // A mode, with no namespace, works where the person only views; everything else adds to the model.
    if (tool.namespace && call(use('workspace'), 'getIsInEditableWorkspace') !== true) {
      throw fail('cannot-edit', `You can only view this document here, so Onshape would not run ${label}.`);
    }
    // Onshape commits an open dialog when another command starts, which would finish the person's
    // work for them. Inside a sketch, only the sketch's own tools and modes leave it open.
    const before = featureDialog();
    // The dialog open when the run was asked for, such as the sketch a sketch tool is for.
    if (pin && tokenOf(openDialog()) !== pin.dialog) throw fail('busy', 'The dialog open in Onshape changed after the run was asked for, so cadflow ran nothing.');
    if ((before && before.isSketchFeatureController?.() !== true) || operationDialog()) {
      throw fail('busy', 'A dialog is open in Onshape. Close it, then try again.');
    }
    if (before && !inSketch) {
      throw fail('busy', `A sketch is open in Onshape, and ${label} would finish it. Close the sketch, then try again.`);
    }
    call(use('toolbar'), 'executeCommand', tool.ignoreNamespace ? '' : (tool.namespace ?? ''), tool.command, tool.commandDetails ?? undefined);
    // A new feature's dialog of the command's own kind, never an edit the person opened or another
    // tool's; an operation's only when it names the command, as Replace instance's does. A Part
    // Studio feature's dialog names its Feature Studio, empty for Onshape's own. Where other
    // commands here open the same kind, such as an Assembly's mates, its variant choice must hold
    // the command's details; a shared kind without a known choice is left alone.
    const kind = kindOf[tool.command] ?? tool.command;
    const shared = listed.some((t) => t.tool !== tool && (kindOf[t.tool.command] ?? t.tool.command) === kind);
    const ours = (feature: FeatureDialog) =>
      feature !== before &&
      feature.featureModel !== undefined &&
      feature.getIsNewFeature?.() === true &&
      feature.featureModel.get('featureType') === kind &&
      (tool.namespace === 'CREATE_FEATURE'
        ? String(feature.featureModel.get('namespace') ?? '') === (tool.commandDetails ?? '')
        : !shared || (variantOf[kind] !== undefined && (feature.featureModel.parameters ?? []).find((parameter) => parameter.getParameterId() === variantOf[kind])?.gbtParameter?.value === tool.commandDetails));
    const opened = await until((): { dialog: Dialog; feature: FeatureDialog | null } | { moved: true } | null => {
      if (tabNow() !== tab) return { moved: true };
      const feature = featureDialog();
      if (feature && ours(feature)) return { dialog: feature, feature };
      const operation = operationDialog();
      if (operation && (operation as { getDialogOpenCommandKey?(): unknown }).getDialogOpenCommandKey?.() !== tool.command) return null;
      return operation ? { dialog: operation, feature: null } : null;
    }, within);
    if (opened && 'moved' in opened) throw fail('wrong-place', `The tab on screen changed while Onshape opened ${label}, so cadflow left it as it is.`);
    if (!opened) {
      if (tool.namespace === 'CREATE_FEATURE') throw fail('rejected', `Onshape did not open ${label}. It may still be loading the Part Studio: try again.`);
      if (values) throw fail('invalid-args', `${label} opens no dialog cadflow can fill in.`);
      return { dialog: false };
    }
    const { dialog } = opened;
    if (!(await until(() => (idle() ? true : null), within))) {
      throw fail('failed', `Onshape did not finish opening ${label}, so ${await closing(tab, dialog)} Try again.`);
    }
    // What opened belongs to the tab on screen now; another tab's dialog, or one that took its
    // place, is the person's.
    if (tabNow() !== tab) throw fail('wrong-place', `The tab on screen changed while Onshape opened ${label}, so cadflow left it as it is.`);
    if (openDialog() !== dialog) throw fail('busy', `The dialog open in Onshape changed while ${label} opened, so cadflow left it as it is.`);
    if (!values) return { dialog: true };
    const model = opened.feature?.featureModel;
    if (!model) throw fail('invalid-args', `${label} opens no dialog cadflow can fill in, so ${await closing(tab, dialog)}`);
    try {
      // The person may change the tab, or open another dialog, while the values go in and Onshape
      // checks them: before each verdict and each close, the dialog must still be the run's own.
      const stillOurs = () => {
        if (tabNow() !== tab) throw fail('wrong-place', `The tab on screen changed while the values went into ${label}, so cadflow left it as it is.`);
        if (openDialog() !== dialog) throw fail('busy', `The dialog open in Onshape changed while the values went into ${label}, so cadflow left it as it is.`);
      };
      await fill(label, model, values, () => (stillOurs(), closing(tab, dialog)), stillOurs);
      stillOurs();
    } catch (error) {
      // fill closes the dialog for what it refuses; anything else Onshape threw closes it here.
      if (error instanceof Failure) throw error;
      throw fail('failed', `Onshape failed as a value went into ${label}: ${sentence(error instanceof Error ? error.message : String(error))} ${await closing(tab, dialog)}`);
    }
    return { dialog: true };
  }

  // Puts each value in through Onshape's own paste of a value into a parameter, which takes what a
  // person could type and answers Onshape's message when it does not fit. Choices and check boxes go
  // first, since they show or hide the parameters after them. A dialog whose values Onshape refuses
  // is closed, so none is left open.
  // `close` first checks the dialog is still the run's own, so a verdict on another's is never given.
  // `check` throws once the dialog is not the run's own, which stops reading Onshape's checks.
  async function fill(label: string, model: NonNullable<FeatureDialog['featureModel']>, values: Values, close: () => Promise<string>, check: () => void): Promise<void> {
    const parameters = Object.keys(values).map((key) => ({ key, parameter: model.getParameter(key) }));
    const unknown = parameters.find((p) => p.parameter === null);
    if (unknown) {
      const ids = (model.parameters ?? []).map((p) => p.getParameterId());
      throw fail('invalid-args', `${label} has no parameter ${unknown.key}. Its parameters are ${ids.join(', ')}. ${await close()}`);
    }
    const ordered = parameters.toSorted((a, b) => Number(a.parameter!.getIsAQuantity?.() === true) - Number(b.parameter!.getIsAQuantity?.() === true));
    for (const { key, parameter } of ordered) {
      const refused = parameter!.setEditableValueUsingDataString(String(values[key]));
      if (typeof refused === 'string' && refused) {
        throw fail('rejected', `Onshape refused ${key}: ${sentence(refused)} ${await close()}`);
      }
    }
    // A read of a dialog that is no longer the run's own may throw: that says the dialog changed.
    const read = <T>(fn: () => T): T => {
      check();
      try {
        return fn();
      } catch (error) {
        check();
        throw error;
      }
    };
    const checked = await until(() => read(() => (idle() && !ordered.some(({ parameter }) => parameter!.getIsValidatingExpression?.() === true) ? true : null)), checksWithin);
    const wrong = read(() => ordered.map(({ key, parameter }) => ({ key, error: parameter!.getParameterError?.() ?? null })).find(({ error }) => error));
    if (wrong) throw fail('rejected', `Onshape refused ${wrong.key}: ${sentence(String(wrong.error))} ${await close()}`);
    if (!checked) throw fail('failed', `Onshape did not finish checking the values for ${label}, so ${await close()} Try again.`);
  }

  const functions: Record<string, { needs: string[]; run: (args: Any) => unknown }> = {
    'onshape.commands': {
      needs: ['toolbar', 'featureSpecs'],
      run: async () => {
        await loaded();
        return tools().map(({ tool, id, label }) => ({ id, label, ...(tool.namespace === 'CREATE_FEATURE' && !tool.commandDetails ? { feature: tool.command } : {}) }));
      },
    },
    'onshape.run': { needs: ['toolbar', 'featureSpecs', 'dialogs', 'connection', 'commandBus', 'workspace'], run },
    'onshape.closeDialog': {
      needs: ['dialogs', 'connection', 'commandBus', 'workspace'],
      run: async (args) => {
        const pin = pinOf(args) ?? { tab: tabNow(), dialog: tokenOf(openDialog()) };
        return { closed: await closeDialog(pin.tab, pin.dialog) };
      },
    },
    // Read as a run or close is asked for, before it waits its turn; only the page runtime asks.
    'onshape.pin': { needs: ['dialogs', 'workspace'], run: (): Pin => ({ tab: tabNow(), dialog: tokenOf(openDialog()) }) },
  };

  return {
    selfTest(commit = true) {
      // The place is read through Onshape's document model, the workspace piece. Without it this tab
      // cannot be told from one that is no Part Studio or Assembly, so every piece is looked for.
      if (!placeNow() && lookFor('workspace')) return [];
      return Object.keys(pieces).map((piece) => {
        try {
          use(piece);
          return { piece, ok: true };
        } catch (error) {
          const message = error instanceof Missing ? error.message : 'Looking for it failed.';
          if (commit) off.set(piece, message);
          return { piece, ok: false, message };
        }
      });
    },
    call(name, args) {
      const fn = Object.hasOwn(functions, name) ? functions[name]! : null;
      if (!fn) return { error: { code: 'unknown-function', message: `The toolkit has no function named ${name}.` } };
      const missing = fn.needs.find((piece) => off.has(piece) || options.fail.includes(piece));
      if (missing) return { error: { code: 'not-available', message: `${name} is off: Onshape's page has changed and cadflow could not find the ${missing}. Onshape itself is fine.` } };
      if (!placeNow()) return { error: { code: 'wrong-place', message: `${name} works only in a Part Studio or an Assembly, and the tab on screen is neither.` } };
      const failure = (error: unknown): ToolkitAnswer => {
        if (error instanceof Failure) return { error: { code: (error as Failure & { code: string }).code, message: error.message } };
        if (error instanceof RangeError) return { error: { code: 'invalid-args', message: error.message } };
        if (error instanceof Missing) return { error: { code: 'not-available', message: `${name} is off: ${error.message} Onshape itself is fine.` } };
        return { error: { code: 'failed', message: `Onshape refused ${name}: ${error instanceof Error ? error.message : String(error)}` } };
      };
      try {
        const value = fn.run(typeof args === 'object' && args !== null ? (args as Any) : {});
        return value instanceof Promise ? value.then((settled: unknown) => ({ value: settled }), failure) : { value };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

/** The toolkit with Onshape's own commands added to it. */
export function withCommands(page: OnshapePage, commands: OnshapeCommands): OnshapePage {
  return {
    ready: () => page.ready(),
    place: () => page.place(),
    element: () => page.element(),
    workspace: () => page.workspace(),
    watch: (kind, fn) => page.watch(kind, fn),
    selfTest: (commit) => [...page.selfTest(commit), ...commands.selfTest(commit)],
    // An onshape function the commands do not have, such as onshape.undo, is the toolkit's under them.
    call: (name, args) => {
      const answer = name.startsWith('onshape.') ? commands.call(name, args) : null;
      if (answer === null || (!(answer instanceof Promise) && 'error' in answer && answer.error.code === 'unknown-function')) return page.call(name, args);
      return answer;
    },
  };
}
