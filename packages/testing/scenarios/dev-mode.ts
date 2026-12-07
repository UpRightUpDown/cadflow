// Dev mode on the built app, signed out: `cadflow dev` loads a working folder built by a real
// bundler in place and turns it on; a rebuild is read again within a second, and a change to the
// source or node_modules is not; the package's log and running code in its world answer through
// outside control. Running in a document tab needs a signed-in Onshape, so this stops before it.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'rolldown';
import { logsRead, tabsOpen } from '@cadflow/contracts/operations';
import { packagesList } from '@cadflow/contracts/package';
import { packagesEval, packagesLog } from '@cadflow/contracts/package-dev';
import { shellShow } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlError } from '@cadflow/control/client';
import { launchApp } from '../src/launcher.ts';

const working = mkdtempSync(join(tmpdir(), 'cadflow-acme-'));
mkdirSync(join(working, 'src'));
mkdirSync(join(working, 'node_modules', 'left-pad'), { recursive: true });
writeFileSync(
  join(working, 'manifest.json'),
  JSON.stringify({ id: 'acme', name: 'Acme', version: '1.0.0', developer: 'Acme', description: 'Counts the parts it is given.', page: 'dist/page.js', commands: [{ id: 'acme.count', title: 'Count the parts', places: ['partStudio'] }] }, null, 2),
);
writeFileSync(join(working, 'src', 'count.ts'), 'export function count(parts: number): number {\n  if (parts > 1) throw new Error(`Cannot count ${parts} parts.`);\n  return parts;\n}\n');
const rebuild = (extra: string) => {
  writeFileSync(join(working, 'src', 'page.ts'), `import { count } from "./count.ts";\ndeclare const cadflow: { commands: { handle(id: string, fn: (args: { parts: number }) => unknown): void } };\ncadflow.commands.handle("acme.count", (args) => count(args.parts)${extra});\n`);
  return build({ cwd: working, input: join(working, 'src', 'page.ts'), output: { file: join(working, 'dist', 'page.js'), format: 'iife', sourcemap: true }, logLevel: 'silent' });
};
await rebuild('');

const app = await launchApp();
try {
  await app.client.call(tabsOpen, { url: 'https://example.com' });

  const out: string[] = [];
  const code = await main(['dev', working, '--user-folder', app.userFolder], { out: (t) => out.push(t), err: (t) => out.push(t) });
  assert.equal(code, 0, out.join(''));
  console.log(`  cadflow dev: ${out.join('').trim().replaceAll('\n', ' | ')}`);
  const acme = (await app.client.call(packagesList, {})).packages.find((p) => p.id === 'acme');
  assert.equal(acme?.on, true);
  assert.deepEqual(acme?.source, { type: 'folder', path: working });

  // A change to the source or node_modules is not what cadflow runs: nothing is read.
  let { next } = await app.client.call(logsRead, { limit: 1 });
  writeFileSync(join(working, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1;');
  writeFileSync(join(working, 'src', 'count.ts'), 'export function count(parts: number): number {\n  if (parts > 1) throw new Error(`Cannot count ${parts} parts.`);\n  return parts; // changed\n}\n');
  const quiet = await app.client.call(logsRead, { after: next, grep: 'Read again', wait: false });
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.deepEqual([...quiet.lines, ...(await app.client.call(logsRead, { after: next, grep: 'Read again' })).lines], []);
  console.log('  a change to src and node_modules read nothing in 600 ms');

  // A rebuild is read again, and every tab is sent the new code, within a second.
  ({ next } = await app.client.call(logsRead, { limit: 1 }));
  const saved = Date.now();
  await rebuild(' + 0');
  const read = await app.client.call(logsRead, { after: next, grep: 'acme: Read again', wait: true });
  const took = Date.now() - saved;
  assert.equal(read.lines.length, 1);
  assert.ok(took < 1000, `took ${took} ms`);
  console.log(`  logged ${took} ms after the rebuild started: ${read.lines[0]!.source}: ${read.lines[0]!.message}`);

  // The package's log answers, and running code needs a tab where the package runs.
  const log = await app.client.call(packagesLog, { id: 'acme' });
  assert.ok(Array.isArray(log.entries));
  console.log(`  packages.log: ${log.entries.length} entries, next ${log.next} (no Onshape document is open)`);
  const refused = await app.client.call(packagesEval, { id: 'acme', code: 'return 1;' }).catch((error: unknown) => error);
  assert.ok(refused instanceof ControlError && refused.code === 'not-available', String(refused));
  console.log(`  packages.eval on example.com: ${refused.code}: ${refused.message}`);
  const bad = await app.client.call(packagesEval, { id: 'acme', code: 'return 1 +;' }).catch((error: unknown) => error);
  assert.ok(bad instanceof ControlError && bad.code === 'invalid-args', String(bad));
  console.log(`  packages.eval with a mistake: ${bad.code}: ${bad.message}`);

  // Running `cadflow dev` again starts it again, and the Packages screen shows where it runs from.
  out.length = 0;
  assert.equal(await main(['dev', working, '--user-folder', app.userFolder], { out: (t) => out.push(t), err: (t) => out.push(t) }), 0, out.join(''));
  await app.client.call(shellShow, { screen: 'packages' });
  console.log(`  picture: ${await app.windowShot(`dev-mode-packages-${process.env.CADFLOW_THEME ?? 'system'}`)}`);
} finally {
  await app.quit();
}
