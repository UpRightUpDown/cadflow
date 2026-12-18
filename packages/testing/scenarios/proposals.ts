// A package proposes fillets on the scratch document's own branch, and nothing reaches the model:
// the feature list and the model's version stay as they were. The person's proposal and a paired
// program's are each seen only by whoever may see them. Asking to apply one is refused as
// unsupported, and it still checks out while its tab is hidden. After the person edits the model it
// reads as stale and apply refuses it as stale; turning the package off and on makes another stale.
// Edges that are not edges, and a radius of zero, are refused before anything is kept.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesTurnOff, packagesTurnOn } from '@cadflow/contracts/package';
import { programsList } from '@cadflow/contracts/programs';
import { proposalsApply, proposalsCheck, proposalsDiscard, proposalsGet, proposalsList } from '@cadflow/contracts/proposals';
import { commandsRun } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, type Page } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { button, press } from '../src/input.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

// Page code answers a refusal as data, so the scenario reads its code whichever client ran it.
const page = `
const caught = (work) => work.then((ok) => ({ ok }), (error) => ({ error: { code: error.code, message: error.message } }));
cadflow.commands.handle('acme.rounds.features', async () => (await cadflow.partStudio.features()).map((f) => f.name + ': ' + f.state));
cadflow.commands.handle('acme.rounds.edges', async () => {
  const [part] = await cadflow.partStudio.parts();
  const { edges, faces } = await cadflow.partStudio.partGeometry(part.id);
  return { edges: edges.filter((edge) => edge.curve === 'line').slice(0, 2).map((edge) => edge.id), face: faces[0].id };
});
cadflow.commands.handle('acme.rounds.propose', async (args) => caught(cadflow.propose.fillet(args)));
cadflow.commands.handle('acme.rounds.deepen', async () => caught(cadflow.partStudio.change([{ edit: 'Extrude 1', parameters: { depth: '37 mm' } }])));
`;
const manifest = {
  id: 'acme.rounds',
  name: 'Acme rounds',
  version: '1.0.0',
  developer: 'Acme',
  page: 'page.js',
  proposes: ['fillet'],
  commands: ['features', 'edges', 'propose', 'deepen'].map((name) => ({ id: `acme.rounds.${name}`, title: name, places: ['partStudio'] })),
};

type Answer<T> = { ok?: T; error?: { code: string; message: string } };
type Proposal = { id: string; title: string; state: string; reason?: string; target: { microversion: string } };

async function pair(userFolder: string, overlay: Page, client: ControlClient): Promise<string> {
  const out: string[] = [];
  const err: string[] = [];
  const pairing = main(['pair', 'Rounds checker', '--access', 'act', '--user-folder', userFolder], { out: (t) => out.push(t), err: (t) => err.push(t) });
  await poll('the request to pair', async () => (await client.call(programsList, {})).waiting);
  await press(overlay, button('Pair'));
  assert.equal(await pairing, 0, err.join(''));
  return out.join('').trim();
}

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error instanceof ControlError ? error.code : String(error)),
  );

