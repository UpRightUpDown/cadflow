// Typed commands, with no Onshape sign-in. Acme edges declares what its commands take and answer.
// commands.describe tells a program each command while the package is off, starting nothing, and
// commands.run says the package is off. Turned on, Find short edges runs in its host with its
// defaults filled in; a missing or malformed argument and an answer that breaks the manifest are
// refused, naming the field; a command without types takes anything, as before. The command line
// and MCP reach the same operation.
import assert from 'node:assert/strict';
import { packagesList, packagesTurnOn } from '@cadflow/contracts/package';
import { commandsDescribe, commandsList, commandsRun } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { launchApp } from '../src/launcher.ts';
import { quietStart } from '../src/onshape-session.ts';

const app = await launchApp({ packages: ['acme.edges'], files: { 'settings.json': quietStart, 'packages.json': '{ "on": [] }\n' } });
const { client, userFolder } = app;
const refusal = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof ControlError ? { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) } : String(error)));
const edges = async () => (await client.call(packagesList, {})).packages.find((p) => p.id === 'acme.edges');
const lengths = [0.31, 0.5, 1.9, 2];

try {
  const off = (await client.call(commandsDescribe, { id: 'acme.edges.short' })).command;
  assert.deepEqual(off.unavailable, { code: 'package-off', message: 'Find short edges cannot run: Acme edges is turned off.' });
  assert.deepEqual(off.defaults, { under: 2, strict: true });
  assert.deepEqual(off.package && { id: off.package.id, state: off.package.state }, { id: 'acme.edges', state: 'off' });
  assert.deepEqual(off.result, { type: 'array', items: { type: 'number' } });
  assert.equal((await edges())?.host, undefined);
  assert.deepEqual(await refusal(client.call(commandsRun, { id: 'acme.edges.short', args: { lengths } })), { code: 'package-off', message: 'Find short edges cannot run: Acme edges is turned off.' });
  assert.deepEqual(await refusal(client.call(commandsDescribe, { id: 'acme.edges.none' })), { code: 'command-not-found', message: 'There is no command named acme.edges.none.' });
  console.log('  described Find short edges while Acme edges was off, with its defaults and answer, and started no host; running it said package-off');

  await client.call(packagesTurnOn, { id: 'acme.edges' });
  const on = (await client.call(commandsDescribe, { id: 'acme.edges.short' })).command;
  assert.equal(on.available, true);
  assert.equal(on.package?.state, 'on');
  assert.equal((await edges())?.host?.state ?? 'stopped', 'stopped');
  console.log('  turned on, it is available, and describing it still started no host');
  // The palette and keys offer no command that takes something they cannot give.
  assert.equal(on.takes, 'lengths');
  assert.equal((await client.call(commandsList, {})).commands.find((c) => c.id === 'acme.edges.short')?.takes, 'lengths');
  console.log('  it takes lengths, which have no default, so the palette and keys do not offer it');

  assert.deepEqual(await client.call(commandsRun, { id: 'acme.edges.short', args: { lengths } }), { result: [0.31, 0.5, 1.9] });
  assert.deepEqual(await client.call(commandsRun, { id: 'acme.edges.short', args: { lengths, under: 0.5 } }), { result: [0.31] });
  assert.deepEqual(await client.call(commandsRun, { id: 'acme.edges.short', args: { lengths, strict: false } }), { result: [0.31, 0.5, 1.9, 2] });
  console.log('  with the default limit of 2 mm, strict, it found 3 edges; with 0.5 mm, 1; with the limit included, 4');

  const missing = await refusal(client.call(commandsRun, { id: 'acme.edges.short', args: {} }));
  assert.deepEqual(missing, { code: 'missing-args', message: 'Find short edges needs lengths.', fields: [{ path: 'lengths', message: 'Give a value for it' }] });
  const malformed = await refusal(client.call(commandsRun, { id: 'acme.edges.short', args: { lengths: [1, 'two'] } }));
  assert.equal(malformed && typeof malformed === 'object' ? malformed.code : malformed, 'invalid-args');
  assert.deepEqual(malformed && typeof malformed === 'object' ? malformed.fields?.map((f) => f.path) : [], ['lengths.1']);
  const sloppy = await refusal(client.call(commandsRun, { id: 'acme.edges.sloppy', args: { lengths } }));
  assert.equal(sloppy && typeof sloppy === 'object' ? sloppy.code : sloppy, 'invalid-result');
  console.log(`  refused: ${JSON.stringify(missing)}; ${JSON.stringify(malformed)}; ${JSON.stringify(sloppy)}`);

  assert.deepEqual(await client.call(commandsRun, { id: 'acme.edges.echo', args: { anything: [1, 'a', null] } }), { result: { anything: [1, 'a', null] } });
  console.log('  a command without types took any arguments and answered them, as before');

  const page = (await client.call(commandsDescribe, { id: 'acme.edges.selected' })).command;
  assert.equal(page.available, false);
  assert.equal(page.unavailable?.code, 'not-available');
  assert.deepEqual(await refusal(client.call(commandsRun, { id: 'acme.edges.selected' })), { code: 'not-available', message: page.unavailable?.message });
  console.log(`  its Part Studio command, with no document on screen: ${page.unavailable?.message}`);

  // The command line and MCP call the same operation.
  const printed: string[] = [];
  assert.equal(await main(['call', 'commands.describe', '{"id":"acme.edges.short"}', '--user-folder', userFolder], { out: (text) => printed.push(text), err: () => {} }), 0);
  assert.deepEqual(JSON.parse(printed.join('')).command.defaults, { under: 2, strict: true });
  const { port, token } = readControlFile(userFolder)!;
  const mcp = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'commands.describe', arguments: { id: 'acme.edges.short' } } }),
  });
  const described = ((await mcp.json()) as { result: { structuredContent: { command: { args: unknown } } } }).result.structuredContent.command;
  assert.deepEqual(described.args, on.args);
  console.log('  the command line and MCP described the same command');
} finally {
  await app.quit();
}
