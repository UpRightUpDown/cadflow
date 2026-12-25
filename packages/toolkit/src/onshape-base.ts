// What every part of the toolkit in Onshape's page shares: its pieces, the place on screen, the
// self-test, and the one table of functions a package calls by name, with one way to answer them.
// apps/docs/src/content/docs/contribute/internals/onshape/index.mdoc says what it relies on and why.
//
// This code runs in the page's own world, where Onshape's objects are. Each kit (onshape-page.ts,
// onshape-changes.ts and the rest) adds its pieces and functions to one `PageWorld`, and the build
// bundles them all into one script (apps/desktop/toolkit-build.ts).

export type Place = 'none' | 'onshape' | 'partStudio' | 'assembly' | 'variableStudio' | 'featureStudio' | 'drawing';
export interface ToolkitCheck {
  piece: string;
  ok: boolean;
  message?: string;
}
export type ToolkitAnswer = { value: unknown } | { error: { code: string; message: string } };
export type Any = Record<string, unknown>;

/** Every place in a document. A piece every tab has is looked for in each. */
export const inDocument: Place[] = ['onshape', 'partStudio', 'assembly', 'variableStudio', 'featureStudio', 'drawing'];
const placeNames: Record<Place, string> = {
  none: 'not an Onshape document',
  onshape: 'an Onshape document',
  partStudio: 'a Part Studio',
  assembly: 'an Assembly',
  variableStudio: 'a Variable Studio',
  featureStudio: 'a Feature Studio',
  drawing: 'a Drawing',
};

/** A piece that is not there, or not in the shape cadflow expects. `piece` is the one that was looked for. */
export class Missing extends Error {
  piece: string | undefined;
}
/** A failure that answers with its own code. */
export class Failure extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
export const fail = (code: string, message: string) => new Failure(code, message);
/** The answer of a call that finds the tab on screen without its connection, which `connected` below tells of. */
export const opening = () => fail('busy', 'Onshape is still opening this tab. Try again in a moment.');
/**
 * When to ask Onshape again after its 429 `error`, as its Retry-After names the wait: a number of
 * seconds or a date. Onshape's services give headers as an object with `get`, and its `$http` as a
 * function of the name.
 */
export function tryAgain(error: unknown): string {
  const headers = (error as { headers?: unknown } | null)?.headers;
  const retryAfter = typeof headers === 'function' ? headers('Retry-After') : has(headers, 'get') ? call(headers, 'get', 'Retry-After') : undefined;
  const seconds = Number(retryAfter);
  const date = typeof retryAfter === 'string' ? Date.parse(retryAfter) : Number.NaN;
  const wait = retryAfter == null || retryAfter === '' ? Number.NaN : Number.isFinite(seconds) ? seconds : (date - Date.now()) / 1000;
  if (!Number.isFinite(wait)) return 'in a while';
  const whole = Math.max(1, Math.ceil(wait));
  return `in ${whole} second${whole === 1 ? '' : 's'}, as Onshape asks`;
}
export const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
/** Whether `value` has a method of each name. */
export const has = (value: unknown, ...names: string[]) =>
  (typeof value === 'object' || typeof value === 'function') &&
  value !== null &&
  names.every((name) => typeof (value as Record<string, unknown>)[name] === 'function');
type Sends = 'callAndPromise' | 'send' | 'sendUndoRedo';
const callAny = (target: unknown, name: string, args: unknown[]) => (target as Record<string, (...a: unknown[]) => unknown>)[name]!(...args);
/** Calls `target[name]`. A message goes to Onshape through `sendToOnshape` instead, so `call` takes no method that sends one. */
export const call = <N extends string>(target: unknown, name: N extends Sends ? never : N, ...args: unknown[]) => callAny(target, name, args);
export const get = (model: unknown, key: string) => (model as { get: (key: string) => unknown }).get(key);

/**
 * Hands `message` to one of Onshape's connections, or to its undo, by `method`: the one way the
 * toolkit sends Onshape a message. It refuses the messages Onshape never answers, after which every
 * later call to that tab waits for minutes, even across a reload. A drag started with no measuring
 * call is one: its end is never answered.
 */
