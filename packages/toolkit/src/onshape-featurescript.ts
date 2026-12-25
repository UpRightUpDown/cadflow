// FeatureScript in the document: Feature Studios, what Onshape's compiler says of them, a Part Studio's
// own code, and the custom tables that read a model. The toolkit's code for them, so it names Onshape's
// internals. apps/docs/src/content/docs/contribute/internals/onshape/featurescript.mdoc says what it relies on.
//
// It runs in the page's own world, as onshape-base.ts says.

import {
  call,
  fail,
  Failure,
  has,
  inDocument,
  Missing,
  oneNamed,
  piecesIn,
  sendToOnshape,
  shapeless,
  studioOf,
  tabKind,
  tabNamesOf,
  type Any,
  type PageWorld,
  type ToolkitFunction,
} from './onshape-base.ts';
import type { DocumentReach } from './onshape-document.ts';

// What Onshape says of a script: its own notices, by its number for each level.
type Location = {
  document?: string;
  topLevel?: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
};
type Notice = { notice: { level?: number; message?: string; stackTrace?: Location[] } };
type Notices = { getNotices(): Notice[]; getMicroversion?(): string | null } & Any;
const levels: Record<number, string> = { 0: 'error', 1: 'error', 2: 'warning' };

/** Reads the notices Onshape's FeatureScript notices panel lists. */
export function noticesIn({ use }: PageWorld) {
  return {
    problemsOf(set: Notices) {
      const names = tabNamesOf(use('documentModel'));
      return set.getNotices().map(({ notice }) => ({
        level: levels[notice.level ?? 3] ?? 'info',
        message: String(notice.message ?? ''),
        // Innermost first, as Onshape gives them. Line 0 is code Onshape makes for the model, with no text to look at.
        at: (notice.stackTrace ?? [])
          .filter((place) => (place.line ?? 0) > 0)
          .map((place) => {
            const from = String(place.document ?? '');
            return {
              file: names.get(from) ?? from,
              elementId: names.has(from) ? from : null,
              within: String(place.topLevel ?? ''),
              line: place.line!,
              column: place.column ?? 1,
              endLine: place.endLine ?? place.line!,
              endColumn: place.endColumn ?? place.column ?? 1,
            };
          }),
      }));
    },
    /** What the Part Studio on screen said as it was last built, or undefined while that is still on its way. */
    builtNotices(elementId: string): Notices | undefined {
      const sets = (use('notices') as Any).partStudioNoticeSetsByElementId as Record<string, { partStudioNoticeSet?: Notices } | undefined>;
      const now = sets[elementId]?.partStudioNoticeSet;
      if (now === undefined) return undefined;
      if (!has(now, 'getNotices', 'getMicroversion')) throw shapeless();
      // The notices name the version of the Part Studio they are of.
      const version = ((use('activeElement') as { get(key: string): unknown }).get('microversionId') as { theId?: unknown } | undefined)?.theId;
      return now.getMicroversion!() === version ? now : undefined;
    },
  };
}

