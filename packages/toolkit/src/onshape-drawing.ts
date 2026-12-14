// The toolkit inside a Drawing's editor: a program of its own, in a frame of its own origin.
// apps/docs/src/content/docs/contribute/internals/onshape/documents-and-tabs.mdoc says how a Drawing works and why the toolkit reaches it this way.
//
// `onshapeDrawing` runs in the frame's own world, one call at a time. The tab's preload copies it
// there as text, so it must use nothing from outside its own body and keeps nothing between calls:
// what the self-test turned off comes back in with each request.

import { z } from 'zod';
import type { ToolkitAnswer, ToolkitCheck } from './onshape-base.ts';
import type { OnshapePage } from './onshape-toolkit.ts';

export interface DrawingRequest {
  name: string;
  args: Record<string, unknown>;
  /** Pieces to treat as missing, as CADFLOW_TOOLKIT_FAIL names them. */
  fail: string[];
  /** Pieces the self-test turned off in this tab, with why. */
  off: Record<string, string>;
  /** The Drawing on screen. A tab keeps the editor of each Drawing it has shown, each in its own frame. */
  element: string | null;
  /** The workspace on screen, which the editor's address names with the Drawing. */
  workspace: string | null;
  /** When, by the clock this process shares with the frame, it is too late to send a command. */
  sendBy: number;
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
  // Only the editor of the Drawing on screen, which its frame's address names.
  const search = (any.location as { search?: unknown } | undefined)?.search;
  const address = typeof search === 'string' ? new URLSearchParams(search) : null;
  if (!address || address.get('elementId') !== request.element || (request.workspace !== null && address.get('workspaceId') !== request.workspace)) return null;
  // An editor still opening its document has not loaded: it answers nothing, so nothing is turned off.
  if (typeof any.getXeActiveDocument === 'function' && (any.getXeActiveDocument as () => unknown)() == null) return null;

