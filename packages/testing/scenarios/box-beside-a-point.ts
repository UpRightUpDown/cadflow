// Acme notes' box, on the scratch document: its key opens it beside the selected edge, with the
// cursor in it. Enter pins the note to the edge, Shift+Enter starts a new line, and Esc closes the box
// and leaves Onshape's selection alone. The box stays where it opened as the view turns, stays inside
// the view, and goes when another tab of the document shows. The keys and the pointer are real input.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { keysAdd, keysRemove } from '@cadflow/contracts/shell';
import { findPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { find, key, move, press, typeText } from '../src/input.ts';
import { keyboard } from '../src/keyboard.ts';
import { launchOnshape } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

type Point = [number, number, number];
type Edge = { id: string; curve: string; from?: Point; to?: Point };

const keys = keyboard();
const app = await launchOnshape({ packages: ['acme.notes'], files: { 'packages.json': '{ "on": ["acme.notes"] }\n' }, env: keys.env });
const { client, document } = app;
const evaluate = (code: string) => app.evaluate('acme.notes', code);
const drawn = () => app.drawn('acme.notes');

try {
  await client.call(tabsOpen, { url: document });
  const page = await findPage(join(app.run, 'profile'), 'the Part Studio', (url) => url.startsWith(document));
  const note = '[role=dialog][aria-label=Note]';
  const opened = () => poll('the box to open', () => find(page, note), 10_000);
  const closed = (why: string) => poll(`the box to close ${why}`, async () => (await find(page, note)) === null, 10_000);
  const open = async () => {
    await keys.press({ key: 'N', alt: true, shift: true });
    const box = await opened();
    await drawn();
    return box;
  };
  const view = (await find(page, 'canvas#canvas'))!;

  await evaluate("await cadflow.view.turnTo('isometric'); await cadflow.view.fit(); return null;");
  const edges = (await evaluate(
    'const [part] = await cadflow.partStudio.parts(); return (await cadflow.partStudio.partGeometry(part.name)).edges.map(({ id, curve, from, to }) => ({ id, curve, from, to }));',
  )) as Edge[];
  const edge = edges.find((e) => e.curve === 'line' && e.from && e.to)!;
  await evaluate(`await cadflow.selection.set([${JSON.stringify(edge.id)}]); return null;`);
  const onScreen = (points: Point[]) =>
    page.read<{ x: number; y: number }[]>(
      // oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- outside control has no way to say where a point of the model is on screen
      `(() => { const viewer = btTs.graphics.viewer.getActiveViewer(); const ratio = viewer.getEffectiveDevicePixelRatio(); return ${JSON.stringify(points)}.map((p) => { const at = viewer.getCamera().projectWorldPointToCanvas(p.map((n) => n / 1000)); return { x: ${view.left} + at[0] / ratio, y: ${view.top} + at[1] / ratio }; }); })()`,
    );
  const ends = await onScreen([edge.from!, edge.to!]);

  // The key, a note of two lines and Enter, as a person gives them.
  let box = view;
  await app.record('write-a-note', async () => {
    box = await open();
    await typeText(page, 'Too thin here?');
    await key(page, 'Enter', { shift: true });
    await typeText(page, 'Ask about the wall.');
    await drawn();
    await app.screenshot('box');
    await key(page, 'Enter');
    await closed('on Enter');
  });
  const right = Math.max(...ends.map((end) => end.x));
  assert.ok(Math.abs(box.left - (right + 16)) <= 2, `The box is at ${JSON.stringify(box)}, and the edge's ends at ${JSON.stringify(ends)}.`);
  await drawn();
  await app.screenshot('pinned');
  // Everything on the page, the closed shadow roots too, which only DevTools sees into.
  const drawnText = JSON.stringify(await page.send('DOM.getDocument', { depth: -1, pierce: true }));
  for (const line of ['Too thin here?', 'Ask about the wall.'])
    assert.ok(drawnText.includes(`"nodeValue":"${line}"`), `The pinned note has no line "${line}".`);
  saw(`the box opened 16 px right of the edge, took "Too thin here?", Shift+Enter and a second line, and Enter pinned the note`);

  // Esc closes the box, keeps the words for the next one, and leaves the edge selected.
  const selected = () => evaluate('return (await cadflow.selection.items()).map((item) => item.id);');
  const filter = 'input[placeholder^="Filter by name"]';
  const inFilter = () => page.read<boolean>(`document.activeElement === document.querySelector(${JSON.stringify(filter)})`);
  await press(page, filter);
  assert.ok(await inFilter(), "The press put the focus in Onshape's feature filter.");
  await open();
  assert.ok(!(await inFilter()), 'The box took the focus.');
  await typeText(page, 'Half a thought');
  await key(page, 'Escape');
  await closed('on Esc');
  assert.deepEqual(await selected(), [edge.id], 'Esc in the box cleared the selection.');
  assert.ok(await inFilter(), 'The focus did not go back to where it was.');
  saw("Esc closed the box; the edge is still selected, and the focus is back in Onshape's feature filter, where it was");

  // From a text box of the package's own, the focus goes back into it.
  await evaluate(
    "const { React, ui } = cadflow.screen; globalThis.tag = ''; globalThis.tagLabel = cadflow.screen.show({ place: 'point', at: [0, 0, 0] }, React.createElement(ui.Input, { 'aria-label': 'Tag', onChange: (event) => (globalThis.tag = event.target.value) })); return null;",
  );
  await press(page, 'input[aria-label=Tag]');
  await key(page, 'a');
  await open();
  await key(page, 'Escape');
  await closed('on Esc');
  await key(page, 'b');
  assert.equal(await evaluate('globalThis.tagLabel.close(); return globalThis.tag;'), 'ab', "The focus did not go back into the package's own text box.");
  saw("opened from a package's own text box, the box gave the focus back to it");

  // What a box may do with Esc, and what it hears: its package keeps the first one, and the second
  // closes it. Drawn again with what had the focus gone or grayed out, it still hears Esc. Closed by code, it says nothing.
  const choices = '[role=dialog][aria-label=Choices]';
  const showChoices = () =>
    evaluate(
      `const { React, ui } = cadflow.screen; const h = React.createElement; globalThis.closes ??= 0; let kept = false;
      globalThis.choices = cadflow.screen.show({ place: 'beside', at: 'pointer', label: 'Choices', onClose: () => globalThis.closes++ },
        h('div', { onKeyDown: (event) => { if (event.key === 'Escape' && !kept) { kept = true; event.preventDefault(); } } }, h(ui.Button, { autoFocus: true, ref: (button) => { if (button) globalThis.thicken = button; } }, 'Thicken'))); return null;`,
    );
  const gone = () => poll('the choices to close', async () => (await find(page, choices)) === null, 10_000);
  await showChoices();
  await poll('the choices', () => find(page, choices), 10_000);
  await drawn();
  await key(page, 'Escape');
  await drawn();
  assert.ok(await find(page, choices), 'The box closed on an Esc its package kept.');
  assert.deepEqual(await selected(), [edge.id], 'An Esc the package kept reached Onshape.');
  await key(page, 'Escape');
  await gone();
  for (const { working, same } of [
    { working: "'Working…'", same: false },
    { working: "h('div', null, h(ui.Button, { disabled: true }, 'Thicken'))", same: true },
  ]) {
    await showChoices();
    await drawn();
    await evaluate(`const { React, ui } = cadflow.screen; const h = React.createElement; globalThis.choices.render(${working}); return null;`);
    await drawn();
    assert.equal(
      await evaluate('return globalThis.thicken.isConnected && globalThis.thicken.disabled;'),
      same,
      'The button that had the focus was not the one grayed out.',
    );
    await key(page, 'Escape');
    await gone();
  }
  assert.deepEqual(await selected(), [edge.id], 'An Esc in the box reached Onshape.');
  // Space presses the button. In Onshape it clears the selection, which the package is about to read.
  await evaluate(
    `const { React, ui } = cadflow.screen; globalThis.pressed = 0;
    globalThis.choices = cadflow.screen.show({ place: 'beside', at: 'pointer', label: 'Choices', onClose: () => globalThis.closes++ },
      React.createElement(ui.Button, { autoFocus: true, onClick: () => globalThis.pressed++ }, 'Thicken')); return null;`,
  );
  await drawn();
  await key(page, ' ');
  await drawn();
  assert.deepEqual(
    [await evaluate('return globalThis.pressed;'), await selected()],
    [1, [edge.id]],
    'Space on a button in the box pressed it, and stayed in the box.',
  );
  saw('Space on a button in the box pressed it, and the edge stayed selected');
  await evaluate('globalThis.choices.close(); return null;');
  await gone();
  assert.equal(await evaluate('return globalThis.closes;'), 3, 'onClose runs once each time the person closes the box, and never for close().');
  saw(
    'its package kept one Esc and the next closed the box; drawn again with its button gone, then the same button grayed out, it still heard Esc; onClose ran for Esc and not for close()',
  );

  // Bound to a command, Enter and Esc still belong to the box while the focus is in it: here the command
  // would open the box again. DevTools' keys never meet a binding, so these take the keyboard's way.
  for (const bound of ['Enter', 'Escape']) await client.call(keysAdd, { keys: bound, command: 'acme.notes.here' });
  for (const own of ['Enter', 'Escape']) {
    await press(page, 'canvas#canvas');
    await evaluate(`await cadflow.selection.set([${JSON.stringify(edge.id)}]); return null;`);
    await keys.press({ key: own }, document);
    await opened();
    await drawn();
    // Enter pinned the words kept so far; these are for the boxes after this.
    if (own === 'Escape') await typeText(page, 'Half a thought');
    await keys.press({ key: own }, document);
    await closed(`on a bound ${own}`);
  }
  for (const bound of ['Enter', 'Escape']) await client.call(keysRemove, { keys: bound, command: 'acme.notes.here' });
  saw('bound to a command that opens the box, Enter and Esc ran it from the view, and in the box they pinned the note and closed it');

  // While an input method composes, Enter takes its word and Esc drops it: neither is the box's.
  await open();
  await page.send('Input.imeSetComposition', { text: 'かべ', selectionStart: 2, selectionEnd: 2 });
  for (const [name, code] of [
    ['Enter', 13],
    ['Escape', 27],
  ] as const) {
    // The key alone: an input method keeps what it types.
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name, code: name, windowsVirtualKeyCode: code });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
    await drawn();
    assert.ok(await find(page, note), `${name} for the input method closed the box.`);
  }
  await page.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  await key(page, 'Escape');
  await closed('on Esc with nothing composed');
  saw('while an input method composed a word, Enter and Esc were its own, and the box stayed open');

  // Turned, the view moves under the box, which stays; pressed on its frame, it still hears Esc.
  const again = await open();
  await evaluate("await cadflow.view.turnTo('front'); return null;");
  await drawn();
  assert.deepEqual(await find(page, note), again, 'The box moved as the view turned.');
  const words = await poll('the words kept from before', () => find(page, 'textarea[aria-label=Note]'), 5_000);
  await press(page, { x: words.left - 6, y: words.top });
  await key(page, 'Escape');
  await closed('on Esc from its frame');
  assert.deepEqual(await selected(), [edge.id], 'Esc from the frame cleared the selection.');
  saw('the view turned and the box stayed; Esc after a press on its frame closed it');

  // With nothing selected it opens by the pointer, and stays inside the view in a corner as it grows.
  // A label below the view must not let the focus scroll everything in it up.
  await evaluate(
    "await cadflow.selection.set([]); await cadflow.view.turnTo('isometric'); cadflow.screen.show({ place: 'point', at: [0, 0, -500] }, 'Far below'); return null;",
  );
  await move(page, { x: view.left + view.width - 30, y: view.top + view.height - 30 });
  await open();
  await typeText(page, ' kept');
  for (let line = 0; line < 14; line++) await key(page, 'Enter', { shift: true });
  await drawn();
  const cornered = await opened();
  const inBox = JSON.stringify(await page.send('DOM.getDocument', { depth: -1, pierce: true }));
  assert.ok(inBox.includes('Half a thought kept'), 'The box kept the words, and what was typed next went after them.');
  await app.screenshot('corner');
  assert.ok(
    cornered.left + cornered.width <= view.left + view.width - 7 && cornered.top + cornered.height <= view.top + view.height - 7,
    `The box, ${JSON.stringify(cornered)}, left the view, ${JSON.stringify(view)}.`,
  );
  const scrolled = await page.read<number>("Math.max(...[...document.querySelectorAll('[data-cadflow-screens] *')].map((e) => e.scrollTop))");
  assert.equal(scrolled, 0, "Focusing the box scrolled cadflow's layer over the view.");
  saw(`by the pointer in the lower right corner, grown by 14 lines, the box stays inside the view, and nothing else in the view moved`);

  // Enter has nowhere to pin a note with nothing of the model under the pointer, so the words wait for the next box.
  await key(page, 'Enter');
  await closed('on Enter with nothing under the pointer');
  const showsWords = async () => JSON.stringify(await page.send('DOM.getDocument', { depth: -1, pierce: true })).includes('Half a thought kept');
  assert.ok(!(await showsWords()), 'Enter with nothing under the pointer pinned the note.');
  await open();
  assert.ok(await showsWords(), 'Enter with nothing under the pointer lost the words.');
  saw('Enter with nothing of the model under the pointer pinned nothing, and the next box had the words');

  // The other theme, for its picture: this changes only this page, never the account's choice.
  const theme = await page.read<string>('document.body.dataset.osTheme');
  await page.read(`document.body.dataset.osTheme = ${JSON.stringify(theme === 'dark' ? 'light' : 'dark')}`);
  await drawn();
  await app.screenshot('other-theme');
  await page.read(`document.body.dataset.osTheme = ${JSON.stringify(theme)}`);

  // Another tab of the document takes the box away.
  const tabs = (await evaluate('return await cadflow.document.tabs();')) as { elementId: string; name: string }[];
  const other = tabs.find((tab) => app.assembly.includes(tab.elementId))!;
  await press(page, `//*[normalize-space(text())=${JSON.stringify(other.name)}]`);
  await closed('as another tab of the document shows');
  saw(`moved to ${other.name}, and the box closed`);
  page.close();
} finally {
  await app.quit();
}
