import { describe, expect, it } from 'vitest';
import { onshapeView } from './onshape-view.ts';

// Plain objects with the shapes the view's functions look for. They test cadflow's own rules: what
// it holds, puts back and never saves. Whether Onshape's page has these shapes is checked against
// the real page by the view scenario.
function page(elementType = 0) {
  const saved: Record<string, unknown>[] = [];
  const manager = {
    constants: { AMBIENT_OCCLUSION_EFFECT_FACTOR: 1.5, DEFAULT_SHININESS: 30, DEFAULT_SPECULAR: '#999999', PERSPECTIVE_CAMERA_FIELD_OF_VIEW: 45, DEFAULT_LINE_WIDTH: 1 } as Record<string, unknown>,
    // As Onshape's: it saves every constant to the person's local storage, and refuses a value out of range.
    editConstant(key: string, value: unknown) {
      if (typeof value === 'number' && value < 0) throw new RangeError('Out of range.');
      this.constants[key] = value;
      saved.push({ ...this.constants });
    },
  };
  const draws = new Set<() => void>();
  let mode = 0;
  const visibility: Record<string, number> = { JID: 1 };
  const bodyMetaData: Record<string, { appearance: { color: Uint8Array; opacity: number } }> = { JID: { appearance: { color: new Uint8Array([157, 207, 237]), opacity: 255 } } };
  const studio = {
    changePartColor: (part: string, color: Uint8Array) => (bodyMetaData[part]!.appearance.color = color),
    changePartOpacity: (part: string, opacity: number) => (bodyMetaData[part]!.appearance.opacity = opacity),
    bodyComponent: {
      bodyMetaData,
      getBodyOccurrenceData: (part: string) => (part in visibility ? { getVisibility: () => visibility[part]!, setVisibility: (v: number) => (visibility[part] = v) } : null),
    },
  };
  let perspective = false;
  const camera = { eye: [0.1, -0.1, 0.1], direction: [-0.577, 0.577, -0.577], up: [0, 0, 1], top: 0.1, bottom: -0.1, isPerspective: () => perspective, getPerspectiveCamera: () => ({ angle: 45 }), getOrthographicCamera: () => camera };
  const viewer = {
    getCamera: () => camera,
    animateToView: (view: { viewMatrix: number[]; cameraViewport?: number[]; isPerspective: boolean }) => {
      const m = view.viewMatrix;
      const direction = m.slice(8, 11).map((n) => -n);
      perspective = view.isPerspective;
      // An orthographic view shows the same from anywhere along its direction, and Onshape moves its eye.
      Object.assign(camera, { up: m.slice(4, 7), direction, eye: m.slice(12, 15).map((n, i) => n + (perspective ? 0 : 0.05) * direction[i]!) });
      // Its extent comes a moment after its turn.
      if (view.cameraViewport) setTimeout(() => Object.assign(camera, { top: view.cameraViewport![0], bottom: view.cameraViewport![1] }), 20);
    },
    getRenderingMode: () => mode,
    requestDraw: () => undefined,
    onAppearanceConstantsUpdated: () => undefined,
    getEventDispatcher: () => ({ on: (_: string, fn: () => void) => draws.add(fn), off: (_: string, fn: () => void) => draws.delete(fn) }),
    getModelViewManagers: () => ({ getManager: () => ({ getDisplayedPartStudio: () => studio }) }),
  };
  const sections: unknown[] = [];
  const controller = {
    // Onshape keeps its mode while an analysis needs it.
    updateRenderingMode: (n: number) => (mode = n === 5 && locked ? mode : n),
    elementConnection: {},
    connection: { callAndPromise: () => Promise.resolve({ namedViews: { Below: { viewMatrix: [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, -0.2, 1], cameraViewport: [0.05, -0.05, 0.05, -0.05], isPerspective: false }, Wide: { viewMatrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0.3, 0, 1], isPerspective: true } } }) },
  };
  let locked = false;
  // A tab with no 3D view, such as a Drawing, has no active viewer.
  let shown = true;
  let elementId = 'e1';
  const element = { get: (key: string) => ({ elementId, elementType })[key] };
  const root = {
    btTs: {
      ui: { model: { document: { Model: { getOpenDocumentModel: () => ({ get: () => undefined, getActiveElement: () => element }) } } }, controller: { documentcontroller: { Controller: { getOpenDocumentController: () => controller } } } },
      graphics: {
        camera: {
          getActiveViewer: () => (shown ? viewer : null),
          loadSectionPlanesFromParameters: (planes: unknown[]) => sections.splice(0, sections.length, ...planes),
          removeSectionPlanes: () => sections.splice(0),
          getCurrentSectionPlaneParameters: () => sections,
          getMaxSectionPlanes: () => 3,
        },
      },
    },
    BTAppearanceConstants: { getManager: () => manager },
    // Onshape's webpack, with the module of message classes found by its text, made at run time so its
    // source stays as written.
    webpackChunkNewton: {
      push: ([, , take]: [unknown, unknown, (require: unknown) => void]) => {
        const require = () => ({ GetNamedViews: class { getMessageName() { return 'ui.GBTUiGetNamedViewsCall'; } } });
        take(Object.assign(require, { m: { 1: new Function('return { getMessageName(){return"ui.GBTUiAddFeatureCall"} };') } }));
      },
    },
  };
  // Onshape draws a part again as it is in the model, as after a rebuild.
  const rebuild = () => (bodyMetaData.JID = { appearance: { color: new Uint8Array([157, 207, 237]), opacity: 255 } });
  const frame = () => [...draws].forEach((fn) => fn());
  return { root, manager, saved, camera, sections, visibility, rebuild, frame, look: () => ({ color: Array.from(bodyMetaData.JID!.appearance.color), opacity: bodyMetaData.JID!.appearance.opacity, hidden: visibility.JID === 0 }), lock: () => (locked = true), hideViewer: () => (shown = false), showTab: (id: string) => (elementId = id), viewer, draws };
}

