// A package written in TypeScript, on the built app with no Onshape document: `cadflow new`
// makes it, `cadflow dev --follow` builds and loads it, and its command runs typed in the host,
// with its default filled in and wrong arguments refused. Saving a changed rule builds and runs it
// again, once, and a save that fails a type check leaves the last good build running. When cadflow
// closes, the command line stops watching and ends.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { commandsRun } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlError } from '@cadflow/control/client';
import { launchApp } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const folder = join(mkdtempSync(join(tmpdir(), 'cadflow-ts-')), 'shop');
const cli = async (...argv: string[]) => {
  const out: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => out.push(t) });
  return { code, out: out.join('') };
};
const made = await cli('new', folder);
assert.equal(made.code, 0, made.out);
// The repo's TypeScript, where `npm install` would put the project's own.
mkdirSync(join(folder, 'node_modules'));
symlinkSync(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), join(folder, 'node_modules', 'typescript'), 'junction');
const source = join(folder, 'src', 'index.ts');
const refused = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error instanceof ControlError ? error.code : String(error)),
  );

const app = await launchApp();
// What `cadflow dev --follow` has printed so far, and a wait for what it prints next.
const printed: string[] = [];
let heard = () => {};
const hear = (text: string) => {
  printed.push(text);
  heard();
};
const prints = async (pattern: RegExp) => {
  while (!pattern.test(printed.join(''))) await new Promise<void>((resolve) => (heard = resolve));
};
const builds = () => printed.join('').match(/^Built shop /gm)?.length ?? 0;
let following: Promise<number> | undefined;
try {
  following = main(['dev', folder, '--follow', '--user-folder', app.userFolder], { out: hear, err: hear });
  await prints(/runs from/);
  console.log(`  cadflow dev --follow: ${printed.join('').trim().replaceAll('\n', ' | ')}`);
  const run = (args: Record<string, number | string | boolean | number[]>) => app.client.call(commandsRun, { id: 'shop.under', args });

  const strict = await run({ values: [0.31, 0.5, 1.9, 2] });
  assert.deepEqual(strict.result, { matches: [0.31, 0.5, 1.9], count: 3 });
  console.log(`  under left out, so 2: ${JSON.stringify(strict.result)}`);
  const preset = await run({ values: [0.31, 0.5, 1.9, 2], under: 0.5 });
  assert.deepEqual(preset.result, { matches: [0.31], count: 1 });
  console.log(`  under 0.5: ${JSON.stringify(preset.result)}`);
  for (const args of [{ values: [1], under: 'two' }, { under: 2 }, { values: [1], extra: true }] as Record<string, number | string | boolean | number[]>[]) {
    const code = await refused(run(args));
    assert.ok(code === 'invalid-args' || code === 'missing-args', `${JSON.stringify(args)}: ${code}`);
    console.log(`  ${JSON.stringify(args)}: ${code}`);
  }

  // Saved, the rule now keeps a number equal to the limit, and cadflow reads the new build.
  const mark = await logMark(app.client);
  const strictSource = readFileSync(source, 'utf8');
  writeFileSync(source, strictSource.replace('value < under', 'value <= under'));
  await logLine(app.client, 'shop: Read again', mark);
  const inclusive = await run({ values: [0.31, 0.5, 1.9, 2] });
  assert.deepEqual(inclusive.result, { matches: [0.31, 0.5, 1.9, 2], count: 4 });
  console.log(`  saved, equal now counts: ${JSON.stringify(inclusive.result)}`);
  // The build's own writes to dist and .cadflow are not saves, so one save is one build.
  // oxlint-disable-next-line cadflow/no-wait-in-tests -- this proves no build follows, so there is nothing to wait for.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(builds(), 2, printed.join(''));
  console.log(`  builds after one save: ${builds()} (the first, then the save's)`);

  // A saved rule that answers the wrong type does not build, and the last good build keeps running.
  const before = printed.length;
  writeFileSync(source, strictSource.replace('count: matches.length', "count: 'many'"));
  await prints(/The build stopped/);
  const failed = printed.slice(before).join('');
  assert.match(failed, /^src\/index\.ts:\d+:\d+: TS2322/m);
  console.log(`  a type error: ${failed.split('\n')[0]!.slice(0, 80)}... | ${failed.trim().split('\n').at(-1)}`);
  const still = await run({ values: [0.31, 0.5, 1.9, 2] });
  assert.deepEqual(still.result, { matches: [0.31, 0.5, 1.9, 2], count: 4 });
  console.log(`  still runs the last good build: ${JSON.stringify(still.result)}`);
} finally {
  await app.quit();
}
// With cadflow closed, the command line stops following and watching, and ends.
const ended = await Promise.race([following, new Promise((resolve) => setTimeout(() => resolve('still running'), 15_000))]);
assert.equal(typeof ended, 'number', `cadflow dev --follow after cadflow closed: ${String(ended)}`);
console.log(`  cadflow closed, so dev --follow ended with code ${String(ended)}`);
