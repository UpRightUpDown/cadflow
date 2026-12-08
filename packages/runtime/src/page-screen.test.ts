import { describe, expect, it } from 'vitest';
import type { PageMessage, PagePackage } from '@cadflow/contracts/page';
import type { OnshapeScreen } from '@cadflow/toolkit/onshape-screen';
import { PageScreen, type DomInput, type PageDom } from './page-screen.ts';
import type { ScreenInput } from './screen-types.ts';

const pkg = (id: string): PagePackage => ({ id, name: id, revision: 1, code: '', file: '', settings: {}, functions: [], events: [], needs: [], commands: [{ id: `${id}.go`, title: 'Go' }] });

// A page with a 3D view at (0, 0) to (800, 600), and what the screen did to it.
function page() {
  const hosts = new Map<string, string>();
  let input: ((event: DomInput) => boolean) | null = null;
  const toolbars: Record<string, unknown[]> = {};
  const runs: ((command: string) => void)[] = [];
  const sent: PageMessage[] = [];
  let next = 1;
  const dom: PageDom = {
    host: (slot) => {
      const id = `h${next++}`;
      hosts.set(id, slot);
      return id;
    },
    remove: (id) => hosts.delete(id),
    layout: () => {},
    at: () => {},
    theme: () => {},
    input: (fn) => {
      input = fn;
      return () => (input = null);
    },
    pointer: () => () => {},
    resized: () => () => {},
  };
  const kit: Partial<OnshapeScreen> = {
    rects: () => ({ view: { left: 0, top: 0, width: 800, height: 600 }, document: { left: 0, top: 40, width: 800, height: 560 } }),
    theme: () => 'light',
    watch: () => null,
    project: (points) => points.map(() => ({ x: 10, y: 10 })),
    makeRoom: () => true,
    toolbar: (owner, entries, run) => {
      toolbars[owner] = entries;
      runs.push(run);
      return { value: undefined };
    },
    menu: () => ({ value: undefined }),
  };
  const screen = new PageScreen({ dom, kit: () => kit as OnshapeScreen, hover: () => null, icons: (name) => (name === 'ruler' ? [['path', { d: 'M0 0' }]] : null), send: (message) => sent.push(message) });
  const event = (kind: DomInput['kind'], more: Partial<DomInput> = {}) =>
    input?.({ kind, key: '', code: '', shift: false, ctrl: false, alt: false, meta: false, repeat: false, x: 100, y: 100, button: 0, buttons: 0, onHost: false, ...more }) ?? false;
  return { screen, hosts, toolbars, runs, sent, event };
}

describe('PageScreen', () => {
  it('lets one package hold the keyboard and pointer at a time, and Esc gives them back', () => {
    const { screen, event } = page();
    const told: ScreenInput[] = [];
    const a = screen.raw(pkg('acme.a'), () => true);
    const b = screen.raw(pkg('acme.b'), () => true);
    expect(a.take((e) => told.push(e))).toEqual({ value: undefined });
    expect(b.take(() => {})).toEqual({ error: { code: 'busy', message: 'acme.a holds the keyboard and pointer. Esc gives them back.' } });

    // Keys reach the package and are kept from Onshape.
    expect(event('keydown', { key: 'r', code: 'KeyR' })).toBe(true);
    expect(told).toEqual([{ type: 'key', key: 'r', code: 'KeyR', shift: false, ctrl: false, alt: false, meta: false, repeat: false }]);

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
  });

  it("turns off only the failed package's interface, and says so", () => {
    const { screen, hosts, toolbars, sent } = page();
    const a = screen.raw(pkg('acme.a'), () => true);
    const b = screen.raw(pkg('acme.b'), () => true);
    a.place({ place: 'side' });
    b.place({ place: 'float', corner: 'top-left' });
    a.toolbar([{ command: 'acme.a.go', icon: 'ruler' }]);
    a.take(() => {});
    a.failed('Cannot read properties of undefined', 'at Panel');
    expect([...hosts.values()]).toEqual(['top-left']);
    expect(toolbars['acme.a']).toEqual([]);
    expect(b.take(() => {})).toEqual({ value: undefined });
    expect(a.place({ place: 'side' })).toMatchObject({ error: { code: 'screen-off' } });
    expect(sent).toContainEqual({ type: 'screenFailed', package: 'acme.a', revision: 1, message: 'Cannot read properties of undefined' });
  });

  it("puts only the package's own commands in Onshape's toolbar, and takes them away when it stops", () => {
    const { screen, toolbars, runs, sent } = page();
    const a = screen.raw(pkg('acme.a'), () => true);
    expect(a.toolbar([{ command: 'acme.b.go', icon: 'ruler' }])).toMatchObject({ error: { code: 'invalid-args' } });
    expect(a.toolbar([{ command: 'acme.a.go', icon: 'nope' }])).toMatchObject({ error: { code: 'invalid-args' } });
    expect(a.toolbar([{ command: 'acme.a.go', icon: 'ruler' }])).toEqual({ value: undefined });
    expect(toolbars['acme.a']).toEqual([{ command: 'acme.a.go', title: 'Go', svg: expect.stringContaining('<path d="M0 0"/>') }]);
    runs[0]!('acme.a.go');
    runs[0]!('acme.b.go');
    expect(sent.filter((m) => m.type === 'runCommand')).toEqual([{ type: 'runCommand', package: 'acme.a', command: 'acme.a.go' }]);
    a.topRow({ text: '3 holes', icon: 'ruler', command: 'acme.a.go' });
    screen.stop('acme.a');
    expect(toolbars['acme.a']).toEqual([]);
    expect(sent.at(-1)).toEqual({ type: 'topRow', package: 'acme.a', item: null });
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
  it('gives input back even when the focus is in the package\'s own interface, and keeps nothing after', async () => {
    const { screen, event } = page();
    const told: ScreenInput[] = [];
    screen.raw(pkg('acme.a'), () => true).take((e) => told.push(e));
    expect(event('keydown', { key: 'Escape', onHost: true })).toBe(true);
    expect(told).toEqual([{ type: 'end' }]);
    // A right-click straight after goes to Onshape, which opens its menu on the release.
    expect(event('mouseup', { button: 2 })).toBe(false);
    expect(event('click')).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
