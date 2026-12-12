import { describe, expect, it } from 'vitest';
import { onshapeScreen } from './onshape-screen.ts';

// A document area as Onshape keeps one: its width set inline.
function area(width: number) {
  const style: Record<string, string> = { width: `${width}px` };
  return {
    style,
    getAttribute: (name: string) => (name === 'style' ? Object.entries(style).map(([key, value]) => `${key}: ${value};`).join(' ') : null),
    getBoundingClientRect: () => ({ left: 0, top: 40, width: Number.parseFloat(style.width ?? '0'), height: 600 }),
  };
}

// A page whose document area the test swaps, and whose changes it announces as the page would.
function page() {
  const state = { current: area(1000) as ReturnType<typeof area> | null };
  const watchers: (() => void)[] = [];
  const resized: string[] = [];
  const root = {
    document: { querySelector: (selector: string) => (selector.includes('document-content-container') ? state.current : null), querySelectorAll: () => [], createElement: () => ({}), body: null, documentElement: {} },
    MutationObserver: class {
      readonly #fn: () => void;
      constructor(fn: () => void) {
        this.#fn = fn;
      }
      observe() {
        watchers.push(this.#fn);
      }
      disconnect() {
        const at = watchers.indexOf(this.#fn);
        if (at >= 0) watchers.splice(at, 1);
      }
    },
    requestAnimationFrame: (fn: () => void) => fn(),
    // The 3D view, which draws again at the size its area has when told.
    btTs: { graphics: { viewer: { getActiveViewer: () => ({ onResize: () => resized.push(state.current?.style.width ?? 'none') }) } } },
  };
  return { state, resized, screen: onshapeScreen({ fail: [] }, root), changed: () => [...watchers].forEach((fn) => fn()) };
}

describe('onshapeScreen.makeRoom', () => {
  it('narrows an area Onshape makes anew while a panel is open, and gives the old one its room back', () => {
    const { state, screen, changed } = page();
    const first = state.current!;
    screen.makeRoom(320);
    expect(first.style.width).toBe('680px');
    state.current = area(1000);
    changed();
    expect(state.current.style.width).toBe('680px');
    expect(first.style.width).toBe('1000px');
    screen.makeRoom(0);
    expect(state.current.style.width).toBe('1000px');
  });

  it('gives the room back when the last panel closes, even with no area on the page then', () => {
    const { state, screen, resized } = page();
    const first = state.current!;
    screen.makeRoom(320);
    expect(resized).toEqual(['680px']);
    state.current = null;
    screen.makeRoom(0);
    expect(first.style.width).toBe('1000px');
    // The view is told, so it draws across the whole area again.
    expect(resized).toHaveLength(2);
  });
});

describe('onshapeScreen.makeRoom, other styles', () => {
  it('takes no more room when Onshape writes another property of the area', () => {
    const { state, screen, changed } = page();
    const first = state.current!;
    screen.makeRoom(320);
    first.style.left = '0px';
    changed();
    expect(first.style.width).toBe('680px');
    // Onshape setting a new width is taken from as before.
    first.style.width = '1200px';
    changed();
    expect(first.style.width).toBe('880px');
  });
});

// btTs is Onshape's own namespace and may go in a release. The place then reads as none, and the
// screen still looks for its pieces found through btTs, turns them off and names them.
describe('onshapeScreen without btTs', () => {
  it('turns off what it finds through btTs, and says which piece is missing', () => {
    const screen = onshapeScreen({ fail: [] }, { document: { querySelector: () => null, querySelectorAll: () => [], createElement: () => ({}), body: null, documentElement: {} } });
    const off = screen.selfTest().filter((check) => !check.ok).map((check) => check.piece);
    expect(off).toEqual(expect.arrayContaining(['camera', 'frames', 'pointDepth', 'hover']));
    expect(screen.geometry('x')).toEqual({ error: { code: 'not-available', message: expect.stringContaining('could not find the hover') } });
    expect(screen.pointAt(1, 1)).toEqual({ error: { code: 'not-available', message: expect.stringContaining('could not find the pointDepth') } });
  });
});

describe('onshapeScreen.geometry', () => {
  // Onshape's hover in an Assembly: the face as its Part Studio has it, in metres, and the instance
  // it is on, whose transform (column-major, in metres) puts it where the instance is.
  function assembly(transform: number[]) {
    const model = {
      selectionId: 'JIC',
      occurrence: { path: ['M0AdgIf7eXytCL8vM'] },
      sourcePick: { occurrenceId: 20 },
      entityMetaData: { bodyId: 'JID', geometries: [{ surfaceType: 0, surfaceParameters: [0.02, 0, 0.025, 0, 1, 0, 0, 0, 1], flipComputedNormals: false }] },
    };
    const viewer = { getOccurrenceDataManager: () => ({ getOccurrenceData: (id: number) => (id === 20 ? { transform } : null) }) };
    const root = {
      document: { querySelector: () => null, querySelectorAll: () => [], body: null, documentElement: {} },
      btTs: { selectionMgr: { getPreselectionList: () => ({ models: [model] }) }, graphics: { viewer: { getActiveViewer: () => viewer } } },
    };
    return onshapeScreen({ fail: [] }, root);
  }

  it('answers a face in an Assembly where its instance puts it, with the path to the instance', () => {
    // Turned a quarter about z, and 25 mm down.
    const answer = assembly([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, -0.025, 1]).geometry('JIC');
    expect(answer).toEqual({ value: { kind: 'face', id: 'JIC', path: ['M0AdgIf7eXytCL8vM'], surface: 'plane', origin: [0, 20, 0], normal: [-1, 0, 0] } });
  });
});
