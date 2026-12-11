// Runs scenarios: `npm run scenario` runs them all, `npm run scenario -- <name>` runs one. Each is
// a script in ../scenarios that throws when what it checks is wrong. `--prove` gathers what the run
// shows into a folder outside the repo for a PR's evidence, and `--gist` also puts it in a secret gist.
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beginScenario, endScenario, pushToGist, startProving, writeEvidence } from './evidence.ts';

const folder = join(import.meta.dirname, '../scenarios');
const flags = process.argv.slice(2).filter((arg) => arg.startsWith('--'));
const names = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const gist = flags.includes('--gist');
const prove = gist || flags.includes('--prove');
const unknown = flags.filter((flag) => flag !== '--gist' && flag !== '--prove');
if (unknown.length > 0) {
  console.error(`No option ${unknown.join(', ')}. There are --prove and --gist.`);
  process.exit(1);
}
const all = readdirSync(folder)
  .filter((file) => file.endsWith('.ts'))
  .map((file) => file.slice(0, -3));
const chosen = names.length > 0 ? names : all;
if (prove) startProving(join(homedir(), 'cadflow-evidence', new Date().toISOString().slice(0, 19).replaceAll(':', '-')));

let failed = 0;
for (const name of chosen) {
  if (!all.includes(name)) {
    console.error(`No scenario named ${name}. There are: ${all.join(', ')}`);
    failed++;
    continue;
  }
  console.log(`scenario ${name}`);
  beginScenario(name);
  try {
    await import(pathToFileURL(join(folder, `${name}.ts`)).href);
    endScenario();
    console.log(`passed ${name}`);
  } catch (error) {
    endScenario(error);
    console.error(`failed ${name}:`, error);
    failed++;
  }
}
if (prove) {
  const evidence = writeEvidence();
  if (gist) console.log(`evidence: ${pushToGist()}\n  Look at every picture for anything private before it goes in a PR.`);
  console.log(`evidence: ${evidence}`);
}
process.exitCode = failed > 0 ? 1 : 0;
