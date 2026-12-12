// The toolkit inside a Drawing's editor: a program of its own, in a frame of its own origin.
// docs/internals/02_onshape.md says how a Drawing works and why the toolkit reaches it this way.
//
// `onshapeDrawing` runs in the frame's own world, one call at a time. The tab's preload copies it
// there as text, so it must use nothing from outside its own body and keeps nothing between calls:
// what the self-test turned off comes back in with each request.

export interface DrawingRequest {
  name: string;
  args: Record<string, unknown>;
  /** Pieces to treat as missing, as CADFLOW_TOOLKIT_FAIL names them. */
  fail: string[];
  /** Pieces the self-test turned off in this tab, with why. */
  off: Record<string, string>;
}
type Check = { piece: string; ok: boolean; message?: string };
export type DrawingAnswer = { value: unknown } | { error: { code: string; message: string } };

/** Answers the request, or null when the frame it runs in is not a Drawing's editor. Never throws. */
export async function onshapeDrawing(request: DrawingRequest, root: unknown = globalThis): Promise<DrawingAnswer | null> {
  type Any = Record<string, unknown>;
  const any = root as Any;
  const fn = (value: unknown, ...names: string[]) => typeof value === 'object' && value !== null && names.every((name) => typeof (value as Any)[name] === 'function');
  // Only the drawing app's own origin; never Onshape's page or another site's frame.
  const origin = (any.location as { origin?: unknown } | undefined)?.origin;
  if (typeof origin !== 'string' || !/^https:\/\/[a-z0-9-]*drawing[a-z0-9-]*\.onshape\.com$/.test(origin)) return null;

  class Missing extends Error {}
  class Failed extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
  const document = () => {
    const doc = typeof any.getXeActiveDocument === 'function' ? (any.getXeActiveDocument as () => unknown)() : undefined;
    if (doc == null) throw new Missing('Not found.');
    return doc as Any & Record<string, (...args: unknown[]) => unknown>;
  };
  // Each piece is one thing found in the editor, with the shape it must have.
  const pieces: Record<string, () => unknown> = {
    editor: () => {
      const doc = document();
      if (!fn(doc, 'RunCmd', 'getXeMainSelectionSet', 'getXeDatabase', 'getXeCommandProcessor')) throw shapeless();
      return doc;
    },
    selection: () => {
      const set = document().getXeMainSelectionSet!();
      if (!fn(set, 'getHandles')) throw shapeless();
      return set;
    },
    entities: () => {
      const database = document().getXeDatabase!();
      const entities = fn(database, 'getXeEntities') ? (database as { getXeEntities: () => unknown }).getXeEntities() : null;
      if (!fn(entities, 'getByHandle')) throw shapeless();
      return entities;
    },
    commandList: () => {
      const app = typeof any.getXeApplication === 'function' ? (any.getXeApplication as () => unknown)() : undefined;
      if (app == null) throw new Missing('Not found.');
      if (!fn(app, 'RequestCommandList')) throw shapeless();
      return app;
    },
    commandProcessor: () => {
      const processor = document().getXeCommandProcessor!();
      if (!fn(processor, 'getCommandStarted', 'getCommandCounter')) throw shapeless();
      return processor;
    },
  };
  const use = <T = Any>(piece: string): T => {
    if (Object.hasOwn(request.off, piece)) throw new Missing(request.off[piece]);
    if (request.fail.includes(piece)) throw new Missing('Not found (simulated by CADFLOW_TOOLKIT_FAIL).');
    return pieces[piece]!() as T;
  };
  // Answers once `done` holds, looking every so often, or fails with `why`.
  const settle = async (done: () => boolean, why: string, within: number) => {
    const until = Date.now() + within;
    while (!done()) {
      if (Date.now() >= until) throw new Failed('failed', why);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  // Waits for an answer of the editor's that may never come.
  const bounded = <T>(promise: Promise<T>, why: string, within: number) =>
    Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Failed('failed', why)), within))]);
  type Processor = { getCommandStarted(): boolean; getCommandCounter(): number };
  const commands = async () => {
    const list = await bounded((use('commandList') as { RequestCommandList: () => Promise<unknown> }).RequestCommandList(), 'The Drawing did not list its commands in time. Try again in a moment.', 10_000);
    if (!Array.isArray(list)) throw new Missing('Found the command list, but not in the shape cadflow expects.');
    return list.filter((id): id is string => typeof id === 'string');
  };

  const functions: Record<string, { needs: string[]; run: (args: Any) => unknown }> = {
    'drawing.selection': {
      needs: ['editor', 'selection'],
      run: () => {
        const handles = use<{ getHandles: () => unknown }>('selection').getHandles();
        return Array.isArray(handles) ? handles.filter((h): h is string => typeof h === 'string') : [];
      },
    },
    // The editor holds the entities of the sheet it shows, each by its handle, as a field of its own.
    'drawing.entities': {
      needs: ['editor', 'entities'],
      run: async () => {
        const app = typeof any.getXeApplication === 'function' ? ((any.getXeApplication as () => unknown)() as Any) : null;
        // A sheet's entities come in a while after it shows.
        if (fn(app, 'IsEntitiesLoaded')) await settle(() => (app as { IsEntitiesLoaded: () => boolean }).IsEntitiesLoaded(), 'The Drawing did not finish loading its sheet in time. Try again in a moment.', 15_000);
        type Entity = { getHandle(): string; getClass(): string; getLayerObject?(): { m_Name?: unknown } | undefined; IsHidden?(): boolean };
        const entities = use<Any & { getByHandle: (handle: string) => unknown }>('entities');
        return Object.values(entities)
          .filter((value): value is Entity => fn(value, 'getHandle', 'getClass') && entities.getByHandle((value as Entity).getHandle()) === value)
          .map((entity) => ({ handle: entity.getHandle(), type: String(entity.getClass()), layer: String(entity.getLayerObject?.()?.m_Name ?? ''), hidden: entity.IsHidden?.() === true }));
      },
    },
    'drawing.commands': { needs: ['editor', 'commandList'], run: commands },
    // Running one is its button: the toolbar sends the same macro, which cancels nothing here
    // because a command already open is refused first.
    'drawing.run': {
      needs: ['editor', 'commandList', 'commandProcessor'],
      run: async (args) => {
        const id = args.id;
        if (typeof id !== 'string' || !/^[+-]?[A-Za-z0-9_@]+$/.test(id)) throw new RangeError('id must be one of the ids drawing.commands lists.');
        if (!(await commands()).includes(id)) throw new Failed('command-not-found', `The Drawing offers no command ${id}. Use drawing.commands to list them.`);
        const processor = use<Processor>('commandProcessor');
        if (processor.getCommandStarted()) throw new Failed('busy', 'A command is open in the Drawing. Finish or cancel it, then try again.');
        const before = processor.getCommandCounter();
        void use<{ RunCmd: (macro: string) => unknown }>('editor').RunCmd(`^C^C_${id}`);
        await settle(() => processor.getCommandCounter() !== before, `The Drawing did not start ${id}. It may still be busy: try again.`, 5000);
        return { id };
      },
    },
    'drawing.cancel': {
      needs: ['editor', 'commandProcessor'],
      run: async () => {
        const processor = use<Processor>('commandProcessor');
        if (!processor.getCommandStarted()) return { cancelled: false };
        void use<{ RunCmd: (macro: string) => unknown }>('editor').RunCmd('^C^C');
        await settle(() => !processor.getCommandStarted(), 'The Drawing was sent the cancel but has not closed its command yet.', 3000);
        return { cancelled: true };
      },
    },
    'drawing.selfTest': {
      needs: [],
      run: (): Check[] =>
        Object.keys(pieces).map((piece) => {
          try {
            use(piece);
            return { piece, ok: true };
          } catch (error) {
            return { piece, ok: false, message: error instanceof Missing ? error.message : 'Looking for it failed.' };
          }
        }),
    },
  };

  const name = request.name;
  const found = Object.hasOwn(functions, name) ? functions[name]! : null;
  if (!found) return { error: { code: 'unknown-function', message: `The toolkit has no function named ${name}.` } };
  const missing = found.needs.find((piece) => Object.hasOwn(request.off, piece) || request.fail.includes(piece));
  if (missing) return { error: { code: 'not-available', message: `${name} is off: the Drawing has changed and cadflow could not find its ${missing}. Onshape itself is fine.` } };
  try {
    return { value: await found.run(request.args) };
  } catch (error) {
    if (error instanceof RangeError) return { error: { code: 'invalid-args', message: error.message } };
    if (error instanceof Missing) return { error: { code: 'not-available', message: `${name} is off: ${error.message} Onshape itself is fine.` } };
    if (error instanceof Failed) return { error: { code: error.code, message: error.message } };
    return { error: { code: 'failed', message: `The Drawing refused ${name}: ${error instanceof Error ? error.message : String(error)}` } };
  }
}
