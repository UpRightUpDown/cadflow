import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { documentKit } from './onshape-document.ts';
import { featureScriptKit } from './onshape-featurescript.ts';

// A stand-in for the parts of Onshape's page that FeatureScript goes through: a document with a Part
// Studio and two Feature Studios, the server's answers to their messages and the compiler's notices.
// It tests the toolkit's own rules. Whether Onshape's page has these shapes is checked by the
// feature-studios scenario.

type Fields = Record<string, unknown>;
const ps = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const gears = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const shafts = 'cccccccccccccccccccccccc';
const other = 'dddddddddddddddddddddddd';
const names = [
  'ui.GBTUiAddFeatureCall',
  'ui.featurescript.GBTUiFeatureScriptEdit',
  'ui.featurescript.GBTUiFeatureScriptData',
  'ui.GBTUiCommitFeatureStudios',
  'ui.GBTUiBelScriptConsoleOpened',
  'diff.GBTTextEditChangeList',
  'diff.GBTTextEditChange',
  'ui.computedtable.GBTUiFSTableSubscriptionCall',
  'ui.computedtable.GBTUiFSTableData',
  'table.GBTFSTableIdAndParameters',
];
const classes = Object.fromEntries(
  names.map((name) => {
    class Message {
      getMessageName() {
        return name;
      }
    }
    return [name, Message];
  }),
);
const nameOf = (message: unknown) => (message as { getMessageName(): string }).getMessageName();

