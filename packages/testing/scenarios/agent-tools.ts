// An AI agent's CAD tools on the scratch document's own branch, through `cadflow mcp` over standard
// input and output as an agent's program runs it. The first call waits while the person pairs it. A
// change waits for the person, who refuses one. A link to the Assembly of the document on screen opens
// in a tab of the agent's own. The person goes to another page, and then always allows. With
// that page on screen, the agent writes a custom feature with a mistake, is told the line, mends it,
// adds the feature on a face it found, measures what it made, looks at it, and takes it back with one
// undo. The person closes its tab, so it opens the document in the background, changes and undoes
// there, and closes the tab. It reads a saved version too, and the document by its address alone. The page on screen, its address and the
// focus stay the same all along. Once the person closes cadflow, the agent's next call starts it off
// screen, and the agent opens the document and goes on without being paired again.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { appQuit, tabsClose, tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { programsList } from '@cadflow/contracts/programs';
import { connectIfRunning } from '@cadflow/control/client';
import { findPage, isOverlayPage, isShellPage, type Page } from '../src/devtools.ts';
import { keepPicture, saw } from '../src/evidence.ts';
import { readPng } from '../src/gif.ts';
import { button, press } from '../src/input.ts';
import { launchOnshape } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

const boss = `FeatureScript 3132;
import(path : "onshape/std/geometry.fs", version : "3132.0");

annotation { "Feature Type Name" : "Boss" }
export const boss = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "Face", "Filter" : EntityType.FACE && GeometryType.PLANE, "MaxNumberOfPicks" : 1 }
        definition.face is Query;
        annotation { "Name" : "Diameter" }
        isLength(definition.diameter, LENGTH_BOUNDS);
        annotation { "Name" : "Height" }
        isLength(definition.height, LENGTH_BOUNDS);
    }
    {
        const plane = evFaceTangentPlane(context, { "face" : definition.face, "parameter" : vector(0.5, 0.5) });
        fCylinder(context, id + "boss", {
                    "bottomCenter" : plane.origin,
                    "topCenter" : plane.origin + plane.normal * definition.height,
                    "radius" : definition.diameter / 2
                })
    });
`;
const mistake = 'definition.diameter / 2\n                })\n';

