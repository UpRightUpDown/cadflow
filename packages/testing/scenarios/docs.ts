// The docs match the app: the running cadflow serves the docs it was built with, the same
// over JSON-RPC, the command line and MCP. Needs no Onshape.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { docsRead } from '@cadflow/contracts/operations';
import { main } from '@cadflow/control/cli';
import { readControlFile } from '@cadflow/control/control-file';
import { launchApp } from '../src/launcher.ts';
import { quietStart } from '../src/onshape-session.ts';

const repo = join(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(join(repo, path), 'utf8').replaceAll('\r\n', '\n');
// The files of packages/api are served as they are. Every page llms.txt links to is served as
// plain Markdown made from the site's page; apps/docs/src/plain-markdown.test.ts checks how.
const onDisk: Record<string, string> = {
  'llms.txt': 'packages/api/llms.txt',
  'cadflow.d.ts': 'packages/api/cadflow.d.ts',
  'manifest.schema.json': 'packages/api/manifest.schema.json',
};
const links = [...read('packages/api/llms.txt').matchAll(/\]\((?!https?:)([^)#]+)\)/g)].map((m) => m[1]!);
const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'), 'utf8')).version as string;
const app = await launchApp({ files: { 'settings.json': quietStart } });

try {
  // JSON-RPC: every file, exactly as built, with the app's version.
  for (const [file, path] of Object.entries(onDisk)) {
    const answer = await app.client.call(docsRead, { file });
    assert.equal(answer.version, version);
    assert.equal(answer.text, read(path));
    console.log(`  docs.read ${file}: ${answer.text.length} characters, version ${answer.version}`);
  }
  for (const file of new Set(links)) {
    const { text } = await app.client.call(docsRead, { file });
    assert.match(text, /^# \S/, `${file} starts with its title`);
    assert.doesNotMatch(text.replaceAll(/```[\s\S]*?```/g, ''), /\{%/, `${file} has no Markdoc tags left`);
  }
  console.log(`  docs.read: the ${new Set(links).size} pages llms.txt links to are served as plain Markdown`);
  await assert.rejects(app.client.call(docsRead, { file: 'first-package.md' }), { code: 'no-file', message: /guides\// });
  console.log('  docs.read first-package.md: refused with no-file, pointing to guides/');

  // The command line prints llms.txt as it is, and any file it links to.
  let printed = '';
  const out = { out: (text: string) => (printed += text), err: (text: string) => process.stderr.write(text) };
  assert.equal(await main(['docs', '--user-folder', app.userFolder], out), 0);
  assert.equal(printed, (await app.client.call(docsRead, {})).text);
  console.log(`  cadflow docs printed llms.txt, starting "${printed.split('\n')[0]}"`);
  printed = '';
  assert.equal(await main(['docs', 'guides/toolkit.md', '--user-folder', app.userFolder], out), 0);
  assert.equal(printed, (await app.client.call(docsRead, { file: 'guides/toolkit.md' })).text);
  console.log(`  cadflow docs guides/toolkit.md printed "${printed.split('\n')[0]}"`);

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
