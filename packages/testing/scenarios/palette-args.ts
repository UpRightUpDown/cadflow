// A package's command with arguments, from the palette, in light and dark, with no Onshape sign-in.
// Find short edges needs lengths, so Enter opens its page with a form: cadflow's refusals show
// beside the field they name, and its answer shows as a list. Save as a key keeps what the form
// holds as the key's preset, after cadflow checked it against the command's types, and the key runs
// it. A command that takes nothing and answers something shows its answer at once. Tab shows any
// command's page, with an example call made from its types alone; Run on one that answers nothing
// closes the palette as it runs. A command whose package went off while its page was open says so.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { eventsRead } from '@cadflow/contracts/events';
import { tabsList } from '@cadflow/contracts/operations';
import { packagesTurnOff, packagesTurnOn } from '@cadflow/contracts/package';
import { keysList, shellShow } from '@cadflow/contracts/shell';
import type { ControlClient } from '@cadflow/control/client';
import { findPage, pressButton, pressHidden, waitFor, type Page } from '../src/devtools.ts';
import { keyboard } from '../src/keyboard.ts';
import { launchApp } from '../src/launcher.ts';
import { quietStart } from '../src/onshape-session.ts';

// Keys pressed in the overlay page, as the keyboard types them there.
const keyCodes = { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40, a: 65, e: 69, r: 82 } as const;
async function key(page: Page, name: keyof typeof keyCodes, modifiers: { ctrl?: boolean; alt?: boolean } = {}) {
  const code = name.length === 1 ? `Key${name.toUpperCase()}` : name;
  const pressed = { key: name, code, windowsVirtualKeyCode: keyCodes[name], modifiers: (modifiers.alt ? 1 : 0) | (modifiers.ctrl ? 2 : 0) };
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', ...pressed, ...(name === 'Enter' ? { text: '\r' } : {}) });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...pressed });
}
const typeText = (page: Page, text: string) => page.send('Input.insertText', { text });
const selected = (page: Page) => page.read<string | null>(`document.querySelector('[cmdk-item][data-selected="true"]')?.getAttribute('data-value') ?? null`);
// Opens the palette on a search and moves down to the command, as the person would.
async function pick(client: ControlClient, page: Page, search: string, id: string) {
  await client.call(shellShow, { screen: 'palette', search });
  await waitFor(`${id} in the palette`, async () => {
    const now = await selected(page);
    if (now === id) return true;
    if (now !== null) await key(page, 'ArrowDown');
    return false;
  });
}
const textOf = (page: Page, selector: string) => page.read<string | null>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
const lengthsError = '#palette-arg-lengths-error';
// As the page shows it: on Windows, PowerShell needs the double quotes escaped.
const example = (json: string) => `cadflow call commands.run '${process.platform === 'win32' ? json.replaceAll('"', '\\"') : json}'`;

