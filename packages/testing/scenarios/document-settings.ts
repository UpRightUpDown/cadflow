// The document's units and workspaces on the scratch document. A package sets the length unit to
// another one and back, and a unit Onshape does not offer is refused. It lists the workspaces, opens
// Main by its name and the run's branch again by its name, and a workspace the document does not
// have is refused before anything opens. Opening Main makes it the account's workspace for the
// document for a moment; every run opens the scratch document by its branch's address, so none lands there.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.views'],
  files: {
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { document } = app;
const { client } = app;
type Units = { length: string; angle: string; mass: string };
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.views', code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  const start = (await evaluate('return await cadflow.document.units();')) as Units;
  console.log(`  units at the start: ${JSON.stringify(start)}`);
  const other = start.length === 'millimeter' ? 'inch' : 'millimeter';
  assert.deepEqual(await evaluate(`return await cadflow.document.setUnits({ length: '${other}' });`), { ...start, length: other });
  assert.deepEqual(await evaluate('return await cadflow.document.units();'), { ...start, length: other }, 'The units read back as set.');
  assert.deepEqual(await evaluate(`return await cadflow.document.setUnits({ length: '${start.length}' });`), start);
  assert.equal(((await evaluate("return await cadflow.document.setUnits({ length: 'furlong' });")) as { code: string }).code, 'invalid-args');
  console.log(`  length set to ${other} and back to ${start.length}; furlong refused`);

  const { workspaceId } = (await evaluate('return await cadflow.document.info();')) as { workspaceId: string };
  const workspaces = (await evaluate('return await cadflow.document.workspaces();')) as { id: string; name: string }[];
  const branch = workspaces.find((workspace) => workspace.id === workspaceId)!;
  const main = workspaces.find((workspace) => workspace.name === 'Main')!;
  assert.ok(branch && main, JSON.stringify(workspaces));
  assert.deepEqual(await evaluate("return await cadflow.document.switchWorkspace('Main');"), { workspaceId: main.id });
  assert.equal(((await evaluate('return await cadflow.document.info();')) as { workspaceId: string }).workspaceId, main.id);
  assert.deepEqual(await evaluate(`return await cadflow.document.switchWorkspace(${JSON.stringify(branch.name)});`), { workspaceId });
  console.log(`  opened Main and ${branch.name} by name, among ${workspaces.length} workspaces`);
  const missing = (await evaluate("return await cadflow.document.switchWorkspace('aaaaaaaaaaaaaaaaaaaaaaaa');")) as { code: string; message: string };
  assert.equal(missing.code, 'not-found', JSON.stringify(missing));
  // The message lists at most 40 workspaces, and the scratch document may have more.
  assert.match(missing.message, /^This document has no workspace named aaaaaaaaaaaaaaaaaaaaaaaa\. Its workspaces are /);
  assert.equal(((await evaluate('return await cadflow.document.info();')) as { workspaceId: string }).workspaceId, workspaceId, 'Nothing opened.');
  console.log('document-settings: passed');
} finally {
  await app.quit();
}
