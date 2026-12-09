// The document's units and workspaces on the scratch document. A package sets the length unit to
// another one and back, and a unit Onshape does not offer is refused; it opens the workspace already
// open, and a workspace the document does not have fails and names the one Onshape opened. The run
// leaves the units as it found them.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();
const app = await launchApp({
  profileFrom: profile,
  packages: ['acme.views'],
  files: {
    'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n',
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { client } = app;
type Units = { length: string; angle: string; mass: string };
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.views', code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result;
let start: Units | null = null;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  start = (await evaluate('return await cadflow.document.units();')) as Units;
  console.log(`  units at the start: ${JSON.stringify(start)}`);
  const other = start.length === 'millimeter' ? 'inch' : 'millimeter';
  assert.deepEqual(await evaluate(`return await cadflow.document.setUnits({ length: '${other}' });`), { ...start, length: other });
  assert.deepEqual(await evaluate('return await cadflow.document.units();'), { ...start, length: other }, 'The units read back as set.');
  assert.deepEqual(await evaluate(`return await cadflow.document.setUnits({ length: '${start.length}' });`), start);
  assert.equal(((await evaluate("return await cadflow.document.setUnits({ length: 'furlong' });")) as { code: string }).code, 'invalid-args');
  console.log(`  length set to ${other} and back to ${start.length}; furlong refused`);

  const { workspaceId } = (await evaluate('return await cadflow.document.info();')) as { workspaceId: string };
  assert.deepEqual(await evaluate(`return await cadflow.document.switchWorkspace('${workspaceId}');`), { workspaceId });
  const missing = (await evaluate("return await cadflow.document.switchWorkspace('aaaaaaaaaaaaaaaaaaaaaaaa');")) as { code: string; message: string };
  assert.equal(missing.code, 'failed', JSON.stringify(missing));
  console.log(`  a workspace the document does not have: ${missing.message}`);
  const after = (await evaluate('return await cadflow.document.info();')) as { workspaceId: string };
  assert.equal(after.workspaceId, workspaceId, 'Onshape opened the default workspace, which the document opened in.');
  console.log('document-settings: passed');
} finally {
  if (start) await evaluate(`return await cadflow.document.setUnits(${JSON.stringify(start)});`).catch(() => {});
  await app.quit();
}