export function sendToOnshape(target: unknown, method: Sends, message: object, ...rest: unknown[]): unknown {
  const named = message as { getMessageName?: () => unknown; measureDuringDragCall?: unknown };
  const name = typeof named.getMessageName === 'function' ? named.getMessageName() : undefined;
  const drag = typeof name === 'string' && name.startsWith('ui.assembly.drag.') && 'measureDuringDragCall' in named && named.measureDuringDragCall == null;
  if (name === 'assembly.GBTUniqueMatrixTransformOccurrences' || drag) {
    throw fail(
      'failed',
      `cadflow did not send ${String(name)}${drag ? ' without a measureDuringDragCall' : ''}: Onshape never answers it, and every later change to this tab would wait for minutes.`,
    );
  }
  return callAny(target, method, [message, ...rest]);
}
export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// One item a package names: Onshape's id, or else the one item whose name Onshape shows is the one
// given. A ref of the step's own is the caller's to look up first. None or several is `not-found`,
// and the message says what is there.
export const oneNamed = (given: string, items: { id: string; name: string }[], [what, plural]: [string, string], where: string): string => {
  if (items.some((item) => item.id === given)) return given;
  const named = items.filter((item) => item.name === given);
  if (named.length === 1) return named[0]!.id;
  if (named.length > 1)
    throw fail(
      'not-found',
      `${where} has ${named.length} ${plural} named ${given}: give its id, one of ${named.map((item) => item.id).join(', ')}, or rename one.`,
    );
  const names = items.map((item) => item.name);
  const listed = names.length > 40 ? `${names.slice(0, 40).join(', ')} and ${names.length - 40} more` : names.join(', ') || 'none';
  throw fail('not-found', `${where} has no ${what} named ${given}. Its ${plural} are ${listed}.`);
};

/** What kind of tab `tab` of the document model is. Every app tab has one element type; a Drawing is the one whose data is Onshape's drawing app's. */
export const tabKind = (tab: unknown): 'partStudio' | 'assembly' | 'featureStudio' | 'variableStudio' | 'drawing' | 'other' => {
  if (get(tab, 'dataType') === 'onshape-app/drawing') return 'drawing';
  return ({ 0: 'partStudio', 1: 'assembly', 3: 'featureStudio', 8: 'variableStudio' } as const)[get(tab, 'elementType') as 0] ?? 'other';
};
/** The bodies a composite part is made of, from what the view keeps of the part: none for any other part. */
export const constituentsOf = (body: unknown): string[] => {
  const ids = (body as { constituentBodyIds_?: unknown } | null | undefined)?.constituentBodyIds_;
  return Array.isArray(ids) ? ids.map(String) : [];
};
/** The names of the open document's tabs, by their ids. */
export const tabNamesOf = (model: unknown): Map<string, string> =>
  new Map((call(model, 'getElements') as unknown[]).map((tab) => [String(get(tab, 'elementId')), String(get(tab, 'name'))]));
/** The Feature Studio a custom feature or table comes from, by its namespace. One of another document has no name here. */
export const studioOf = (namespace: string, names: Map<string, string>): { elementId: string; name: string | null } => {
  const elementId = /(?:^|::)e([0-9a-f]{24})::m/.exec(namespace)?.[1] ?? '';
  return { elementId, name: names.get(elementId) ?? null };
};

/** One thing found in Onshape's page, with the shape it must have, and the places the self-test looks for it in. */
export interface Piece {
  places: Place[];
  find: () => unknown;
}
/** Pieces that are each looked for in the same places. */
export const piecesIn = (places: Place[], finds: Record<string, () => unknown>): Record<string, Piece> =>
  Object.fromEntries(Object.entries(finds).map(([name, find]) => [name, { places, find }]));
/**
 * How the page runtime sends a call to a toolkit function, so it keeps no list of the toolkit's names.
 * A function without flags is called as it was asked for.
 */
