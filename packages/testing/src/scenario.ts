// Runs scenarios: `npm run scenario` runs them all, `npm run scenario -- <name>` runs one. Each is
// a script in ../scenarios that throws when what it checks is wrong. `--prove` gathers what the run
// shows into a folder outside the repo for a PR's evidence.
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beginScenario, endScenario, startProving, writeEvidence } from './evidence.ts';
import { quitOpenApps } from './launcher.ts';

const folder = join(import.meta.dirname, '../scenarios');
const flags = process.argv.slice(2).filter((arg) => arg.startsWith('--'));
const names = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const prove = flags.includes('--prove');
const unknown = flags.filter((flag) => flag !== '--prove');
if (unknown.length > 0) {
  console.error(`No option ${unknown.join(', ')}. There is --prove.`);
  process.exit(1);
}
const all = readdirSync(folder)
  .filter((file) => file.endsWith('.ts'))
  .map((file) => file.slice(0, -3));
const chosen = names.length > 0 ? names : all;
if (prove) startProving(join(homedir(), 'cadflow-evidence', new Date().toISOString().slice(0, 19).replaceAll(':', '-')));

// A scenario that waits on what never comes, such as an Onshape tab that never finishes loading,
// would hold up every scenario after it. Past this long its cadflow is quit, which ends the wait.
const limit = 15 * 60_000;

let failed = 0;
for (const name of chosen) {
  if (!all.includes(name)) {
    console.error(`No scenario named ${name}. There are: ${all.join(', ')}`);
    failed++;
    continue;
  }
  console.log(`scenario ${name}`);
  beginScenario(name);
  const ran = import(pathToFileURL(join(folder, `${name}.ts`)).href);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), limit)));
  try {
    if ((await Promise.race([ran, late])) === 'late') {
      // Its own cleanup runs once what it waited on has failed, before the next scenario starts.
      await quitOpenApps();
      await ran.catch(() => {});
      throw new Error(`It ran past ${limit / 60_000} minutes, so its cadflow was quit.`);
    }
    endScenario();
    console.log(`passed ${name}`);
  } catch (error) {
    endScenario(error);
    console.error(`failed ${name}:`, error);
    failed++;
  } finally {
    clearTimeout(timer);
  }
}
if (prove) console.log(`evidence: ${writeEvidence()}`);
process.exitCode = failed > 0 ? 1 : 0;
