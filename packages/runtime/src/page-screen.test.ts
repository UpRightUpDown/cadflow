import { describe, expect, it } from 'vitest';
import { pageMessage, type PageMessage, type PagePackage, type PanelPlace } from '@cadflow/contracts/page';
import type { DialogEvent } from '@cadflow/toolkit/onshape-dialogs';
import type { OnshapeScreen } from '@cadflow/toolkit/onshape-screen';
import { PageScreen, standBeside, type DomInput, type PageDom } from './page-screen.ts';
import type { ScreenInput } from './screen-types.ts';

const pkg = (id: string): PagePackage => ({
  id,
  name: id,
  revision: 1,
  code: '',
  file: '',
  settings: {},
  secrets: [],
  functions: [],
  events: [],
  needs: [],
  commands: [{ id: `${id}.go`, title: 'Go' }],
  panels: [
    { id: `${id}.side`, title: 'Side', place: 'side' },
    { id: `${id}.float`, title: 'Float', place: 'float', corner: 'top-left' },
  ],
  asks: { network: [], onshape: false, workspaces: false },
});

// A page with a 3D view at (0, 0) to (800, 600), or the one given, and what the screen did to it.
function page(view = { left: 0, top: 0, width: 800, height: 600 }) {
  const hosts = new Map<string, string>();
  let input: ((event: DomInput) => boolean) | null = null;
  const toolbars: Record<string, unknown[]> = {};
  const runs: ((command: string) => void)[] = [];
  const dialogs: {
    watcher: ((event: DialogEvent) => void) | null;
    open: Extract<DialogEvent, { type: 'opened' }> | null;
    placed: { dialog: string; id: string; after: string | null }[];
  } = { watcher: null, open: null, placed: [] };
  const sent: PageMessage[] = [];
  const watched: string[] = [];
  // Where each floating panel was put last, from a corner of the view, or null for its corner's stack.
  const floats = new Map<string, PanelPlace | null>();
  // What each box stands beside, in the view's pixels.
  const boxes = new Map<string, unknown>();
  const pointer: { at: { x: number; y: number } | null } = { at: { x: 300, y: 200 } };
  // What laid out the layer, in order: the page's layout or the toolkit's placing.
  const layers: string[] = [];
  let next = 1;
  const dom: PageDom = {
    host: (slot) => {
      const id = `h${next++}`;
      hosts.set(id, slot);
      return id;
    },
    remove: (id) => hosts.delete(id),
    layout: () => void layers.push('layout'),
    at: () => {},
    beside: (id, what) => void boxes.set(id, what),
    float: (id, box) => floats.set(id, box),
    theme: () => {},
    input: (fn) => {
      input = fn;
      return () => (input = null);
    },
    pointer: () => () => {},
    resized: () => () => {},
    typing: () => {},
  };
  const kit: Partial<OnshapeScreen> = {
    hovered: () => 'JHK',
    pointer: () => pointer.at,
    rects: () => ({ view, document: { left: 0, top: 40, width: 800, height: 560 } }),
    theme: () => 'light',
    watch: (kind) => (watched.push(kind), null),
    // A point's x and y are its place on the page; one with a negative z is behind the camera.
    project: (points) => points.map(([x, y, z]) => (z! < 0 ? null : { x: x!, y: y! })),
    makeRoom: () => true,
    toolbar: (owner, entries, run) => {
      toolbars[owner] = entries;
      runs.push(run);
      return { value: undefined };
    },
    menu: () => ({ value: undefined }),
    // Onshape's feature dialogs: who watches them, the one open, and where rows were put.
    dialogs: (fn) => {
      dialogs.watcher = fn;
      return () => (dialogs.watcher = null);
    },
    dialog: () => dialogs.open,
    dialogPlace: (dialog, id, after) => {
      if (dialog !== dialogs.open?.dialog) return false;
      dialogs.placed.push({ dialog, id, after });
      return true;
    },
    dialogForget: (id) => void (dialogs.placed = dialogs.placed.filter((placed) => placed.id !== id)),
    layer: () => void layers.push('layer'),
  };
  const working: { programs: string[] } = { programs: [] };
  const screen = new PageScreen({
    dom,
    kit: () => kit as OnshapeScreen,
    hover: () => null,
    icons: (name) => (name === 'ruler' ? [['path', { d: 'M0 0' }]] : null),
    send: (message) => sent.push(message),
    atWork: () => working.programs,
  });
  const event = (kind: DomInput['kind'], more: Partial<DomInput> = {}) =>
    input?.({
      kind,
      key: '',
      code: '',
      shift: false,
      ctrl: false,
      alt: false,
      meta: false,
      repeat: false,
      x: 100,
      y: 100,
      button: 0,
      buttons: 0,
      onHost: false,
      ...more,
    }) ?? false;
  return { screen, hosts, toolbars, runs, sent, event, floats, boxes, pointer, dialogs, watched, working, layers };
}

