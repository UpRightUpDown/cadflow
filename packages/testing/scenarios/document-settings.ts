// The document's units and workspaces on the scratch document. A package reads the units, lists
// the workspaces, opens Main by its name and the run's branch again by its name, and a workspace
// the document does not have is refused before anything opens. Opening Main makes it the account's workspace for the
// document for a moment; every run opens the scratch document by its branch's address, so none lands there.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';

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
const evaluate = (code: string) =>
  app.evaluate('acme.views', code).catch((error: { code: string; message: string }) => ({ code: error.code, message: error.message }));

try {
  await client.call(tabsOpen, { url: document });

  const units = (await evaluate('return await cadflow.document.units();')) as Units;
  assert.ok(units.length && units.angle && units.mass, JSON.stringify(units));
  saw(`units: ${JSON.stringify(units)}`);

  const { workspaceId } = (await evaluate('return await cadflow.document.info();')) as { workspaceId: string };
  const workspaces = (await evaluate('return await cadflow.document.workspaces();')) as { id: string; name: string }[];
  const branch = workspaces.find((workspace) => workspace.id === workspaceId)!;
  const main = workspaces.find((workspace) => workspace.name === 'Main')!;
  assert.ok(branch && main, JSON.stringify(workspaces));
  assert.deepEqual(await evaluate("return await cadflow.document.switchWorkspace('Main');"), { workspaceId: main.id });
  assert.equal(((await evaluate('return await cadflow.document.info();')) as { workspaceId: string }).workspaceId, main.id);
  assert.deepEqual(await evaluate(`return await cadflow.document.switchWorkspace(${JSON.stringify(branch.name)});`), { workspaceId });
  saw(`opened Main and ${branch.name} by name, among ${workspaces.length} workspaces`);
  const missing = (await evaluate("return await cadflow.document.switchWorkspace('aaaaaaaaaaaaaaaaaaaaaaaa');")) as { code: string; message: string };
  assert.equal(missing.code, 'not-found', JSON.stringify(missing));
  // The message lists at most 40 workspaces, and the scratch document may have more.
  assert.match(missing.message, /^This document has no workspace named aaaaaaaaaaaaaaaaaaaaaaaa\. Its workspaces are /);
  assert.equal(((await evaluate('return await cadflow.document.info();')) as { workspaceId: string }).workspaceId, workspaceId, 'Nothing opened.');
  console.log('document-settings: passed');
} finally {
  await app.quit();
}