const app = await launchOnshape({
  files: {
    'packages.json': '{ "on": ["acme.rounds"] }\n',
    'packages/acme.rounds/manifest.json': JSON.stringify(manifest),
    'packages/acme.rounds/page.js': page,
  },
});
const { client, userFolder, document, runCommand: run } = app;
const profile = join(app.run, 'profile');
let program: ControlClient | undefined;
// Whatever fails, quitting deletes the scenario's branch of the scratch document.
try {
  const overlay = await findPage(profile, 'the overlay page', (url) => url.endsWith('#overlay'));
  const mark = await logMark(client);
  const { tab: partStudio } = await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.rounds: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const features = () => run('acme.rounds.features') as Promise<string[]>;
  const start = await poll(
    'the scratch Part Studio to show its features',
    async () => {
      const shown = await features();
      return shown.length > 0 && shown;
    },
    20_000,
  );
  saw(`the branch starts with: ${start.join(', ')}`);
  const { edges, face } = (await run('acme.rounds.edges')) as { edges: string[]; face: string };
  const radius = { value: 2, unit: 'mm' };

  // Refused before anything is kept.
  const notEdge = (await run('acme.rounds.propose', { edges: [edges[0], face], radius })) as Answer<Proposal>;
  assert.equal(notEdge.error?.code, 'invalid-args', JSON.stringify(notEdge));
  saw(`a face among the edges: ${notEdge.error?.message}`);
  const zero = (await run('acme.rounds.propose', { edges, radius: { value: 0, unit: 'mm' } })) as Answer<Proposal>;
  assert.equal(zero.error?.code, 'invalid-args', JSON.stringify(zero));
  assert.deepEqual((await client.call(proposalsList, {})).proposals, []);

  // The person's proposal.
  const mine = (await run('acme.rounds.propose', { edges, radius })) as Answer<Proposal>;
  assert.ok(mine.ok, JSON.stringify(mine));
  saw(`the person proposed: ${mine.ok.title}, ${mine.ok.state}`);

  // A paired program's proposal, made by running the package's command.
  const { port } = readControlFile(userFolder)!;
  program = await ControlClient.connectTo({ port, token: await pair(userFolder, overlay, client) });
  await client.call(commandsRun, { id: 'screen.close' });
  const theirs = (await program.call(commandsRun, { id: 'acme.rounds.propose', args: { edges: [edges[0]!], radius } })).result as Answer<Proposal>;
  assert.ok(theirs.ok, JSON.stringify(theirs));
  saw(`the program proposed: ${theirs.ok.title}`);

  // Each sees what it may: the control file's token both, the program only its own.
  assert.deepEqual(
    (await client.call(proposalsList, {})).proposals.map((p) => p.id),
    [theirs.ok.id, mine.ok.id],
  );
  assert.deepEqual(
    (await program.call(proposalsList, {})).proposals.map((p) => p.id),
    [theirs.ok.id],
  );
  assert.equal(await refusal(program.call(proposalsGet, { id: mine.ok.id })), 'proposal-not-found');
  assert.equal(await refusal(program.call(proposalsApply, { id: mine.ok.id })), 'proposal-not-found');

  // Proposing changed nothing.
  assert.deepEqual(await features(), start, 'A proposal adds no feature.');
  assert.equal((await program.call(proposalsCheck, { id: theirs.ok.id })).proposal.state, 'proposed');

  // Apply is refused as unsupported while it matches, and sends nothing.
  const unsupported = await program.call(proposalsApply, { id: theirs.ok.id }).then(
    () => null,
    (error: unknown) => error as ControlError,
  );
  assert.equal(unsupported?.code, 'unsupported');
  saw(`apply while it matches: ${unsupported?.code}: ${unsupported?.message}`);
  assert.deepEqual(await features(), start, 'A refused apply adds no feature.');
  // Checking reads the model's version again: it is the one the proposal was made against.
  assert.equal((await program.call(proposalsCheck, { id: theirs.ok.id })).proposal.state, 'proposed');
  await app.screenshot('proposed-nothing-changed');

  // With another tab on screen, the proposal is checked in its own tab, which is hidden.
  await client.call(tabsOpen, { url: app.assembly });
  assert.equal((await program.call(proposalsCheck, { id: theirs.ok.id })).proposal.state, 'proposed');
  saw('checked while its tab is hidden: proposed');
  await client.call(tabsSwitch, { id: partStudio.id });

  // The person edits the model: both proposals go stale, and apply refuses as stale.
  const deepened = (await run('acme.rounds.deepen')) as Answer<unknown>;
  assert.ok(deepened.ok, JSON.stringify(deepened));
  const { proposal: stale } = await program.call(proposalsCheck, { id: theirs.ok.id });
  assert.equal(stale.state, 'stale');
  saw(`after an edit: ${stale.state}: ${stale.reason}`);
  assert.equal(await refusal(program.call(proposalsApply, { id: theirs.ok.id })), 'stale');
  assert.equal((await client.call(proposalsCheck, { id: mine.ok.id })).proposal.state, 'stale');
  assert.deepEqual(await features(), start, 'Nothing applied a fillet.');

  // Discarding is kept and said.
  const { proposal: discarded } = await client.call(proposalsDiscard, { id: mine.ok.id });
  assert.equal(discarded.state, 'discarded');
  saw(`discarded: ${discarded.reason}`);
  await app.screenshot('stale-nothing-changed');

  // A proposal made now goes stale as its package goes off, though it is back on before the check.
  const fresh = (await run('acme.rounds.propose', { edges, radius })) as Answer<Proposal>;
  assert.ok(fresh.ok, JSON.stringify(fresh));
  await client.call(packagesTurnOff, { id: 'acme.rounds' });
  await client.call(packagesTurnOn, { id: 'acme.rounds' });
  const { proposal: off } = await client.call(proposalsCheck, { id: fresh.ok.id });
  assert.equal(off.state, 'stale');
  saw(`after turning the package off and on: ${off.state}: ${off.reason}`);
} finally {
  program?.close();
  await app.quit();
}