describe('PageScreen', () => {
  it("gives a package's new run its interface back after the last run's failed", () => {
    const { screen } = page();
    const first = screen.raw(pkg('acme.a'), () => true);
    first.failed('it broke', '');
    expect(first.place({ place: 'panel', id: 'acme.a.float' })).toMatchObject({ error: { code: 'screen-off' } });
    const second = screen.raw(pkg('acme.a'), () => true);
    expect(second.place({ place: 'panel', id: 'acme.a.float' })).toMatchObject({ value: expect.any(String) });
  });

  describe('floating panels the person moves', () => {
    const id = (answer: unknown) => (answer as { value: string }).value;

    it('follows a drag, and keeps where it ended by the nearest corner of the view', () => {
      const { screen, floats, sent } = page();
      const a = screen.raw(pkg('acme.a'), () => true);
      const timer = id(a.place({ place: 'panel', id: 'acme.a.float' }));
      a.moveFloat(timer, { left: 300, top: 200, width: 180, height: 120 }, { done: false, sized: false });
      expect(floats.get(timer)).toEqual({ corner: 'top-left', x: 300, y: 200 });
      expect(sent.filter((m) => m.type === 'panelPlaced')).toEqual([]);
      a.moveFloat(timer, { left: 560, top: 450, width: 180, height: 120 }, { done: true, sized: false });
      expect(sent.filter((m) => m.type === 'panelPlaced')).toEqual([
        { type: 'panelPlaced', package: 'acme.a', panel: 'acme.a.float', place: { corner: 'bottom-right', x: 60, y: 30 } },
      ]);
    });

    it('never lets it leave the view, and sized past an edge, stops there where it stands', () => {
      const { screen, floats, sent } = page();
      const a = screen.raw(pkg('acme.a'), () => true);
      const timer = id(a.place({ place: 'panel', id: 'acme.a.float' }));
      a.moveFloat(timer, { left: 700, top: -40, width: 240, height: 160 }, { done: true, sized: false });
      expect(floats.get(timer)).toEqual({ corner: 'top-right', x: 0, y: 0 });
      a.moveFloat(timer, { left: 600, top: 500, width: 300, height: 200 }, { done: true, sized: true });
      expect(floats.get(timer)).toEqual({ corner: 'bottom-right', x: 0, y: 0, width: 200, height: 100 });
      expect(sent.at(-1)).toEqual({
        type: 'panelPlaced',
        package: 'acme.a',
        panel: 'acme.a.float',
        place: { corner: 'bottom-right', x: 0, y: 0, width: 200, height: 100 },
      });
      // Sized from past the view's edge, as when the view shrank during the drag.
      a.moveFloat(timer, { left: 900, top: 650, width: 120, height: 80 }, { done: true, sized: true });
      expect(pageMessage.safeParse(sent.at(-1)).success).toBe(true);
    });

    it('keeps a place in whole pixels when the view is not, as with display scaling', () => {
      const { screen, sent } = page({ left: 300.2, top: 80, width: 1229.6, height: 700.8 });
      const a = screen.raw(pkg('acme.a'), () => true);
      const timer = id(a.place({ place: 'panel', id: 'acme.a.float' }));
      a.moveFloat(timer, { left: 1200, top: 600, width: 260, height: 140 }, { done: true, sized: false });
      const placed = sent.at(-1);
      expect(pageMessage.safeParse(placed).success).toBe(true);
      expect(placed).toMatchObject({ place: { corner: 'bottom-right' } });
    });

    it('shows a panel where it was last left, by its id, and back in its corner once that is forgotten', () => {
      const { screen, floats } = page();
      screen.setPanelPlaces([{ panel: 'acme.a.float', place: { corner: 'bottom-right', x: 20, y: 30, width: 200, height: 100 } }]);
      const timer = id(screen.raw(pkg('acme.a'), () => true).place({ place: 'panel', id: 'acme.a.float' }));
      const other = id(screen.raw(pkg('acme.b'), () => true).place({ place: 'panel', id: 'acme.b.float' }));
      expect(floats.get(timer)).toEqual({ corner: 'bottom-right', x: 20, y: 30, width: 200, height: 100 });
      expect(floats.get(other) ?? null).toBeNull();
      screen.setPanelPlaces([]);
      expect(floats.get(timer)).toBeNull();
    });

    it("moves only the package's own float panel, and never a side panel", () => {
      const { screen, floats, sent } = page();
      const a = screen.raw(pkg('acme.a'), () => true);
      const timer = id(a.place({ place: 'panel', id: 'acme.a.float' }));
      screen.raw(pkg('acme.b'), () => true).moveFloat(timer, { left: 10, top: 10, width: 100, height: 100 }, { done: true, sized: false });
      expect(floats.get(timer) ?? null).toBeNull();
      const side = id(a.place({ place: 'panel', id: 'acme.a.side' }));
      a.moveFloat(side, { left: 10, top: 10, width: 100, height: 100 }, { done: true, sized: false });
      expect(floats.get(side) ?? null).toBeNull();
      expect(sent.filter((m) => m.type === 'panelPlaced')).toEqual([]);
    });
  });

  // A package's world as the screen library makes it: a panel it draws, shown and closed by command.
  function drawn(screen: PageScreen, id: string, onClose: () => void = () => {}) {
    const raw = screen.raw(pkg(id.split('.').slice(0, 2).join('.')), () => true);
    let host: string | null = null;
    const close = () => {
      onClose();
      raw.remove(host!);
      host = null;
    };
    const declared = raw.panel(id, () => {
      host = (raw.place({ place: 'panel', id }, close) as { value: string }).value;
    });
    return { raw, declared, shown: () => host !== null };
  }

  it('has the toolkit place its layer after each layout, which puts back a layer Onshape took away', () => {
    const { screen, layers } = page();
    screen.raw(pkg('acme.a'), () => true).place({ place: 'panel', id: 'acme.a.float' });
    expect(layers.slice(-2)).toEqual(['layout', 'layer']);
  });

  it('shows and closes a declared panel by its commands, as its own code and close button do, and says which are open', () => {
    const { screen, hosts, sent } = page();
    const closed: string[] = [];
    const side = drawn(screen, 'acme.a.side', () => closed.push('side'));
    expect(side.declared).toEqual({ value: { title: 'Side', place: 'side' } });
    drawn(screen, 'acme.a.float');

    expect(screen.panelCommand(pkg('acme.a'), 'acme.a.side.show')).toEqual({ value: undefined });
    expect(screen.panelCommand(pkg('acme.a'), 'acme.a.float.show')).toEqual({ value: undefined });
    expect([...hosts.values()]).toEqual(['side', 'top-left']);
    expect(sent.filter((m) => m.type === 'panels').at(-1)).toEqual({ type: 'panels', package: 'acme.a', open: ['acme.a.side', 'acme.a.float'] });
    // Showing one already open does nothing more.
    screen.panelCommand(pkg('acme.a'), 'acme.a.side.show');
    expect(hosts.size).toBe(2);

    expect(screen.panelCommand(pkg('acme.a'), 'acme.a.side.close')).toEqual({ value: undefined });
    expect(closed).toEqual(['side']);
    expect(side.shown()).toBe(false);
    expect([...hosts.values()]).toEqual(['top-left']);
    expect(sent.filter((m) => m.type === 'panels').at(-1)).toEqual({ type: 'panels', package: 'acme.a', open: ['acme.a.float'] });
    // Closing one already closed does nothing, and a command that is no panel's is not the screen's.
    expect(screen.panelCommand(pkg('acme.a'), 'acme.a.side.close')).toEqual({ value: undefined });
    expect(closed).toEqual(['side']);
    expect(screen.panelCommand(pkg('acme.a'), 'acme.a.go')).toBeNull();
  });

  it('draws only panels the manifest declares, and says so when the page code never drew one', () => {
    const { screen } = page();
    const raw = screen.raw(pkg('acme.a'), () => true);
    expect(raw.panel('acme.a.other', () => {})).toMatchObject({
      error: { code: 'invalid-args', message: "acme.a.other is not one of acme.a's panels. Declare it in the manifest's panels." },
    });
    expect(raw.place({ place: 'panel', id: 'acme.b.side' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(screen.panelCommand(pkg('acme.a'), 'acme.a.side.show')).toEqual({
      error: { code: 'no-handler', message: 'acme.a.side has no code in this tab: the package did not hand it to cadflow.screen.panel.' },
    });
  });

  it('still takes a panel away by its command or close button when what runs as it closes throws, and logs the error', () => {
    const { screen, hosts, sent } = page();
    const raw = screen.raw(pkg('acme.a'), () => true);
    raw.place({ place: 'panel', id: 'acme.a.side' }, () => {
      throw new Error('gone');
    });
    expect(screen.panelCommand(pkg('acme.a'), 'acme.a.side.close')).toEqual({ value: undefined });
    expect(hosts.size).toBe(0);
    expect(sent.filter((m) => m.type === 'log').at(-1)).toMatchObject({ package: 'acme.a', level: 'error', message: expect.stringContaining('gone') });
    // The close button goes the same way.
    const id = (
      raw.place({ place: 'panel', id: 'acme.a.side' }, () => {
        throw new Error('again');
      }) as { value: string }
    ).value;
    raw.close(id);
    expect(hosts.size).toBe(0);
    expect(sent.filter((m) => m.type === 'log').at(-1)).toMatchObject({
      level: 'error',
      message: 'Side closed, but what acme.a runs as it closes failed: again',
    });
  });

  it('refuses a second copy of a panel that is already open', () => {
    const { screen, hosts } = page();
    const raw = screen.raw(pkg('acme.a'), () => true);
    raw.place({ place: 'panel', id: 'acme.a.side' });
    expect(raw.place({ place: 'panel', id: 'acme.a.side' })).toMatchObject({ error: { code: 'invalid-args', message: 'acme.a.side is already open.' } });
    expect(hosts.size).toBe(1);
  });

  it('lets one package hold the keyboard and pointer at a time, and Esc gives them back', () => {
    const { screen, event } = page();
    const told: ScreenInput[] = [];
    const a = screen.raw(pkg('acme.a'), () => true);
    const b = screen.raw(pkg('acme.b'), () => true);
    expect(a.take((e) => told.push(e))).toEqual({ value: undefined });
    expect(b.take(() => {})).toEqual({ error: { code: 'busy', message: 'acme.a holds the keyboard and pointer. Esc gives them back.' } });
    // The package hears at once what is under the pointer, before the pointer moves.
    expect(told).toEqual([{ type: 'over', id: 'JHK' }]);
    // Keys reach the package and are kept from Onshape.
    expect(event('keydown', { key: 'r', code: 'KeyR' })).toBe(true);
    expect(told.at(-1)).toEqual({ type: 'key', key: 'r', code: 'KeyR', shift: false, ctrl: false, alt: false, meta: false, repeat: false });

    expect(event('keydown', { key: 'Escape' })).toBe(true);
    expect(told.at(-1)).toEqual({ type: 'end' });
    // Onshape gets its keys again, and the other package may take input.
    expect(event('keydown', { key: 'r' })).toBe(false);
    expect(b.take(() => {})).toEqual({ value: undefined });
  });

  it('takes left clicks and drags over the view, and leaves the rest to Onshape', () => {
    const { screen, event } = page();
    const told: ScreenInput[] = [];
    screen.raw(pkg('acme.a'), () => true).take((e) => told.push(e));
    expect(event('pointermove')).toBe(false);
    expect(event('pointerdown', { button: 2 })).toBe(false);
    expect(event('pointerdown', { x: 900 })).toBe(false);
    expect(event('keydown', { key: 'a', onHost: true })).toBe(false);
    expect(event('pointerdown')).toBe(true);
    expect(event('pointerup', { x: 102 })).toBe(true);
    expect(told.filter((e) => e.type === 'pointer').map((e) => (e as { phase: string }).phase)).toEqual(['move', 'down', 'up', 'click']);
    // A click says what Onshape shows under the pointer as it happens, not what it said a task before.
    expect(told.at(-1)).toEqual({ type: 'pointer', phase: 'click', x: 102, y: 100, over: 'JHK' });
  });

  it("turns off only the failed package's interface, and says so", () => {
    const { screen, hosts, toolbars, sent } = page();
    const a = screen.raw(pkg('acme.a'), () => true);
    const b = screen.raw(pkg('acme.b'), () => true);
    a.place({ place: 'panel', id: 'acme.a.side' });
    b.place({ place: 'panel', id: 'acme.b.float' });
    a.toolbar([{ command: 'acme.a.go', icon: 'ruler' }]);
    a.take(() => {});
    a.failed('Cannot read properties of undefined', 'at Panel');
    expect([...hosts.values()]).toEqual(['top-left']);
    expect(toolbars['acme.a']).toEqual([]);
    expect(b.take(() => {})).toEqual({ value: undefined });
    expect(a.place({ place: 'panel', id: 'acme.a.side' })).toMatchObject({ error: { code: 'screen-off' } });
    expect(sent).toContainEqual({ type: 'screenFailed', package: 'acme.a', revision: 1, message: 'Cannot read properties of undefined' });
  });

  it("puts only the package's own commands in Onshape's toolbar, and takes them away when it stops", () => {
    const { screen, toolbars, runs, sent, working } = page();
    const a = screen.raw(pkg('acme.a'), () => true);
    expect(a.toolbar([{ command: 'acme.b.go', icon: 'ruler' }])).toMatchObject({ error: { code: 'invalid-args' } });
    expect(a.toolbar([{ command: 'acme.a.go', icon: 'nope' }])).toMatchObject({ error: { code: 'invalid-args' } });
    expect(a.toolbar([{ command: 'acme.a.go', icon: 'ruler' }])).toEqual({ value: undefined });
    expect(toolbars['acme.a']).toEqual([{ command: 'acme.a.go', title: 'Go', svg: expect.stringContaining('<path d="M0 0"/>') }]);
    runs[0]!('acme.a.go');
    runs[0]!('acme.b.go');
    // While programs' work runs in the tab, a click, which the package's own code can make, says whose it may be.
    working.programs = ['p1'];
    runs[0]!('acme.a.go');
    expect(sent.filter((m) => m.type === 'runCommand')).toEqual([
      { type: 'runCommand', package: 'acme.a', command: 'acme.a.go' },
      { type: 'runCommand', package: 'acme.a', command: 'acme.a.go', outside: ['p1'] },
    ]);
    a.topRow({ text: '3 holes', icon: 'ruler', command: 'acme.a.go' });
    screen.stop('acme.a');
    expect(toolbars['acme.a']).toEqual([]);
    expect(sent.at(-1)).toEqual({ type: 'topRow', package: 'acme.a', item: null });
  });
});

describe("PageScreen, a package's dialog rows", () => {
  it("puts a package's row in each dialog it asked for as the dialog opens, and takes it away as the dialog goes or the package stops", async () => {
    const { screen, hosts, dialogs, watched } = page();
    const a = screen.raw(pkg('acme.a'), () => true);
    expect(a.dialogRow({ feature: 'extrude', after: 'depth"]' }, () => {})).toMatchObject({ error: { code: 'invalid-args' } });
    expect(a.dialogRow({ feature: [] }, () => {})).toMatchObject({ error: { code: 'invalid-args' } });
    expect(a.dialogRow({ feature: 'extrude' }, 'draw' as never)).toMatchObject({ error: { code: 'invalid-args' } });
    expect(dialogs.watcher).toBeNull();
    // What the package's world does with each dialog it is told of: it places its row there.
    const told: unknown[] = [];
    const closed: string[] = [];
    const row = a.dialogRow({ feature: ['extrude', 'revolve'], after: 'depth' }, (dialog) => {
      told.push(dialog);
      const placed = a.place({ place: 'dialog', row: key, dialog: dialog.dialog }, () => closed.push(dialog.dialog));
      if ('value' in placed) a.place({ place: 'dialog', row: key, dialog: 'gone' });
    }) as { value: string };
    const key = row.value;
    expect(dialogs.watcher).not.toBeNull();
    const extrude: Extract<DialogEvent, { type: 'opened' }> = {
      type: 'opened',
      dialog: 'dialog-1',
      open: { feature: 'extrude', featureId: 'F9', isNew: true, parameters: ['depth'] },
    };
    dialogs.open = extrude;
    dialogs.watcher!({ type: 'opened', dialog: 'dialog-0', open: { feature: 'fillet', featureId: 'F2', isNew: true, parameters: ['radius'] } });
    dialogs.watcher!(extrude);
    expect(told).toEqual([{ dialog: 'dialog-1', feature: 'extrude', featureId: 'F9', isNew: true, parameters: ['depth'] }]);
    expect(dialogs.placed).toEqual([{ dialog: 'dialog-1', id: 'h1', after: 'depth' }]);
    expect(hosts.get('h1')).toBe('dialog');
    // A row alone follows Onshape's theme.
    expect(watched).toContain('theme');
    // A dialog that went before its row could be placed leaves no host behind.
    expect([...hosts.keys()]).toEqual(['h1']);
    dialogs.watcher!({ type: 'closed', dialog: 'dialog-1' });
    expect(closed).toEqual(['dialog-1']);
    expect(hosts.size).toBe(0);
    // The toolkit no longer puts back a host that went.
    expect(dialogs.placed).toEqual([]);
    // A row asked for while its dialog is open goes in it too.
    const b = screen.raw(pkg('acme.b'), () => true);
    const late: string[] = [];
    const lateRow = b.dialogRow({}, (dialog) => {
      late.push(dialog.feature);
      b.place({ place: 'dialog', row: lateRow.value, dialog: dialog.dialog });
    }) as { value: string };
    b.dialogRow({ feature: 'fillet' }, (dialog) => late.push(dialog.feature));
    await Promise.resolve();
    expect(late).toEqual(['extrude']);
    expect(hosts.size).toBe(1);
    // A package that stops takes its row out of the dialog still open.
    screen.stop('acme.b');
    expect(hosts.size).toBe(0);
    screen.stop('acme.a');
    expect(dialogs.watcher).toBeNull();
  });
});

describe('PageScreen, giving input back', () => {
  it('keeps the rest of the click that ended a hold from Onshape, as a pick ends', async () => {
    const { screen, event } = page();
    const raw = screen.raw(pkg('acme.a'), () => true);
    raw.take((e) => {
      if (e.type === 'pointer' && e.phase === 'click') raw.release();
    });
    expect(event('pointerdown')).toBe(true);
    expect(event('pointerup')).toBe(true);
    expect(event('mouseup')).toBe(true);
    expect(event('click')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(event('click')).toBe(false);
  });
});

describe('PageScreen, Esc', () => {
  it("gives input back even when the focus is in the package's own interface, and keeps nothing after", async () => {
    const { screen, event } = page();
    const told: ScreenInput[] = [];
    screen.raw(pkg('acme.a'), () => true).take((e) => told.push(e));
    expect(event('keydown', { key: 'Escape', onHost: true })).toBe(true);
    expect(told).toEqual([{ type: 'over', id: 'JHK' }, { type: 'end' }]);
    // A right-click straight after goes to Onshape, which opens its menu on the release.
    expect(event('mouseup', { button: 2 })).toBe(false);
    expect(event('click')).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe('PageScreen, council round 1', () => {
  it('makes room for a side panel and places its layer once the toolkit is ready, when it was not as the panel showed', () => {
    const rooms: number[] = [];
    let placed = 0;
    let kit: OnshapeScreen | null = null;
    const dom = {
      host: () => 'h1',
      remove: () => {},
      layout: () => {},
      at: () => {},
      float: () => {},
      theme: () => {},
      input: () => () => {},
      pointer: () => () => {},
      resized: () => () => {},
      typing: () => {},
      beside: () => {},
    };
    const screen = new PageScreen({ dom, kit: () => kit, hover: () => null, icons: () => null, send: () => {} });
    screen.raw(pkg('acme.a'), () => true).place({ place: 'panel', id: 'acme.a.side' });
    kit = {
      rects: () => ({ view: null, document: null }),
      theme: () => 'light',
      watch: () => null,
      layer: () => void placed++,
      project: () => [],
      makeRoom: (width: number) => (rooms.push(width), true),
    } as unknown as OnshapeScreen;
    screen.toolkitReady();
    expect(rooms).toEqual([320]);
    expect(placed).toBeGreaterThan(0);
  });

  it('ends a hold when the interface fails, so a pick or question waiting on the person ends too', () => {
    const { screen } = page();
    const told: ScreenInput[] = [];
    const a = screen.raw(pkg('acme.a'), () => true);
    a.take((e) => told.push(e));
    a.failed('Broke', '');
    expect(told).toEqual([{ type: 'over', id: 'JHK' }, { type: 'end' }]);
  });

  it('takes the pointer only where there is a 3D view, and the keyboard alone anywhere', () => {
    const dom = {
      host: () => 'h1',
      remove: () => {},
      layout: () => {},
      at: () => {},
      float: () => {},
      theme: () => {},
      input: () => () => {},
      pointer: () => () => {},
      resized: () => () => {},
      typing: () => {},
      beside: () => {},
    };
    const kit = {
      rects: () => ({ view: null, document: null }),
      theme: () => 'light',
      watch: () => null,
      hovered: () => null,
      layer: () => {},
    } as unknown as OnshapeScreen;
    const screen = new PageScreen({ dom, kit: () => kit, hover: () => null, icons: () => null, send: () => {} });
    const a = screen.raw(pkg('acme.a'), () => true);
    expect(a.take(() => {})).toMatchObject({ error: { code: 'wrong-place' } });
    expect(a.take(() => {}, false)).toEqual({ value: undefined });
  });

  it('gives input back when the person moves to another tab of the document, and shows a point only in its own', () => {
    let element = 'ps1';
    const shown: boolean[] = [];
    const dom = {
      host: () => 'h1',
      remove: () => {},
      layout: () => {},
      at: (_id: string, _x: number, _y: number, on: boolean) => shown.push(on),
      float: () => {},
      theme: () => {},
      input: () => () => {},
      pointer: () => () => {},
      resized: () => () => {},
      typing: () => {},
      beside: () => {},
    };
    const kit = {
      rects: () => ({ view: { left: 0, top: 0, width: 800, height: 600 }, document: null }),
      theme: () => 'light',
      watch: () => null,
      hovered: () => null,
      layer: () => {},
      project: (points: number[][]) => points.map(() => ({ x: 10, y: 10 })),
      makeRoom: () => true,
    } as unknown as OnshapeScreen;
    const screen = new PageScreen({ dom, kit: () => kit, hover: () => null, icons: () => null, send: () => {}, element: () => element });
    const told: ScreenInput[] = [];
    const a = screen.raw(pkg('acme.a'), () => true);
    a.place({ place: 'point', at: [0, 0, 0] });
    a.take((e) => told.push(e));
    element = 'ps2';
    screen.placeChanged();
    expect(told).toEqual([{ type: 'over', id: null }, { type: 'end' }]);
    expect(shown.at(0)).toBe(true);
    expect(shown.at(-1)).toBe(false);
  });
});

describe('PageScreen, a box beside something', () => {
  const view = { left: 100, top: 50, width: 800, height: 600 };
  const id = (answer: unknown) => (answer as { value: string }).value;

  it('opens beside the bounds of the points in the view, measured from its corner, or beside the pointer with no points', () => {
    const { screen, boxes, pointer } = page(view);
    const a = screen.raw(pkg('acme.a'), () => true);
    expect(boxes.get(id(a.place({ place: 'beside', at: [] })))).toEqual({ left: 200, top: 150, right: 200, bottom: 150 });
    const points: [number, number, number][] = [
      [400, 250, 0],
      [460, 220, 0],
      [0, 0, -1],
    ];
    expect(boxes.get(id(a.place({ place: 'beside', at: [points] })))).toEqual({ left: 300, top: 170, right: 360, bottom: 200 });
    // Points the view does not show, or with no room at either side, leave it by the pointer.
    const edge: [number, number, number][] = [
      [150, 250, 0],
      [860, 220, 0],
    ];
    const away: [number, number, number][][] = [[[0, 0, -1]], [[1200, 250, 0]], [[400, -300, 0]], [[400, 900, 0]], edge];
    for (const points of away) expect(boxes.get(id(a.place({ place: 'beside', at: [points] })))).toEqual({ left: 200, top: 150, right: 200, bottom: 150 });
    // A line past the corner of the view, which its bounds reach into, and one the view shows a part of.
    const [past, across] = [
      [
        [-100, 150, 0],
        [200, -150, 0],
      ],
      [
        [0, 250, 0],
        [300, -50, 0],
      ],
    ] as [number, number, number][][];
    expect(boxes.get(id(a.place({ place: 'beside', at: [past!] })))).toEqual({ left: 200, top: 150, right: 200, bottom: 150 });
    expect(boxes.get(id(a.place({ place: 'beside', at: [across!] })))).toEqual({ left: 0, top: 0, right: 100, bottom: 100 });
    // Two points off opposite edges of the view, which shows neither.
    const apart = [[[150, -100, 0]], [[150, 900, 0]]] as [number, number, number][][];
    expect(boxes.get(id(a.place({ place: 'beside', at: apart })))).toEqual({ left: 200, top: 150, right: 200, bottom: 150 });
    // With no pointer either, it stands in the middle of the view.
    pointer.at = null;
    for (const things of [[], [edge], [[[0, 0, -1]]], [[[400, -300, 0]]]] as [number, number, number][][][])
      expect(boxes.get(id(a.place({ place: 'beside', at: things })))).toBeNull();
  });

  it('stays where it opened as the view turns, and closes, telling its package, when another tab of the document shows', () => {
    const { screen, hosts, boxes } = page(view);
    const a = screen.raw(pkg('acme.a'), () => true);
    let told = 0;
    const box = id(a.place({ place: 'beside', at: [[[400, 250, 0]]] }, () => told++));
    boxes.clear();
    screen.toolkitReady();
    expect([hosts.has(box), boxes.size, told]).toEqual([true, 0, 0]);
    screen.placeChanged();
    expect([hosts.has(box), told]).toEqual([false, 1]);
  });

  it('closes each box once as another tab shows, even one whose package opens another as it closes', () => {
    const { screen, hosts } = page(view);
    const a = screen.raw(pkg('acme.a'), () => true);
    let opened = 0;
    const open = (): string => {
      if (++opened > 5) throw new Error('It never ends.');
      return id(a.place({ place: 'beside', at: [] }, () => void open()));
    };
    const box = open();
    screen.placeChanged();
    expect([hosts.has(box), opened, hosts.size]).toEqual([false, 2, 1]);
  });

  it('goes when its own package closes it, even when what runs as it closes throws', () => {
    const { screen, hosts, sent } = page(view);
    const a = screen.raw(pkg('acme.a'), () => true);
    const box = id(
      a.place({ place: 'beside', at: [] }, () => {
        throw new Error('no draft');
      }),
    );
    screen.raw(pkg('acme.b'), () => true).close(box);
    expect(hosts.has(box)).toBe(true);
    a.close(box);
    expect(hosts.has(box)).toBe(false);
    expect(sent).toContainEqual(expect.objectContaining({ type: 'log', package: 'acme.a', level: 'error', message: expect.stringContaining('no draft') }));
  });
});

describe('standBeside', () => {
  const room = { width: 800, height: 600 };
  const size = { width: 320, height: 140 };
  const point = (x: number, y: number) => ({ left: x, top: y, right: x, bottom: y });

  it('stands in the upper middle beside nothing', () => {
    expect(standBeside(room, null, size)).toMatchObject({ x: (room.width - size.width) / 2, y: room.height / 4 });
  });

  it('stands to the right, level with the top, clear of what it is beside', () => {
    expect(standBeside(room, point(200, 150), size)).toMatchObject({ x: 216, y: 150 });
    expect(standBeside(room, { left: 100, top: 90, right: 200, bottom: 190 }, size)).toMatchObject({ x: 216, y: 90 });
  });

  it('goes to the left with no room on the right, and moves up from the bottom as it grows', () => {
    expect(standBeside(room, point(700, 150), size)).toMatchObject({ x: 364, y: 150 });
    expect(standBeside(room, point(200, 590), size)).toMatchObject({ x: 216, y: 452 });
    expect(standBeside(room, point(200, 590), { ...size, height: 200 })).toMatchObject({ x: 216, y: 392 });
  });

  it('goes below or above with no room at either side, and never leaves the view', () => {
    const wide = { left: 100, top: 100, right: 700, bottom: 200 };
    expect(standBeside(room, wide, size)).toMatchObject({ x: 100, y: 216 });
    expect(standBeside(room, { ...wide, top: 300, bottom: 560 }, size)).toMatchObject({ x: 100, y: 144 });
    expect(standBeside(room, { left: -50, top: -50, right: 900, bottom: 700 }, size)).toMatchObject({ x: 8, y: 8 });
    expect(standBeside({ width: 300, height: 100 }, point(150, 50), size)).toMatchObject({ x: 8, y: 8 });
  });

  it('keeps the side it opened at as it grows, so the text does not jump from under the person', () => {
    const narrow = { width: 640, height: 600 };
    const { side, y } = standBeside(narrow, point(320, 350), size);
    expect([side, y]).toEqual(['below', 366]);
    expect(standBeside(narrow, point(320, 350), { ...size, height: 240 }, side)).toMatchObject({ side, y: 352 });
    expect(standBeside(narrow, point(320, 350), { ...size, height: 240 })).toMatchObject({ side: 'above', y: 94 });
  });
});
