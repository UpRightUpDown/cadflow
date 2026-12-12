import { afterEach, describe, expect, it, vi } from 'vitest';
import { onshapeView } from './onshape-view.ts';

// Plain objects with the shapes the toolkit looks for in Onshape's 3D view. These test the
// toolkit's own rules: whose effects show, what ends them and what is put back. Whether Onshape's
// page has these shapes, and what they draw, is checked against the real page by the scenarios.

interface Selection {
  id: string;
  occurrence?: string;
  suppressInteriorHighlight: boolean;
  getIdForCollection(): string;
}

// Onshape's selection list: entries by id, and listeners for what changes.
class SelectionList {
  models: Selection[] = [];
  listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
  constructor(readonly name?: string) {}
  on(event: string, fn: (...args: unknown[]) => void) {
    (this.listeners[event] ??= []).push(fn);
  }
  add(selections: Selection[]) {
    for (const s of selections) {
      if (this.models.some((m) => m.getIdForCollection() === s.getIdForCollection())) continue;
      this.models.push(s);
      for (const fn of this.listeners.add ?? []) fn(s);
    }
  }
  remove(selections: Selection | Selection[]) {
    for (const s of [selections].flat()) {
      this.models = this.models.filter((m) => m !== s);
      for (const fn of this.listeners.remove ?? []) fn(s);
    }
  }
  reset() {
    this.models = [];
    for (const fn of this.listeners.reset ?? []) fn();
  }
}

function page(elementType = 0) {
  const known = new Set(['JHD', 'JJD', 'JHC']);
  const selection = (id: string, occurrence?: string): Selection => ({
    id,
    ...(occurrence ? { occurrence } : {}),
    suppressInteriorHighlight: false,
    getIdForCollection: () => (occurrence ? `${id}.${occurrence}` : id),
  });
  // What Onshape's view manager draws: each registered list's entries, in its list's highlight type.
  const lists = new Map<string, { selectionList: SelectionList; highlightType: string }>();
  const redrawn: string[][] = [];
  const manager = {
    selectionListNameToListAndHighlightType: lists,
    handleSelectionListHighlights: (name: string, list: SelectionList, type: string) => lists.set(name, { selectionList: list, highlightType: type }),
    removeSelectionListHandler: (name: string) => lists.delete(name),
    resetSelectionListHighlights: (list: SelectionList) => redrawn.push(list.models.map((s) => s.id)),
  };
  const comments = new SelectionList('commentSelectionList');
  const preferences = { isolateGhostSliderValue: 1.2, isolateTranslucentSliderValue: 30, isolateMakeTranslucentModeEnabled: false, isolateEnableSelectionDesire: false };
  const isolate = {
    isolated: [] as string[],
    dialogOpen: false,
    isInIsolateMode() {
      return this.isolated.length > 0;
    },
    // Each isolate opens a new Isolate panel, which tells when it closes.
    isolateSelections(list: { models: { getIdForCollection(): string }[] }) {
      this.isolated = list.models.map((s) => s.getIdForCollection());
      this.dialogOpen = true;
      const closed: (() => void)[] = [];
      this.currentIsolateManager.dialog = { destroySubject: { subscribe: (fn: () => void) => closed.push(fn) }, closed };
    },
    // The person isolates parts of their own, from Onshape's menu.
    personIsolates(ids: string[]) {
      this.isolateSelections({ models: ids.map((id) => ({ getIdForCollection: () => id })) });
    },
    clearAllIsolateNoAnimation() {
      this.isolated = [];
      this.dialogOpen = false;
      const { dialog } = this.currentIsolateManager;
      this.currentIsolateManager.dialog = null;
      for (const fn of dialog?.closed ?? []) fn();
    },
    getContextSliderConfig: () => ({ sliderMax: 4 }),
    getContextTranslucencySliderConfig: () => ({ sliderMax: 100 }),
    currentIsolateManager: {
      dialog: null as { destroySubject: { subscribe(fn: () => void): void }; closed: (() => void)[] } | null,
      translucent: false,
      isInPickingMode: false,
      enableTranslucentMode() {
        this.translucent = true;
      },
      disableTranslucentMode() {
        this.translucent = false;
      },
      updateActiveModeOpacity() {},
    },
  };
  const viewer = {
    getModelViewManagers: () => ({ getManager: () => manager }),
    getIsolatedOccurrenceManager: () => isolate,
    getViewerPreferences: () => preferences,
    requestDraw: () => {},
  };
  const tab = { id: 'e1' };
  const element = { get: (key: string) => ({ elementId: tab.id, elementType })[key] };
  const root = {
    btTs: {
      ui: { model: { document: { Model: { getOpenDocumentModel: () => ({ get: () => null, getActiveElement: () => element }) } } } },
      graphics: { viewer: { getActiveViewer: () => viewer } },
      selectionMgr: {
        SelectionList,
        createSelectionFromDeterministicId: (id: string, occurrence?: { path: string }) => (known.has(id) ? selection(id, occurrence?.path) : null),
        createSelectionForOccurrence: (occurrence: { path: string }) => selection(occurrence.path, occurrence.path),
        getCommentSelectionList: () => comments,
      },
      serialize: { assembly: { BTOccurrence: { getOccurrenceFromPathString: (path: string) => ({ path }) } } },
    },
  };
  // What shows in cadflow's highlight: each entry's id, and whether it is an outline.
  const shown = () =>
    [...lists.entries()]
      .filter(([name]) => name.startsWith('cadflow'))
      .flatMap(([, { selectionList, highlightType }]) => selectionList.models.map((s) => `${highlightType} ${s.getIdForCollection()}${s.suppressInteriorHighlight ? ' outline' : ''}`))
      .toSorted();
  return { view: onshapeView({ fail: [] }, root), shown, isolate, preferences, comments, redrawn, known, tab };
}

