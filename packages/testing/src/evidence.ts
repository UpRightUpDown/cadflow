import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

// Prove mode: what a scenario run shows a person, gathered into one folder outside the repo, with
// an evidence.md that drops into a PR's Verification: whether each scenario passed, the lines it
// printed with `saw`, its recordings and its pictures.

interface Scenario {
  name: string;
  failure?: string;
  seen: string[];
  pictures: string[];
  recordings: string[];
}

let folder: string | null = null;
const scenarios: Scenario[] = [];
const current = () => scenarios.at(-1);

/** The folder this run's evidence goes in, or null when the run is not proving. */
export function evidenceFolder(): string | null {
  return folder;
}

/** Starts gathering evidence into `into`. */
export function startProving(into: string): void {
  mkdirSync(into, { recursive: true });
  folder = into;
}

export function beginScenario(name: string): void {
  if (folder) scenarios.push({ name, seen: [], pictures: [], recordings: [] });
}

export function endScenario(error?: unknown): void {
  const scenario = current();
  if (folder && scenario && error !== undefined) scenario.failure = error instanceof Error ? error.message : String(error);
}

/** Prints what the scenario saw that proves its point, and in a proving run puts it in evidence.md. */
export function saw(text: string): void {
  console.log(`  ${text}`);
  if (folder) current()?.seen.push(text);
}

/** Copies a picture the scenario saved into the evidence. */
export function keepPicture(file: string): void {
  const scenario = current();
  if (!folder || !scenario) return;
  const name = `${scenario.name}-${basename(file)}`;
  copyFileSync(file, join(folder, name));
  scenario.pictures.push(name);
}

/** Saves a recording into the evidence and answers its path. */
export function keepRecording(name: string, gif: Buffer): string | null {
  const scenario = current();
  if (!folder || !scenario) return null;
  const file = `${scenario.name}-${name}.gif`;
  writeFileSync(join(folder, file), gif);
  scenario.recordings.push(file);
  return join(folder, file);
}

// A fenced block that the text cannot close early.
const fenced = (text: string) => ['```', text.replaceAll('```', "'''"), '```'];

/** Writes evidence.md into the evidence folder, its pictures named by file, and answers its path. */
export function writeEvidence(): string {
  if (!folder) throw new Error('This run is not proving.');
  const text = scenarios.map((scenario) => {
    const lines = [`### Scenario \`${scenario.name}\` ${scenario.failure === undefined ? 'passed' : 'failed'}`, ''];
    if (scenario.failure !== undefined) lines.push(...fenced(scenario.failure), '');
    if (scenario.seen.length > 0) lines.push(...fenced(scenario.seen.join('\n')), '');
    for (const file of scenario.recordings)
      lines.push(`**${file.slice(scenario.name.length + 1, -4)}**`, '', `<img src="${file}" alt="${file}" width="640">`, '');
    if (scenario.pictures.length > 0) {
      lines.push(`<details open><summary>Pictures (${scenario.pictures.length})</summary>`, '');
      for (const file of scenario.pictures) lines.push(`<img src="${file}" alt="${file}" title="${file}" width="400">`);
      lines.push('', '</details>', '');
    }
    return lines.join('\n');
  });
  const file = join(folder, 'evidence.md');
  writeFileSync(file, text.join('\n'));
  return file;
}
