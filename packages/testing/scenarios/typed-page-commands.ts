// Typed commands in a document tab, on the run's branch of the scratch document. In the Part Studio,
// Acme edges' page command is available and its answer passes its manifest. Its page code's
// command.running handler can pass on a limit that is not a number, or answer text for Find short
// edges once it ran: cadflow refuses both after the chain, naming the field, and with the handler
// letting it through the command answers as its manifest says. In the Assembly, the Part Studio
// command says where it works, in the words the Keys screen uses.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { commandsDescribe, commandsRun, settingsSet } from '@cadflow/contracts/shell';
import { ControlError } from '@cadflow/control/client';
import { onOnshape, waitFor } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({ packages: ['acme.edges'], files: { 'packages.json': '{ "on": ["acme.edges"] }\n' } });
const { client } = app;
const refusal = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof ControlError ? { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) } : String(error)));
const lengths = [0.31, 0.5, 1.9, 2];

try {
  const mark = await logMark(client);
  await onOnshape(
    client,
    join(app.run, 'profile'),
    async () => {
      await logLine(client, 'acme.edges: Started in a tab', mark);
      const selected = await waitFor('Count the selected edges to be available', async () => {
        const { command } = await client.call(commandsDescribe, { id: 'acme.edges.selected' });
        return command.available ? command : undefined;
      });
      assert.equal(selected.unavailable, undefined);
      assert.deepEqual(await client.call(commandsRun, { id: 'acme.edges.selected' }), { result: { edges: 0 } });
      console.log('  in the Part Studio, Count the selected edges ran in the tab and answered { edges: 0 }, which fits its manifest');

      await client.call(settingsSet, { id: 'acme.edges.meddle', value: 'args' });
      const passed = await refusal(client.call(commandsRun, { id: 'acme.edges.short', args: { lengths } }));
      assert.equal(passed && typeof passed === 'object' ? passed.code : passed, 'invalid-args');
      assert.deepEqual(passed && typeof passed === 'object' ? passed.fields?.map((f) => f.path) : [], ['under']);
      assert.match(passed && typeof passed === 'object' ? passed.message : '', /cannot take the arguments a package in its chain passed on/);
      console.log(`  a handler passed on a limit that is not a number: ${JSON.stringify(passed)}`);

      await client.call(settingsSet, { id: 'acme.edges.meddle', value: 'answer' });
      const answered = await refusal(client.call(commandsRun, { id: 'acme.edges.short', args: { lengths } }));
      assert.equal(answered && typeof answered === 'object' ? answered.code : answered, 'invalid-result');
      assert.match(answered && typeof answered === 'object' ? answered.message : '', /^A package in its chain answered acme\.edges\.short/);
      console.log(`  a handler answered text for it: ${JSON.stringify(answered)}`);

      await client.call(settingsSet, { id: 'acme.edges.meddle', value: 'none' });
      assert.deepEqual(await client.call(commandsRun, { id: 'acme.edges.short', args: { lengths } }), { result: [0.31, 0.5, 1.9] });
      console.log('  with the handler letting it through, it answered [0.31, 0.5, 1.9]');
    },
    app.document,
  );
  await onOnshape(
    client,
    join(app.run, 'profile'),
    async () => {
      const elsewhere = await waitFor('Count the selected edges to say it is in the wrong place', async () => {
        const { command } = await client.call(commandsDescribe, { id: 'acme.edges.selected' });
        return command.unavailable?.code === 'wrong-place' ? command.unavailable : undefined;
      });
      assert.deepEqual(elsewhere, { code: 'wrong-place', message: 'Count the selected edges works in Part Studios, not in the tab on screen.' });
      assert.deepEqual(await refusal(client.call(commandsRun, { id: 'acme.edges.selected' })), elsewhere);
      console.log(`  in the Assembly, running it answered ${JSON.stringify(elsewhere)}`);
    },
    app.assembly,
  );
} finally {
  await app.quit();
}