  class Missing extends Error {}
  class Failed extends Error {}
  // An error that answers with its own code. No class fields: the function is copied as text.
  const failed = (code: string, message: string) => Object.assign(new Failed(message), { code });
  const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
  const document = () => {
    const doc = typeof any.getXeActiveDocument === 'function' ? (any.getXeActiveDocument as () => unknown)() : undefined;
    if (doc == null) throw new Missing('Not found.');
    return doc as Any & Record<string, (...args: unknown[]) => unknown>;
  };
  // Each piece is one thing found in the editor, with the shape it must have.
  const pieces: Record<string, () => unknown> = {
    drawingEditor: () => document(),
    // The command line commands are sent to, as the toolbar sends them.
    drawingCommandLine: () => {
      const doc = document();
      if (!fn(doc, 'RunCmd')) throw shapeless();
      return doc;
    },
    drawingSelection: () => {
      const doc = document();
      if (!fn(doc, 'getXeMainSelectionSet')) throw shapeless();
      const set = doc.getXeMainSelectionSet!();
      if (!fn(set, 'getHandles')) throw shapeless();
      return set;
    },
    drawingEntities: () => {
      const doc = document();
      if (!fn(doc, 'getXeDatabase')) throw shapeless();
      const database = doc.getXeDatabase!();
      const entities = fn(database, 'getXeEntities') ? (database as { getXeEntities: () => unknown }).getXeEntities() : null;
      // Without the editor's word that the sheet has loaded, a sheet still loading would read as empty.
      const app = typeof any.getXeApplication === 'function' ? (any.getXeApplication as () => unknown)() : undefined;
      if (!fn(entities, 'getByHandle') || !fn(app, 'IsEntitiesLoaded')) throw shapeless();
      return entities;
    },
    drawingCommands: () => {
      const app = typeof any.getXeApplication === 'function' ? (any.getXeApplication as () => unknown)() : undefined;
      if (app == null) throw new Missing('Not found.');
      if (!fn(app, 'RequestCommandList')) throw shapeless();
      return app;
    },
    drawingCommandProcessor: () => {
      const doc = document();
      if (!fn(doc, 'getXeCommandProcessor')) throw shapeless();
      const processor = doc.getXeCommandProcessor!();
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
      if (Date.now() >= until) throw failed('failed', why);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  // Waits for an answer of the editor's that may never come.
  const bounded = <T>(promise: Promise<T>, why: string, within: number) =>
    Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(failed('failed', why)), within))]);
  type Processor = { getCommandStarted(): boolean; getCommandCounter(): number };
  const commands = async () => {
    const list = await bounded((use('drawingCommands') as { RequestCommandList: () => Promise<unknown> }).RequestCommandList(), 'The Drawing did not list its commands in time. Try again in a moment.', 10_000);
    if (!Array.isArray(list)) throw new Missing('Found the command list, but not in the shape cadflow expects.');
    return list.filter((id): id is string => typeof id === 'string');
  };

  const functions: Record<string, { needs: string[]; run: (args: Any) => unknown }> = {
    'drawing.selection': {
      needs: ['drawingSelection'],
      run: () => {
        const handles = use<{ getHandles: () => unknown }>('drawingSelection').getHandles();
        if (!Array.isArray(handles) || !handles.every((h) => typeof h === 'string')) throw failed('failed', 'The Drawing answered its selection in a shape cadflow does not expect.');
        return handles;
      },
    },
    // The editor holds the entities of the sheet it shows, each by its handle, as a field of its own.
    'drawing.entities': {
      needs: ['drawingEntities'],
      run: async () => {
        // Looked up again once loaded: the editor holds a new set of entities for a sheet it has loaded.
        use('drawingEntities');
        const app = (any.getXeApplication as () => { IsEntitiesLoaded: () => boolean })();
        // A sheet's entities come in a while after it shows.
        await settle(() => app.IsEntitiesLoaded(), 'The Drawing did not finish loading its sheet in time. Try again in a moment.', 15_000);
        const entities = use<Any & { getByHandle: (handle: string) => unknown }>('drawingEntities');
        type Entity = { getHandle(): string; getClass(): string; getLayerObject?(): { m_Name?: unknown } | undefined; IsHidden?(): boolean };
        return Object.values(entities)
          .filter((value): value is Entity => fn(value, 'getHandle', 'getClass') && entities.getByHandle((value as Entity).getHandle()) === value)
          .map((entity) => ({ handle: entity.getHandle(), type: String(entity.getClass()), layer: String(entity.getLayerObject?.()?.m_Name ?? ''), hidden: entity.IsHidden?.() === true }));
      },
    },
    // The editor names its commands by id alone, so the id is the label too.
    'onshape.commands': { needs: ['drawingCommands'], run: async () => (await commands()).map((id) => ({ id, label: id })) },
    // Running one is its button: the toolbar sends the same macro, which cancels nothing here
    // because a command already open is refused first.
    'onshape.run': {
      needs: ['drawingCommands', 'drawingCommandProcessor', 'drawingCommandLine'],
      run: async (args) => {
        const id = args.id;
        if (typeof id !== 'string' || !/^[+-]?[A-Za-z0-9_@]+$/.test(id)) throw new RangeError('id must be one of the ids onshape.commands lists.');
        if (args.values !== undefined) throw new RangeError("A Drawing's commands take no values: give only the id.");
        // The caller lists the commands first, then checks the tab again just before this. With the
        // list given, the run reads and sends before its first wait, in the task that checked the tab.
        if (args.listed !== true && !(await commands()).includes(id)) throw failed('not-found', `The Drawing offers no command ${id}. Use onshape.commands to list them.`);
        const processor = use<Processor>('drawingCommandProcessor');
        if (processor.getCommandStarted()) throw failed('busy', 'A command is open in the Drawing. Finish or close it, then try again.');
        if (Date.now() > request.sendBy) throw failed('failed', `The Drawing was too slow to reach, so cadflow did not send ${id}. Try again.`);
        const before = processor.getCommandCounter();
        void use<{ RunCmd: (macro: string) => unknown }>('drawingCommandLine').RunCmd(`^C^C_${id}`);
        await settle(() => processor.getCommandCounter() !== before, `The Drawing did not start ${id}. It may still be busy: try again.`, 5000);
        // Most stay open for a dialog or a pick on the sheet, which closeDialog closes.
        return { dialog: processor.getCommandStarted() };
      },
    },
    // What is open now, so a close made later acts only on this command.
    'drawing.command': {
      needs: ['drawingCommandProcessor'],
      run: () => {
        const processor = use<Processor>('drawingCommandProcessor');
        return { open: processor.getCommandStarted(), counter: processor.getCommandCounter() };
      },
    },
    'onshape.closeDialog': {
      needs: ['drawingCommandProcessor', 'drawingCommandLine'],
      run: async (args) => {
        const processor = use<Processor>('drawingCommandProcessor');
        if (!processor.getCommandStarted()) return { closed: false };
        // The counter moves as a command starts and ends, so a different count is a different command.
        const asked = args.asked as { open: boolean; counter: number } | undefined;
        if (asked && !asked.open) return { closed: false };
        if (asked && asked.counter !== processor.getCommandCounter()) throw failed('busy', 'The command open when closeDialog was asked for has ended, and another is open now. Nothing was closed.');
        if (Date.now() > request.sendBy) throw failed('failed', 'The Drawing was too slow to reach, so cadflow did not send the cancel. Try again.');
        void use<{ RunCmd: (macro: string) => unknown }>('drawingCommandLine').RunCmd('^C^C');
        await settle(() => !processor.getCommandStarted(), 'The Drawing was sent the cancel but has not closed its command yet.', 3000);
        return { closed: true };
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
    if (error instanceof Failed) return { error: { code: (error as Failed & { code: string }).code, message: error.message } };
    return { error: { code: 'failed', message: `The Drawing refused ${name}: ${error instanceof Error ? error.message : String(error)}` } };
  }
}

// What a Drawing's frame may answer: it is another origin's page, so nothing it says is taken unchecked.
const handle = z.string().max(64);
const values: Record<string, z.ZodType> = {
  'drawing.selection': z.array(handle),
  'drawing.entities': z.array(z.object({ handle, type: z.string().max(200), layer: z.string().max(200), hidden: z.boolean() }).strict()),
  'onshape.commands': z.array(z.object({ id: z.string().max(200), label: z.string().max(200) }).strict()),
  'onshape.run': z.object({ dialog: z.boolean() }).strict(),
  'onshape.closeDialog': z.object({ closed: z.boolean() }).strict(),
  'drawing.command': z.object({ open: z.boolean(), counter: z.number() }).strict(),
  'drawing.selfTest': z.array(z.object({ piece: z.string().max(60), ok: z.boolean(), message: z.string().max(300).optional() }).strict()),
};
const answer = (value: z.ZodType) => z.union([z.object({ value }).strict(), z.object({ error: z.object({ code: z.string().max(60), message: z.string().max(1000) }).strict() }).strict()]);
const drawingCommands = ['onshape.commands', 'onshape.run', 'onshape.closeDialog'];

// How long a call may take to reach the editor and still send a command, and to answer at all:
// the frame sends nothing after the first, so a call that has not answered by the second never will.
const sendWithin = 15_000;
const answerWithin = sendWithin + 10_000;

/** Which editor a call is for: a tab keeps one per Drawing it has shown, in each workspace. */
interface Target {
  element: string | null;
  workspace: string | null;
}

/**
 * The page's toolkit with the Drawing's functions added, and in a Drawing `onshape.commands`, `run`
 * and `closeDialog` given the Drawing's own commands: each runs `onshapeDrawing` in the frame that
 * holds the Drawing's editor, through `frame`, which answers the first frame's non-null answer, or null.
 * `frame` runs the code in a frame only while `now()` holds, which is only inside the call to it:
 * what the frame reads or sends then falls in the task that checked the Drawing showed just before.
 * `drawingTest` is the frame's self-test, which runs apart from the page's because it waits on the
 * frame. It answers null while no editor answers: one that has not loaded yet.
 */
export function withDrawing(
  page: OnshapePage,
  frame: ((code: string, now: () => boolean) => Promise<unknown>) | undefined,
  fail: string[],
): OnshapePage & { drawingTest(commit?: boolean): Promise<ToolkitCheck[] | null> } {
  // What the frame's self-test could not find stays off until the page loads again.
  const off: Record<string, string> = {};
  // Runs and closes go one at a time: two runs at once would both find no command open, and the
  // second's ^C^C would cancel the first.
  let acting: Promise<unknown> = Promise.resolve();
  const now = (): Target => ({ element: page.element(), workspace: page.workspace() });
  const showing = (target: Target) => page.place() === 'drawing' && page.element() === target.element && page.workspace() === target.workspace;
  // Null when no editor answered, as one that has not loaded; `late` says what an answer too slow is.
  const ask = async (name: string, args: unknown, target = now(), late: 'failed' | 'none' = 'failed'): Promise<ToolkitAnswer | null> => {
    if (!frame) return { error: { code: 'not-available', message: `${name} is off: cadflow cannot reach a Drawing's editor in this tab. Onshape itself is fine.` } };
    const request: DrawingRequest = { name, args: typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {}, fail, off, ...target, sendBy: Date.now() + sendWithin };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), answerWithin)));
    let raw: unknown;
    let now = true;
    try {
      const running = frame(`(${onshapeDrawing.toString()})(${JSON.stringify(request)})`, () => now);
      now = false;
      raw = await Promise.race([running, slow]);
    } catch {
      raw = null;
    } finally {
      clearTimeout(timer);
    }
    if (raw === 'late' && late === 'none') return null;
    if (raw === 'late') return { error: { code: 'failed', message: `The Drawing did not answer ${name} in time. Look at the Drawing before trying again.` } };
    if (raw == null) return null;
    const checked = answer(values[name] ?? z.unknown()).safeParse(raw);
    return checked.success ? (checked.data as ToolkitAnswer) : { error: { code: 'failed', message: `The Drawing answered ${name} in a shape cadflow does not expect, so cadflow did not use it.` } };
  };
  const unloaded = (name: string): ToolkitAnswer => ({ error: { code: 'not-available', message: `${name} is off: the Drawing's editor has not loaded in this tab, or cadflow cannot reach it. Onshape itself is fine.` } });
  const reach = async (name: string, args: unknown, target?: Target) => (await ask(name, args, target)) ?? unloaded(name);
  const moved = (name: string): ToolkitAnswer => ({ error: { code: 'wrong-place', message: `The tab on screen changed while ${name} waited its turn. Nothing was done.` } });
  return {
    ...page,
    call: (name, args) => {
      const here = page.place();
      // The page pins a run or close when it is asked for, then waits its turn: in a Drawing the pin
      // names the Drawing and its workspace, and reads what is open in it.
      const pin = (args as { pin?: { drawing?: string; workspace?: string | null; asked?: Promise<ToolkitAnswer> } } | null)?.pin;
      const fromDrawing = typeof pin?.drawing === 'string';
      if (name === 'onshape.pin' && here === 'drawing') {
        // The pin holds what was open then, read now: it goes with the request, and with it once dropped.
        const asked = reach('drawing.command', {});
        return { value: { drawing: page.element(), workspace: page.workspace(), asked } };
      }
      if (name.startsWith('onshape.') && (here === 'drawing' || fromDrawing)) {
        if (!drawingCommands.includes(name)) return { error: { code: 'wrong-place', message: `${name} works in a Part Studio or an Assembly, and the tab on screen is a Drawing.` } };
      } else if (!name.startsWith('drawing.') || name === 'drawing.selfTest') return page.call(name, args);
      if (here !== 'drawing') return { error: { code: 'wrong-place', message: `${name} works only in a Drawing, and the tab on screen is not one.` } };
      if (name !== 'onshape.run' && name !== 'onshape.closeDialog') return reach(name, args);
      // A Part Studio's pin names no Drawing, so it matches none.
      const target: Target = pin === undefined ? now() : fromDrawing ? { element: pin.drawing!, workspace: pin.workspace ?? null } : { element: null, workspace: null };
      const snapshot = pin?.asked;
      const id = (args as { id?: unknown }).id;
      const values = (args as { values?: unknown }).values;
      // A call waiting its turn acts only on the Drawing it was asked for in, and only while it shows:
      // checked again after each wait, just before the frame is asked to send anything.
      const queued = acting.then(async (): Promise<ToolkitAnswer> => {
        if (!showing(target)) return moved(name);
        if (name === 'onshape.run') {
          if (typeof id !== 'string' || values !== undefined) return reach(name, values === undefined ? { id } : { id, values }, target);
          const listed = await reach('onshape.commands', {}, target);
          if ('error' in listed) return listed;
          if (!(listed.value as { id: string }[]).some((c) => c.id === id)) return { error: { code: 'not-found', message: `The Drawing offers no command ${id}. Use onshape.commands to list them.` } };
          return showing(target) ? reach(name, { id, listed: true }, target) : moved(name);
        }
        if (!snapshot) return reach(name, {}, target);
        const state = await snapshot;
        if ('error' in state) return state;
        return showing(target) ? reach(name, { asked: state.value }, target) : moved(name);
      });
      acting = queued;
      return queued;
    },
    async drawingTest(commit = true) {
      // A self-test that took too long, or answered in a shape it should not, has learned nothing:
      // it is tried again, as for an editor that has not loaded. Nothing is turned off for it.
      const found = await ask('drawing.selfTest', {}, now(), 'none');
      if (found === null || !('value' in found)) return null;
      const checks = found.value as ToolkitCheck[];
      if (commit) for (const check of checks) if (!check.ok) off[check.piece] = check.message ?? 'Not found.';
      return checks;
    },
  };
}
