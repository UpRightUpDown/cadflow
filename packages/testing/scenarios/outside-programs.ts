// An outside program and a package the person lets outside programs call, on the run's branch of
// the scratch document. MCP offers Acme views' functions as tools of their own, and events.read
// gives Acme's own events. The program asks the person, lets them pick, and shows a progress note
// and labels; a paired program's label goes when the person unpairs it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { eventsRead } from '@cadflow/contracts/events';
import { screenAsk, screenLabel, screenPick, screenProgress, screenRemove, screenUpdate } from '@cadflow/contracts/outside-screen';
import { programsList, programsRevoke } from '@cadflow/contracts/programs';
import { commandsRun, shellShow } from '@cadflow/contracts/shell';
import { askToPair, ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, onOnshape, pressButton, waitFor, type Page } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({ packages: ['acme.views'], files: { 'packages.json': '{ "on": ["acme.views"], "outside": ["acme.views"] }\n' } });
const { client, userFolder } = app;
const { port, token } = readControlFile(userFolder)!;
const refusal = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof ControlError ? error.code : String(error)));

// One MCP request, as an agent's client sends it over Streamable HTTP.
async function mcp(method: string, params: Record<string, unknown>, bearer = token) {
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bearer}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const answer = (await response.json()) as { result?: Record<string, unknown>; error?: unknown };
  if (!answer.result) throw new Error(`MCP ${method}: ${JSON.stringify(answer.error)}`);
  return answer.result;
}

// What the program shows lives in host elements cadflow adds to the page, one each.
const hosts = (page: Page) => page.read<number>(`document.querySelectorAll('[data-cadflow-screen]').length`);
const hostsAre = (page: Page, what: string, count: number) => waitFor(what, async () => (await hosts(page)) === count || undefined);
// The page's own frames, at least two and for at least ms of them, so what was drawn, and a
// progress bar's move, is on screen for a picture.
const drawn = (page: Page, ms = 0) =>
  page.read(`new Promise((done) => { let frames = 0; const start = performance.now(); const tick = (now) => (++frames >= 2 && now - start >= ${ms} ? done(null) : requestAnimationFrame(tick)); requestAnimationFrame(tick); })`);

async function key(page: Page, name: 'Enter' | 'Escape') {
  const code = name === 'Enter' ? 13 : 27;
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code, ...(name === 'Enter' ? { text: '\r' } : {}) });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
}

