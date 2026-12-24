// Acme notes' floating panel, on the scratch document. The person types a note in its text box,
// copies the tab's details, moves the panel by its title and sizes it from its corner, then with the arrow keys; it comes back
// in the same place after the tab reloads, and in its corner after Put panels back. Then Acme notes
// marks one part amber and another lilac, with the person's selection over them, in the Part Studio,
// and two instances in the Assembly. The pointer and keys are real input through DevTools, as a person gives them.
// Copy details writes the system's clipboard. A panel taller than the view, of a small package of
// this scenario's, stays inside it beside the notes, and scrolls to its last row, a switch.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { findPage, type Page } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { drag, key, move, press, typeText } from '../src/input.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

// Sixty rows, more than any window shows, and a switch after them.
const tall = {
  manifest: {
    id: 'tall',
    name: 'Tall',
    developer: 'Acme',
    version: '1.0.0',
    page: 'page.js',
    panels: [{ id: 'tall.panel', title: 'Sixty rows', place: 'float' }],
  },
  page: `const { React, ui } = cadflow.screen;
const h = React.createElement;
function Rows() {
  const [on, setOn] = React.useState(false);
  return h('div', { className: 'flex flex-col gap-2' },
    ...Array.from({ length: 60 }, (_, n) => h('span', { key: n }, 'Row ' + (n + 1))),
    h(ui.Switch, { 'aria-label': 'Last', checked: on, onCheckedChange: setOn }));
}
cadflow.screen.panel('tall.panel', () => h(Rows));
`,
};

const app = await launchOnshape({
  packages: ['acme.notes', 'acme.pairs'],
  files: {
    'packages.json': '{ "on": ["acme.notes", "acme.pairs", "tall"] }\n',
    'packages/tall/manifest.json': JSON.stringify(tall.manifest),
    'packages/tall/page.js': tall.page,
  },
});
const { client, document, assembly, runCommand: run } = app;
const evaluate = (code: string) => app.evaluate('acme.notes', code);
const drawn = () => app.drawn('acme.notes');

type DomNode = {
  nodeId: number;
  nodeName: string;
  nodeValue?: string;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
  contentDocument?: DomNode;
};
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
const center = (box: Box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });

const near = (a: number, b: number) => Math.abs(a - b) <= 2;