// A function takes one way of being sent, so a flag the runtime would pass over does not compile.
type NoFlags = { own?: never; owner?: never; bound?: never; inTurn?: never };
export type CallFlags =
  | NoFlags
  /** Only cadflow's own page runtime calls it; to a package it does not exist. */
  | (Omit<NoFlags, 'own'> & { own: true })
  /**
   * The caller's id goes with the call as `owner`, and the `effect` it shows ends when the caller
   * stops or the tab leaves its place.
   */
  | (Omit<NoFlags, 'owner'> & { owner: 'effect' })
  /**
   * It acts on what was open when it was asked for, though it may run later: the `workspace`, the
   * workspace and the `tab`, the workspace it moves `from`, or the tab and dialog `pin`ned then.
   * `inTurn`: it waits for the changes before it in the tab, and the next one waits for it.
   */
  | (Omit<NoFlags, 'bound' | 'inTurn'> & { bound: 'workspace' | 'tab' | 'from' | 'pin'; inTurn?: true });
/** How the page runtime sends a call: its flags, `document` for one it holds until Onshape opens the document, and `anyTab`. */
export type SentFlags = CallFlags & { document?: true; anyTab?: true };
/**
 * A function a package calls by name. `needs` are the pieces it cannot work without, worked out
 * from its arguments when they decide it. Without `places` it works anywhere, or says itself where not.
 */
export type ToolkitFunction = CallFlags & {
  places?: Place[];
  /** It needs the document open with its tab on screen, though its `places` and `needs` do not say so. */
  document?: true;
  /** It reads the document itself, so it answers whichever tab is open by then. Any other call that waits is for the tab, or the workspace it is `bound` to, shown when it was asked. */
  anyTab?: true;
  needs: string[] | ((args: Any) => string[]);
  run: (args: Any) => unknown;
};

export type PageWorld = ReturnType<typeof pageWorld>;