function page(
  options: {
    canEdit?: boolean;
    canCopy?: boolean;
    dialogOpen?: boolean;
    drops?: boolean;
    compiles?: (text: string) => Fields[];
    paneOpen?: boolean;
    opensIn?: number;
    compilesIn?: number;
    refusesCommit?: boolean;
    /** The message as which the person goes to another tab, whose calls Onshape then refuses without a word of why. */
    leavesAt?: string;
  } = {},
) {
  let tab = ps;
  let workspace = 'w1';
  let built = 'p1';
  const sent: [string, Fields][] = [];
  const tabs = [
    { elementId: ps, name: 'Part Studio 1', elementType: 0 },
    { elementId: gears, name: 'Gears', elementType: 3 },
    { elementId: shafts, name: 'Shafts', elementType: 3 },
    { elementId: other, name: 'Part Studio 2', elementType: 0 },
  ];
  const texts: Record<string, { text: string; version: number; committed: boolean }> = {
    [gears]: { text: 'old text', version: 1, committed: true },
    [shafts]: { text: '', version: 1, committed: true },
  };
  // The compiler reads the text as it is some time after an edit, and passes over the versions between.
  const checked: Record<string, number> = { [gears]: 1, [shafts]: 1 };
  const edited = (id: string, text: string) => {
    Object.assign(texts[id]!, { text, version: texts[id]!.version + 1, committed: false });
    setTimeout(() => (checked[id] = texts[id]!.version), options.compilesIn ?? 20);
  };
  const heard = new Map<string, Set<(message: Fields) => void>>();
  // Onshape works out only the last table a tab asked for.
  let lastTable: unknown;
  const push = (name: string, fields: Fields) =>
    setTimeout(() => {
      if (!name.endsWith('GBTUiFSTableData') || lastTable === fields.messageId) heard.get(name)?.forEach((fn) => fn(fields));
    }, 20);
  // Shown code reaches the pane by the document controller's vent.
  const events: Record<string, ((tree: unknown) => void)[]> = {};
  if (options.paneOpen) events.updatePartStudioFeatureScriptSourceTree = [() => {}];
  const answer = async (message: Fields) => {
    const name = nameOf(message);
    sent.push([name, message]);
    await Promise.resolve();
    if (options.leavesAt !== undefined && name.endsWith(options.leavesAt)) {
      tab = other;
      throw {};
    }
    if (name === 'ui.featurescript.GBTUiFeatureScriptEdit' && !options.drops) {
      const studio = texts[message.elementId as string]!;
      let text = studio.text;
      for (const change of (message.edit as { changes: { start: number; end: number; newText: string }[] }).changes)
        text = text.slice(0, change.start) + change.newText + text.slice(change.end);
      edited(message.elementId as string, text);
      push('ui.featurescript.GBTUiFeatureScriptData', {
        elementId: message.elementId,
        messageId: message.messageId,
        incrementInterval: { to: { theId: `m${studio.version}` } },
      });
    }
    if (name === 'ui.GBTUiCommitFeatureStudios' && options.refusesCommit) throw new Error('No.');
    if (name === 'ui.GBTUiCommitFeatureStudios') for (const id of message.featureStudioIds as string[]) texts[id]!.committed = true;
    if (name === 'ui.GBTUiBelScriptConsoleOpened' && message.opened) {
      const push = (tree: object) => events.updatePartStudioFeatureScriptSourceTree?.forEach((fn) => fn(tree));
      // A tab that was only just opened is sent an empty tree of its own accord.
      setTimeout(() => push({ text: [], subNodes: [] }), 10);
      setTimeout(() => push({ text: ['function main()\n{\n', '}\n'], subNodes: [{ text: ['    extrude();\n'], subNodes: [] }] }), 70);
    }
    if (name === 'ui.computedtable.GBTUiFSTableSubscriptionCall') lastTable = message.messageId;
    if (name === 'ui.computedtable.GBTUiFSTableSubscriptionCall' && message.tableId)
      push('ui.computedtable.GBTUiFSTableData', {
        elementId: message.elementId,
        messageId: message.messageId,
        console: 'rows 1\n',
        notices: [],
        tables: [
          {
            title: (message.tableId as { parameters?: Fields[] }).parameters?.[0]?.value,
            tableColumns: [{ Id: 'volume', specification: { defaultHeaderName: 'Volume' } }],
            tableRows: [{ columnIdToCell: { volume: { parameter: { value: '1.22 in³' } } } }],
          },
        ],
      });
    return {};
  };
  const waiting: Record<string, object> = {};
  const connection = {
    connection: { waitingPromises: waiting },
    callAndPromise: answer,
    send: answer,
    getObservableForMessageType: (type: { prototype: { getMessageName(): string } }) => ({
      subscribe: (fn: (message: Fields) => void) => {
        const name = type.prototype.getMessageName();
        const fns = heard.get(name) ?? heard.set(name, new Set()).get(name)!;
        fns.add(fn);
        return { unsubscribe: () => fns.delete(fn) };
      },
    }),
  };
  const session = () => {
    const studio = texts[tab]!;
    return {
      isLoaded: true,
      aceDocument: { getValue: () => studio.text },
      changeCache: {
        get lastMicroversionId() {
          return { theId: `m${studio.version}` };
        },
        areAllEditsSyncronized: () => true,
      },
    };
  };
  const controller = {
    elementConnection: connection as typeof connection | null,
    getActiveFeatureController: () => (options.dialogOpen ? {} : null),
    getActiveOperationDialogController: () => null,
    getActiveElementController: () => (tab === ps ? {} : { getEditSession: session }),
    insertNewBuiltinTab: () => {},
    vent: {
      _events: events,
      on: (name: string, fn: (tree: unknown) => void) => void (events[name] ??= []).push(fn),
      off: (name: string, fn: (tree: unknown) => void) => void (events[name] = events[name]!.filter((each) => each !== fn)),
    },
  };
  const documentModel = {
    get: (key: string) => ({ workspaceId: workspace, canEdit: options.canEdit ?? true })[key],
    getElements: () => tabs.map((each) => ({ get: (key: string) => (each as Fields)[key] })),
    // While Onshape closes a workspace, no tab is on screen.
    getActiveElement: () =>
      tab === ''
        ? null
        : {
            get: (key: string) => ({ ...tabs.find((each) => each.elementId === tab), idEditingFeature: null, microversionId: { theId: built } })[key as 'name'],
          },
  };
  const noticesOf = (version: string) => ({
    getFeatureStudioNoticeSet: (id: string) => ({
      getMicroversion: () => `m${checked[id]}`,
      getNotices: () => (options.compiles?.(texts[id]!.text) ?? []).map((notice) => ({ notice })),
    }),
    partStudioNoticeSetsByElementId: {
      [ps]: { partStudioNoticeSet: { getMicroversion: () => version, getNotices: () => [], consoleOutput: `built ${version}` } },
    },
  });
  // Onshape makes this service anew for each workspace, and the old one hears nothing more.
  let notices = noticesOf(built);
  const paneAsked = { elementId: ps, tableId: 'the pane' };
  const items = new Map([[`3-${ps}`, { message: Object.assign(new classes['ui.computedtable.GBTUiFSTableSubscriptionCall']!(), paneAsked) }]]);
  const heading = {
    parameterId: 'heading',
    parameterName: 'Heading',
    getMessageName: () => 'bsedit.GBTParameterSpecString',
    getDefaultValueWithUniqueId: () => ({ parameterId: 'heading', value: '' }),
  };
  const table = (featureType: string, from: string) => ({
    gbtSpec: { featureType, featureTypeName: 'Volumes', namespace: `e${from}::m${'1'.repeat(24)}`, parameters: [heading] },
  });
  const single = (value: unknown) => ({ q: { getSingleton: () => value } });
  const exports: Record<string, Fields> = {
    messages: Object.fromEntries(Object.entries(classes)),
    commits: single({ isElementAnUncommittedFeatureStudio: (id: string) => !texts[id]!.committed }),
    notices: { q: { getSingleton: () => notices } },
    pane: single({ subscriptions: { items } }),
  };
  // Each module's source holds the word the toolkit finds it by.
  const require = Object.assign((id: string) => exports[id]!, {
    m: {
      messages: new Function(names.map((name) => `(class{getMessageName(){return"${name}"}})`).join(';')),
      commits: new Function('class A{confirmedUncommittedFeatureStudioIds={}}'),
      notices: new Function('class A{noticeSetsForUnloadedFeatureStudios={}}'),
      pane: new Function('return{createSubscriptionToFeatureScriptTables(){}}'),
    },
  });
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: {
      ui: {
        controller: { documentcontroller: { Controller: { getOpenDocumentController: () => controller } } },
        model: {
          document: {
            Model: {
              getOpenDocumentModel: () => documentModel,
              canExportOpenDocumentModel: () => true,
              canCopyOpenDocumentModel: () => options.canCopy ?? true,
              getIsPublication: () => false,
            },
          },
        },
      },
      elements: {
        featureSpecs: {
          FeatureSpecManager: {
            instance: {
              getFeatureSpec: () => null,
              getAreFeatureSpecsLoadedForCurrentElement: () => true,
              elementIdToTableSpecSet: { [ps]: { specs: [table('volumes', gears), table('mass', gears), table('mass', shafts)] } },
            },
          },
        },
      },
      injector: {
        StateService: {
          // The new tab is on screen before the page has a connection for it, then asks for its contents.
          goToElement: (id: string) => {
            const opensIn = options.opensIn ?? 50;
            controller.elementConnection = null;
            setTimeout(() => (tab = id), 10);
            setTimeout(() => (controller.elementConnection = connection), opensIn);
            setTimeout(() => (waiting.loads = {}), opensIn + 50);
            setTimeout(() => delete waiting.loads, opensIn + 350);
          },
        },
      },
    },
  };
  const world = pageWorld(root);
  featureScriptKit(world, documentKit(world));
  return {
    call: (name: string, args: Fields = {}) => world.call(name, args),
    /** Asks to show a tab as the page runtime does, from the tab on screen. */
    showTab: (to: string) => world.call('document.showTab', { tab: to, workspaceId: 'w1', elementId: tab }),
    sent,
    texts,
    edited,
    waiting,
    tab: () => tab,
    show: (id: string) => (tab = id),
    open: (id: string) => {
      workspace = id;
      built = `p of ${id}`;
      notices = noticesOf(built);
    },
    named: (name: string) => sent.filter(([each]) => each.endsWith(name)).map(([, message]) => message),
  };
}
const failing = [
  { level: 0, message: 'missing SEMI', stackTrace: [{ document: gears, topLevel: 'gear', line: 7, column: 4, endLine: 7, endColumn: 9 }, { line: 0 }] },
];

