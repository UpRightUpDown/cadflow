// A package written in TypeScript, on the built app with no Onshape document: `cadflow new`
// makes it, `cadflow dev` builds and loads it, and its command runs typed in the host, with its
// default filled in and wrong arguments refused. A changed rule is built and run again, and a build
// that fails a type check leaves the last good one running.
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
const refused = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof ControlError ? error.code : String(error)));

const app = await launchApp();
try {
  const dev = await cli('dev', folder, '--user-folder', app.userFolder);
  assert.equal(dev.code, 0, dev.out);
  console.log(`  cadflow dev: ${dev.out.trim().replaceAll('\n', ' | ')}`);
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

  // The rule now keeps a number equal to the limit. cadflow reads the new build within a second.
  let mark = await logMark(app.client);
  const strictSource = readFileSync(source, 'utf8');
  writeFileSync(source, strictSource.replace('value < under', 'value <= under'));
  const rebuilt = await cli('build', folder);
  assert.equal(rebuilt.code, 0, rebuilt.out);
  await logLine(app.client, 'shop: Read again', mark);
  const inclusive = await run({ values: [0.31, 0.5, 1.9, 2] });
  assert.deepEqual(inclusive.result, { matches: [0.31, 0.5, 1.9, 2], count: 4 });
  console.log(`  equal now counts: ${JSON.stringify(inclusive.result)}`);

  // A rule that answers the wrong type does not build, and the last good build keeps running.
  mark = await logMark(app.client);
  writeFileSync(source, strictSource.replace('count: matches.length', "count: 'many'"));
  const failed = await cli('build', folder);
  assert.equal(failed.code, 1);
  assert.match(failed.out, /^src\/index\.ts:\d+:\d+: TS2322/);
  console.log(`  a type error: ${failed.out.split('\n')[0]!.slice(0, 80)}... | ${failed.out.trim().split('\n').at(-1)}`);
  const still = await run({ values: [0.31, 0.5, 1.9, 2] });
  assert.deepEqual(still.result, { matches: [0.31, 0.5, 1.9, 2], count: 4 });
  console.log(`  still runs the last good build: ${JSON.stringify(still.result)}`);
} finally {
  await app.quit();
}
