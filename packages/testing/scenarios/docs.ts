// The docs match the app (PRD V11): the running cadflow serves the docs it was built with, the same
// over JSON-RPC, the command line and MCP. Needs no Onshape.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { docsFiles, docsRead } from '@cadflow/contracts/operations';
import { main } from '@cadflow/control/cli';
import { readControlFile } from '@cadflow/control/control-file';
import { launchApp } from '../src/launcher.ts';

const repo = join(import.meta.dirname, '../../..');
const onDisk: Record<(typeof docsFiles)[number], string> = {
  'llms.txt': 'docs/api/llms.txt',
  'cadflow.d.ts': 'packages/api/cadflow.d.ts',
  'manifest.schema.json': 'packages/api/manifest.schema.json',
};
const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'), 'utf8')).version as string;
const app = await launchApp({ files: { 'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n' } });

try {
  // JSON-RPC: every file, exactly as built, with the app's version.
  for (const file of docsFiles) {
    const answer = await app.client.call(docsRead, { file });
    assert.equal(answer.version, version);
    assert.equal(answer.text, readFileSync(join(repo, onDisk[file]), 'utf8').replaceAll('\r\n', '\n'));
    console.log(`  docs.read ${file}: ${answer.text.length} characters, version ${answer.version}`);
  }

  // The command line prints llms.txt as it is.
  let printed = '';
  const code = await main(['docs', '--user-folder', app.userFolder], { out: (text) => (printed += text), err: (text) => process.stderr.write(text) });
  assert.equal(code, 0);
  assert.equal(printed, (await app.client.call(docsRead, {})).text);
  console.log(`  cadflow docs printed llms.txt, starting "${printed.split('\n')[0]}"`);

  // MCP: docs.read is a tool, and answers the same text.
  const control = readControlFile(app.userFolder)!;
  const response = await fetch(`http://127.0.0.1:${control.port}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${control.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'docs.read', arguments: { file: 'cadflow.d.ts' } } }),
  });
  const body = (await response.json()) as { result: { structuredContent: { text: string; version: string } } };
  assert.equal(body.result.structuredContent.text, readFileSync(join(repo, onDisk['cadflow.d.ts']), 'utf8').replaceAll('\r\n', '\n'));
  console.log(`  MCP docs.read cadflow.d.ts: version ${body.result.structuredContent.version}, ${body.result.structuredContent.text.length} characters`);
} finally {
  await app.quit();
}
