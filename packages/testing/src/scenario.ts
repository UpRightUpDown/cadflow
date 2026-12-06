// Runs scenarios: `npm run scenario` runs them all, `npm run scenario -- <name>` runs one. Each is
// a script in ../scenarios that throws when what it checks is wrong.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const folder = join(import.meta.dirname, '../scenarios');
const names = process.argv.slice(2);
const all = readdirSync(folder)
  .filter((file) => file.endsWith('.ts'))
  .map((file) => file.slice(0, -3));
const chosen = names.length > 0 ? names : all;

let failed = 0;
for (const name of chosen) {
  if (!all.includes(name)) {
    console.error(`No scenario named ${name}. There are: ${all.join(', ')}`);
    failed++;
    continue;
  }
  console.log(`scenario ${name}`);
  try {
    await import(pathToFileURL(join(folder, `${name}.ts`)).href);
    console.log(`passed ${name}`);
  } catch (error) {
    console.error(`failed ${name}:`, error);
    failed++;
  }
}
process.exitCode = failed > 0 ? 1 : 0;
