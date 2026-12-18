import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { placedPanel, type PlacedPanel } from '@cadflow/contracts/page';
import { writeWhole } from './jsonc-file.ts';

// Enough for every panel a person moves; the oldest go first.
const most = 200;

/**
 * Where the person left packages' floating panels, kept in the app's data folder so a panel shows
 * there again after a restart. The latest move is last.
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
    this.#save([...this.#panels.filter((p) => p.panel !== panel.panel), panel].slice(-most));
  }

  clear(): void {
    this.#save([]);
  }

  // Kept only once written, so a write that fails leaves the places as the file has them.
  #save(panels: PlacedPanel[]): void {
    writeWhole(this.#path, `${JSON.stringify({ panels }, null, 2)}\n`);
    this.#panels = panels;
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
  return panels.data.panels
    .flatMap((entry) => {
      const panel = placedPanel.safeParse(entry);
      return panel.success ? [panel.data] : [];
    })
    .slice(-most);
}
