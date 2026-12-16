// A step in parts, in the scratch document's Assembly. A package inserts Part 1 twice, reads the
// tree to see where the second one landed, then fastens the two, all as one step: one undo takes
// every part back. A step whose second part is refused takes its first part back too.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({ packages: ['acme.views'], files: { 'packages.json': '{ "on": ["acme.views"] }\n' } });
const { client, assembly } = app;
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
const evaluate = (code: string) => app.evaluate('acme.views', code).catch((error: { code: string; message: string }) => ({ code: error.code, message: error.message }));
const counts = async () => (await evaluate('const tree = await cadflow.assembly.tree(); return `${tree.instances.length} instances, ${tree.mates.length} mates`;')) as string;
const insertTwo = "[{ insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'base' } }, { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'lid', at: [0, 0, 60] } }]";

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: assembly });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const before = await counts();

  const made = (await evaluate(`
    let landed = null;
    const answer = await cadflow.assembly.change(async (step) => {
      const { refs } = await step.change(${insertTwo});
      landed = (await cadflow.assembly.tree()).instances.find((instance) => instance.id === refs.lid).position;
      await step.change([{ mate: { type: 'fastened', between: [{ origin: 'lid' }, { origin: 'base' }], ref: 'joint' } }]);
    });
    return { answer, landed };`)) as { answer?: { added: string[]; refs: Record<string, string> }; landed?: number[]; code?: string; message?: string };
  saw(`step in parts: ${JSON.stringify(made)}`);
  assert.ok(made.answer, JSON.stringify(made));
  assert.deepEqual(Object.keys(made.answer.refs).toSorted(), ['base', 'joint', 'lid']);
  assert.equal(made.landed?.[2], 60, 'The read between the parts sees the lid where it was inserted, before the mate moves it.');
  const after = await counts();
  saw(`${before} before, ${after} after`);
  await app.screenshot('step-in-parts');

  // One undo takes every part back.
  await evaluate('return await cadflow.onshape.undo();');
  // An undo answers once the model shows it, so the read right after sees it.
  assert.equal(await counts(), before, 'The tree read right after the undo still shows the step.');
  saw(`one undo: ${await counts()}`);

  // A refused second part takes the first part back too.
  const refused = (await evaluate(`
    return await cadflow.assembly.change(async (step) => {
      await step.change(${insertTwo});
      await step.change([{ mate: { type: 'fastened', between: [{ origin: 'lid' }, { origin: 'nowhere' }] } }]);
    });`)) as { code?: string; message?: string };
  saw(`refused: ${JSON.stringify(refused)}`);
  assert.equal(refused.code, 'not-found', JSON.stringify(refused));
  assert.equal(await counts(), before, 'The tree read right after the refusal still shows the first part.');
  await app.screenshot('step-in-parts-refused');
} finally {
  await app.quit();
}
