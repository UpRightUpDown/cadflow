import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageWorld, type ToolkitCheck } from './onshape-base.ts';
import { dialogsKit, type DialogEvent } from './onshape-dialogs.ts';
import { screenKit } from './onshape-screen.ts';

// A page with a feature dialog as Onshape draws one: rows, each a parameter, a title and labels.
// What Onshape's real dialogs are like is checked against the page by the onshape-dialogs scenario.
interface Node {
  attributes: Record<string, string>;
  children: Node[];
  parent: Node | null;
  classes: string[];
  /** What the page's computed style says of it, and what cadflow set on it. */
  computed: Record<string, string>;
  style: Record<string, string>;
}
function page() {
  const node = (classes: string[] = [], attributes: Record<string, string> = {}, computed: Record<string, string> = {}): Node => ({ attributes, children: [], parent: null, classes, computed, style: {} });
  const body = node();
  const head = node();
  const all = (from: Node): Node[] => from.children.flatMap((child) => [child, ...all(child)]);
  const matches = (target: Node, selector: string) => {
    if (selector === '#feature-dialog') return target.attributes.id === 'feature-dialog';
    if (selector === '.os-parameter-list-item[data-parameter-id]') return target.classes.includes('row');
    if (selector === '.ns-dialog-title') return target.classes.includes('title');
    if (selector.startsWith(':is(.os-param-label')) return target.classes.includes('label');
    const host = /^\[data-cadflow-screen="(.+)"\]$/.exec(selector);
    if (host) return target.attributes['data-cadflow-screen'] === host[1];
    const style = /^\[data-cadflow-style="(.+)"\]$/.exec(selector);
    if (style) return target.attributes['data-cadflow-style'] === style[1];
    return false;
  };
  const connected = (target: Node): boolean => target === body || target === head || (target.parent !== null && connected(target.parent));
  // One wrapper per node, as a page gives one element for each.
  const wrapped = new WeakMap<Node, unknown>();
  const wrap = (target: Node): unknown => {
    if (!wrapped.has(target)) wrapped.set(target, make(target));
    return wrapped.get(target);
  };
  const make = (target: Node): unknown => ({
    get isConnected() {
      return connected(target);
    },
    contains: (other: { node: Node }) => other.node === target || all(target).includes(other.node),
    getAttribute: (name: string) => target.attributes[name] ?? null,
    setAttribute: (name: string, value: string) => (target.attributes[name] = value),
    querySelector: (selector: string) => {
      const found = all(target).find((n) => matches(n, selector));
      return found ? wrap(found) : null;
    },
    querySelectorAll: (selector: string) => all(target).filter((n) => matches(n, selector)).map(wrap),
    get parentElement() {
      return target.parent ? wrap(target.parent) : null;
    },
    style: target.style,
    get nextElementSibling() {
      const siblings = target.parent?.children ?? [];
      const next = siblings[siblings.indexOf(target) + 1];
      return next ? wrap(next) : null;
    },
    after: (...nodes: { node: Node }[]) => {
      const siblings = target.parent!.children;
      for (const [index, { node: moved }] of nodes.entries()) {
        moved.parent?.children.splice(moved.parent.children.indexOf(moved), 1);
        moved.parent = target.parent;
        siblings.splice(siblings.indexOf(target) + 1 + index, 0, moved);
      }
    },
    append: (...nodes: { node: Node }[]) => {
      for (const { node: moved } of nodes) {
        moved.parent = target;
        target.children.push(moved);
      }
    },
    remove: () => {
      target.parent?.children.splice(target.parent.children.indexOf(target), 1);
      target.parent = null;
    },
    set textContent(text: string) {
      target.attributes.text = text;
    },
    set className(name: string) {
      target.classes = name.split(' ');
    },
    node: target,
  });
  const changed = new Set<() => void>();
  const change = () => {
    for (const fn of changed) fn();
  };
  let feature: { getFeatureType: () => string; getFeatureId: () => string; getIsNewFeature: () => boolean; parameters?: { getParameterId: () => string }[] } | null = null;
  const root = {
    getComputedStyle: ({ node: target }: { node: Node }) => ({ position: 'static', zIndex: 'auto', padding: '0px', ...target.computed }),
    document: {
      body: wrap(body),
      documentElement: wrap(body),
      head: wrap(head),
      querySelector: (selector: string) => (wrap(body) as { querySelector: (s: string) => unknown }).querySelector(selector) ?? (wrap(head) as { querySelector: (s: string) => unknown }).querySelector(selector),
      querySelectorAll: (selector: string) => [...(wrap(body) as { querySelectorAll: (s: string) => unknown[] }).querySelectorAll(selector), ...(wrap(head) as { querySelectorAll: (s: string) => unknown[] }).querySelectorAll(selector)],
      createElement: () => wrap(node()),
    },
    MutationObserver: class {
      constructor(readonly fn: () => void) {}
      observe() {
        changed.add(this.fn);
      }
      disconnect() {
        changed.delete(this.fn);
      }
    },
    btTs: { ui: { controller: { documentcontroller: { Controller: { getOpenDocumentController: () => ({ getActiveFeatureController: () => (feature ? { featureModel: feature } : null) }) } } } } },
  };
  let dialog: Node | null = null;
  // Where Onshape puts each dialog it makes: its z-index, and the padding of each row.
  const holder = node([], {}, { position: 'fixed', zIndex: '1002' });
  holder.parent = body;
  body.children.push(holder);
  // The dialog stacks inside it, at a level of its own that counts only within it.
  let positioned: Record<string, string> = { position: 'relative', zIndex: '1' };
  return {
    root,
    changed,
    /** Opens a dialog, empty as Onshape first shows it; `draw` gives it its rows, a title and labels, which `shape` can leave out. */
    open(type: string, id: string, parameters: string[] | null) {
      feature = { getFeatureType: () => type, getFeatureId: () => id, getIsNewFeature: () => true, ...(parameters ? { parameters: parameters.map((p) => ({ getParameterId: () => p })) } : {}) };
      dialog = node([], { id: 'feature-dialog', 'feature-type': type }, { ...positioned });
      dialog.parent = holder;
      holder.children.push(dialog);
      change();
    },
    draw(parameters: string[], shape: { title?: boolean; labels?: boolean } = {}) {
      const list = node();
      list.parent = dialog;
      dialog!.children.push(list);
      if (shape.title !== false) dialog!.children.push({ ...node(['title']), parent: dialog });
      for (const parameter of parameters) {
        const row = node(['row'], { 'data-parameter-id': parameter });
        row.parent = list;
        if (shape.labels !== false) row.children.push({ ...node(['label']), parent: row });
        list.children.push(row);
      }
      change();
    },
    /** Onshape makes the dialog's rows anew, as Solid to Thin does: the old list goes. */
    rebuild(parameters: string[], shape: { title?: boolean; labels?: boolean } = {}) {
      dialog!.children = [];
      this.draw(parameters, shape);
    },
    /** The open feature's parameters, as Onshape gives them, with nothing in the page changing. */
    parameters(parameters: string[]) {
      feature!.parameters = parameters.map((p) => ({ getParameterId: () => p }));
    },
    /** Onshape restyles its dialogs, as a release might: where they stack, or, with null, not yet. */
    restyle(zIndex: string | null) {
      holder.computed.position = zIndex === null ? 'static' : 'fixed';
      holder.computed.zIndex = zIndex ?? 'auto';
      positioned = zIndex === null ? {} : { position: 'relative', zIndex: '1' };
      if (dialog) dialog.computed = { ...positioned };
    },
    /** The padding cadflow gave one of its hosts. */
    padding: (id: string) => all(body).find((n) => n.attributes['data-cadflow-screen'] === id)?.style.padding,
    /** Onshape's active feature becomes another, while the dialog in the page stays as it was. */
    switchTo(type: string, id: string) {
      feature = { getFeatureType: () => type, getFeatureId: () => id, getIsNewFeature: () => true, parameters: [] };
      change();
    },
    /** cadflow takes one of its hosts away, as the page's DOM does. */
    drop(id: string) {
      const found = all(body).find((n) => n.attributes['data-cadflow-screen'] === id)!;
      found.parent!.children.splice(found.parent!.children.indexOf(found), 1);
      found.parent = null;
      change();
    },
    /** The feature is accepted: its dialog goes, and Onshape lets go of the feature later. */
    accept() {
      dialog?.parent?.children.splice(dialog.parent.children.indexOf(dialog), 1);
      dialog = null;
      change();
    },
    close() {
      feature = null;
      dialog?.parent?.children.splice(dialog.parent.children.indexOf(dialog), 1);
      if (dialog) dialog.parent = null;
      dialog = null;
      change();
    },
    /** One of cadflow's host elements, in its own layer, as the page's DOM makes it. */
    host(id: string) {
      const made = node([], { 'data-cadflow-screen': id });
      made.parent = body;
      body.children.push(made);
    },
    /** What the dialog holds, in order: each row's parameter, and each host. */
    order: () => (dialog ? all(dialog).flatMap((n) => (n.classes.includes('row') ? [n.attributes['data-parameter-id']] : n.attributes['data-cadflow-screen'] ? [`host ${n.attributes['data-cadflow-screen']}`] : [])) : []),
    styles: () => head.children.map((n) => `${n.attributes['data-cadflow-style']}: ${n.attributes.text}`),
  };
}

