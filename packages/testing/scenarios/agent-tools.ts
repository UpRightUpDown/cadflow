// An AI agent's CAD tools on the scratch document's own branch, through `cadflow mcp` over standard
// input and output as an agent's program runs it. The first call waits while the person pairs it. A
// change waits for the person, who refuses one and then always allows. The agent writes a custom
// feature with a mistake, is told the line, mends it, adds the feature on a face it found, measures
// what it made, looks at it, and takes it back with one undo. Once the person closes cadflow, the
// agent's next call starts it off screen, and the agent opens the document and goes on without being
// paired again.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { appQuit, tabsOpen } from '@cadflow/contracts/operations';
import { programsList } from '@cadflow/contracts/programs';
import { connectIfRunning } from '@cadflow/control/client';
import { findPage, isOverlayPage, isShellPage, type Page } from '../src/devtools.ts';
import { keepPicture, saw } from '../src/evidence.ts';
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

  const allowed = works('change', { changes: [sketch, extrude] });
  await poll('the approval bar', barShows);
  await app.windowShot('agent-asks-to-change');
  await press(shell, button('Always allow here'));
  assert.match(await allowed, /added Block \(.+\): ok/);
  saw('The agent paired on its first call; a change it asked for was refused, then allowed.');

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
  assert.equal(seen.pictures.length, 1);
  const file = join(app.run, 'pictures', 'agent-sees.png');
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, Buffer.from(seen.pictures[0]!, 'base64'));
  keepPicture(file);
  saw(`${placed}\nThe agent's picture: ${seen.text}`);

  const undone = await works('undo');
  assert.match(undone, /removed Boss$/m);
  // The name of a face that went is refused, never taken for another.
  const gone = await ask('measure', { items: [side] });
  assert.match(gone.text, /^stale-name: /);
  saw(`${undone}\n${gone.text}`);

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
  const look = await ask('look', { views: ['isometric'] });
  assert.equal(look.pictures.length, 1, look.text);
  const unseen = join(app.run, 'pictures', 'agent-sees-in-background.png');
  writeFileSync(unseen, Buffer.from(look.pictures[0]!, 'base64'));
  keepPicture(unseen);
  saw(`The agent started cadflow off screen and opened the document: ${after}\n${still}`);
} finally {
  opened.forEach((page) => page.close());
  await agent.close();
  await quit();
}