export function featureScriptKit(world: PageWorld, { documentController, elementConnection, until, bounded, ask }: DocumentReach): void {
  type Model = { get(key: string): unknown; getActiveElement(): unknown; getElements(): { get(key: string): unknown }[] };
  const { use, btTs, messageClass } = world;
  // How long Onshape may take to show a tab, load a studio's text or push what it was asked for.
  const showsWithin = 10_000;
  // How long Onshape may take to compile a studio, or to work out a table over a large model.
  const worksWithin = 30_000;

  // A service that Onshape's modules share one object of, found by a word only its module's source holds.
  // Onshape makes the object anew with each workspace it opens, so only the way to it is kept.
  const shared = new Map<string, unknown>();
  function sharedBy(needle: string, ...methods: string[]): Any {
    if (!shared.has(needle)) {
      const found = world.modulesWith(needle);
      if (found.length !== 1) throw new Missing('Not found.');
      const holder = Object.values(world.findRequire()(found[0]!)).find((value) => has(value, 'getSingleton'));
      if (!holder) throw shapeless();
      shared.set(needle, holder);
    }
    const service = call(shared.get(needle), 'getSingleton');
    if (!has(service, ...methods)) throw shapeless();
    return service as Any;
  }
  const injected = (name: string, ...methods: string[]): Any => {
    const found = (btTs()?.injector as Any | undefined)?.[name];
    if (found == null) throw new Missing('Not found.');
    if (!has(found, ...methods)) throw shapeless();
    return found as Any;
  };
  const make = (name: string, fields: Any = {}): Any => Object.assign(new (messageClass(name))(), fields);

  const editMessages = [
    'ui.featurescript.GBTUiFeatureScriptEdit',
    'ui.featurescript.GBTUiFeatureScriptData',
    'diff.GBTTextEditChangeList',
    'diff.GBTTextEditChange',
  ];
  const tableMessages = ['ui.computedtable.GBTUiFSTableSubscriptionCall', 'ui.computedtable.GBTUiFSTableData', 'table.GBTFSTableIdAndParameters'];
  const sourceTree = 'updatePartStudioFeatureScriptSourceTree';
  const pieces = {
    ...piecesIn(inDocument, {
      // Onshape's own navigation, which its tab bar opens a tab with.
      tabNavigation: () => injected('StateService', 'goToElement'),
      // What says which dialog is open: a feature's, a sketch's or an operation's.
      openDialog: () => {
        const controller = documentController();
        if (!has(controller, 'getActiveFeatureController', 'getActiveOperationDialogController')) throw shapeless();
        return controller;
      },
      // Onshape's own new tab and rename, as its tab bar makes and renames one.
      newStudio: () => {
        const controller = documentController();
        if (!has(controller, 'insertNewBuiltinTab')) throw shapeless();
        return controller;
      },
      tabNames: () => {
        const manager = call(injected('ElementTreeService', 'getTreeManager'), 'getTreeManager');
        if (!has(manager, 'renameElement')) throw shapeless();
        return manager;
      },
    }),
    ...piecesIn(['featureStudio'], {
      // The text editor of the Feature Studio on screen, whose text the server keeps up to date.
      studioEditor: () => {
        for (const name of editMessages) messageClass(name);
        const controller = documentController();
        const editor = has(controller, 'getActiveElementController') ? call(controller, 'getActiveElementController') : null;
        if (!has(editor, 'getEditSession')) throw shapeless();
        return editor;
      },
      // Which studios hold edits that are not committed, as the toolbar's Commit button knows it.
      studioCommits: () => {
        messageClass('ui.GBTUiCommitFeatureStudios');
        return sharedBy('confirmedUncommittedFeatureStudioIds={}', 'isElementAnUncommittedFeatureStudio');
      },
    }),
    ...piecesIn(['featureStudio', 'partStudio'], {
      // What Onshape's FeatureScript notices panel lists.
      notices: () => {
        const service = sharedBy('noticeSetsForUnloadedFeatureStudios={}', 'getFeatureStudioNoticeSet');
        if (typeof service.partStudioNoticeSetsByElementId !== 'object' || service.partStudioNoticeSetsByElementId === null) throw shapeless();
        return service;
      },
    }),
    ...piecesIn(['partStudio'], {
      // A Part Studio's own code, as its Show code pane gets it: pushed once the server hears the pane is open.
      sourceCode: () => {
        messageClass('ui.GBTUiBelScriptConsoleOpened');
        const { vent } = documentController();
        const rules = ((btTs()?.ui as Any | undefined)?.model as Any | undefined)?.document as Any | undefined;
        if (!has(vent, 'on', 'off') || !has(rules?.Model, 'canExportOpenDocumentModel', 'canCopyOpenDocumentModel', 'getIsPublication')) throw shapeless();
        return { vent, rules: rules!.Model };
      },
      // The custom tables the Part Studio offers and their results, as the Custom tables pane gets them.
      customTables: () => {
        for (const name of tableMessages) messageClass(name);
        const specs = use('featureSpecs') as Any;
        if (typeof specs.elementIdToTableSpecSet !== 'object' || specs.elementIdToTableSpecSet === null) throw shapeless();
        if (!has(specs, 'getAreFeatureSpecsLoadedForCurrentElement')) throw shapeless();
        return specs;
      },
      // The one table each Part Studio's pane has asked for, which the page keeps to ask again after it reconnects.
      tablePane: () => {
        const service = sharedBy('createSubscriptionToFeatureScriptTables(');
        if (!((service.subscriptions as Any | undefined)?.items instanceof Map)) throw shapeless();
        return service;
      },
    }),
  };

  const model = () => use('documentModel') as Model;
  const active = () => use('activeElement') as { get(key: string): unknown };
  const tabId = () => String(active().get('elementId'));
  /** Answers whether the tab on screen, and the workspace it is of, are still the ones it was called in. */
  const staying = () => {
    const now = () => `${String(model().get('workspaceId'))} ${tabId()}`;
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

  // The workspace a call was asked for in must still be the one open, as the page runtime gives it.
  const sameWorkspace = (asked: unknown, nothing: string) => {
    if (typeof asked !== 'string') throw fail('wrong-place', `No workspace was open when it was asked for, so ${nothing}.`);
    if (model().get('workspaceId') !== asked) throw fail('wrong-place', `Another workspace opened in this tab, so ${nothing}.`);
  };
  // An error of a change that was partly made says so first.
  const having = (done: string) => (error: unknown) => {
    throw fail(error instanceof Failure ? error.code : 'failed', `${done} ${error instanceof Error ? error.message : String(error)}`.trim());
  };
  const canEdit = (what: string) => {
    if (model().get('canEdit') !== true) throw fail('cannot-edit', `You can only view this document, so cadflow cannot ${what}.`);
  };

  // The calls the page waits on Onshape to answer, by message, or null while Onshape is opening the tab.
  const unanswered = (): string[] | null => {
    const connection = documentController().elementConnection as { connection?: { waitingPromises?: unknown } | null } | null | undefined;
    if (connection == null || connection.connection == null) return null;
    const { waitingPromises } = connection.connection;
    if (typeof waitingPromises !== 'object' || waitingPromises === null) throw shapeless();
    return Object.keys(waitingPromises);
  };
  // Onshape sends no text for a Feature Studio opened before it has answered for the tab before it,
  // so a tab is left, and counts as shown, only once no call waits.
  async function showTab(args: Any): Promise<unknown> {
    if (typeof args.tab !== 'string' || !args.tab) throw new RangeError("Give showTab a tab's name or id, as document.tabs answers them.");
    sameWorkspace(args.workspaceId, 'no tab was shown');
    const tabs = model()
      .getElements()
      .map((tab) => ({ id: String(tab.get('elementId')), name: String(tab.get('name')), type: tabKind(tab) }));
    const id = oneNamed(args.tab, tabs, ['tab', 'tabs'], 'This document');
    const { name, type } = tabs.find((tab) => tab.id === id)!;
    if (![args.elementId, id].includes(tabId())) throw fail('wrong-place', `Another tab was opened before Onshape could show ${name}, so it was not shown.`);
    const shows = () => {
      try {
        return tabId() === id && model().get('workspaceId') === args.workspaceId;
      } catch {
        return false;
      }
    };
    const notWhileEditing = () => {
      const dialogs = use('openDialog');
      if (
        call(dialogs, 'getActiveFeatureController') ||
        call(dialogs, 'getActiveOperationDialogController') ||
        active().get('idEditingFeature') ||
        active().get('isOperationInProgress')
      )
        throw fail('busy', 'A feature, sketch or mate is open for editing in Onshape. Close it, then try again.');
    };
    let opening = unanswered() === null;
    if (!shows()) {
      notWhileEditing();
      const here = staying();
      if (!(await until(() => !here() || unanswered()?.length === 0, worksWithin)))
        throw fail('busy', 'Onshape is still working on the tab on screen, so it was not left. Try again in a moment.');
      if (!here() && !shows()) throw fail('wrong-place', `Another tab was opened before Onshape could show ${name}, so it was not shown.`);
      // The person may have gone there meanwhile.
      if (!shows()) {
        notWhileEditing();
        // What it answers is not waited on: the tab it shows is checked below.
        Promise.resolve(call(use('tabNavigation'), 'goToElement', id)).catch(() => {});
        if (!(await until(shows, showsWithin))) throw fail('failed', `Onshape did not show ${name} in time.`);
      }
      opening = true;
    }
    const late = `Onshape shows ${name} but has not finished loading it. Try again in a moment.`;
    if (opening) {
      if (!(await until(() => !shows() || unanswered() !== null, worksWithin))) throw fail('busy', late);
      // Onshape asks for the tab's contents a moment after it shows the tab.
      await until(() => !shows() || unanswered()?.length !== 0, 300);
    }
    if (!(await until(() => !shows() || unanswered()?.length === 0, worksWithin))) throw fail('busy', late);
    if (!shows()) throw fail('wrong-place', `Another tab was opened while Onshape showed ${name}.`);
    return { elementId: id, name, type };
  }

  async function addFeatureStudio(args: Any): Promise<unknown> {
    const { name } = args;
    if (name !== undefined && (typeof name !== 'string' || !name.trim()))
      throw new RangeError('Give addFeatureStudio a name for the new tab, or none for one Onshape numbers.');
    sameWorkspace(args.workspaceId, 'nothing was made');
    canEdit('add a tab to it');
    // Element type 3 is a Feature Studio; the last argument keeps the tab on screen.
    const elementId = await bounded(
      () => call(use('newStudio'), 'insertNewBuiltinTab', 3, undefined, undefined, true),
      'A Feature Studio may still be added: look at the tabs.',
    );
    if (typeof elementId !== 'string') throw fail('rejected', 'Onshape made no Feature Studio.');
    const shown = () =>
      model()
        .getElements()
        .find((tab) => tab.get('elementId') === elementId);
    if (!(await until(() => shown() !== undefined, showsWithin))) throw fail('failed', 'Onshape made a Feature Studio but did not show its tab in time.');
    if (typeof name === 'string') {
      const made = `The Feature Studio ${String(shown()!.get('name'))} (${elementId}) was made, without the name.`;
      await bounded(() => call(use('tabNames'), 'renameElement', elementId, name.trim()), '').catch(having(made));
      if (!(await until(() => shown()?.get('name') === name.trim(), showsWithin))) throw fail('failed', made);
    }
    return { elementId, name: String(shown()!.get('name')) };
  }

  const { problemsOf, builtNotices } = noticesIn(world);

  // The Feature Studio on screen, once its text has loaded and what the person typed has been sent.
  type Session = {
    isLoaded: boolean;
    aceDocument: { getValue(): string } | null;
    changeCache: { lastMicroversionId: ({ theId: string } & Any) | null; areAllEditsSyncronized(): boolean };
  };
  async function studio(): Promise<{ elementId: string; session: Session; here: () => boolean }> {
    const elementId = tabId();
    const here = staying();
    const session = () => call(use('studioEditor'), 'getEditSession') as Session | null;
    const loaded = () => {
      const now = session();
      if (now == null) return false;
      if (!has(now.changeCache, 'areAllEditsSyncronized')) throw shapeless();
      return now.isLoaded && now.aceDocument != null && now.changeCache.lastMicroversionId != null && now.changeCache.areAllEditsSyncronized();
    };
    if (!(await until(() => !here() || loaded(), showsWithin))) throw fail('failed', "Onshape did not load the Feature Studio's text in time.");
    if (!here()) throw fail('wrong-place', "The tab on screen changed before Onshape loaded the Feature Studio's text.");
    return { elementId, session: session()!, here };
  }
  const versionOf = (session: Session) => session.changeCache.lastMicroversionId!.theId;
  // The studio's version and what the compiler says of it, once it has read the text as it is now:
  // the person or someone else may edit it meanwhile, and the compiler passes over versions between.
  async function compiled({ elementId, session, here }: Awaited<ReturnType<typeof studio>>) {
    const set = () => call(use('notices'), 'getFeatureStudioNoticeSet', elementId) as Notices | undefined;
    const read = () => {
      const now = set();
      if (now == null || !has(now, 'getNotices', 'getMicroversion')) return false;
      return session.changeCache.areAllEditsSyncronized() && now.getMicroversion!() === versionOf(session);
    };
    if (!(await until(() => !here() || read(), worksWithin))) throw fail('failed', 'Onshape did not check the Feature Studio in time.');
    if (!here()) throw fail('wrong-place', 'The tab on screen changed while Onshape checked the Feature Studio.');
    return { version: versionOf(session), problems: problemsOf(set()!) };
  }
  const committed = (elementId: string) => !call(use('studioCommits'), 'isElementAnUncommittedFeatureStudio', elementId);

  async function readStudio(): Promise<unknown> {
    const open = await studio();
    const { elementId, session } = open;
    const { version, problems } = await compiled(open);
    return { elementId, text: session.aceDocument!.getValue(), version, committed: committed(elementId), problems };
  }

  // The one span two texts differ in, never between the two halves of a character such as an emoji.
  function span(old: string, now: string): { start: number; end: number; newText: string } {
    const most = Math.min(old.length, now.length);
    let start = 0;
    while (start < most && old[start] === now[start]) start++;
    let tail = 0;
    while (tail < most - start && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
    if (start > 0 && /[\uD800-\uDBFF]/.test(old[start - 1]!)) start--;
    if (tail > 0 && /[\uDC00-\uDFFF]/.test(old[old.length - tail]!)) tail--;
    return { start, end: old.length - tail, newText: now.slice(start, now.length - tail) };
  }

  // The message of kind `data` that `fits`, pushed after `start` asks for it, or undefined once `over`.
  async function heard(
    connection: unknown,
    data: string,
    fits: (message: Any) => boolean,
    start: () => Promise<unknown>,
    late: string,
    over: () => boolean = () => false,
  ): Promise<Any | undefined> {
    let found: Any | undefined;
    const observable = call(connection, 'getObservableForMessageType', messageClass(data));
    const listening = call(observable, 'subscribe', (message: Any) => {
      // Runs inside Onshape's message handling: never throws.
      try {
        if (found === undefined && fits(message)) found = message;
      } catch {
        // Not the message asked for.
      }
    });
    try {
      await start();
      if (!(await until(() => found !== undefined || over(), worksWithin))) throw fail('failed', late);
      return found;
    } finally {
      if (has(listening, 'unsubscribe')) call(listening, 'unsubscribe');
    }
  }
  let nextMessage = 1;
  const messageId = () => `cadflow-${Date.now()}-${nextMessage++}`;

  /** Refuses a write that cannot go to the studio it was asked for on, and answers that studio's name. */
  function aimWrite(args: Any): { name: string } {
    if (typeof args.text !== 'string') throw new RangeError("Give featureStudio.write the studio's whole text.");
    if (args.version !== undefined && typeof args.version !== 'string') throw new RangeError('version is the one featureStudio.read answered with the text.');
    if (args.tab !== undefined && typeof args.tab !== 'string') throw new RangeError("tab is the Feature Studio's tab, by its name or id.");
    sameWorkspace(args.workspaceId, 'nothing was written');
    if (tabId() !== args.elementId) throw fail('wrong-place', 'The tab on screen changed before the text was written, so nothing was written.');
    const studios = model()
      .getElements()
      .filter((tab) => tabKind(tab) === 'featureStudio')
      .map((tab) => ({ id: String(tab.get('elementId')), name: String(tab.get('name')) }));
    if (typeof args.tab === 'string') {
      if (oneNamed(args.tab, studios, ['Feature Studio', 'Feature Studios'], 'This document') !== args.elementId)
        throw fail('wrong-place', `${args.tab} is not the tab on screen, so nothing was written. Show it with document.showTab, then write.`);
    }
    canEdit('write in its Feature Studios');
    return { name: studios.find(({ id }) => id === args.elementId)?.name ?? 'on screen' };
  }
  async function writeStudio(args: Any): Promise<unknown> {
    aimWrite(args);
    // Onshape's editor keeps lines apart with \n alone.
    const text = (args.text as string).replace(/\r\n?/g, '\n');
    const open = await studio();
    const { elementId, session } = open;
    aimWrite(args);
    if (args.version !== undefined && args.version !== versionOf(session))
      throw fail('stale', 'The Feature Studio changed since you read it, so nothing was written. Read it again.');
    // What stops a write as the tab changes is Onshape's to word, and does not say how far the write got.
    const unlessLeft = (may: string) => (error: unknown) => {
      throw open.here() ? error : fail('wrong-place', `The tab on screen changed before Onshape had answered. ${may}: read the Feature Studio.`);
    };
    const connection = elementConnection();
    const old = session.aceDocument!.getValue();
    const before = versionOf(session);
    let version = before;
    if (old !== text) {
      const id = messageId();
      const edit = make('ui.featurescript.GBTUiFeatureScriptEdit', {
        elementId,
        messageId: id,
        baseMicroversion: session.changeCache.lastMicroversionId,
        edit: make('diff.GBTTextEditChangeList', { changes: [make('diff.GBTTextEditChange', span(old, text))] }),
        editDescription: 'Edit : text',
      });
      const late = 'Onshape did not show the text in time. It may still be written: read the Feature Studio.';
      // Onshape answers an edit it drops as it answers one it makes, so only the text it sends back counts.
      const sent = await heard(
        connection,
        'ui.featurescript.GBTUiFeatureScriptData',
        (message) => message.elementId === elementId && message.messageId === id,
        () => ask(connection, edit, late),
        late,
        () => !open.here(),
      )
        .then((data) => data ?? Promise.reject(fail('failed', late)))
        .catch(unlessLeft('The text may be written'));
      const to = (sent.incrementInterval as { to?: { theId?: unknown } } | undefined)?.to?.theId;
      if (typeof to !== 'string') throw shapeless();
      version = to;
      if (!(await until(() => versionOf(session) !== before, showsWithin))) throw fail('failed', late);
    }
    const { version: read, problems } = await compiled(open).catch(having(old === text ? '' : 'The text is in the Feature Studio but not committed.'));
    if (read !== version)
      throw fail(
        'stale',
        `${old === text ? 'Someone else edited the Feature Studio, so nothing was written or committed' : 'The text was written, then someone else edited the Feature Studio, so it was not committed'}. Read it, and write what it should be.`,
      );
    if (!committed(elementId) || old !== text) {
      // The Part Studios that use the studio keep what was committed last, so one that fails stays out of them.
      if (problems.some((problem) => problem.level === 'error')) return { elementId, version, committed: false, problems };
      await ask(
        connection,
        make('ui.GBTUiCommitFeatureStudios', { commitAllStudios: false, featureStudioIds: [elementId] }),
        'It may still be committed: read the Feature Studio.',
        worksWithin,
      )
        .catch(having('The text is in the Feature Studio, but the commit has not gone through.'))
        .catch(unlessLeft('The text is in the Feature Studio. It may be committed'));
      if (!(await until(() => committed(elementId), showsWithin)))
        throw fail('failed', 'The text is in the Feature Studio. Onshape did not show it as committed in time: read the Feature Studio.');
    }
    return { elementId, version, committed: true, problems };
  }

  // Onshape sends a tab one table at a time, and its code only while the pane counts as open, so
  // reads of the same kind go one after another. Each is of the tab on screen when it was asked for.
  const alone = (run: (args: Any, here: () => boolean) => Promise<unknown>, moved: string) => {
    let last: Promise<unknown> = Promise.resolve();
    return (args: Any) => {
      const here = staying();
      const next = last.then(async () => {
        if (!here()) throw fail('wrong-place', moved);
        // What stops a read as the tab changes is Onshape's to word, and says less than this.
        const answer = await run(args, here).catch((error: unknown) => {
          throw here() ? error : fail('wrong-place', moved);
        });
        if (!here()) throw fail('wrong-place', moved);
        return answer;
      });
      last = next.catch(() => {});
      return next;
    };
  };
  // What a read leaves behind it, which is no reason for the read to fail: a connection that closed forgets it.
  const tidy = (connection: unknown, message: object) => {
    try {
      Promise.resolve(sendToOnshape(connection, 'send', message)).catch(() => {});
    } catch {
      // The connection is gone.
    }
  };

  // A Part Studio's code comes as a tree: each node's pieces of text go round its branches.
  type Source = { text: string[]; subNodes: Source[] };
  const codeMoved = 'The tab on screen changed before Onshape sent the code.';
  const flat = ({ text, subNodes }: Source): string => text.map((piece, i) => piece + (subNodes[i] ? flat(subNodes[i]) : '')).join('');
  async function sourceOf(_: Any, here: () => boolean): Promise<string> {
    const { vent, rules } = use('sourceCode') as { vent: Any; rules: Any };
    // Onshape offers Show code under the same rule.
    if (call(rules, 'canExportOpenDocumentModel') !== true || call(rules, 'canCopyOpenDocumentModel') !== true || call(rules, 'getIsPublication') === true)
      throw fail('not-allowed', "Onshape shows a Part Studio's code only to who may copy and export the document.");
    const elementId = tabId();
    const connection = elementConnection();
    const opened = (value: boolean) => make('ui.GBTUiBelScriptConsoleOpened', { elementId, opened: value });
    let tree: Source | undefined;
    // Onshape sends an empty tree of its own accord as it opens the tab. Runs inside its handling: never throws.
    const hear = (sent: Source | null) => {
      if (Array.isArray(sent?.text) && sent.text.length === 0) return;
      tree ??= sent ?? undefined;
    };
    call(vent, 'on', sourceTree, hear);
    try {
      sendToOnshape(connection, 'send', opened(true));
      if (!(await until(() => tree !== undefined || !here(), showsWithin))) throw fail('failed', "Onshape did not send the Part Studio's code in time.");
      if (tree === undefined) throw fail('wrong-place', codeMoved);
      if (!Array.isArray(tree.text) || !Array.isArray(tree.subNodes)) throw shapeless();
      return flat(tree);
    } finally {
      call(vent, 'off', sourceTree, hear);
      // The pane hears the code the same way: while it is open, cadflow leaves the code coming.
      if (!((vent._events as Any | undefined)?.[sourceTree] as unknown[] | undefined)?.length) tidy(connection, opened(false));
    }
  }

  // What the custom features of the Part Studio on screen said as it was last built, and printed.
  async function studioProblems(): Promise<unknown> {
    const here = staying();
    const elementId = tabId();
    if (!(await until(() => !here() || builtNotices(elementId) !== undefined, worksWithin)))
      throw fail('busy', 'Onshape is still building the Part Studio. Try again in a moment.');
    if (!here()) throw fail('wrong-place', 'The tab on screen changed before Onshape had built the Part Studio.');
    const now = builtNotices(elementId)!;
    return { problems: problemsOf(now), console: String(now.consoleOutput ?? '').trim() };
  }

  type Parameter = { parameterId: string; value?: unknown; expression?: unknown; getMessageName(): string };
  type ParameterSpec = {
    parameterId: string;
    parameterName?: string;
    options?: string[];
    optionNames?: string[];
    getDefaultValueWithUniqueId(): Parameter;
    getMessageName(): string;
  };
  type TableSpec = { featureType: string; featureTypeName: string; namespace: string; parameters: ParameterSpec[] };
  async function tablesOffered(here: () => boolean): Promise<{ spec: TableSpec; from: { elementId: string; name: string | null } }[]> {
    const elementId = tabId();
    const specs = use('customTables') as Any;
    if (!(await until(() => !here() || call(specs, 'getAreFeatureSpecsLoadedForCurrentElement') === true, 15_000)))
      throw fail('busy', 'Onshape is still loading the Part Studio. Try again in a moment.');
    if (!here()) throw fail('wrong-place', 'The tab on screen changed before Onshape had loaded the Part Studio.');
    const set = (specs.elementIdToTableSpecSet as Record<string, { specs?: { gbtSpec?: TableSpec }[] } | undefined>)[elementId];
    const names = tabNamesOf(model());
    return (set?.specs ?? [])
      .map((held) => held.gbtSpec)
      .filter((spec): spec is TableSpec => typeof spec?.namespace === 'string' && spec.namespace !== '')
      .map((spec) => ({ spec, from: studioOf(spec.namespace, names) }));
  }
  const valueKinds: Record<string, string> = { Boolean: 'boolean', Enum: 'choice', Quantity: 'quantity', String: 'text' };
  const kindOf = (spec: ParameterSpec) => valueKinds[spec.getMessageName().replace('bsedit.GBTParameterSpec', '')] ?? 'other';
  async function tableTypes(): Promise<unknown> {
    return (await tablesOffered(staying())).map(({ spec, from }) => ({
      type: spec.featureType,
      name: spec.featureTypeName,
      from,
      parameters: spec.parameters.map((parameter) => {
        const kind = kindOf(parameter);
        return {
          id: parameter.parameterId,
          name: String(parameter.parameterName || parameter.parameterId),
          kind,
          ...(kind === 'choice' ? { options: (parameter.options ?? []).map((id, i) => ({ id, name: String(parameter.optionNames?.[i] ?? id) })) } : {}),
        };
      }),
    }));
  }
  // A table's parameters at their defaults, with the values given set as the pane's fields set them.
  function filled(spec: TableSpec, given: Any): Parameter[] {
    const unknown = Object.keys(given).find((id) => !spec.parameters.some((parameter) => parameter.parameterId === id));
    if (unknown !== undefined)
      throw new RangeError(
        `${spec.featureType} has no parameter ${unknown}. Its parameters are ${spec.parameters.map((p) => p.parameterId).join(', ') || 'none'}.`,
      );
    return spec.parameters.map((parameter) => {
      const id = parameter.parameterId;
      const made = parameter.getDefaultValueWithUniqueId();
      if (!Object.hasOwn(given, id)) return made;
      const value = given[id];
      const kind = kindOf(parameter);
      const wrong = (takes: string) => new RangeError(`${spec.featureType}'s ${id} takes ${takes}.`);
      if (kind === 'other') throw new RangeError(`cadflow cannot set ${spec.featureType}'s ${id}: it sets check boxes, choices, text and numbers of a table.`);
      if (kind === 'boolean') {
        if (typeof value !== 'boolean') throw wrong('true or false');
        return Object.assign(made, { value });
      }
      if (typeof value !== 'string') throw wrong(kind === 'quantity' ? "an expression with its unit, such as '25 mm'" : 'text');
      if (kind === 'quantity') return Object.assign(made, { expression: value });
      if (kind === 'text') return Object.assign(made, { value });
      const options = (parameter.options ?? []).map((option, i) => ({ id: option, name: String(parameter.optionNames?.[i] ?? option) }));
      return Object.assign(made, { value: oneNamed(value, options, ['option', 'options'], `${spec.featureType}'s ${id}`) });
    });
  }
  const tableMoved = 'The tab on screen changed before Onshape had worked out the table.';
  async function readTable(args: Any, here: () => boolean): Promise<unknown> {
    if (typeof args.type !== 'string' || !args.type) throw new RangeError("Give table a table's type, as partStudio.tableTypes answers it.");
    if (args.from !== undefined && typeof args.from !== 'string')
      throw new RangeError("from is the Feature Studio the table comes from, by its tab's name or id.");
    if (args.parameters !== undefined && (typeof args.parameters !== 'object' || args.parameters === null || Array.isArray(args.parameters)))
      throw new RangeError("parameters are the table's, by their ids, such as { wall: '2 mm' }.");
    const elementId = tabId();
    const offered = await tablesOffered(here);
    const matches = offered.filter(
      ({ spec, from }) => spec.featureType === args.type && (args.from === undefined || args.from === from.elementId || args.from === from.name),
    );
    if (matches.length === 0) {
      const listed = offered.map(({ spec, from }) => `${spec.featureType} from ${from.name ?? from.elementId}`).join(', ');
      throw fail(
        'not-found',
        `This Part Studio offers no table ${args.type}${args.from === undefined ? '' : ` from ${args.from}`}. Its tables are ${listed || 'none'}.`,
      );
    }
    if (matches.length > 1) {
      const studios = [...new Set(matches.map(({ from }) => from.elementId))];
      throw fail(
        'not-found',
        studios.length > 1
          ? `${studios.length} Feature Studios have a table ${args.type}: give from, one of ${studios.join(', ')}.`
          : `The Part Studio offers ${matches.length} versions of the table ${args.type} from one Feature Studio, and cadflow cannot tell which you mean.`,
      );
    }
    const { spec } = matches[0]!;
    const parameters = filled(spec, (args.parameters ?? {}) as Any);
    if (!here()) throw fail('wrong-place', tableMoved);
    const connection = elementConnection();
    // Onshape works out one table at a time for a tab, so what its pane showed is asked for again after.
    const pane = use('tablePane') as { subscriptions: { items: Map<string, { message?: object }> } };
    const id = messageId();
    const late = 'Onshape did not work out the table in time.';
    const subscription = (tableId: unknown, message: string) =>
      make('ui.computedtable.GBTUiFSTableSubscriptionCall', { elementId, sequenceId: 1, messageId: message, tableId });
    const tableId = make('table.GBTFSTableIdAndParameters', { tableName: spec.featureType, namespace: spec.namespace, parameters });
    let data: Any | undefined;
    try {
      data = await heard(
        connection,
        'ui.computedtable.GBTUiFSTableData',
        (message) => message.elementId === elementId && message.messageId === id,
        () => ask(connection, subscription(tableId, id), late, worksWithin),
        late,
        () => !here(),
      );
    } finally {
      const shown = pane.subscriptions.items.get(`3-${elementId}`)?.message;
      tidy(connection, shown ?? subscription(null, messageId()));
    }
    if (data === undefined) throw fail('wrong-place', tableMoved);
    if (data.timedOut === true) throw fail('failed', 'Onshape stopped the table: it took too long.');
    type Cell = { parameter?: { value?: unknown; expression?: unknown } };
    type Table = {
      title?: unknown;
      tableColumns: { Id: string; specification?: { defaultHeaderName?: unknown } }[];
      tableRows: { columnIdToCell?: Record<string, Cell> }[];
    };
    return {
      tables: ((data.tables ?? []) as Table[]).map((table) => ({
        title: String(table.title ?? ''),
        columns: table.tableColumns.map((column) => ({ id: column.Id, name: String(column.specification?.defaultHeaderName ?? column.Id) })),
        rows: table.tableRows.map((row) =>
          Object.fromEntries(
            table.tableColumns.map(({ Id }) => {
              const parameter = row.columnIdToCell?.[Id]?.parameter;
              return [Id, String(parameter?.expression ?? parameter?.value ?? '')];
            }),
          ),
        ),
      })),
      console: String(data.console ?? '').trim(),
      problems: problemsOf({ getNotices: () => ((data.notices ?? []) as Notice['notice'][]).map((notice) => ({ notice })) }),
    };
  }

  const writeNeeds = ['documentModel', 'activeElement', 'studioEditor', 'studioCommits', 'notices'];
  const functions: Record<string, ToolkitFunction> = {
    'document.showTab': {
      bound: 'tab',
      inTurn: true,
      places: inDocument,
      needs: ['documentModel', 'activeElement', 'tabNavigation', 'openDialog'],
      run: showTab,
    },
    'document.addFeatureStudio': {
      bound: 'workspace',
      inTurn: true,
      needs: (args) => ['documentModel', 'newStudio', ...(args.name === undefined ? [] : ['tabNames'])],
      document: true,
      run: addFeatureStudio,
    },
    'featureStudio.read': { places: ['featureStudio'], needs: ['documentModel', 'activeElement', 'studioEditor', 'studioCommits', 'notices'], run: readStudio },
    // The runtime's look at where a write goes, before anyone is asked.
    'featureStudio.aim': { own: true, places: ['featureStudio'], needs: writeNeeds, run: aimWrite },
    'featureStudio.write': {
      bound: 'tab',
      inTurn: true,
      places: ['featureStudio'],
      needs: writeNeeds,
      run: writeStudio,
    },
    'partStudio.source': { places: ['partStudio'], needs: ['documentModel', 'activeElement', 'sourceCode'], run: alone(sourceOf, codeMoved) },
    'partStudio.problems': { places: ['partStudio'], needs: ['documentModel', 'activeElement', 'notices'], run: studioProblems },
    'partStudio.tableTypes': { places: ['partStudio'], needs: ['documentModel', 'activeElement', 'featureSpecs', 'customTables'], run: tableTypes },
    'partStudio.table': {
      places: ['partStudio'],
      needs: ['documentModel', 'activeElement', 'featureSpecs', 'customTables', 'tablePane'],
      run: alone(readTable, tableMoved),
    },
  };

  world.add({ pieces, functions });
}