try {
  await client.call(tabsOpen, { url: document });
  const page = await findPage(join(app.run, 'profile'), 'the Part Studio', (url) => url.startsWith(document));
  // A block clear of Part 1, so the two are parts of their own.
  await evaluate(`await cadflow.partStudio.change([
    { sketch: { on: { plane: 'top' }, ref: 'sketch', entities: [{ rectangle: 'outline', from: [80, 0], to: [120, 20] }] } },
    { add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '25 mm' } } },
  ]); return null;`);
  await evaluate('await cadflow.view.fit(); return null;');
  // The block's part shows in the list a moment after the change.
  const parts = await poll(
    "the block's part in the Part Studio's list beside Part 1",
    async () => {
      const ids = (await evaluate('return (await cadflow.partStudio.parts()).map((p) => p.id);')) as string[];
      return ids.length >= 2 ? ids : null;
    },
    20_000,
  );

  // A note typed into the text box, and the tab's details copied with it.
  await run('acme.notes.panel.show');
  await drawn();
  // An empty box starts as many lines tall as its rows: Acme's three, and eight in a label of its own.
  const threeRows = await boxOf(page, 'The note box', (node, host) => notes(host) && node.nodeName === 'TEXTAREA');
  await evaluate(
    "const { React, ui } = cadflow.screen; globalThis.rows = cadflow.screen.show({ place: 'point', at: [0, 0, 0] }, React.createElement('div', { className: 'w-60' }, 'Eight rows', React.createElement(ui.Textarea, { rows: 8 }))); return null;",
  );
  await drawn();
  const eightRows = await boxOf(
    page,
    'The eight-row box',
    (node, host) => host !== null && textOf(host).includes('Eight rows') && node.nodeName === 'TEXTAREA',
  );
  await evaluate('globalThis.rows.close(); return null;');
  assert.ok(eightRows.height > threeRows.height * 2, `A box of eight rows is ${eightRows.height} px tall, and one of three ${threeRows.height} px.`);
  await press(page, center(await boxOf(page, 'The note box', (node, host) => notes(host) && node.nodeName === 'TEXTAREA')));
  await typeText(page, 'Check the wall near the bore.\nAsk about the fillet on the top edge.');
  const copying = await logMark(client);
  await press(
    page,
    center(await boxOf(page, 'The Copy details button', (node, host) => notes(host) && node.nodeName === 'BUTTON' && textOf(node).trim() === 'Copy details')),
  );
  saw(`${await logLine(client, 'Copied', copying)}`);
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
  assert.ok(
    near(moved.left, corner.left - 320) && near(moved.top, corner.top - 160),
    `The panel moved to ${JSON.stringify(moved)} from ${JSON.stringify(corner)}.`,
  );
  const grip = await boxOf(page, "The panel's size grip", (node, host) => notes(host) && hasClass(node, 'cursor-nwse-resize'));
  await drag(page, center(grip), { x: 80, y: 60 });
  const dragged = await panelOf(page);
  assert.ok(
    near(dragged.width, moved.width + 80) && near(dragged.height, moved.height + 60),
    `The panel is ${dragged.width} by ${dragged.height}, from ${moved.width} by ${moved.height}.`,
  );
  // Pressed, the title has the focus: an arrow key moves the panel, and with Shift sizes it.
  const camera = await evaluate('return await cadflow.view.camera();');
  await key(page, 'ArrowLeft');
  await key(page, 'ArrowDown', { shift: true });
  assert.deepEqual(await evaluate('return await cadflow.view.camera();'), camera, "The arrow keys on the panel's title turned Onshape's view.");
  const sized = await panelOf(page);
  assert.ok(
    near(sized.left, dragged.left - 16) && near(sized.height, dragged.height + 16),
    `The arrow keys left the panel at ${JSON.stringify(sized)}, from ${JSON.stringify(dragged)}.`,
  );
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
  assert.ok(
    near(again.left, sized.left) && near(again.top, sized.top) && near(again.width, sized.width) && near(again.height, sized.height),
    `After a reload the panel is at ${JSON.stringify(again)}, not ${JSON.stringify(sized)}.`,
  );

  // Put panels back returns it to its corner, at its own size.
  await run('packages.resetPanels');
  await drawn();
  const back = await panelOf(page);
  assert.ok(
    near(back.left + back.width, corner.left + corner.width) && near(back.top + back.height, corner.top + corner.height),
    `Put panels back left the panel at ${JSON.stringify(back)}.`,
  );
  // At its own size too: as it shows when opened afresh, since the note, and so its width, went with the reload.
  await run('acme.notes.panel.close');
  await run('acme.notes.panel.show');
  await drawn();
  const fresh = await panelOf(page);
  assert.ok(
    near(back.left, fresh.left) && near(back.top, fresh.top) && near(back.width, fresh.width) && near(back.height, fresh.height),
    `Put panels back left the panel at ${JSON.stringify(back)}, not where it opens, ${JSON.stringify(fresh)}.`,
  );

  // A panel taller than the view shares it with the notes: both stay inside, and its last row scrolls into view.
  await run('tall.panel.show');
  await app.drawn('tall');
  const inTall = (host: DomNode | null) => host !== null && textOf(host).includes('Sixty rows');
  const view = await boxOf(page, "Onshape's 3D view", (node) => attribute(node, 'id') === 'canvas' && node.nodeName === 'CANVAS');
  const inside = (box: Box) => box.top >= view.top && box.top + box.height <= view.top + view.height + 1;
  const rows = await boxOf(page, 'The tall panel', (node, host) => node === host && inTall(host));
  const beside = await panelOf(page);
  assert.ok(
    inside(rows) && inside(beside),
    `In a view of ${JSON.stringify(view)}, the tall panel is at ${JSON.stringify(rows)} and the notes at ${JSON.stringify(beside)}.`,
  );
  assert.ok(beside.height >= Math.min(fresh.height, 200) - 1, `The tall panel left the notes ${beside.height} px of ${fresh.height}.`);
  const last = (await nodeOf(page, (node, host) => inTall(host) && attribute(node, 'aria-label') === 'Last'))!;
  await page.send('DOM.scrollIntoViewIfNeeded', { nodeId: last.nodeId });
  const lastSwitch = () => boxOf(page, 'The last switch', (node, host) => inTall(host) && attribute(node, 'aria-label') === 'Last');
  const knob = () => boxOf(page, "The switch's knob", (node, host) => inTall(host) && hasClass(node, 'bg-thumb'));
  const track = await lastSwitch();
  assert.ok(track.top > rows.top && track.top + track.height < rows.top + rows.height, `The last switch is at ${JSON.stringify(track)}, outside its panel.`);
  const off = await knob();
  await press(page, center(track));
  await poll('the knob to cross the switch', async () => (await knob()).left - off.left > 8 || null, 5_000);
  await app.screenshot('tall');
  await run('tall.panel.close');
  await evaluate('await cadflow.view.fit(); return null;');

  // Review marks in two colors, and the person's selection over one of them.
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
  await move(page, { x: 700, y: 130 });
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
  let read = {};
  await poll(
    () => `the panel to take the other theme; last read ${JSON.stringify(read)}`,
    async () => {
      const opacity = await styleOf((node, host) => notes(host) && node.nodeName === 'SECTION', 'opacity');
      const button = await styleOf((node, host) => notes(host) && node.nodeName === 'BUTTON' && textOf(node).trim() === 'Copy details', 'background-color');
      read = { opacity, button };
      return opacity === '1' && button === surface;
    },
    10_000,
  );
  await app.screenshot(`marks-${theme === 'dark' ? 'light' : 'dark'}-theme`);
  await page.read(`document.body.dataset.osTheme = ${JSON.stringify(theme)}`);
  await run('acme.notes.mark', { question: [], change: [] });
  await drawn();
  await app.screenshot('marks-cleared');
  page.close();

  // The same marks on two instances in the Assembly.
  await client.call(tabsOpen, { url: assembly });
  const pair = (await run('acme.pairs.add')) as { base: string; top: string };
  await evaluate('await cadflow.view.fit(); return null;');
  assert.deepEqual(await run('acme.notes.mark', { question: [pair.top], change: [pair.base] }), { question: 1, change: 1 });
  await drawn();
  await app.screenshot('assembly-marks');
} finally {
  await app.quit();
}
