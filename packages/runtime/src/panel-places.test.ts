import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PanelPlaces } from './panel-places.ts';

const file = () => join(mkdtempSync(join(tmpdir(), 'cadflow-panels-')), 'panels.json');
const timer = { package: 'acme.timer', title: 'Timer', place: { corner: 'top-left' as const, x: 40, y: 60 } };

describe('PanelPlaces', () => {
  it('keeps where each panel was left across starts, one place per package and title', () => {
    const path = file();
    const places = new PanelPlaces(path);
    places.set(timer);
    places.set({ ...timer, place: { corner: 'bottom-right', x: 10, y: 10, width: 240, height: 160 } });
    places.set({ ...timer, title: 'Notes' });
    expect(new PanelPlaces(path).list()).toEqual([{ ...timer, place: { corner: 'bottom-right', x: 10, y: 10, width: 240, height: 160 } }, { ...timer, title: 'Notes' }]);
  });

  it('forgets every place at once', () => {
    const path = file();
    const places = new PanelPlaces(path);
    places.set(timer);
    places.clear();
    expect(places.list()).toEqual([]);
    expect(new PanelPlaces(path).list()).toEqual([]);
  });

  it('starts empty from a file that is missing or not its shape, and skips entries that are not', () => {
    expect(new PanelPlaces(file()).list()).toEqual([]);
    const path = file();
    writeFileSync(path, 'not json');
    expect(new PanelPlaces(path).list()).toEqual([]);
    writeFileSync(path, JSON.stringify({ panels: [timer, { package: 'acme', title: 'x', place: { corner: 'middle', x: 1, y: 1 } }] }));
    expect(new PanelPlaces(path).list()).toEqual([timer]);
  });

  it('keeps the most recent places only, so the file stays small', () => {
    // One write each would be slow, so the file starts past the limit and one move trims it.
    const path = file();
    writeFileSync(path, JSON.stringify({ panels: Array.from({ length: 204 }, (_, i) => ({ ...timer, title: `Panel ${i}` })) }));
    new PanelPlaces(path).set({ ...timer, title: 'Panel 204' });
    const kept = (JSON.parse(readFileSync(path, 'utf8')) as { panels: { title: string }[] }).panels;
    expect(kept).toHaveLength(200);
    expect(kept.at(-1)?.title).toBe('Panel 204');
    expect(kept[0]?.title).toBe('Panel 5');
  });
});
