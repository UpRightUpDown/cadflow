// A workspace another tab is loading is not deleted. The run makes a second branch, holds a tab's
// load of it with DevTools so the load is under way and nothing has opened yet, and asks the tab on
// screen to delete it. The delete is refused, and the second branch is deleted once the load ends.
import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { tabsClose, tabsNavigate, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import { inWorkspace, workspaceIdOf } from '@cadflow/toolkit/onshape-address';
import { findPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';

const app = await launchOnshape();
const { client } = app;
const home = workspaceIdOf(app.document)!;
let second: string | undefined;
let loading: number | undefined;

try {
  const { tab: asking } = await client.call(tabsOpen, { url: app.document });
  const call = async (id: string, args: Record<string, string> = {}) => {
    const answer = await client.call(functionsCall, { id, args, tab: asking.id });
    if (answer.error) throw Object.assign(new Error(`${id}: ${answer.error.message}`), { code: answer.error.code });
    return answer.result;
  };
  second = ((await call('cadflow.document.branch', { version: app.startVersion, name: `scenario ${basename(app.run)} loading` })) as { workspaceId: string })
    .workspaceId;
  await call('cadflow.document.switchWorkspace', { workspace: home });
  saw(`made the branch ${second} and went back to ${home}`);

  // The other tab starts on a page that needs no sign-in, then loads the second branch, whose page
  // DevTools holds.
  const marked = 'https://example.com/?cadflow-held';
  loading = (await client.call(tabsOpen, { url: marked })).tab.id;
  const page = await findPage(join(app.run, 'profile'), 'the tab that loads', (url) => url === marked);
  const held = new Promise<string>((resolve) => page.on('Fetch.requestPaused', (params) => resolve((params as { requestId: string }).requestId)));
  await page.send('Fetch.enable', { patterns: [{ urlPattern: `*/w/${second}/*`, resourceType: 'Document', requestStage: 'Request' }] });
  await client.call(tabsNavigate, { id: loading, to: inWorkspace(app.document, second)! });
  const request = await held;
  saw(`tab ${loading} is loading ${second}, held before Onshape answers`);

  await client.call(tabsSwitch, { id: asking.id });
  const refused = await call('cadflow.document.deleteWorkspace', { workspace: second }).then(
    () => null,
    (error: Error & { code?: string }) => error,
  );
  saw(`deleting ${second} while tab ${loading} loads it: ${refused ? `${refused.code}, ${refused.message}` : 'deleted'}`);
  assert.equal(refused?.code, 'wrong-place', 'A workspace a tab is loading is not deleted.');

  await page.send('Fetch.failRequest', { requestId: request, errorReason: 'Aborted' });
  page.close();
  console.log('delete-while-loading: passed');
} finally {
  // Once no tab loads it, the second branch can go, from the run's own.
  if (loading !== undefined) await client.call(tabsClose, { id: loading }).catch(() => undefined);
  if (second) {
    await app.call('cadflow.document.deleteWorkspace', { workspace: second }).then(
      () => saw(`deleted ${second} once no tab was loading it`),
      (error: Error & { code?: string }) => error.code === 'not-found' || console.error(`  could not delete the branch ${second}: ${error.message}`),
    );
  }
  await app.quit();
}
