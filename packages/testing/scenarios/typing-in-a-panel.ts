// Acme find's panel, on the scratch document. Opening it puts the cursor in its box, so the person
// types at once; the arrow keys move through the features that match and Enter chooses one, and Esc
// closes it. Its list of kinds hears the arrow keys too, which Onshape would else take. The keys are real input through DevTools, as a person gives them.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { commandsList } from '@cadflow/contracts/shell';
import { findPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { key, typeText } from '../src/input.ts';
import { launchOnshape } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape({ packages: ['acme.find'], files: { 'packages.json': '{ "on": ["acme.find"] }\n' } });
const { client, document, runCommand: run } = app;
const evaluate = (code: string) => app.evaluate('acme.find', code);
const panelIs = async () => {
  const { commands } = await client.call(commandsList, {});
  const can = (command: string) => commands.find((c) => c.id === command)?.available;
  return can('acme.find.panel.close') ? 'open' : can('acme.find.panel.show') ? 'shut' : 'neither';
};

try {
  await client.call(tabsOpen, { url: document });
  const page = await findPage(join(app.run, 'profile'), 'the Part Studio', (url) => url.startsWith(document));
  // The scratch document's Scenario start version has Sketch 1, Sketch 2 and Extrude 1.
  await poll('the package started in the Part Studio', async () => (await panelIs()) === 'shut');

  // No click: the box has the cursor as the panel opens, so the keys go into it.
  await run('acme.find.panel.show');
  await app.drawn('acme.find');
  await typeText(page, 'sketch');
  await app.drawn('acme.find');
  await app.screenshot('typed-sketch');
  await key(page, 'ArrowDown');
  await key(page, 'Enter');
  const chosen = await poll('a feature chosen with Enter', async () => (await evaluate('return globalThis.chosen;')) as string | null);
  assert.equal(chosen, 'Sketch 2', 'Down from the first match and Enter chooses the second.');
  assert.equal(await panelIs(), 'shut');
  saw(`typed "sketch", pressed Down and Enter: chose ${chosen}, and the panel closed`);

  // Opened again, it has the cursor again; Esc reaches the package, which closes the panel.
  await run('acme.find.panel.show');
  await app.drawn('acme.find');
  await typeText(page, 'zz');
  await app.drawn('acme.find');
  await app.screenshot('typed-no-match');
  await key(page, 'Escape');
  await poll('the panel closed by Esc', async () => (await panelIs()) === 'shut');
  saw('opened again, typed "zz" and pressed Esc: the panel closed');

  // Tab goes on to the list. The arrow keys move it, and a letter goes to the option it starts.
  const choose = async (keys: string[]) => {
    await evaluate('globalThis.chosen = null; return null;');
    await run('acme.find.panel.show');
    await app.drawn('acme.find');
    await typeText(page, '1');
    await key(page, 'Tab');
    for (const name of keys) await key(page, name);
    await app.drawn('acme.find');
    await app.screenshot(`list-${keys.join('-')}`);
    await key(page, 'Tab', { shift: true });
    await key(page, 'Enter');
    return poll('a feature chosen from its kind', async () => (await evaluate('return globalThis.chosen;')) as string | null);
  };
  assert.equal(await choose(['ArrowDown', 'ArrowDown']), 'Extrude 1', 'Down twice in the list keeps to extrudes.');
  assert.equal(await choose(['s']), 'Sketch 1', 'S in the list keeps to sketches.');
  saw('typed "1", then moved the list with the arrow keys, and by letter: chose Extrude 1, then Sketch 1');
  page.close();
} finally {
  await app.quit();
}