describe('featureScriptKit', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const settled = async <T>(answer: T | Promise<T>) => {
    await vi.runAllTimersAsync();
    return answer;
  };
  const inStudio = { workspaceId: 'w1', elementId: gears };

  it('answers a tab only once Onshape has answered every call the page made for it', async () => {
    const on = page();
    const shown = on.showTab('Gears') as Promise<unknown>;
    let done = false;
    void shown.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(300);
    expect([on.waiting, done]).toEqual([{ loads: {} }, false]);
    expect(await settled(shown)).toEqual({ value: { elementId: gears, name: 'Gears', type: 'featureStudio' } });
    expect(on.waiting).toEqual({});
    // Another caller asked for the same tab before it showed.
    expect(await settled(on.call('document.showTab', { tab: 'Gears', workspaceId: 'w1', elementId: ps }))).toMatchObject({ value: { elementId: gears } });
  });

  it('waits for the contents of a tab that was on screen and connected already, but had asked for nothing yet', async () => {
    const on = page();
    setTimeout(() => (on.waiting.loads = {}), 40);
    setTimeout(() => delete on.waiting.loads, 340);
    const shown = on.showTab(ps) as Promise<unknown>;
    let done = false;
    void shown.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(330);
    expect(done).toBe(false);
    expect(await settled(shown)).toMatchObject({ value: { elementId: ps } });
    // Asked for again, it is ready to work in, and nothing is waited for.
    void (on.showTab(ps) as Promise<unknown>).then(() => (done = false));
    await vi.advanceTimersByTimeAsync(20);
    expect(done).toBe(false);
  });

  it('leaves a tab only once Onshape has answered what the page asked for it, and else says it is busy', async () => {
    const on = page();
    on.waiting.build = {};
    const shown = on.showTab('Gears');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(on.tab()).toBe(ps);
    delete on.waiting.build;
    expect(await settled(shown)).toMatchObject({ value: { elementId: gears } });
    on.waiting.build = {};
    expect(await settled(on.showTab(ps))).toMatchObject({ error: { code: 'busy' } });
    expect(on.tab()).toBe(gears);
    // The tab on screen is not one to work in either, while a call for it waits.
    expect(await settled(on.showTab(gears))).toMatchObject({ error: { code: 'busy' } });
  });

  it('leaves the person where they went while it waited', async () => {
    const on = page();
    on.waiting.build = {};
    const shown = on.showTab('Gears');
    await vi.advanceTimersByTimeAsync(1000);
    on.show(other);
    delete on.waiting.build;
    expect(await settled(shown)).toMatchObject({ error: { code: 'wrong-place' } });
    expect(on.tab()).toBe(other);
    // Gone to the very tab it was to show, it goes on there.
    on.show(ps);
    on.waiting.build = {};
    const met = on.showTab('Gears');
    await vi.advanceTimersByTimeAsync(1000);
    on.show(gears);
    delete on.waiting.build;
    expect(await settled(met)).toMatchObject({ value: { elementId: gears } });
    on.show(other);
    // The same tab in another workspace is another tab.
    const again = on.showTab('Gears');
    await vi.advanceTimersByTimeAsync(200);
    expect(on.tab()).toBe(gears);
    on.open('w2');
    expect(await settled(again)).toMatchObject({ error: { code: 'wrong-place' } });
    // Gone from the tab it shows, it answers at once, whatever Onshape still works on there.
    on.open('w1');
    on.show(ps);
    const left = on.showTab('Gears') as Promise<unknown>;
    let answer: unknown;
    void left.then((value) => (answer = value));
    await vi.advanceTimersByTimeAsync(200);
    expect(on.tab()).toBe(gears);
    on.waiting.build = {};
    on.show('');
    await vi.advanceTimersByTimeAsync(500);
    expect(answer).toMatchObject({ error: { code: 'wrong-place' } });
  });

  it('waits for a tab that Onshape is slow to open, and says it is busy until then', async () => {
    const on = page({ opensIn: 14_000 });
    on.show(gears);
    const shown = on.showTab(ps);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await on.call('partStudio.source')).toMatchObject({ error: { code: 'busy' } });
    // Asked for again, the tab on screen is still not one to work in.
    const again = on.showTab(ps) as Promise<unknown>;
    let done = false;
    void again.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1200);
    expect(on.waiting).toEqual({ loads: {} });
    expect(done).toBe(false);
    expect(await settled(shown)).toEqual({ value: { elementId: ps, name: 'Part Studio 1', type: 'partStudio' } });
    expect(on.waiting).toEqual({});
    expect(await again).toMatchObject({ value: { elementId: ps } });
  });

  it('leaves the tab where a dialog is open, or another workspace opened', async () => {
    expect(await settled(page({ dialogOpen: true }).showTab('Gears'))).toMatchObject({ error: { code: 'busy' } });
    const on = page();
    on.open('w2');
    expect(await settled(on.showTab('Gears'))).toMatchObject({ error: { code: 'wrong-place' } });
  });

  it('writes only the span that differs, whole characters of it, and commits a text with no error', async () => {
    const on = page();
    on.show(gears);
    on.texts[gears]!.text = 'const a = "😀";\n';
    // Both faces share their first half, and the text's lines end as Windows ends them.
    expect(await settled(on.call('featureStudio.write', { ...inStudio, text: 'const a = "😁";\r\n', version: 'm1' }))).toEqual({
      value: { elementId: gears, version: 'm2', committed: true, problems: [] },
    });
    expect(on.texts[gears]).toMatchObject({ text: 'const a = "😁";\n', committed: true });
    const [edit] = on.named('GBTUiFeatureScriptEdit');
    expect((edit!.edit as { changes: unknown[] }).changes).toEqual([expect.objectContaining({ start: 11, end: 13, newText: '😁' })]);
  });

  it('writes a text with an error but does not commit it, and says where the error is', async () => {
    const on = page({ compiles: (text) => (text.includes('oops') ? failing : []) });
    on.show(gears);
    expect(await settled(on.call('featureStudio.write', { ...inStudio, text: 'oops' }))).toEqual({
      value: {
        elementId: gears,
        version: 'm2',
        committed: false,
        problems: [
          { level: 'error', message: 'missing SEMI', at: [{ file: 'Gears', elementId: gears, within: 'gear', line: 7, column: 4, endLine: 7, endColumn: 9 }] },
        ],
      },
    });
    expect(on.named('GBTUiCommitFeatureStudios')).toEqual([]);
    expect(await settled(on.call('featureStudio.read'))).toMatchObject({ value: { elementId: gears, text: 'oops', committed: false } });
  });

  it('leaves a text uncommitted that someone else edits before the compiler has read it', async () => {
    const on = page({ compilesIn: 1000 });
    on.show(gears);
    const written = on.call('featureStudio.write', { ...inStudio, text: 'new' });
    await vi.advanceTimersByTimeAsync(500);
    // Theirs has no error, and is still not this write's to commit.
    on.edited(gears, 'new and theirs');
    expect(await settled(written)).toMatchObject({ error: { code: 'stale', message: expect.stringContaining('not committed') } });
    expect(on.named('GBTUiCommitFeatureStudios')).toEqual([]);
    // A text the studio already held was not written, and it does not say it was.
    on.edited(gears, 'new');
    const same = on.call('featureStudio.write', { ...inStudio, text: 'new' });
    await vi.advanceTimersByTimeAsync(500);
    on.edited(gears, 'theirs');
    expect(await settled(same)).toMatchObject({ error: { code: 'stale', message: expect.stringContaining('nothing was written') } });
  });

  it('says that the text is in the studio when Onshape refuses the commit', async () => {
    const on = page({ refusesCommit: true });
    on.show(gears);
    expect(await settled(on.call('featureStudio.write', { ...inStudio, text: 'new' }))).toEqual({
      error: { code: 'rejected', message: 'The text is in the Feature Studio, but the commit has not gone through. Onshape refused it: No.' },
    });
  });

  it('says how far a write got when the person leaves the studio meanwhile', async () => {
    const written = async (leavesAt: string) => {
      const on = page({ leavesAt });
      on.show(gears);
      return settled(on.call('featureStudio.write', { ...inStudio, text: 'new' }));
    };
    expect(await written('GBTUiFeatureScriptEdit')).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('The text may be written') },
    });
    expect(await written('GBTUiCommitFeatureStudios')).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('It may be committed') },
    });
  });

  it('writes nothing over a text that changed, in a tab the person left, or in a document they only view', async () => {
    const on = page();
    on.show(gears);
    expect(await settled(on.call('featureStudio.write', { ...inStudio, text: 'new', version: 'm0' }))).toMatchObject({ error: { code: 'stale' } });
    on.show(shafts);
    expect(await settled(on.call('featureStudio.write', { ...inStudio, text: 'new' }))).toMatchObject({ error: { code: 'wrong-place' } });
    // The text is for the studio it names, by its tab's name or id, whichever studio is on screen now.
    const inShafts = { ...inStudio, elementId: shafts, text: 'new' };
    for (const named of ['Gears', gears]) {
      expect(await settled(on.call('featureStudio.write', { ...inShafts, tab: named }))).toMatchObject({ error: { code: 'wrong-place' } });
    }
    expect(await settled(on.call('featureStudio.write', { ...inShafts, tab: 'Part Studio 1' }))).toMatchObject({ error: { code: 'not-found' } });
    expect(on.sent).toEqual([]);
    expect(await settled(on.call('featureStudio.write', { ...inShafts, tab: 'Shafts' }))).toMatchObject({ value: { elementId: shafts, committed: true } });
    const viewed = page({ canEdit: false });
    viewed.show(gears);
    expect(await settled(viewed.call('featureStudio.write', { ...inStudio, text: 'new' }))).toMatchObject({ error: { code: 'cannot-edit' } });
    expect(viewed.sent).toEqual([]);
  });

  it('does not take an answer for a written text when Onshape never shows the edit', async () => {
    const on = page({ drops: true });
    on.show(gears);
    expect(await settled(on.call('featureStudio.write', { ...inStudio, text: 'new' }))).toMatchObject({
      error: { code: 'failed', message: expect.stringContaining('did not show the text in time') },
    });
    expect(on.named('GBTUiCommitFeatureStudios')).toEqual([]);
  });

  it("reads what a Part Studio's build said in the workspace open now, after another was", async () => {
    const on = page();
    expect(await settled(on.call('partStudio.problems'))).toEqual({ value: { problems: [], console: 'built p1' } });
    on.open('w2');
    expect(await settled(on.call('partStudio.problems'))).toEqual({ value: { problems: [], console: 'built p of w2' } });
  });

  it("reads a Part Studio's code, and stops Onshape sending it unless the person has the pane open", async () => {
    const opened = async (paneOpen: boolean) => {
      const on = page({ paneOpen });
      expect(await settled(on.call('partStudio.source'))).toEqual({ value: 'function main()\n{\n    extrude();\n}\n' });
      return on.named('GBTUiBelScriptConsoleOpened').map((message) => message.opened);
    };
    expect(await opened(false)).toEqual([true, false]);
    expect(await opened(true)).toEqual([true]);
  });

  it("does not ask for the code of a document Onshape's own Show code is not offered in", async () => {
    const on = page({ canCopy: false });
    expect(await settled(on.call('partStudio.source'))).toMatchObject({ error: { code: 'not-allowed' } });
    expect(on.sent).toEqual([]);
  });

  it('answers a table with the parameters given, then gives the pane its own table back', async () => {
    const on = page();
    expect(await settled(on.call('partStudio.table', { type: 'volumes', parameters: { heading: 'Mine' } }))).toEqual({
      value: { tables: [{ title: 'Mine', columns: [{ id: 'volume', name: 'Volume' }], rows: [{ volume: '1.22 in³' }] }], console: 'rows 1', problems: [] },
    });
    expect(on.named('GBTUiFSTableSubscriptionCall').map((message) => (message.tableId === 'the pane' ? 'the pane' : 'the table'))).toEqual([
      'the table',
      'the pane',
    ]);
  });

  it('answers two tables, or two reads of the code, asked for at once', async () => {
    const on = page();
    const titles = (await settled(Promise.all(['One', 'Two'].map((heading) => on.call('partStudio.table', { type: 'volumes', parameters: { heading } }))))) as {
      value: { tables: { title: string }[] };
    }[];
    expect(titles.map((answer) => answer.value?.tables[0]?.title)).toEqual(['One', 'Two']);
    const codes = await settled(Promise.all([on.call('partStudio.source'), on.call('partStudio.source')]));
    expect(codes).toEqual([{ value: expect.stringContaining('extrude') }, { value: expect.stringContaining('extrude') }]);
    expect(on.named('GBTUiBelScriptConsoleOpened').map((message) => message.opened)).toEqual([true, false, true, false]);
  });

  it('reads only the Part Studio on screen when it was asked, also when its turn comes later', async () => {
    const on = page();
    const reads = Promise.all([on.call('partStudio.source'), on.call('partStudio.source'), on.call('partStudio.problems')]);
    const tables = Promise.all([on.call('partStudio.table', { type: 'volumes' }), on.call('partStudio.table', { type: 'volumes' })]);
    on.show(other);
    const moved = { error: { code: 'wrong-place' } };
    expect(await settled(reads)).toMatchObject([moved, moved, moved]);
    expect(await settled(tables)).toMatchObject([moved, moved]);
    expect(on.sent.filter(([, message]) => message.elementId === other)).toEqual([]);
    // What was asked for before the tab changed can still come after it.
    for (const [read, wait] of [
      ['partStudio.source', 65],
      ['partStudio.table', 15],
    ] as const)
      for (const to of [other, '']) {
        on.show(ps);
        const reading = on.call(read, { type: 'volumes' });
        await vi.advanceTimersByTimeAsync(wait);
        on.show(to);
        expect(await settled(reading)).toMatchObject(moved);
      }
  });

  it('asks which Feature Studio a table is from when two have one of its type', async () => {
    const on = page();
    expect(await settled(on.call('partStudio.table', { type: 'mass' }))).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining('give from') },
    });
    expect(await settled(on.call('partStudio.table', { type: 'volumes', parameters: { size: '1' } }))).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('Its parameters are heading.') },
    });
    expect(on.sent).toEqual([]);
    expect(await settled(on.call('partStudio.table', { type: 'mass', from: 'Shafts' }))).toHaveProperty('value');
  });
});
