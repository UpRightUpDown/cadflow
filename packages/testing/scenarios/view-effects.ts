// Effects on the 3D view, on the scratch document's part: Acme measure highlights it, outlines it,
// then isolates it. While Acme measure isolates, Globex panel is refused. Turning Acme measure off
// loads the tab again, which ends its effects, and then Globex panel's isolate goes through.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape({
  packages: ['acme.measure', 'globex.panel'],
  files: { 'packages.json': '{ "on": ["acme.measure", "globex.panel"] }\n' },
});
const { client, document, evaluate, drawn } = app;
// Whether Onshape's Isolate panel is on the page, read in a package's world, which shares the page's DOM.
const panelOpen = async (id: string) =>
  (await evaluate(id, "return [...document.querySelectorAll('*')].some((e) => e.children.length === 0 && e.textContent.trim() === 'Isolate' && e.getBoundingClientRect().width > 0);")) as boolean;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.measure: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  await app.untilModelDrawn('acme.measure');
  await evaluate('acme.measure', 'await cadflow.view.fit(); return null;');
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
  const refused = await evaluate('globex.panel', `await cadflow.view.isolate(${items}); return 'isolated';`).catch((error: { code: string }) => error);
  assert.equal((refused as { code?: string }).code, 'busy');
  saw("while Acme measure isolates, Globex panel's isolate is refused with busy");

  // Turning Acme measure off ends its effects, so Globex panel may isolate now.
  const off = await logMark(client);
  await client.call(packagesTurnOff, { id: 'acme.measure' });
  await logLine(client, 'globex.panel: Started in a tab', off);
  // The page loaded again, and the call waits for it to open the document.
  assert.equal(await evaluate('globex.panel', `await cadflow.view.isolate(${items}, { opacity: 0.6 }); return 'isolated';`), 'isolated');
  await poll("Onshape's Isolate panel for Globex panel's isolate", () => panelOpen('globex.panel'), 5000);
  await drawn('globex.panel');
  await app.screenshot('globex-isolate');
  // The self-test runs once the page runtime has looked at the tab's place, and that look leaves an
  // isolate made in the tab before it as it is.
  await logLine(client, 'toolkit: The self-test found everything', off);
  await drawn('globex.panel');
  assert.ok(await panelOpen('globex.panel'), "Globex panel's isolate did not hold.");
  saw("once Acme measure is off, Globex panel's isolate goes through and holds after the tab's place is looked at again");
  await evaluate('globex.panel', 'await cadflow.view.isolate([]); return null;');
  await poll("Onshape's Isolate panel to close", async () => !(await panelOpen('globex.panel')), 5000);
} finally {
  await app.quit();
}