const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', (url) => url.endsWith('#overlay'));
try {
  const mark = await logMark(client);
  await onOnshape(
    client,
    join(app.run, 'profile'),
    async (page) => {
      await logLine(client, 'acme.views: Started in a tab', mark);
      await logLine(client, 'toolkit: The self-test found everything', mark);

      // MCP lists each of Acme's functions as a tool, and calling one answers what Acme gave.
      const { tools } = (await mcp('tools/list', {})) as { tools: { name: string; description: string }[] };
      const count = tools.find((tool) => tool.name === 'acme.views.count');
      assert.ok(count, 'MCP offers acme.views.count.');
      assert.ok(tools.some((tool) => tool.name === 'acme.views.view'));
      console.log(`  MCP tool acme.views.count: ${count.description.split('\n').join(' | ')}`);
      const called = (await mcp('tools/call', { name: 'acme.views.view', arguments: {} })) as { content: { text: string }[]; isError?: boolean };
      assert.equal(called.isError, undefined);
      assert.deepEqual(JSON.parse(called.content[0]!.text), { view: 'isometric' });
      console.log(`  MCP acme.views.view: ${called.content[0]!.text}`);

      // Reading Acme's events has the tab send them; a turn sends the before-event and the after-event.
      let { next } = await client.call(eventsRead, { names: ['acme.views.turning', 'acme.views.turned'] });
      for (const view of ['front', 'top']) await client.call(commandsRun, { id: 'acme.views.turn', args: { view } });
      const heard = await waitFor('Acme views\' events', async () => {
        const answer = await client.call(eventsRead, { after: next, names: ['acme.views.turning', 'acme.views.turned'], wait: true });
        next = answer.next;
        return answer.events.length >= 4 ? answer.events : undefined;
      });
      assert.deepEqual(heard.slice(-2).map((e) => [e.name, e.data]), [
        ['acme.views.turning', { view: 'top' }],
        ['acme.views.turned', { view: 'top' }],
      ]);
      for (const event of heard) console.log(`  heard ${event.name} tab ${event.tab} ${JSON.stringify(event.data)}`);

      // A label at the model's origin, one beside the pointer and a progress note.
      const origin = await client.call(screenLabel, { text: 'Origin', at: [0, 0, 0] });
      const note = await client.call(screenProgress, { text: 'Checking 3 parts', done: 0.4 });
      await hostsAre(page, 'the label and the progress note', 2);
      await drawn(page, 250);
      await app.screenshot('outside-label-and-progress');
      await client.call(screenUpdate, { id: origin.id, text: 'Origin, renamed' });
      await client.call(screenUpdate, { id: note.id, text: 'Checking part 3 of 3', done: 0.9 });
      assert.equal(await refusal(client.call(screenUpdate, { id: note.id, at: [1, 2, 3] })), 'invalid-args');
      // The bar moves to its new part done.
      await drawn(page, 250);
      await app.screenshot('outside-updated');
      await client.call(screenRemove, { id: note.id });
      await client.call(screenRemove, { id: note.id });
      assert.equal(await refusal(client.call(screenUpdate, { id: note.id, text: 'Gone' })), 'not-found');
      await hostsAre(page, 'the note to go', 1);
      console.log(`  label ${origin.id} and progress note ${note.id} shown, changed, and the note removed`);

      // A question: Enter presses the first choice, Esc answers nothing.
      const asked = client.call(screenAsk, { question: 'Replace the 3 bolts?', choices: ['Replace bolts', 'Keep them'] });
      await hostsAre(page, 'the question', 2);
      await drawn(page);
      await app.screenshot('outside-ask');
      await key(page, 'Enter');
      assert.deepEqual(await asked, { choice: 'Replace bolts' });
      await hostsAre(page, 'the question to go', 1);
      const dismissed = client.call(screenAsk, { question: 'Replace the 3 bolts?', choices: ['Replace bolts'] });
      await hostsAre(page, 'the second question', 2);
      await drawn(page);
      await key(page, 'Escape');
      assert.deepEqual(await dismissed, { choice: null });
      console.log('  asked twice: Enter chose "Replace bolts", Esc answered null');

      // A pick shows its prompt over the view; Esc answers null, as it does a question.
      await hostsAre(page, 'the second question to go', 1);
      const picking = client.call(screenPick, { kind: 'face', prompt: 'Pick a face to measure' });
      // Its prompt bar, and the hint beside the pointer.
      await hostsAre(page, 'the pick', 3);
      await drawn(page);
      await app.screenshot('outside-pick');
      await key(page, 'Escape');
      assert.deepEqual(await picking, { picked: null });
      console.log('  pick shown, and Esc answered null');

      // A paired program's label is its own, and goes when the person unpairs it.
      const pairing = askToPair(port, { name: 'Label script', access: 'act' });
      await waitFor('the request to pair', async () => (await client.call(programsList, {})).waiting);
      await waitFor('the Programs screen', () => overlay.read<boolean>(`document.body.innerText.includes('asks to pair')`));
      await pressButton(overlay, 'Pair');
      const given = await pairing;
      assert.ok(given.approved);
      await client.call(shellShow, { screen: null });
      const program = await ControlClient.connectTo({ port, token: given.token });
      const theirs = await program.call(screenLabel, { text: 'From the script', at: [40, 0, 0] });
      assert.equal(await refusal(client.call(screenUpdate, { id: theirs.id, text: 'Not mine' })), 'not-found');
      const paired = (await mcp('tools/list', {}, given.token)) as { tools: { name: string }[] };
      assert.ok(paired.tools.some((tool) => tool.name === 'acme.views.count'), 'A program paired to act is offered the tools.');
      await hostsAre(page, "the program's label", 2);
      await drawn(page);
      await app.screenshot('outside-paired-label');
      const [listed] = (await client.call(programsList, {})).programs;
      await client.call(programsRevoke, { id: listed!.id });
      await program.closed;
      await hostsAre(page, "the program's label to go", 1);
      await drawn(page);
      await app.screenshot('outside-unpaired');
      await client.call(screenRemove, { id: origin.id });

      // The Packages screen's switch says allowing Acme lets programs call its functions and hear its events.
      await client.call(shellShow, { screen: 'packages' });
      await waitFor('the Packages screen', () => overlay.read<boolean>(`document.body.innerText.includes('Outside programs can call its 2 functions and hear its 2 events')`));
      await app.windowShot('packages-outside-switch');
      await client.call(shellShow, { screen: null });
      console.log(`  the paired program's label ${theirs.id} was its own, and went when it was unpaired`);
    },
    app.document,
  );
} finally {
  overlay.close();
  await app.quit();
}