describe('onshapeView', () => {
  it('sets the render mode by its plain name, and says so when Onshape keeps its own', () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    expect(view.call('view.setRenderMode', { mode: 'translucent' })).toEqual({ value: { mode: 'translucent' } });
    expect(view.call('view.renderMode', {})).toEqual({ value: { mode: 'translucent' } });
    expect(view.call('view.setRenderMode', { mode: 'sketchy' })).toMatchObject({ error: { code: 'invalid-args' } });
    p.lock();
    expect(view.call('view.setRenderMode', { mode: 'wireframe' })).toMatchObject({ error: { code: 'rejected' } });
  });

  it('holds graphics values in the view only, keeps them out of what Onshape saves, and puts Onshape\'s back when the caller lets go', () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    expect(view.call('view.setGraphics', { by: 'acme.look', graphics: { lineWidth: 3, ambientOcclusion: 100 } })).toMatchObject({ value: { lineWidth: 3, ambientOcclusion: 100, shininess: 3 } });
    expect(p.manager.constants).toMatchObject({ DEFAULT_LINE_WIDTH: 3, AMBIENT_OCCLUSION_EFFECT_FACTOR: 4 });
    expect(p.saved).toEqual([]);
    // The person changes a setting in Onshape's dialog meanwhile: theirs is saved, and cadflow's is not.
    p.manager.editConstant('DEFAULT_SHININESS', 50);
    expect(p.saved).toEqual([expect.objectContaining({ DEFAULT_LINE_WIDTH: 1, AMBIENT_OCCLUSION_EFFECT_FACTOR: 1.5, DEFAULT_SHININESS: 50 })]);
    expect(p.manager.constants).toMatchObject({ DEFAULT_LINE_WIDTH: 3, DEFAULT_SHININESS: 50 });
    view.call('view.release', { by: 'acme.look' });
    expect(p.manager.constants).toMatchObject({ DEFAULT_LINE_WIDTH: 1, AMBIENT_OCCLUSION_EFFECT_FACTOR: 1.5, DEFAULT_SHININESS: 50 });
    expect(view.call('view.setGraphics', { by: 'acme.look', graphics: { lineWidth: 9 } })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it("draws a part's look, puts it back after Onshape draws the part again, and takes it back when the caller lets go", () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    expect(view.call('view.setPartLook', { by: 'acme.look', part: 'JID', look: { color: '#e63c3c', opacity: 0.4, hidden: true } })).toEqual({ value: {} });
    expect(p.look()).toEqual({ color: [230, 60, 60], opacity: 102, hidden: true });
    p.rebuild();
    p.visibility.JID = 1;
    p.frame();
    expect(p.look()).toEqual({ color: [230, 60, 60], opacity: 102, hidden: true });
    view.call('view.release', { by: 'acme.look' });
    expect(p.look()).toEqual({ color: [157, 207, 237], opacity: 255, hidden: false });
    expect(view.call('view.setPartLook', { by: 'acme.look', part: 'NOPE', look: { hidden: true } })).toMatchObject({ error: { code: 'not-found' } });
    expect(onshapeView({ fail: [] }, page(1).root).call('view.setPartLook', { by: 'acme.look', part: 'JID', look: { hidden: true } })).toMatchObject({ error: { code: 'wrong-place' } });
  });

  it('keeps what two callers set apart: the latest wins, and letting one go leaves the other', () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    view.call('view.setPartLook', { by: 'acme.one', part: 'JID', look: { color: '#ff0000' } });
    view.call('view.setPartLook', { by: 'acme.two', part: 'JID', look: { opacity: 0.5 } });
    expect(p.look()).toEqual({ color: [255, 0, 0], opacity: 128, hidden: false });
    view.call('view.release', { by: 'acme.one' });
    expect(p.look()).toEqual({ color: [157, 207, 237], opacity: 128, hidden: false });
  });

  it('orders what two callers hold by each value, not by caller', () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    view.call('view.setGraphics', { by: 'acme.one', graphics: { lineWidth: 2 } });
    view.call('view.setGraphics', { by: 'acme.two', graphics: { lineWidth: 3 } });
    view.call('view.setGraphics', { by: 'acme.one', graphics: { shininess: 40 } });
    expect(p.manager.constants).toMatchObject({ DEFAULT_LINE_WIDTH: 3, DEFAULT_SHININESS: 400 });
    view.call('view.setPartLook', { by: 'acme.one', part: 'JID', look: { color: '#ff0000' } });
    view.call('view.setPartLook', { by: 'acme.two', part: 'JID', look: { color: '#00ff00' } });
    view.call('view.setPartLook', { by: 'acme.one', part: 'JID', look: { color: '#ff0000', opacity: 0.5 } });
    expect(p.look()).toMatchObject({ color: [255, 0, 0], opacity: 128 });
  });

  it("puts back only the part of a look Onshape or the person changed, and keeps the rest cadflow's", () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    // The person hides the part in Onshape while cadflow holds its colour.
    view.call('view.setPartLook', { by: 'acme.look', part: 'JID', look: { color: '#ff0000' } });
    p.visibility.JID = 0;
    p.frame();
    view.call('view.release', { by: 'acme.look' });
    expect(p.look()).toEqual({ color: [157, 207, 237], opacity: 255, hidden: true });
    // Onshape draws the colour again from the model while cadflow holds the part hidden.
    p.visibility.JID = 1;
    view.call('view.setPartLook', { by: 'acme.look', part: 'JID', look: { color: '#ff0000', hidden: true } });
    p.rebuild();
    p.frame();
    view.call('view.release', { by: 'acme.look' });
    expect(p.look()).toEqual({ color: [157, 207, 237], opacity: 255, hidden: false });
  });

  it('takes back graphics values when the caller lets go on a tab with no 3D view', () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    const own = p.manager.editConstant;
    view.call('view.setGraphics', { by: 'acme.look', graphics: { lineWidth: 3 } });
    p.hideViewer();
    view.call('view.release', { by: 'acme.look' });
    expect(p.manager.constants).toMatchObject({ DEFAULT_LINE_WIDTH: 1 });
    expect(p.manager.editConstant).toBe(own);
    expect(view.call('view.release', {})).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('shows a named view and answers once Onshape shows it', async () => {
    const view = onshapeView({ fail: [] }, page().root);
    await expect(view.call('view.namedViews', {})).resolves.toEqual({ value: ['Below', 'Wide'] });
    await expect(view.call('view.showNamedView', { name: 'Wide' })).resolves.toEqual({ value: { name: 'Wide' } });
    await expect(view.call('view.showNamedView', { name: 'Below' })).resolves.toEqual({ value: { name: 'Below' } });
    await expect(view.call('view.camera', {})).toMatchObject({ value: { eye: [0, 0, -150], direction: [0, 0, 1], height: 100 } });
  });

  it('turns the camera in millimetres and answers once Onshape shows it', async () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    await expect(view.call('view.setCamera', { camera: { eye: [0, -200, 0], direction: [0, 1, 0], up: [0, 0, 1] } })).resolves.toEqual({
      value: { eye: [0, -150, 0], direction: [0, 1, 0], up: [0, 0, 1], perspective: false, height: 200 },
    });
    await expect(view.call('view.setCamera', { camera: { eye: [0, -200, 0], direction: [0, 1, 0], up: [0, 0, 1], height: 300 } })).resolves.toMatchObject({ value: { height: 300 } });
    await expect(view.call('view.setCamera', { camera: { eye: [0, -200, 0], direction: [0, 1, 0], up: [0, 0, 1], perspective: true } })).resolves.toEqual({
      value: { eye: [0, -200, 0], direction: [0, 1, 0], up: [0, 0, 1], perspective: true, height: null },
    });
    await expect(view.call('view.setCamera', { camera: { eye: [0, 0, 0], direction: [0, 0, 0], up: [0, 0, 1] } })).resolves.toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('cuts the view with planes given in millimetres, and with none takes the cut away', () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    view.call('view.setSection', { planes: [{ point: [0, 0, 10], normal: [0, 0, -2] }] });
    expect(p.sections).toHaveLength(1);
    expect(Array.from((p.sections[0] as { center: Float64Array }).center)).toEqual([0, 0, 0.01]);
    expect(Array.from((p.sections[0] as { normal: Float64Array }).normal)).toEqual([0, 0, -1, 0]);
    view.call('view.setSection', { planes: [] });
    expect(p.sections).toEqual([]);
    expect(view.call('view.setSection', { planes: [{ point: [0, 0, 0], normal: [0, 0, 1] }, { point: [0, 0, 0], normal: [0, 0, 1] }, { point: [0, 0, 0], normal: [0, 0, 1] }, { point: [0, 0, 0], normal: [0, 0, 1] }] })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  // The place is read through btTs, which a release may drop. Without it the tab cannot be told apart
  // from one that is no Part Studio, so the self-test looks for everything.
  it('turns off what it finds through btTs when Onshape drops it, rather than call the tab the wrong place', async () => {
    const { root } = page();
    delete (root as { btTs?: unknown }).btTs;
    const view = onshapeView({ fail: [] }, root);
    expect(view.selfTest().filter((check) => !check.ok).map((check) => check.piece)).toEqual(['viewCamera', 'renderModes', 'sections', 'namedViews', 'graphics', 'partLooks']);
    for (const name of ['view.camera', 'view.setRenderMode', 'view.section', 'view.namedViews', 'view.setPartLook']) {
      expect(await view.call(name, { by: 'acme.look', mode: 'shaded', part: 'JID', look: { hidden: true } })).toMatchObject({ error: { code: 'not-available' } });
    }
    // The same before the self-test has run.
    expect(onshapeView({ fail: [] }, root).call('view.setPartLook', { by: 'acme.look', part: 'JID', look: { hidden: true } })).toMatchObject({ error: { code: 'not-available' } });
  });

  it("puts a part's own look back on a tab the caller let go of while another tab showed", () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    view.call('view.setPartLook', { by: 'acme.look', part: 'JID', look: { color: '#ff0000' } });
    p.showTab('e2');
    view.call('view.release', { by: 'acme.look' });
    p.showTab('e1');
    p.frame();
    expect(p.look()).toEqual({ color: [157, 207, 237], opacity: 255, hidden: false });
    expect(p.draws.size).toBe(0);
  });

  it('refuses a look with nothing in it', () => {
    const view = onshapeView({ fail: [] }, page().root);
    expect(view.call('view.setPartLook', { by: 'acme.look', part: 'JID', look: { color: undefined } })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it("keeps Onshape's original when its own save of the person's change fails", () => {
    const p = page();
    const view = onshapeView({ fail: [] }, p.root);
    view.call('view.setGraphics', { by: 'acme.look', graphics: { lineWidth: 3 } });
    expect(() => p.manager.editConstant('DEFAULT_LINE_WIDTH', -1)).toThrow('Out of range.');
    view.call('view.release', { by: 'acme.look' });
    expect(p.manager.constants).toMatchObject({ DEFAULT_LINE_WIDTH: 1 });
  });

  it('turns nothing off on a tab that is no Part Studio or Assembly', () => {
    expect(onshapeView({ fail: [] }, page(2).root).selfTest()).toEqual([]);
  });

  it('turns off only the functions whose piece is missing', () => {
    const view = onshapeView({ fail: ['graphics'] }, page().root);
    expect(view.selfTest().find((check) => check.piece === 'graphics')).toMatchObject({ ok: false });
    expect(view.call('view.setGraphics', { by: 'acme.look', graphics: { lineWidth: 2 } })).toMatchObject({ error: { code: 'not-available' } });
    expect(view.call('view.setRenderMode', { mode: 'shaded' })).toEqual({ value: { mode: 'shaded' } });
    const modes = onshapeView({ fail: ['renderModes'] }, page().root);
    modes.selfTest();
    expect(modes.call('view.renderMode', {})).toMatchObject({ error: { code: 'not-available' } });
  });
});
