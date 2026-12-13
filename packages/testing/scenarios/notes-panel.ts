// Acme notes' floating panel, on the scratch document. The person types a note in its text box,
// copies the tab's details, moves the panel by its title and sizes it from its corner, then with the arrow keys; it comes back
// in the same place after the tab reloads, and in its corner after Put panels back. Then Acme notes
// marks one part amber and another lilac, with the person's selection over them, in the Part Studio,
// and two instances in the Assembly. The pointer and keys are real input through DevTools, as a person gives them.
// Copy details writes the system's clipboard.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { commandsRun } from '@cadflow/contracts/shell';
import { type Page, tabAt } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.notes', 'acme.pairs'],
  files: { 'packages.json': '{ "on": ["acme.notes", "acme.pairs"] }\n' },
});
const { client, document, assembly } = app;
const run = async (id: string, args?: Record<string, unknown>) => (await client.call(commandsRun, { id, ...(args ? { args: args as Record<string, never> } : {}) })).result;
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.notes', code })).result;
const drawn = () => evaluate('await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;');

type DomNode = { nodeId: number; nodeName: string; nodeValue?: string; attributes?: string[]; children?: DomNode[]; shadowRoots?: DomNode[]; contentDocument?: DomNode };
type Box = { left: number; top: number; width: number; height: number };
const attribute = (node: DomNode, name: string) => {
  const at = node.attributes?.indexOf(name) ?? -1;
  return at >= 0 && at % 2 === 0 ? node.attributes![at + 1] : undefined;
};
const textOf = (node: DomNode): string => (node.nodeValue ?? '') + [...(node.children ?? []), ...(node.shadowRoots ?? [])].map(textOf).join('');
// The box of the first element `test` picks, looked for through the closed shadow roots a package's
// interface lives in, which only DevTools sees into.
async function nodeOf(page: Page, test: (node: DomNode, host: DomNode | null) => boolean): Promise<DomNode | null> {
  const { root } = (await page.send('DOM.getDocument', { depth: -1, pierce: true })) as { root: DomNode };
  const walk = (node: DomNode, host: DomNode | null): DomNode | null => {
    const inside = attribute(node, 'data-cadflow-screen') !== undefined ? node : host;
    if (test(node, inside)) return node;
    for (const child of [...(node.shadowRoots ?? []), ...(node.children ?? [])]) {
      const found = walk(child, inside);
      if (found) return found;
    }
    return null;
  };
  return walk(root, null);
}
async function boxOf(page: Page, what: string, test: (node: DomNode, host: DomNode | null) => boolean): Promise<Box> {
  const found = await nodeOf(page, test);
  assert.ok(found, `${what} is not on the page.`);
  const { model } = (await page.send('DOM.getBoxModel', { nodeId: found.nodeId })) as { model: { border: number[] } };
  const [left, top, right, , , bottom] = model.border as [number, number, number, number, number, number];
  return { left, top, width: right - left, height: bottom - top };
}
const hasClass = (node: DomNode, name: string) => (attribute(node, 'class') ?? '').split(/\s+/).includes(name);
const notes = (host: DomNode | null) => host !== null && textOf(host).includes('Notes');
const panelOf = (page: Page) => boxOf(page, 'The notes panel', (node, host) => node === host && notes(host));
const centre = (box: Box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });

