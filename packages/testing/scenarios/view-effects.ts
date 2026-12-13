// Effects on the 3D view, on the scratch document's part: Acme measure highlights it, outlines it,
// then isolates it. While Acme measure isolates, Globex panel is refused. Turning Acme measure off
// loads the tab again, which ends its effects, and then Globex panel's isolate goes through.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.measure', 'globex.panel'],
  files: { 'packages.json': '{ "on": ["acme.measure", "globex.panel"] }\n' },
});
const { client, document } = app;
const evaluate = async (id: string, code: string) => {
  const { result, error } = await client.call(packagesEval, { id, code });
  if (error) throw new Error(`The code threw ${error.code}: ${error.message}`);
  return result;
};
// Two frames of the page, so what was just drawn is on screen for a picture.
const drawn = (id: string) => evaluate(id, 'await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;');
// Whether Onshape's Isolate panel is on the page, read in a package's world, which shares the page's DOM.
const panelOpen = async (id: string) =>
  (await evaluate(id, "return [...document.querySelectorAll('*')].some((e) => e.children.length === 0 && e.textContent.trim() === 'Isolate' && e.getBoundingClientRect().width > 0);")) as boolean;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.measure: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  // Only to frame the pictures: a turn Onshape does not make while the model still loads is no failure.
  await evaluate('acme.measure', "for (const view of ['front', 'isometric']) { try { await cadflow.view.turnTo(view); } catch {} } await cadflow.view.fit(); return null;");
  const parts = (await evaluate('acme.measure', 'return (await cadflow.partStudio.parts()).map((p) => p.id);')) as string[];
  assert.ok(parts.length > 0, 'The scratch document has no part.');
  const items = JSON.stringify(parts);
  await drawn('acme.measure');
  await app.screenshot('before');

  await evaluate('acme.measure', `await cadflow.view.highlight(${items}); return null;`);
  await drawn('acme.measure');
  await app.screenshot('highlight');
  await evaluate('acme.measure', `await cadflow.view.highlight(${items}, { outline: true }); return null;`);
  await drawn('acme.measure');
  await app.screenshot('outline');
  await evaluate('acme.measure', 'await cadflow.view.highlight([]); return null;');

  await evaluate('acme.measure', `await cadflow.view.isolate(${items}, { opacity: 0.3 }); return null;`);
  await drawn('acme.measure');
  await app.screenshot('isolate');
  assert.ok(await panelOpen('acme.measure'), "Onshape's Isolate panel did not open.");
  const refused = await client.call(packagesEval, { id: 'globex.panel', code: `await cadflow.view.isolate(${items}); return 'isolated';` });
  assert.equal(refused.error?.code, 'busy');

  // Turning Acme measure off ends its effects, so Globex panel may isolate now.
  const off = await logMark(client);
  await client.call(packagesTurnOff, { id: 'acme.measure' });
  await logLine(client, 'globex.panel: Started in a tab', off);
  // The page that loaded again learns it is in a Part Studio a moment after the package starts.
  const isolating = `for (const until = Date.now() + 30_000; ; await new Promise((r) => setTimeout(r, 250))) {
    try { await cadflow.view.isolate(${items}, { opacity: 0.6 }); return 'isolated'; }
    catch (error) { if (error.code !== 'wrong-place' || Date.now() > until) return error.code + ': ' + error.message; }
  }`;
  assert.equal(await evaluate('globex.panel', isolating), 'isolated');
  await drawn('globex.panel');
  await app.screenshot('globex-isolate');
  // The tab's place, looked at again just after, leaves an isolate made in that tab as it is.
  await evaluate('globex.panel', 'await new Promise((r) => setTimeout(r, 3000)); return null;');
  assert.ok(await panelOpen('globex.panel'), "Globex panel's isolate did not hold.");
  await evaluate('globex.panel', 'await cadflow.view.isolate([]); await new Promise((r) => setTimeout(r, 500)); return null;');
  assert.equal(await panelOpen('globex.panel'), false);
} finally {
  await app.quit();
}