describe('dialogsKit', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('tells each feature dialog once its rows show and again as it goes, and checks each has the parts cadflow relies on', () => {
    const shown = page();
    const world = pageWorld(shown.root);
    const lost: ToolkitCheck[] = [];
    world.lost((check) => lost.push(check));
    const dialogs = dialogsKit(world);
    const heard: DialogEvent[] = [];
    const stop = dialogs.watch((event) => heard.push(event));
    shown.open('extrude', 'F9', ['depth', 'symmetric']);
    vi.advanceTimersByTime(100);
    shown.draw(['depth', 'symmetric']);
    const opened = { type: 'opened', dialog: 'dialog-1', open: { feature: 'extrude', featureId: 'F9', isNew: true, parameters: ['depth', 'symmetric'] } };
    expect(dialogs.current()).toEqual(opened);
    // Onshape redraws the rows as the person works: the same dialog.
    shown.draw(['depth']);
    shown.close();
    expect(heard).toEqual([opened, { type: 'closed', dialog: 'dialog-1' }]);
    expect(dialogs.current()).toBeNull();
    vi.advanceTimersByTime(5000);
    expect(lost).toEqual([]);

    // A dialog without a title is not one cadflow knows: its watchers never hear of it, and once
    // it has had time to take its shape, the dialogs turn off and the person is told once.
    shown.open('fillet', 'F10', ['radius']);
    shown.draw(['radius'], { title: false });
    vi.advanceTimersByTime(3000);
    expect(lost).toEqual([{ piece: 'dialogShape', ok: false, message: "The fillet feature opened, but its dialog's title was not found." }]);
    expect(heard).toEqual([opened, { type: 'closed', dialog: 'dialog-1' }]);
    expect(shown.changed.size).toBe(0);
    expect(dialogs.watch(() => {})).toBeNull();
    stop?.();
  });

  it('turns the dialogs off when a feature opens and its dialog never shows', () => {
    const shown = page();
    const world = pageWorld(shown.root);
    const lost: ToolkitCheck[] = [];
    world.lost((check) => lost.push(check));
    const dialogs = dialogsKit(world);
    dialogs.watch(() => {});
    shown.open('extrude', 'F9', ['depth']);
    shown.draw(['length'], { labels: false });
    vi.advanceTimersByTime(3000);
    expect(lost.map((check) => check.message)).toEqual(["The extrude feature opened, but its dialog's rows were not found."]);
  });

  it('tells a dialog that takes its shape with no change to the page, once the shape check looks', () => {
    const shown = page();
    const world = pageWorld(shown.root);
    const lost: ToolkitCheck[] = [];
    world.lost((check) => lost.push(check));
    const dialogs = dialogsKit(world);
    const heard: DialogEvent[] = [];
    dialogs.watch((event) => heard.push(event));
    // The feature's parameters come after its rows, with nothing in the page changing.
    shown.open('extrude', 'F9', null);
    shown.draw(['depth']);
    expect(heard).toEqual([]);
    shown.parameters(['depth']);
    vi.advanceTimersByTime(3000);
    expect(lost).toEqual([]);
    expect(heard).toEqual([{ type: 'opened', dialog: 'dialog-1', open: { feature: 'extrude', featureId: 'F9', isNew: true, parameters: ['depth'] } }]);
  });

  it('closes a dialog already told when Onshape redraws it out of shape, as the dialogs turn off', () => {
    const shown = page();
    const world = pageWorld(shown.root);
    const lost: ToolkitCheck[] = [];
    world.lost((check) => lost.push(check));
    const dialogs = dialogsKit(world);
    const heard: DialogEvent[] = [];
    dialogs.watch((event) => heard.push(event));
    shown.open('fillet', 'F10', ['radius']);
    shown.draw(['radius']);
    expect(heard).toMatchObject([{ type: 'opened', dialog: 'dialog-1' }]);
    shown.rebuild(['radius'], { title: false });
    vi.advanceTimersByTime(3000);
    expect(lost.map((check) => check.message)).toEqual(["The fillet feature opened, but its dialog's title was not found."]);
    expect(heard.at(-1)).toEqual({ type: 'closed', dialog: 'dialog-1' });
  });

  it('watches from before Onshape opens the document, and leaves a feature accepted alone', () => {
    const shown = page();
    const btTs = shown.root.btTs;
    // As a package's code starts, the tab has no document controller yet.
    (shown.root as { btTs?: unknown }).btTs = undefined;
    const world = pageWorld(shown.root);
    const lost: ToolkitCheck[] = [];
    world.lost((check) => lost.push(check));
    const heard: DialogEvent[] = [];
    expect(dialogsKit(world).watch((event) => heard.push(event))).not.toBeNull();
    shown.root.btTs = btTs;
    shown.open('extrude', 'F9', ['depth']);
    shown.draw(['depth']);
    expect(heard).toMatchObject([{ type: 'opened', open: { feature: 'extrude' } }]);
    // Accepted: the dialog goes before Onshape lets go of the feature.
    shown.accept();
    vi.advanceTimersByTime(5000);
    expect(lost).toEqual([]);
    expect(heard.at(-1)).toMatchObject({ type: 'closed' });
  });

  it("puts cadflow's rows back when Onshape makes the dialog's rows anew", () => {
    const shown = page();
    const dialogs = dialogsKit(pageWorld(shown.root));
    dialogs.watch(() => {});
    shown.open('extrude', 'F9', ['depth', 'thickness']);
    shown.draw(['depth']);
    shown.host('a');
    expect(dialogs.place('dialog-1', 'a', 'depth')).toBe(true);
    shown.rebuild(['depth', 'thickness']);
    expect(shown.order()).toEqual(['depth', 'host a', 'thickness']);
    // A host cadflow took away stays away.
    dialogs.forget('a');
    shown.drop('a');
    shown.rebuild(['depth']);
    expect(shown.order()).toEqual(['depth']);
  });

  it("checks a feature whose own dialog never showed, though another's was in the page", () => {
    const shown = page();
    const world = pageWorld(shown.root);
    const lost: ToolkitCheck[] = [];
    world.lost((check) => lost.push(check));
    dialogsKit(world).watch(() => {});
    shown.open('extrude', 'F9', ['depth']);
    shown.draw(['depth']);
    shown.switchTo('fillet', 'F10');
    shown.accept();
    vi.advanceTimersByTime(3000);
    expect(lost.map((check) => check.message)).toEqual(['The fillet feature opened, but its dialog was not found.']);
  });

  it("turns the dialogs off when a feature's parameters cannot be read", () => {
    const shown = page();
    const world = pageWorld(shown.root);
    const lost: ToolkitCheck[] = [];
    world.lost((check) => lost.push(check));
    dialogsKit(world).watch(() => {});
    shown.open('extrude', 'F9', null);
    shown.draw(['depth']);
    vi.advanceTimersByTime(3000);
    expect(lost.map((check) => check.message)).toEqual(["The extrude feature opened, but its feature's parameters were not found."]);
  });

  it("spaces cadflow's row as Onshape spaces its own", () => {
    const shown = page();
    const dialogs = dialogsKit(pageWorld(shown.root));
    dialogs.watch(() => {});
    shown.open('extrude', 'F9', ['depth']);
    shown.draw(['depth']);
    shown.host('a');
    dialogs.place('dialog-1', 'a', 'depth');
    expect(shown.padding('a')).toBe('4px 8px');
  });

  it('reads the level Onshape stacks its dialogs at from each one that opens, and keeps it while none is', () => {
    const shown = page();
    const dialogs = dialogsKit(pageWorld(shown.root));
    expect(dialogs.level()).toBe(1002);
    shown.restyle(null);
    // Until a dialog opens, nothing in the page says; a dialog not yet placed says nothing either.
    shown.open('extrude', 'F9', ['depth']);
    expect(dialogs.level()).toBe(1002);
    shown.restyle('2000');
    expect(dialogs.level()).toBe(2000);
    shown.close();
    expect(dialogs.level()).toBe(2000);
  });

  it("puts cadflow's rows after the row named, or the last row, below rows put there before, and not in a dialog that has gone", () => {
    const shown = page();
    const dialogs = dialogsKit(pageWorld(shown.root));
    const heard: DialogEvent[] = [];
    dialogs.watch((event) => heard.push(event));
    shown.open('extrude', 'F9', ['depth', 'symmetric']);
    shown.draw(['depth', 'symmetric']);
    for (const id of ['a', 'b', 'c']) shown.host(id);
    expect(dialogs.place('dialog-1', 'a', 'depth')).toBe(true);
    expect(dialogs.place('dialog-1', 'b', 'depth')).toBe(true);
    expect(dialogs.place('dialog-1', 'c', 'gone')).toBe(true);
    expect(shown.order()).toEqual(['depth', 'host a', 'host b', 'symmetric', 'host c']);
    shown.close();
    shown.host('d');
    expect(dialogs.place('dialog-1', 'd', null)).toBe(false);
  });

  it('puts checked names as Onshape names them, and refuses a name it does not know', () => {
    const dialogs = dialogsKit(pageWorld(page().root));
    expect(dialogs.names(':--dialog(extrude) :--row(depth) :--label { color: red } :--dialog-title { font-style: italic }')).toEqual({
      value: {
        css: '#feature-dialog[feature-type="extrude"] .os-parameter-list-item[data-parameter-id="depth"] :is(.os-param-label, .os-param-checkbox-label, .os-param-query-list-label) { color: red } .ns-dialog-title { font-style: italic }',
        checked: true,
      },
    });
    expect(dialogs.names('.os-param-label { color: red }')).toEqual({ value: { css: '.os-param-label { color: red }', checked: false } });
    expect(dialogs.names(':--button { color: red }')).toMatchObject({ error: { code: 'invalid-args' } });
    expect(dialogs.names(':--dialog(a"] *) { color: red }')).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it("takes out a package's stylesheet that uses checked names once a dialog is not as cadflow expects, and leaves a raw one", () => {
    const shown = page();
    const world = pageWorld(shown.root);
    const dialogs = dialogsKit(world);
    const screen = screenKit(world, dialogs);
    expect(screen.css('acme', ':--label { color: red }')).toEqual({ value: undefined });
    expect(screen.css('globex', '.os-param-label { color: blue }')).toEqual({ value: undefined });
    expect(screen.css('initech', ':--knob { color: blue }')).toMatchObject({ error: { code: 'invalid-args' } });
    expect(shown.styles()).toEqual(['acme: :is(.os-param-label, .os-param-checkbox-label, .os-param-query-list-label) { color: red }', 'globex: .os-param-label { color: blue }']);
    shown.open('extrude', 'F9', ['depth']);
    vi.advanceTimersByTime(3000);
    expect(shown.styles()).toEqual(['globex: .os-param-label { color: blue }']);
    // While the dialogs are off, a sheet that uses checked names stays out.
    expect(screen.css('acme', ':--label { color: red }')).toEqual({ value: undefined });
    expect(shown.styles()).toEqual(['globex: .os-param-label { color: blue }']);
  });
});