const app = await launchOnshape();
const profile = join(app.run, 'profile');
const opened: Page[] = [];
const agent = new Client({ name: 'claude-code', title: 'Claude Code', version: '1' });
const ask = async (name: string, args: Record<string, unknown> = {}) => {
  const { content, isError } = (await agent.callTool({ name, arguments: args }, undefined, { timeout: 120_000 })) as CallToolResult;
  const text = content.flatMap((each) => (each.type === 'text' ? [each.text] : [])).join('\n');
  return { text, failed: isError === true, pictures: content.flatMap((each) => (each.type === 'image' ? [each.data] : [])) };
};
const works = async (name: string, args: Record<string, unknown> = {}) => {
  const answer = await ask(name, args);
  assert.ok(!answer.failed, `${name}: ${answer.text}`);
  return answer.text;
};
/** Keeps the agent's one picture, and answers how many of its pixels are orange, as what it points out is. */
const orangeIn = (name: string, { text, pictures }: Awaited<ReturnType<typeof ask>>): number => {
  assert.equal(pictures.length, 1, text);
  const png = Buffer.from(pictures[0]!, 'base64');
  const file = join(app.run, 'pictures', `${name}.png`);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, png);
  keepPicture(file);
  const { rgba } = readPng(png);
  let orange = 0;
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i]! > 180 && rgba[i + 2]! < 80 && rgba[i]! - rgba[i + 1]! > 60) orange += 1;
  return orange;
};
let quit = app.quit;
try {
  const overlay = await findPage(profile, 'the overlay page', isOverlayPage);
  opened.push(overlay);
  const shell = await findPage(profile, 'the shell page', isShellPage);
  opened.push(shell);
  await app.client.call(tabsOpen, { url: app.document });
  await agent.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(import.meta.dirname, '../../control/bin/cadflow.ts'), 'mcp', '--user-folder', app.userFolder, '--profile', profile],
      stderr: 'inherit',
    }),
  );

  // The first call asks to pair, under the name the agent's program gives itself.
  const first = works('outline');
  const waiting = await poll('the request to pair', async () => (await app.client.call(programsList, {})).waiting);
  assert.deepEqual(waiting, { name: 'Claude Code', access: 'act' });
  await app.windowShot('agent-asks-to-pair');
  await press(overlay, button('Pair'));
  assert.match(await first, /a Part Studio of the document/);

  // A change waits for the person. Refused, it changes nothing and the agent is told.
  const barShows = () => shell.read<boolean>(`document.body.innerText.includes('wants to change')`);
  const outline = await works('outline');
  const sketch = { sketch: { on: { plane: 'top' }, name: 'Block outline', ref: 's', entities: [{ rectangle: 'r', from: [100, 0], to: [140, 20] }] } };
  const extrude = { add: { type: 'extrude', name: 'Block', parameters: { entities: [{ sketchRegions: 's' }], depth: '25 mm' } } };
  const refused = ask('change', { changes: [sketch, extrude] });
  await poll('the approval bar', barShows);
  await press(shell, button('Refuse'));
  assert.match((await refused).text, /^refused: /);
  assert.equal(await works('outline'), outline, 'A refused change leaves the Part Studio as it was.');

  await press(overlay, '//button[@aria-label="Close programs"]');

  // A link to another tab of the document on screen leaves the person's own tab at the Part Studio.
  const listed = async () => (await app.client.call(tabsList, {})).tabs.map(({ id, url, active }) => ({ id, url, active }));
  const mine = await listed();
  assert.match(await works('open', { url: app.assembly }), /^Working in .+, an Assembly\./);
  assert.match(await works('outline'), /an Assembly of the document/);
  assert.deepEqual((await listed()).slice(0, mine.length), mine, "The person's tabs are as they were, with the Part Studio on screen.");
  await works('close');
  assert.deepEqual(await listed(), mine);
  assert.match(await works('outline', { onScreen: true }), /a Part Studio of the document/);
  saw("With the document on screen, the agent opened its Assembly from a link in a tab of its own, and the person's tab stayed at the Part Studio.");

  const person = 'https://example.com/?person';
  // The person goes to another page, and the agent's work leaves it on screen from here on.
  await app.client.call(tabsOpen, { url: person });
  const theirs = await findPage(profile, "the person's page", (url) => url === person);
  opened.push(theirs);
  // Every time the page loses the keyboard is kept, also when it comes back before the next look.
  await theirs.read(`(document.querySelector('a').focus(), (window.lost = 0), addEventListener('blur', () => window.lost++), 1)`);
  const screen = async () => {
    const { tabs } = await app.client.call(tabsList, {});
    const page = await theirs.read<string>(
      `[location.href, document.visibilityState, 'keyboard ' + document.hasFocus(), 'lost ' + window.lost, document.activeElement.tagName].join(' ')`,
    );
    return { page, active: tabs.filter(({ active }) => active).map(({ id, url }) => ({ id, url })) };
  };
  const before = await screen();
  assert.equal(before.page, `${person} visible keyboard true lost 0 A`, "The person's page has the keyboard, or the rest would prove nothing about it.");
  // The keyboard is Windows' own, so another window that comes to the front of this computer takes it too.
  const undisturbed = async (what: string) =>
    assert.deepEqual(await screen(), before, `${what} left the person's screen as it was, if no other window came to the front of this computer meanwhile.`);

  const allowed = works('change', { changes: [sketch, extrude] });
  await poll('the approval bar', barShows);
  const name = /of the document (.+)$/m.exec(outline)![1]!;
  assert.ok(await shell.read<boolean>(`document.body.innerText.includes(${JSON.stringify(name)})`), `The bar names ${name}, which is not on screen.`);
  await app.windowShot('agent-asks-to-change');
  await press(shell, button('Always allow here'));
  assert.match(await allowed, /added Block \(.+\): ok/);
  await undisturbed('A change allowed');
  saw('The agent paired on its first call; a change it asked for was refused, then allowed from another page.');

  // A custom feature: the compiler's error comes with its line, and an edit mends it.
  const broken = await works('write_code', { studio: 'Agent features', text: boss });
  assert.match(broken, /not committed.*\nerror at Agent features line 17: /s);
  saw(broken);
  const mended = await works('write_code', { studio: 'Agent features', edits: [{ old: mistake, new: mistake.replace('})', '});') }] });
  assert.match(mended, /and committed\.$/);

  // The same code goes to a file and back, so a repository can keep it.
  const script = join(app.run, 'Agent features.fs');
  assert.match(await works('save_code', { tab: 'Agent features', file: script }), /^Saved Agent features, /);
  const kept = readFileSync(script, 'utf8');
  assert.match(kept, /^FeatureScript \d+;\n/);
  writeFileSync(script, `${kept}// Kept in a file.\n`);
  assert.match(await works('write_code', { studio: 'Agent features', file: script }), /and committed\.$/);
  const back = await works('read_code', { tab: 'Agent features', find: 'Kept in a file.' });
  assert.match(back, /\t\/\/ Kept in a file\.$/m);
  saw(`The code went to a file and came back changed: ${back}`);

  // It goes on the block's top, found by what the face is, and the numbers are Onshape's own.
  const top = await works('find', { tab: 'Part Studio 1', madeBy: 'Block', facing: '+z' });
  const face = /^(F\d+) /m.exec(top)?.[1];
  assert.ok(face, top);
  const placed = await works('change', {
    changes: [{ add: { type: 'boss', from: 'Agent features', name: 'Boss', parameters: { face: [{ id: face }], diameter: '10 mm', height: '8 mm' } } }],
  });
  assert.match(placed, /added Boss \(.+\): ok/);
  const side = /^(F\d+) .*"surface":"cylinder".*"radius":5,/m.exec(placed)?.[1];
  assert.ok(side, placed);
  assert.match(await works('measure', { items: [side] }), /: (5|10)$/m);
  const seen = await ask('look', { views: ['isometric'], highlight: [side] });
  assert.ok(orangeIn('agent-sees', seen) > 200, 'The picture shows the boss the agent just made, in a tab out of sight.');
  await undisturbed('Code, a change and a picture');
  saw(`${placed}\nThe agent's picture: ${seen.text}`);

  const undone = await works('undo');
  assert.match(undone, /removed Boss$/m);
  // The name of a face that went is refused, never taken for another.
  const gone = await ask('measure', { items: [side] });
  assert.match(gone.text, /^stale-name: /);
  await undisturbed('An undo');
  saw(`${undone}\n${gone.text}`);

  // The person closes the agent's tab. It is told so, and opens the document again where nobody looks.
  const documentTabs = async () => (await app.client.call(tabsList, {})).tabs.filter(({ url }) => new URL(url).origin === 'https://cad.onshape.com');
  await app.client.call(tabsClose, { id: (await documentTabs())[0]!.id });
  assert.match((await ask('outline')).text, /^closed: /);
  assert.match(await works('open', { url: app.document }), /^Working in Part Studio 1/);
  await undisturbed('Opening a document');
  assert.match(await works('outline'), /^Block: extrude$/m);
  const peg = { sketch: { on: { plane: 'top' }, name: 'Peg outline', ref: 'p', entities: [{ circle: 'c', center: [120, 40], radius: 5 }] } };
  const raise = { add: { type: 'extrude', name: 'Peg', parameters: { entities: [{ sketchRegions: 'p' }], depth: '30 mm' } } };
  assert.match(await works('change', { changes: [peg, raise] }), /added Peg \(.+\): ok/);
  const pegSide = /^(F\d+) /m.exec(await works('find', { madeBy: 'Peg', shape: 'cylinder' }))?.[1];
  assert.ok(pegSide);
  const pegSeen = await ask('look', { views: ['isometric'], highlight: [pegSide] });
  assert.ok(orangeIn('agent-sees-in-its-own-tab', pegSeen) > 200, 'The picture shows the peg.');
  await app.windowShot('person-sees-meanwhile');
  assert.match(await works('undo'), /removed .*Peg/);
  assert.doesNotMatch(await works('outline'), /Peg/);
  assert.match((await ask('selection')).text, /^no-document: /);
  await undisturbed('A change, a picture and an undo');

  // A saved version is read, never changed, and the agent closes the tabs it opened and no other.
  const version = app.document.replace(/\/w\/\w+/, `/v/${app.startVersion}`);
  assert.match(await works('open', { url: version }), /of a saved version, to read only/);
  assert.match(await works('outline'), /\(a saved version, read only\)/);
  const saved = await ask('look', { views: ['isometric'] });
  orangeIn('agent-sees-a-saved-version', saved);
  assert.match((await ask('change', { changes: [peg, raise] })).text, /^cannot-edit: .*saved version/);
  await works('close');
  // Back in the tab it opened before, not in another.
  await works('open', { url: app.document });
  assert.equal((await documentTabs()).length, 1);
  await works('close');
  assert.deepEqual(await documentTabs(), []);
  // The address of the document alone opens the workspace Onshape picks, and the agent stays in that tab.
  const alone = await works('open', { url: app.document.replace(/\/w\/.*/, '') });
  assert.match(alone, /^Working in /);
  const read = await works('outline');
  assert.match(read, /of the document /);
  assert.equal((await documentTabs()).length, 1);
  await undisturbed('Opening the document by its address alone');
  saw(`By the address of the document alone: ${alone}\n${read.split('\n')[0]}`);
  await works('close');
  assert.deepEqual(await documentTabs(), []);
  assert.match((await ask('open', { url: `https://cad.onshape.com/documents/${'0'.repeat(24)}` })).text, /^not-found: Onshape could not open/);
  assert.match((await ask('open', { url: app.document.replace(/\/e\/\w+/, `/e/${'0'.repeat(24)}`) })).text, /^not-found: The tab the link names did not open/);
  assert.deepEqual(await documentTabs(), []);
  await undisturbed('A saved version and closing');
  saw('With another page on screen, the agent opened the document, changed it, pictured it, undid it, read a saved version and closed its tabs.');
  saw(`The person's page all along: ${(await screen()).page}`);

  // The person closes cadflow: the agent's next call starts it where nobody sees it, and it is still paired.
  opened.splice(0).forEach((page) => page.close());
  await app.quit();
  quit = () => Promise.resolve();
  const woken = await ask('outline');
  const again = await connectIfRunning(app.userFolder);
  assert.ok(again, `The agent's call started cadflow: ${woken.text}`);
  quit = async () => {
    await again.client.call(appQuit, {});
    await again.client.closed;
  };
  // The run's branch went as cadflow quit, so the agent reads the scratch document itself.
  const after = await poll('the agent to find cadflow again', async () => {
    const { text } = await ask('open', { url: process.env.CADFLOW_SCENARIO_DOCUMENT! });
    return /^(not-running|lost): /.test(text) ? null : text;
  });
  const { waiting: asks, programs } = await again.client.call(programsList, {});
  assert.equal(asks, null, 'The agent does not ask to pair again.');
  assert.equal(programs.length, 1);
  const still = await works('find', { facing: '+z', limit: 1 });
  assert.match(still, /^\d+ found\.\nF\d+ /);
  orangeIn('agent-sees-in-background', await ask('look', { views: ['isometric'] }));
  saw(`The agent started cadflow off screen and opened the document: ${after}\n${still}`);
} finally {
  opened.forEach((page) => page.close());
  await agent.close();
  await quit();
}
