// The docs match the app: the running cadflow serves the docs it was built with, the same
// over JSON-RPC, the command line and MCP. Needs no Onshape.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { docsRead } from '@cadflow/contracts/operations';
import { main } from '@cadflow/control/cli';
import { readControlFile } from '@cadflow/control/control-file';
import { launchApp } from '../src/launcher.ts';

const repo = join(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(join(repo, path), 'utf8').replaceAll('\r\n', '\n');
// llms.txt, each file it links to by the path it links with, and the two files of packages/api.
const links = [...read('docs/api/llms.txt').matchAll(/\]\((?!https?:)([^)#]+)\)/g)].map((m) => m[1]!);
const onDisk: Record<string, string> = {
  'llms.txt': 'docs/api/llms.txt',
  ...Object.fromEntries(links.map((link) => [link, `docs/api/${link}`])),
  'cadflow.d.ts': 'packages/api/cadflow.d.ts',
  'manifest.schema.json': 'packages/api/manifest.schema.json',
};
const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'), 'utf8')).version as string;
const app = await launchApp({ files: { 'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n' } });

try {
  // JSON-RPC: every file, exactly as built, with the app's version.
  for (const [file, path] of Object.entries(onDisk)) {
    const answer = await app.client.call(docsRead, { file });
    assert.equal(answer.version, version);
    assert.equal(answer.text, read(path));
    console.log(`  docs.read ${file}: ${answer.text.length} characters, version ${answer.version}`);
  }
  await assert.rejects(app.client.call(docsRead, { file: '01_first-package.md' }), { code: 'no-file', message: /guides\// });
  console.log('  docs.read 01_first-package.md: refused with no-file, pointing to guides/');

  // The command line prints llms.txt as it is, and any file it links to.
  let printed = '';
  const out = { out: (text: string) => (printed += text), err: (text: string) => process.stderr.write(text) };
  assert.equal(await main(['docs', '--user-folder', app.userFolder], out), 0);
  assert.equal(printed, (await app.client.call(docsRead, {})).text);
  console.log(`  cadflow docs printed llms.txt, starting "${printed.split('\n')[0]}"`);
  printed = '';
  assert.equal(await main(['docs', 'guides/03_toolkit.md', '--user-folder', app.userFolder], out), 0);
  assert.equal(printed, read('docs/api/guides/03_toolkit.md'));
  console.log(`  cadflow docs guides/03_toolkit.md printed "${printed.split('\n')[0]}"`);

  // MCP: docs.read is a tool, and answers the same text.
  const control = readControlFile(app.userFolder)!;
  const response = await fetch(`http://127.0.0.1:${control.port}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${control.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'docs.read', arguments: { file: 'cadflow.d.ts' } } }),
  });
  const body = (await response.json()) as { result: { structuredContent: { text: string; version: string } } };
  assert.equal(body.result.structuredContent.text, read('packages/api/cadflow.d.ts'));
  console.log(`  MCP docs.read cadflow.d.ts: version ${body.result.structuredContent.version}, ${body.result.structuredContent.text.length} characters`);
} finally {
  await app.quit();
}
