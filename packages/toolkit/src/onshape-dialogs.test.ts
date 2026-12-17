import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageWorld, type ToolkitCheck } from './onshape-base.ts';
import { dialogsKit, type DialogEvent } from './onshape-dialogs.ts';

// A page with a feature dialog as Onshape draws one: rows, each a parameter.
// What Onshape's real dialogs are like is checked against the page by the onshape-dialogs scenario.
interface Node {
  attributes: Record<string, string>;
  children: Node[];
  parent: Node | null;
  classes: string[];
  /** What cadflow set on it. */
  style: Record<string, string>;
}
function page() {
  const node = (classes: string[] = [], attributes: Record<string, string> = {}): Node => ({ attributes, children: [], parent: null, classes, style: {} });
  const body = node();
  const all = (from: Node): Node[] => from.children.flatMap((child) => [child, ...all(child)]);
  const matches = (target: Node, selector: string) => {
    if (selector === '#feature-dialog') return target.attributes.id === 'feature-dialog';
    if (selector === '.os-parameter-list-item[data-parameter-id]') return target.classes.includes('row');
    const host = /^\[data-cadflow-screen="(.+)"\]$/.exec(selector);
    if (host) return target.attributes['data-cadflow-screen'] === host[1];
    return false;
  };
  const connected = (target: Node): boolean => target === body || (target.parent !== null && connected(target.parent));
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
    document: {
      body: wrap(body),
      documentElement: wrap(body),
      querySelector: (selector: string) => (wrap(body) as { querySelector: (s: string) => unknown }).querySelector(selector),
      querySelectorAll: (selector: string) => (wrap(body) as { querySelectorAll: (s: string) => unknown[] }).querySelectorAll(selector),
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
  return {
    root,
    changed,
    /** Opens a dialog, empty as Onshape first shows it; `draw` gives it its rows. */
    open(type: string, id: string, parameters: string[] | null) {
      feature = { getFeatureType: () => type, getFeatureId: () => id, getIsNewFeature: () => true, ...(parameters ? { parameters: parameters.map((p) => ({ getParameterId: () => p })) } : {}) };
      dialog = node([], { id: 'feature-dialog', 'feature-type': type });
      dialog.parent = body;
      body.children.push(dialog);
      change();
    },
    draw(parameters: string[]) {
      const list = node();
      list.parent = dialog;
      dialog!.children.push(list);
      for (const parameter of parameters) {
        const row = node(['row'], { 'data-parameter-id': parameter });
        row.parent = list;
        list.children.push(row);
      }
      change();
    },
    /** Onshape makes the dialog's rows anew, as Solid to Thin does: the old list goes. */
    rebuild(parameters: string[]) {
      dialog!.children = [];
      this.draw(parameters);
    },
    /** The open feature's parameters, as Onshape gives them, with nothing in the page changing. */
    parameters(parameters: string[]) {
      feature!.parameters = parameters.map((p) => ({ getParameterId: () => p }));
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

    // A dialog whose rows are not its feature's is not one cadflow knows: its watchers never hear
    // of it, and once it has had time to take its shape, the dialogs turn off and the person is told once.
    shown.open('fillet', 'F10', ['radius']);
    shown.draw(['edges']);
    vi.advanceTimersByTime(3000);
    expect(lost).toEqual([{ piece: 'dialogShape', ok: false, message: "The fillet feature opened, but its dialog's rows were not found." }]);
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
    shown.draw(['length']);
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
    shown.rebuild(['edges']);
    vi.advanceTimersByTime(3000);
    expect(lost.map((check) => check.message)).toEqual(["The fillet feature opened, but its dialog's rows were not found."]);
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
});
