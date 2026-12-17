// An outside program and a package the person lets outside programs call, on the run's branch of
// the scratch document. Over MCP, functions.call runs Acme views' functions, and events.read gives
// Acme's own events.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { eventsRead } from '@cadflow/contracts/events';
import { commandsRun, shellShow } from '@cadflow/contracts/shell';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, isOverlayPage, onOnshape } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { poll } from '../src/poll.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({ packages: ['acme.views'], files: { 'packages.json': '{ "on": ["acme.views"], "outside": ["acme.views"] }\n' } });
const { client, userFolder } = app;
const { port, token } = readControlFile(userFolder)!;

// One MCP request, as an agent's client sends it over Streamable HTTP.
async function mcp(method: string, params: Record<string, unknown>) {
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const answer = (await response.json()) as { result?: Record<string, unknown>; error?: unknown };
  if (!answer.result) throw new Error(`MCP ${method}: ${JSON.stringify(answer.error)}`);
  return answer.result;
}

// A run that cannot reach the overlay still closes its app.
const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', isOverlayPage).catch(async (error: unknown) => {
  await app.quit().catch(() => undefined);
  throw error;
});
try {
  const mark = await logMark(client);
  await onOnshape(
    client,
    join(app.run, 'profile'),
    async () => {
      // view.setCamera does not wait for Onshape to open the document, as a change does.
      await logLine(client, 'toolkit: The self-test found everything', mark);

      // Over MCP, functions.call runs one of Acme's functions and answers what Acme gave.
      const called = (await mcp('tools/call', { name: 'functions.call', arguments: { id: 'acme.views.view', args: {} } })) as { structuredContent?: unknown; isError?: boolean };
      assert.equal(called.isError, undefined);
      assert.deepEqual(called.structuredContent, { result: { view: 'isometric' } });
      saw(`MCP functions.call acme.views.view: ${JSON.stringify(called.structuredContent)}`);

      // Reading Acme's events has the tab send them; a turn sends the before-event and the after-event.
      // The turns wait until Onshape has drawn the model, as the self-test can finish first.
      await app.untilModelDrawn('acme.views');
      let { next } = await client.call(eventsRead, { names: ['acme.views.turning', 'acme.views.turned'] });
      for (const view of ['front', 'top']) await client.call(commandsRun, { id: 'acme.views.turn', args: { view } });
      const heard = await poll('Acme views\' events', async () => {
        const answer = await client.call(eventsRead, { after: next, names: ['acme.views.turning', 'acme.views.turned'], wait: true });
        next = answer.next;
        return answer.events.length >= 4 ? answer.events : undefined;
      });
      assert.deepEqual(heard.slice(-2).map((e) => [e.name, e.data]), [
        ['acme.views.turning', { view: 'top' }],
        ['acme.views.turned', { view: 'top' }],
      ]);
      for (const event of heard) saw(`heard ${event.name} tab ${event.tab} ${JSON.stringify(event.data)}`);

      // The Packages screen's switch says allowing Acme lets programs call its functions and hear its events.
      await client.call(shellShow, { screen: 'packages' });
      await poll('the Packages screen', () => overlay.read<boolean>(`document.body.innerText.includes('Outside programs can call its 2 functions and hear its 2 events')`));
      await app.windowShot('packages-outside-switch');
      await client.call(shellShow, { screen: null });
    },
    app.document,
  );
} finally {
  overlay.close();
  await app.quit();
}