for (const theme of ['light', 'dark'] as const) {
  const { env, press } = keyboard();
  const app = await launchApp({ env: { CADFLOW_THEME: theme, ...env }, packages: ['acme.edges'], files: { 'settings.json': quietStart, 'packages.json': '{ "on": ["acme.edges"] }\n' } });
  const { client } = app;
  const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', (url) => url.endsWith('#overlay'));
  const shellPage = await findPage(join(app.run, 'profile'), 'the shell page', (url) => url.startsWith('file:') && !url.endsWith('#overlay'));
  try {
    await pick(client, overlay, 'short edges', 'acme.edges.short');
    await key(overlay, 'Enter');
    await waitFor('its form, with the lengths box focused', () => overlay.read<boolean>(`document.activeElement?.id === 'palette-arg-lengths'`));
    assert.equal(await textOf(overlay, 'label[for="palette-arg-lengths"]'), 'lengths (needed)');
    assert.equal(await textOf(overlay, '#palette-arg-under-help'), 'The limit, in millimeters. Left empty, it is 2.');
    console.log(`  ${theme}: Enter on Find short edges opened its form, lengths needed and under left to its default of 2`);

    // Run with nothing given: cadflow names the field it is missing, beside that field.
    await key(overlay, 'Enter');
    assert.equal(await waitFor('the missing lengths', () => textOf(overlay, lengthsError)), 'Give a value for it');
    assert.equal(await overlay.read<string>(`document.querySelector('section[aria-label="Answer"]').textContent`), 'Fix the value marked above.');
    // Saved as a key with nothing given, the same refusal shows: a key would run it without lengths.
    // The recorder lets go of the keyboard and the box to fix takes it, so typing goes there.
    await pressButton(overlay, 'Save as a key');
    await key(overlay, 'r', { ctrl: true, alt: true });
    await key(overlay, 'Enter');
    await waitFor('the save refused, with lengths focused', () =>
      overlay.read<boolean>(`!!document.querySelector(${JSON.stringify(lengthsError)}) && !document.body.innerText.includes('Enter to keep') && document.activeElement?.id === 'palette-arg-lengths'`),
    );
    assert.ok(!(await client.call(keysList, {})).bindings.some((b) => b.keys === 'Ctrl+Alt+R'));
    console.log(`  ${theme}: run and Save as a key with no lengths were both refused, "Give a value for it" beside lengths, and the box took the keyboard back`);

    await typeText(overlay, '0.31, 0.5, x');
    await key(overlay, 'Enter');
    assert.match(await waitFor('the bad length', async () => ((await textOf(overlay, lengthsError))?.startsWith('Item 3') ? textOf(overlay, lengthsError) : null)), /^Item 3: /);
    await app.windowShot('palette-field-error');
    await key(overlay, 'a', { ctrl: true });
    await typeText(overlay, '0.31, 0.5, 1.9, 2');
    await key(overlay, 'Enter');
    const items = await waitFor('the answer', () => overlay.read<string[] | null>(`(() => { const list = document.querySelector('ul[aria-label="Result"]'); return list ? [...list.children].map((li) => li.textContent) : null; })()`));
    assert.deepEqual(items, ['0.31', '0.5', '1.9']);
    assert.equal(await overlay.read<string | null>(`document.querySelector('section[aria-label="Answer"]').getAttribute('aria-live')`), 'polite');
    assert.equal(await textOf(overlay, lengthsError), null);
    await app.windowShot('palette-answer');
    console.log(`  ${theme}: "x" was refused as Item 3 of lengths; fixed, it answered 0.31, 0.5 and 1.9 in a list read out as it came`);

    // How a program runs it, made from its types alone: what was typed in the form is not in it.
    await pressHidden(overlay, 'summary');
    const shown = await waitFor('the example call', () => textOf(overlay, 'details pre'));
    assert.equal(shown, example('{"id":"acme.edges.short","args":{"lengths":[0]}}'));
    assert.ok(await overlay.read<boolean>(`document.querySelector('details').innerText.includes('It answers number[].')`));
    await app.windowShot('palette-details');
    console.log(`  ${theme}: its details say it answers number[] and give ${shown}`);

    // What the form holds becomes the key's preset; the key runs it as the person.
    await pressButton(overlay, 'Save as a key');
    await key(overlay, 'e', { ctrl: true, alt: true });
    await key(overlay, 'Enter');
    await waitFor('the key saved', () => overlay.read<boolean>(`document.body.innerText.includes('Ctrl+Alt+E now runs it with these values.')`));
    const saved = (await client.call(keysList, {})).bindings.find((b) => b.keys === 'Ctrl+Alt+E');
    // strict was left at its default, so the preset keeps only what was chosen.
    assert.deepEqual([saved?.command, saved?.args], ['acme.edges.short', { lengths: [0.31, 0.5, 1.9, 2] }]);
    await key(overlay, 'Escape');
    await waitFor('the list again', () => overlay.read<boolean>(`document.activeElement?.hasAttribute('cmdk-input') === true`));
    await key(overlay, 'Escape');
    await waitFor('the palette closed', () => overlay.read<boolean>(`!document.querySelector('[cmdk-root]') && !document.querySelector('details')`));
    let mark = (await client.call(eventsRead, {})).next;
    await press({ key: 'e', ctrl: true, alt: true });
    const finished: { command: string; source: string; error?: unknown }[] = [];
    while (!finished.some((e) => e.command === 'acme.edges.short')) {
      const answer = await client.call(eventsRead, { after: mark, names: ['command.finished'], wait: true });
      mark = answer.next;
      finished.push(...answer.events.map((event) => event.data as (typeof finished)[number]));
    }
    assert.deepEqual(finished.at(-1), { command: 'acme.edges.short', source: 'key' });
    console.log(`  ${theme}: Save as a key kept { lengths } for Ctrl+Alt+E, and the key ran it with no error`);

    // A command that takes nothing and answers something shows its answer as it runs.
    await pick(client, overlay, 'unit lengths', 'acme.edges.unit');
    await key(overlay, 'Enter');
    assert.equal(await waitFor('its answer', () => overlay.read<string | null>(`document.querySelector('section[aria-label="Answer"] p')?.textContent ?? null`)), 'mm');
    assert.equal(await overlay.read<string | null>(`document.activeElement?.textContent ?? null`), 'Run Say the unit lengths are in');
    console.log(`  ${theme}: Say the unit ran at once and answered mm, with the focus on Run`);

    // Tab shows any command's page; cadflow's own say so, with their example.
    await pick(client, overlay, 'new tab', 'tabs.new');
    await key(overlay, 'Tab');
    await waitFor('its page', () => overlay.read<boolean>(`document.body.innerText.includes("One of cadflow’s own")`));
    await pressHidden(overlay, 'summary');
    assert.equal(await waitFor('its example', () => textOf(overlay, 'details pre')), example('{"id":"tabs.new"}'));
    // It answers nothing, so Run closes the palette as it runs, as Enter on the list does.
    const before = (await client.call(tabsList, {})).tabs.length;
    await pressButton(overlay, 'Run New tab');
    await waitFor('the palette closed and a new tab', async () => !(await overlay.read<boolean>(`!!document.querySelector('h2')`)) && (await client.call(tabsList, {})).tabs.length === before + 1);
    console.log(`  ${theme}: Tab on New tab showed its page, one of cadflow's own, with its example call; Run closed the palette and opened a tab`);

    // A failure that comes after its page was left is said at the right end of the address bar.
    await pick(client, overlay, 'measure slowly', 'acme.edges.slow');
    await key(overlay, 'Enter');
    await waitFor('its page, running', () => overlay.read<boolean>(`document.body.innerText.includes('Running')`));
    await key(overlay, 'Escape');
    await waitFor('the list again', () => overlay.read<boolean>(`document.activeElement?.hasAttribute('cmdk-input') === true`));
    await waitFor('the failure in the address bar', () => shellPage.read<boolean>(`document.body.innerText.includes('The edges took too long.')`));
    await app.windowShot('palette-unshown');
    await key(overlay, 'Escape');
    console.log(`  ${theme}: Measure slowly failed after its page was left, and the address bar said why`);

    // A command that answers nothing, whose package went off while its page was open, says why on its page.
    await pick(client, overlay, 'answer the arguments', 'acme.edges.echo');
    await key(overlay, 'Tab');
    await waitFor('its page', () => overlay.read<boolean>(`document.body.innerText.includes('Run Answer the arguments given')`));
    await client.call(packagesTurnOff, { id: 'acme.edges' });
    await pressButton(overlay, 'Run Answer the arguments given');
    const echoOff = await waitFor('the refusal', () => overlay.read<string | null>(`document.querySelector('section[aria-label="Answer"] [role="alert"]')?.textContent ?? null`));
    assert.match(echoOff, /Acme edges is turned off/);
    console.log(`  ${theme}: with Acme edges turned off, Run on Answer the arguments given stayed on its page and said "${echoOff}"`);
    await key(overlay, 'Escape');
    await key(overlay, 'Escape');
    await client.call(packagesTurnOn, { id: 'acme.edges' });

    // Its package turned off while its page was open, the command says why when run.
    await pick(client, overlay, 'short edges', 'acme.edges.short');
    await key(overlay, 'Enter');
    await waitFor('its form again', () => overlay.read<boolean>(`document.activeElement?.id === 'palette-arg-lengths'`));
    await client.call(packagesTurnOff, { id: 'acme.edges' });
    await typeText(overlay, '1');
    await key(overlay, 'Enter');
    const off = await waitFor('the refusal', () => overlay.read<string | null>(`document.querySelector('section[aria-label="Answer"] [role="alert"]')?.textContent ?? null`));
    assert.equal(off, 'Find short edges cannot run: Acme edges is turned off.');
    console.log(`  ${theme}: with Acme edges turned off, Run said "${off}"`);
  } finally {
    overlay.close();
    await app.quit();
  }
}
