import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PanelPlaces } from './panel-places.ts';

const file = () => join(mkdtempSync(join(tmpdir(), 'cadflow-panels-')), 'panels.json');
const timer = { panel: 'acme.timer', place: { corner: 'top-left' as const, x: 40, y: 60 } };

describe('PanelPlaces', () => {
  it('keeps where each panel was left across starts, one place per panel', () => {
    const path = file();
    const places = new PanelPlaces(path);
    places.set(timer);
    places.set({ ...timer, place: { corner: 'bottom-right', x: 10, y: 10, width: 240, height: 160 } });
    places.set({ ...timer, panel: 'acme.notes' });
    expect(new PanelPlaces(path).list()).toEqual([
      { ...timer, place: { corner: 'bottom-right', x: 10, y: 10, width: 240, height: 160 } },
      { ...timer, panel: 'acme.notes' },
    ]);
  });

  it('forgets every place at once', () => {
    const path = file();
    const places = new PanelPlaces(path);
    places.set(timer);
    places.clear();
    expect(places.list()).toEqual([]);
    expect(new PanelPlaces(path).list()).toEqual([]);
  });

  it('keeps the places it had when a write fails, so the person can try again', () => {
    const path = file();
    const places = new PanelPlaces(path);
    places.set(timer);
    rmSync(path);
    mkdirSync(path);
    // Renaming onto a folder fails: EPERM on Windows, EISDIR elsewhere.
    expect(() => places.clear()).toThrow(/EPERM|EISDIR/);
    expect(places.list()).toEqual([timer]);
  });

  it('starts empty from a file that is missing or not its shape, and skips entries that are not', () => {
    expect(new PanelPlaces(file()).list()).toEqual([]);
    const path = file();
    writeFileSync(path, 'not json');
    expect(new PanelPlaces(path).list()).toEqual([]);
    writeFileSync(path, JSON.stringify({ panels: [timer, { panel: 'acme.x', place: { corner: 'middle', x: 1, y: 1 } }] }));
    expect(new PanelPlaces(path).list()).toEqual([timer]);
  });

  it('keeps the most recent places only, so the file stays small', () => {
    // One write each would be slow, so the file starts past the limit and one move trims it.
    const path = file();
    writeFileSync(path, JSON.stringify({ panels: Array.from({ length: 204 }, (_, i) => ({ ...timer, panel: `acme.panel${i}` })) }));
    new PanelPlaces(path).set({ ...timer, panel: 'acme.panel204' });
    const kept = (JSON.parse(readFileSync(path, 'utf8')) as { panels: { panel: string }[] }).panels;
    expect(kept).toHaveLength(200);
    expect(kept.at(-1)?.panel).toBe('acme.panel204');
    expect(kept[0]?.panel).toBe('acme.panel5');
  });
});