async function mouse(page: Page, type: string, at: { x: number; y: number }, held: boolean) {
  await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: held || type !== 'mouseMoved' ? 'left' : 'none', buttons: held ? 1 : 0, clickCount: 1 });
}
async function click(page: Page, at: { x: number; y: number }) {
  await mouse(page, 'mouseMoved', at, false);
  await mouse(page, 'mousePressed', at, true);
  await mouse(page, 'mouseReleased', at, false);
}
async function drag(page: Page, from: { x: number; y: number }, by: { x: number; y: number }) {
  await mouse(page, 'mouseMoved', from, false);
  await mouse(page, 'mousePressed', from, true);
  for (let step = 1; step <= 10; step++) await mouse(page, 'mouseMoved', { x: from.x + (by.x * step) / 10, y: from.y + (by.y * step) / 10 }, true);
  await mouse(page, 'mouseReleased', { x: from.x + by.x, y: from.y + by.y }, false);
}
const near = (a: number, b: number) => Math.abs(a - b) <= 2;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.notes: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const page = await tabAt(join(app.run, 'profile'), document);
  // A block clear of Part 1, so the two are parts of their own.
  await evaluate(`await cadflow.partStudio.change([
    { sketch: { on: { plane: 'top' }, ref: 'sketch', entities: [{ rectangle: 'outline', from: [80, 0], to: [120, 20] }] } },
    { add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '25 mm' } } },
  ]); return null;`);
  await evaluate("for (const view of ['front', 'isometric']) { try { await cadflow.view.turnTo(view); } catch {} } await cadflow.view.fit(); return null;");
  // The block's part shows in the list a moment after the change.
  const parts = (await evaluate(`for (const until = Date.now() + 20_000; ; await new Promise((r) => setTimeout(r, 250))) {
    const ids = (await cadflow.partStudio.parts()).map((p) => p.id);
    if (ids.length >= 2 || Date.now() > until) return ids;
  }`)) as string[];
  assert.ok(parts.length >= 2, `The Part Studio shows ${parts.length} parts, not Part 1 and the block.`);

  // A note typed into the text box, and the tab's details copied with it.
  await run('acme.notes.panel.show');
  await drawn();
  // An empty box starts as many lines tall as its rows: Acme's three, and eight in a label of its own.
  const threeRows = await boxOf(page, 'The note box', (node, host) => notes(host) && node.nodeName === 'TEXTAREA');
  await evaluate("const { React, ui } = cadflow.screen; globalThis.rows = cadflow.screen.show({ place: 'point', at: [0, 0, 0] }, React.createElement('div', { className: 'w-60' }, 'Eight rows', React.createElement(ui.Textarea, { rows: 8 }))); return null;");
  await drawn();
  const eightRows = await boxOf(page, 'The eight-row box', (node, host) => host !== null && textOf(host).includes('Eight rows') && node.nodeName === 'TEXTAREA');
  await evaluate('globalThis.rows.close(); return null;');
  assert.ok(eightRows.height > threeRows.height * 2, `A box of eight rows is ${eightRows.height} px tall, and one of three ${threeRows.height} px.`);
  await click(page, centre(await boxOf(page, 'The note box', (node, host) => notes(host) && node.nodeName === 'TEXTAREA')));
  await page.send('Input.insertText', { text: 'Check the wall near the bore.' });
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await page.send('Input.insertText', { text: 'Ask about the fillet on the top edge.' });
  const copying = await logMark(client);
  await click(page, centre(await boxOf(page, 'The Copy details button', (node, host) => notes(host) && node.nodeName === 'BUTTON' && textOf(node).trim() === 'Copy details')));
  console.log(`  ${await logLine(client, 'Copied', copying)}`);
  // The same copy, by its command, as the palette and a key run it.
  assert.deepEqual(await run('acme.notes.copy'), { copied: true });
  await boxOf(page, 'The Copied button', (node, host) => notes(host) && node.nodeName === 'BUTTON' && textOf(node).trim() === 'Copied');
  await drawn();
  await app.screenshot('note');

  // Moved by its title and sized from its corner.
  const corner = await panelOf(page);
  const title = await boxOf(page, "The panel's title", (node, host) => notes(host) && hasClass(node, 'cursor-grab'));
  await drag(page, { x: title.left + 40, y: title.top + title.height / 2 }, { x: -320, y: -160 });
  const moved = await panelOf(page);
  assert.ok(near(moved.left, corner.left - 320) && near(moved.top, corner.top - 160), `The panel moved to ${JSON.stringify(moved)} from ${JSON.stringify(corner)}.`);
  const grip = await boxOf(page, "The panel's size grip", (node, host) => notes(host) && hasClass(node, 'cursor-nwse-resize'));
  await drag(page, centre(grip), { x: 80, y: 60 });
  const dragged = await panelOf(page);
  assert.ok(near(dragged.width, moved.width + 80) && near(dragged.height, moved.height + 60), `The panel is ${dragged.width} by ${dragged.height}, from ${moved.width} by ${moved.height}.`);
  // Pressed, the title has the focus: an arrow key moves the panel, and with Shift sizes it.
  const press = async (key: string, shift = false) => {
    for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key, code: key, modifiers: shift ? 8 : 0, windowsVirtualKeyCode: { ArrowLeft: 37, ArrowDown: 40 }[key] });
  };
  const camera = await evaluate('return await cadflow.view.camera();');
  await press('ArrowLeft');
  await press('ArrowDown', true);
  assert.deepEqual(await evaluate('return await cadflow.view.camera();'), camera, "The arrow keys on the panel's title turned Onshape's view.");
  const sized = await panelOf(page);
  assert.ok(near(sized.left, dragged.left - 16) && near(sized.height, dragged.height + 16), `The arrow keys left the panel at ${JSON.stringify(sized)}, from ${JSON.stringify(dragged)}.`);
  await drawn();
  await app.screenshot('moved');

  // The tab reloads, and the panel shows where it was put.
  const reloaded = await logMark(client);
  await run('page.reload');
  await logLine(client, 'acme.notes: Started in a tab', reloaded);
  await logLine(client, 'toolkit: The self-test found everything', reloaded);
  await run('acme.notes.panel.show');
  await drawn();
  const again = await panelOf(page);
  assert.ok(near(again.left, sized.left) && near(again.top, sized.top) && near(again.width, sized.width) && near(again.height, sized.height), `After a reload the panel is at ${JSON.stringify(again)}, not ${JSON.stringify(sized)}.`);

  // Put panels back returns it to its corner, at its own size.
  await run('packages.resetPanels');
  await drawn();
  const back = await panelOf(page);
  assert.ok(near(back.left + back.width, corner.left + corner.width) && near(back.top + back.height, corner.top + corner.height), `Put panels back left the panel at ${JSON.stringify(back)}.`);
  // At its own size too: as it shows when opened afresh, since the note, and so its width, went with the reload.
  await run('acme.notes.panel.close');
  await run('acme.notes.panel.show');
  await drawn();
  const fresh = await panelOf(page);
  assert.ok(near(back.left, fresh.left) && near(back.top, fresh.top) && near(back.width, fresh.width) && near(back.height, fresh.height), `Put panels back left the panel at ${JSON.stringify(back)}, not where it opens, ${JSON.stringify(fresh)}.`);
  await evaluate("await cadflow.view.fit(); return null;");

  // Review marks in two colours, and the person's selection over one of them.
  assert.deepEqual(await run('acme.notes.mark', { question: [parts[0]], change: [parts[1]] }), { question: 1, change: 1 });
  await drawn();
  await app.screenshot('marks');
  await evaluate(`await cadflow.selection.set([${JSON.stringify(parts[0])}]); return null;`);
  await drawn();
  await app.screenshot('marks-selected');
  await evaluate('await cadflow.selection.set([]); return null;');
  await drawn();
  await app.screenshot('marks-deselected');
  // The other theme, for its picture: Onshape names its theme on the page's body, and this changes
  // only this page, never the account's choice.
  const theme = await page.read<string>('document.body.dataset.osTheme');
  await page.read(`document.body.dataset.osTheme = ${JSON.stringify(theme === 'dark' ? 'light' : 'dark')}`);
  // The pointer, left where a drag ended, would show a button hovered: it rests on an empty part of the view.
  await mouse(page, 'mouseMoved', { x: 700, y: 130 }, false);
  // The panel takes the theme: wait until it stands fully shown and its button has faded to the
  // theme's surface, as DevTools reads them inside the closed shadow root.
  await page.send('CSS.enable');
  const surface = theme === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(34, 36, 40)';
  const styleOf = async (test: (node: DomNode, host: DomNode | null) => boolean, name: string) => {
    const node = await nodeOf(page, test);
    if (!node) return undefined;
    const { computedStyle } = (await page.send('CSS.getComputedStyleForNode', { nodeId: node.nodeId })) as { computedStyle: { name: string; value: string }[] };
    return computedStyle.find((style) => style.name === name)?.value;
  };
  for (const until = Date.now() + 10_000; ; await drawn()) {
    const opacity = await styleOf((node, host) => notes(host) && node.nodeName === 'SECTION', 'opacity');
    const button = await styleOf((node, host) => notes(host) && node.nodeName === 'BUTTON' && textOf(node).trim() === 'Copy details', 'background-color');
    if (opacity === '1' && button === surface) break;
    assert.ok(Date.now() < until, `The panel did not take the other theme within 10 s: opacity ${opacity}, button ${button}.`);
  }
  await app.screenshot(`marks-${theme === 'dark' ? 'light' : 'dark'}-theme`);
  await page.read(`document.body.dataset.osTheme = ${JSON.stringify(theme)}`);
  await run('acme.notes.mark', { question: [], change: [] });
  await drawn();
  await app.screenshot('marks-cleared');
  page.close();

  // The same marks on two instances in the Assembly.
  const inAssembly = await logMark(client);
  await client.call(tabsOpen, { url: assembly });
  await logLine(client, 'acme.notes: Started in a tab', inAssembly);
  await logLine(client, 'toolkit: The self-test found everything', inAssembly);
  const pair = (await run('acme.pairs.add')) as { base: string; top: string };
  await evaluate("for (const view of ['front', 'isometric']) { try { await cadflow.view.turnTo(view); } catch {} } await cadflow.view.fit(); return null;");
  assert.deepEqual(await run('acme.notes.mark', { question: [pair.top], change: [pair.base] }), { question: 1, change: 1 });
  await drawn();
  await app.screenshot('assembly-marks');
} finally {
  await app.quit();
}