/** The toolkit's shared state in one tab's page: what kits add to, and what answers for them all. */
export function pageWorld(root: unknown = globalThis) {
  const any = root as Any;
  const pieces: Record<string, Piece> = Object.create(null);
  const functions: Record<string, ToolkitFunction> = Object.create(null);
  // Pieces the self-test could not find stay off until the page loads again.
  const off = new Map<string, string>();

  function use<T = unknown>(piece: string): T {
    try {
      if (off.has(piece)) throw new Missing(off.get(piece));
      return pieces[piece]!.find() as T;
    } catch (error) {
      if (error instanceof Missing) error.piece ??= piece;
      throw error;
    }
  }
  /** Whether `piece` can be used now. */
  function found(piece: string): boolean {
    try {
      use(piece);
      return true;
    } catch {
      return false;
    }
  }

  /** Answers whether the tab on screen, and the workspace it is of, are still the ones it was called in. */
  const staying = () => {
    const now = () => `${String(get(use('documentModel'), 'workspaceId'))} ${String(get(use('activeElement'), 'elementId'))}`;
    const from = now();
    return () => {
      try {
        return now() === from;
      } catch {
        // While Onshape closes a workspace, no tab is on screen.
        return false;
      }
    };
  };

  const btTs = () => any.btTs as Any | undefined;
  // Webpack's own require, the way in to Onshape's modules, whose source can be read before one is required.
  type Require = ((id: string) => Record<string, unknown>) & { m: Record<string, unknown> };
  let webpackRequire: Require | undefined;
  function findRequire(): Require {
    if (webpackRequire) return webpackRequire;
    const chunks = any.webpackChunkNewton as { push?: unknown } | undefined;
    if (!has(chunks, 'push')) throw new Missing("Onshape's code was not found.");
    let require: Require | undefined;
    call(chunks, 'push', [[Symbol('cadflow')], {}, (r: Require) => (require = r)]);
    if (!require || typeof require.m !== 'object') throw shapeless();
    return (webpackRequire = require);
  }
  /** The ids of the modules whose source holds `needle`, read before any is required. */
  const modulesWith = (needle: string) => {
    const require = findRequire();
    return Object.keys(require.m).filter((key) => Function.prototype.toString.call(require.m[key]).includes(needle));
  };
  // Onshape's message classes by name, such as ui.GBTUiAddFeatureCall, all in one module of its code.
  let classes: Map<string, new () => Any> | undefined;
  function messageClasses(): Map<string, new () => Any> {
    if (classes) return classes;
    const ids = modulesWith('getMessageName(){return"ui.GBTUiAddFeatureCall"}');
    if (ids.length !== 1) throw new Missing('Not found.');
    const map = new Map<string, new () => Any>();
    for (const value of Object.values(findRequire()(ids[0]!))) {
      const proto = (value as { prototype?: { getMessageName?: unknown } } | null)?.prototype;
      if (typeof value !== 'function' || typeof proto?.getMessageName !== 'function') continue;
      try {
        map.set((proto.getMessageName as () => string).call(Object.create(proto as object)), value as new () => Any);
      } catch {
        // Not a message class.
      }
    }
    return (classes = map);
  }
  const messageClass = (name: string) => {
    const found = messageClasses().get(name);
    if (!found) throw new Missing(`Onshape's message ${name} was not found.`);
    return found;
  };

  const add = (kit: { pieces?: Record<string, Piece>; functions?: Record<string, ToolkitFunction> }) => {
    for (const [name, piece] of Object.entries(kit.pieces ?? {})) {
      if (name in pieces) throw new Error(`Two pieces of the toolkit are named ${name}.`);
      pieces[name] = piece;
    }
    for (const [name, fn] of Object.entries(kit.functions ?? {})) {
      if (name in functions) throw new Error(`Two functions of the toolkit are named ${name}.`);
      functions[name] = fn;
    }
  };
  // What each kit shows in the 3D view for a caller ends through one call, `view.endEffects`: for
  // the caller named as `owner`, or for every caller. A kit that queues its calls answers a promise.
  const ends: ((owner: string) => unknown)[] = [];
  /** Ends `end(owner)`'s effects with every other kit's when a caller stops or the tab changes. */
  const endsEffects = (end: (owner: string) => unknown) => void ends.push(end);
  add({
    functions: {
      'view.endEffects': {
        own: true,
        needs: [],
        run: (args) => {
          const owner = typeof args.owner === 'string' ? args.owner : '';
          // Each kit's end runs, though an earlier one throws; the first that throws is the answer, then the first that rejects.
          const errors: unknown[] = [];
          const pending: Promise<unknown>[] = [];
          for (const end of ends) {
            try {
              const done = end(owner);
              if (done instanceof Promise) pending.push(done);
            } catch (error) {
              errors.push(error);
            }
          }
          const answer = () => {
            if (errors.length > 0) throw errors[0];
            return {};
          };
          if (pending.length === 0) return answer();
          return Promise.allSettled(pending).then((ended) => {
            for (const end of ended) if (end.status === 'rejected') errors.push(end.reason);
            return answer();
          });
        },
      },
    },
  });
  add({
    pieces: {
      documentModel: {
        places: inDocument,
        find: () => {
          const found = (((btTs()?.ui as Any | undefined)?.model as Any | undefined)?.document as Any | undefined)?.Model;
          const document = has(found, 'getOpenDocumentModel') ? call(found, 'getOpenDocumentModel') : undefined;
          if (document == null) throw new Missing('Not found.');
          if (!has(document, 'get', 'getActiveElement')) throw shapeless();
          return document;
        },
      },
      activeElement: {
        places: inDocument,
        find: () => {
          const element = call(use('documentModel'), 'getActiveElement');
          if (element == null) throw new Missing('Not found.');
          if (!has(element, 'get') || typeof get(element, 'elementId') !== 'string' || typeof get(element, 'elementType') !== 'number') throw shapeless();
          return element;
        },
      },
      // What each kind of feature is, as the feature list's specs describe it: what a Part Studio
      // offers to add, and what a dialog or a change is built from. Each kit checks the part it uses
      // as a piece of its own, so a part gone turns off only what uses it. Always the instance,
      // never getSingleton(), which makes a second, empty manager.
      featureSpecs: {
        places: ['partStudio', 'assembly'],
        find: () => {
          const found = (((btTs()?.elements as Any | undefined)?.featureSpecs as Any | undefined)?.FeatureSpecManager as Any | undefined)?.instance;
          if (typeof found !== 'object' || found === null) throw new Missing('Not found.');
          return found;
        },
      },
      // The configurations of the document's tabs, as Onshape's AngularJS service keeps them: the
      // instance btTs holds, which changing a configuration goes through too.
      configurations: {
        places: ['partStudio', 'assembly'],
        find: () => {
          const service = (btTs()?.injector as Any | undefined)?.ConfigurationsService;
          if (service == null) throw new Missing('Not found.');
          if (!has(service, 'getElementConfiguration', 'getElementConfigurationPlainObject')) throw shapeless();
          return service;
        },
      },
    },
  });

  // The place on screen is read one way, through the document model. Without it the place cannot be
  // told, which reads as none.
  function place(): Place {
    try {
      const kind = tabKind(use('activeElement'));
      return kind === 'other' ? 'onshape' : kind;
    } catch {
      return found('documentModel') ? 'onshape' : 'none';
    }
  }

  const answer = (name: string, error: unknown): ToolkitAnswer => {
    if (error instanceof Failure) return { error: { code: error.code, message: error.message } };
    if (error instanceof RangeError) return { error: { code: 'invalid-args', message: error.message } };
    if (error instanceof Missing) {
      const what = error.piece ? `cadflow could not find the ${error.piece}. ` : '';
      return { error: { code: 'not-available', message: `${name} is off: ${what}${error.message} Onshape itself is fine.` } };
    }
    return { error: { code: 'failed', message: `Onshape refused ${name}: ${error instanceof Error ? error.message : String(error)}` } };
  };
  // Who hears of a piece a kit turned off after the self-test, so the person is told as the self-test tells them.
  const losing = new Set<(check: ToolkitCheck) => void>();
  /** Turns `piece` off until the page loads again, after a kit found it failing as Onshape changed, and says so once. */
  const lose = (piece: string, message: string) => {
    if (off.has(piece)) return;
    off.set(piece, message);
    for (const fn of losing) fn({ piece, ok: false, message });
  };
  /** Refuses `name` with not-available when one of `needs` is off. */
  const need = (name: string, needs: string[]) => {
    const missing = needs.find((piece) => off.has(piece));
    if (missing) throw fail('not-available', `${name} is off: Onshape's page has changed and cadflow could not find the ${missing}. Onshape itself is fine.`);
  };

  /** Whether Onshape has the tab of the document on screen. What the self-test turned off does not count. */
  function shown(): unknown {
    try {
      return pieces.activeElement!.find();
    } catch {
      return undefined;
    }
  }
  // Whether Onshape has connected the tab on screen to its server. It shows a tab before that and
  // reads its display cache on disk in between, which can take many seconds on a busy computer.
  function connected(): boolean {
    const found = (((btTs()?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller;
    const controller = has(found, 'getOpenDocumentController') ? (call(found, 'getOpenDocumentController') as Any | null) : null;
    // Where the page has changed, the pieces that use the connection fail the self-test, and readiness goes on.
    return controller == null || !('elementConnection' in controller) || controller.elementConnection != null;
  }
  /** Whether a document is open with its tab on screen and connected, and what the tab shows has loaded, so the self-test can run. */
  function ready(): boolean {
    try {
      const element = shown() as { featuresInitialized?: unknown } | undefined;
      if (element === undefined || !connected()) return false;
      // A Part Studio's feature list, and with it its part list, reads empty until Onshape has loaded
      // it and set its own flag. An empty Part Studio still lists its default features, so it is set
      // there too. Without the flag the featureList piece fails the self-test, and readiness goes on.
      return place() !== 'partStudio' || element.featuresInitialized !== false;
    } catch {
      return false;
    }
  }
  // A function of the open document or the tab on screen.
  const ofDocument = (fn: ToolkitFunction) =>
    fn.document === true || fn.places !== undefined || (Array.isArray(fn.needs) && (fn.needs.includes('documentModel') || fn.needs.includes('activeElement')));
  // What the page runtime holds until Onshape has opened the document: those, and any function that
  // needs a piece of Onshape's page. Every piece is looked for in a document, so until then a piece
  // not found yet would read as off.
  const held = (fn: ToolkitFunction) => ofDocument(fn) || typeof fn.needs === 'function' || fn.needs.length > 0;

  return {
    root: any,
    /** The pieces turned off until the page loads again, with why: by the self-test, or by a kit that found one failing. */
    off,
    lose,
    /** Calls `fn` with each piece a kit turns off after the self-test. */
    lost(fn: (check: ToolkitCheck) => void): void {
      losing.add(fn);
    },
    add,
    endsEffects,
    use,
    staying,
    found,
    btTs,
    findRequire,
    modulesWith,
    messageClasses,
    messageClass,
    place,
    /** How the page runtime sends each function that has flags, by name. */
    calls(): Record<string, SentFlags> {
      const flagged: Record<string, SentFlags> = {};
      // Only an entry's own flags count, whatever the page has added to every object.
      for (const [name, fn] of Object.entries(functions)) {
        const flags: Record<string, unknown> = Object.fromEntries(
          (['own', 'owner', 'bound', 'inTurn', 'anyTab'] as const).filter((key) => Object.hasOwn(fn, key)).map((key) => [key, fn[key]]),
        );
        if (held(fn)) flags.document = true;
        if (Object.keys(flags).length > 0) flagged[name] = flags as SentFlags;
      }
      return flagged;
    },
    ready,
    /** The id of the tab of the document on screen, or null before one is open. */
    element(): string | null {
      try {
        const id = get(use('activeElement'), 'elementId');
        return typeof id === 'string' ? id : null;
      } catch {
        return null;
      }
    },
    /** The id of the workspace open in the tab, or null before a document is open. */
    workspace(): string | null {
      try {
        const id = get(use('documentModel'), 'workspaceId');
        return typeof id === 'string' ? id : null;
      } catch {
        return null;
      }
    },
    /**
     * Looks for every piece the place on screen uses. With `commit`, a piece not found stays off
     * until the page loads again; without it, the test only looks, as while Onshape still loads.
     */
    selfTest(commit = true): ToolkitCheck[] {
      const here = place();
      return Object.entries(pieces)
        .filter(([, piece]) => piece.places.includes(here))
        .map(([name]) => {
          try {
            use(name);
            return { piece: name, ok: true };
          } catch (error) {
            const message = error instanceof Missing ? error.message : 'Looking for it failed.';
            if (commit) off.set(name, message);
            return { piece: name, ok: false, message };
          }
        });
    },
    need,
    /** Runs a toolkit function by name. Never throws. */
    call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer> {
      const fn = Object.hasOwn(functions, name) ? functions[name]! : null;
      if (!fn) return { error: { code: 'unknown-function', message: `The toolkit has no function named ${name}.` } };
      const given = (typeof args === 'object' && args !== null ? args : {}) as Any;
      try {
        need(name, typeof fn.needs === 'function' ? fn.needs(given) : fn.needs);
        // The page runtime holds such a call until the document is open; one that comes anyway with no
        // tab on screen finds no place to read, which is no reason to call it the wrong place. One sent
        // in turn after a step may meet a tab still loading, which each function tells for itself.
        if (ofDocument(fn) && shown() === undefined)
          throw fail('not-available', `${name} needs the document open with its tab on screen, and Onshape has none on screen. Onshape itself is fine.`);
        const here = fn.places ? place() : null;
        if (fn.places && !fn.places.includes(here!)) {
          // The place is read through these two: with one off, it is not known, so say which.
          need(name, ['documentModel', 'activeElement']);
          return {
            error: {
              code: 'wrong-place',
              message: `${name} works only in ${fn.places.map((p) => placeNames[p]).join(' or ')}, and the tab on screen is ${placeNames[here!]}.`,
            },
          };
        }
        const value = fn.run(given);
        return value instanceof Promise
          ? value.then(
              (settled: unknown) => ({ value: settled }),
              (error: unknown) => answer(name, error),
            )
          : { value };
      } catch (error) {
        return answer(name, error);
      }
    },
  };
}