describe('view.highlight', () => {
  it("shows a package's items in Onshape's comment highlight, and each call replaces the last", () => {
    const { view, shown } = page();
    expect(view.call('view.highlight', { owner: 'acme', items: ['JHD'] })).toEqual({ value: { items: ['JHD'] } });
    expect(shown()).toEqual(['COMMENT JHD']);
    view.call('view.highlight', { owner: 'acme', items: ['JJD'], outline: true });
    expect(shown()).toEqual(['COMMENT JJD outline']);
    view.call('view.highlight', { owner: 'acme', items: [] });
    expect(shown()).toEqual([]);
  });

  it("keeps each package's highlight apart, and a fill wins over an outline of the same item", () => {
    const { view, shown } = page();
    view.call('view.highlight', { owner: 'acme', items: ['JHD'], outline: true });
    view.call('view.highlight', { owner: 'initech', items: ['JHD', 'JJD'] });
    expect(shown()).toEqual(['COMMENT JHD', 'COMMENT JJD']);
    view.call('view.highlight', { owner: 'initech', items: [] });
    expect(shown()).toEqual(['COMMENT JHD outline']);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('refuses an id Onshape still does not show after a while, and shows nothing of that call', async () => {
    vi.useFakeTimers();
    const { view, shown } = page();
    const answer = view.call('view.highlight', { owner: 'acme', items: ['JHD', 'nope'] });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await answer).toEqual({
      error: { code: 'invalid-args', message: 'Onshape shows nothing with the id nope in this tab.' },
    });
    expect(shown()).toEqual([]);
  });

  it('waits for an item Onshape draws a moment later, as just after the tab opens, and keeps later calls in order', async () => {
    vi.useFakeTimers();
    const { view, shown, known } = page();
    const first = view.call('view.highlight', { owner: 'acme', items: ['JKL'] });
    const second = view.call('view.highlight', { owner: 'acme', items: ['JHD'], outline: true });
    expect(shown()).toEqual([]);
    known.add('JKL');
    await vi.advanceTimersByTimeAsync(250);
    expect(await first).toEqual({ value: { items: ['JKL'] } });
    expect(await second).toEqual({ value: { items: ['JHD'] } });
    expect(shown()).toEqual(['COMMENT JHD outline']);
  });

  it("drops an item gone since from the highlight, without holding up another package's", () => {
    const { view, shown, known } = page();
    view.call('view.highlight', { owner: 'acme', items: ['JHC', 'JHD'] });
    known.delete('JHC');
    expect(view.call('view.highlight', { owner: 'initech', items: ['JJD'] })).toEqual({ value: { items: ['JJD'] } });
    expect(shown()).toEqual(['COMMENT JHD', 'COMMENT JJD']);
    view.call('view.endEffects', { owner: 'acme' });
    expect(shown()).toEqual(['COMMENT JJD']);
  });

  it('shows nothing when the tab changes while it waits for an item', async () => {
    vi.useFakeTimers();
    const { view, shown, known, tab } = page();
    const answer = view.call('view.highlight', { owner: 'acme', items: ['JKL'] });
    tab.id = 'e2';
    known.add('JKL');
    await vi.advanceTimersByTimeAsync(250);
    expect(await answer).toMatchObject({ error: { code: 'wrong-place' } });
    expect(shown()).toEqual([]);
  });

  it('names an instance, or a face of one, in an Assembly', () => {
    const { view, shown } = page(1);
    view.call('view.highlight', { owner: 'acme', items: ['Minst1', { instance: 'Minst2', id: 'JHC' }] });
    expect(shown()).toEqual(['COMMENT JHC.Minst2', 'COMMENT Minst1.Minst1']);
    expect(view.call('view.highlight', { owner: 'acme', items: [{ id: 'JHC' }] })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('draws its highlight again after Onshape clears its own comment highlight, which clears every one of the type', () => {
    const { view, comments, redrawn } = page();
    view.call('view.highlight', { owner: 'acme', items: ['JHD'] });
    comments.reset();
    expect(redrawn).toEqual([['JHD']]);
  });
});

describe('view.endEffects', () => {
  it("ends one package's effects, or every package's", () => {
    const { view, shown } = page();
    view.call('view.highlight', { owner: 'acme', items: ['JHD'] });
    view.call('view.highlight', { owner: 'initech', items: ['JJD'] });
    view.call('view.endEffects', { owner: 'acme' });
    expect(shown()).toEqual(['COMMENT JJD']);
    view.call('view.endEffects', {});
    expect(shown()).toEqual([]);
  });
});

describe('view.isolate', () => {
  it("isolates the package's items with Onshape's own isolate, and gives the person's settings back after", () => {
    const { view, isolate, preferences } = page();
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.5, internal: false, selectable: true })).toEqual({ value: { items: ['JJD'] } });
    expect(isolate.isolated).toEqual(['JJD']);
    expect(preferences.isolateGhostSliderValue).toBe(2);
    expect(isolate.currentIsolateManager.isInPickingMode).toBe(true);
    view.call('view.isolate', { owner: 'acme', items: [] });
    expect(isolate.isolated).toEqual([]);
    expect(preferences).toEqual({ isolateGhostSliderValue: 1.2, isolateTranslucentSliderValue: 30, isolateMakeTranslucentModeEnabled: false, isolateEnableSelectionDesire: false });
  });

  it('sets the transparency of the translucent mode when the rest shows its inside', () => {
    const { view, isolate, preferences } = page();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.25, internal: true });
    expect(isolate.currentIsolateManager.translucent).toBe(true);
    expect(preferences.isolateTranslucentSliderValue).toBe(25);
    expect(preferences.isolateMakeTranslucentModeEnabled).toBe(true);
  });

  it("is busy while the person, or another package, isolates something", () => {
    const { view, isolate } = page();
    isolate.personIsolates(['JHD']);
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'] })).toMatchObject({ error: { code: 'busy' } });
    isolate.clearAllIsolateNoAnimation();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'] });
    expect(view.call('view.isolate', { owner: 'initech', items: ['JHD'] })).toEqual({
      error: { code: 'busy', message: 'acme already isolates parts in this tab. It must end its isolate first.' },
    });
  });

  it('lets go as soon as the person closes the isolate, and leaves a setting the person changed since', () => {
    const { view, isolate, preferences } = page();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.5, selectable: true });
    // The person moves the slider, then closes Onshape's isolate panel.
    preferences.isolateGhostSliderValue = 3;
    isolate.clearAllIsolateNoAnimation();
    expect(preferences).toMatchObject({ isolateGhostSliderValue: 3, isolateEnableSelectionDesire: false });
    expect(view.call('view.isolate', { owner: 'initech', items: ['JHD'] })).toEqual({ value: { items: ['JHD'] } });
  });

  it("never ends the person's own isolate, made after they closed the package's", () => {
    const { view, isolate } = page();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'] });
    isolate.clearAllIsolateNoAnimation();
    isolate.personIsolates(['JHD']);
    view.call('view.isolate', { owner: 'acme', items: [] });
    view.call('view.endEffects', { owner: 'acme' });
    expect(isolate.isolated).toEqual(['JHD']);
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'] })).toMatchObject({ error: { code: 'busy' } });
  });

  it('puts back what every isolate of a package set, when it isolates again before it ends', () => {
    const { view, preferences } = page();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.5, selectable: true });
    view.call('view.isolate', { owner: 'acme', items: ['JHD'], internal: true, opacity: 0.1 });
    view.call('view.isolate', { owner: 'acme', items: [] });
    expect(preferences).toEqual({ isolateGhostSliderValue: 1.2, isolateTranslucentSliderValue: 30, isolateMakeTranslucentModeEnabled: false, isolateEnableSelectionDesire: false });
  });

  it('keeps a setting the person changed during the isolate, when the package isolates again', () => {
    const { view, preferences } = page();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.5 });
    preferences.isolateGhostSliderValue = 3;
    view.call('view.isolate', { owner: 'acme', items: ['JHD'], opacity: 0.25 });
    view.call('view.isolate', { owner: 'acme', items: [] });
    expect(preferences.isolateGhostSliderValue).toBe(3);
  });

  it('puts the settings back when Onshape refuses the isolate', () => {
    const { view, isolate, preferences } = page();
    isolate.isolateSelections = () => {
      throw new Error('No.');
    };
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.25 })).toMatchObject({ error: { code: 'failed' } });
    view.call('view.endEffects', { owner: 'acme' });
    expect(preferences.isolateGhostSliderValue).toBe(1.2);
  });

  it("turns isolate off when Onshape's isolate has no panel to tell cadflow's isolate by", () => {
    const { view, isolate } = page();
    delete (isolate.currentIsolateManager as { dialog?: unknown }).dialog;
    expect(view.selfTest().find((check) => check.piece === 'isolate')).toMatchObject({ ok: false });
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'] })).toMatchObject({ error: { code: 'not-available' } });
  });

  it("does nothing on an empty list from a package that isolates nothing, even while another does", () => {
    const { view, isolate } = page();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'] });
    expect(view.call('view.isolate', { owner: 'initech', items: [] })).toEqual({ value: { items: [] } });
    expect(isolate.isolated).toEqual(['JJD']);
  });

  it('refuses an opacity outside 0 to 1', () => {
    const { view } = page();
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 2 })).toMatchObject({ error: { code: 'invalid-args' } });
  });
});

// btTs is Onshape's own namespace and may go in a release. The place then reads as none, so the
// view looks for its pieces anyway, turns them off and says which is missing.
describe('the view without btTs', () => {
  it('turns its pieces off and answers not-available, rather than call the tab the wrong place', () => {
    const view = onshapeView({ fail: [] }, {});
    // Before the self-test, as while a document still loads, the tab is no place yet.
    expect(view.call('view.highlight', { owner: 'acme', items: ['JHD'] })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(view.selfTest().filter((check) => !check.ok).map((check) => check.piece)).toEqual(['highlights', 'occurrences', 'isolate']);
    expect(view.call('view.highlight', { owner: 'acme', items: ['JHD'] })).toEqual({ error: { code: 'not-available', message: expect.stringContaining('could not find the highlights') } });
    expect(view.call('view.isolate', { owner: 'acme', items: ['JHD'] })).toMatchObject({ error: { code: 'not-available' } });
  });

  it('turns nothing off on a tab that is no Part Studio or Assembly', () => {
    expect(page(2).view.selfTest()).toEqual([]);
  });
});
