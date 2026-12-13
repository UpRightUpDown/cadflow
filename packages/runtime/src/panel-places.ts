import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { placedPanel, type PlacedPanel } from '@cadflow/contracts/page';
import { writeWhole } from './jsonc-file.ts';

// Enough for every panel a person moves; the oldest go first.
const most = 200;

/**
 * Where the person left packages' floating panels, kept in the app's data folder so a panel shows
 * there again after a restart. A package and a title name one panel; the latest move is last.
 */
export class PanelPlaces {
  readonly #path: string;
  #panels: PlacedPanel[];

  constructor(path: string) {
    this.#path = path;
    this.#panels = read(path);
  }

  list(): PlacedPanel[] {
    return this.#panels.map((panel) => ({ ...panel, place: { ...panel.place } }));
  }

  set(panel: PlacedPanel): void {
    this.#panels = [...this.#panels.filter((p) => p.package !== panel.package || p.title !== panel.title), panel].slice(-most);
    this.#save();
  }

  clear(): void {
    this.#panels = [];
    this.#save();
  }

  #save(): void {
    writeWhole(this.#path, `${JSON.stringify({ panels: this.#panels }, null, 2)}\n`);
  }
}

function read(path: string): PlacedPanel[] {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return [];
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const panels = z.object({ panels: z.array(z.unknown()) }).safeParse(data);
  if (!panels.success) return [];
  return panels.data.panels.flatMap((entry) => {
    const panel = placedPanel.safeParse(entry);
    return panel.success ? [panel.data] : [];
  }).slice(-most);
}
