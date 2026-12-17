// The docs match the app: the running cadflow serves the docs it was built with, the same
// over JSON-RPC, the command line and MCP. Needs no Onshape.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { docsRead } from '@cadflow/contracts/operations';
import { main } from '@cadflow/control/cli';
import { readControlFile } from '@cadflow/control/control-file';
import { launchApp } from '../src/launcher.ts';
import { quietStart } from '../src/onshape-session.ts';

const repo = join(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(join(repo, path), 'utf8').replaceAll('\r\n', '\n');
// What the app's build makes from the sources as they are now, so an app built from older sources
// fails. apps/docs/src/plain-markdown.test.ts checks how a page becomes plain Markdown.
const made = spawnSync(process.execPath, [join(repo, 'scripts/docs.ts'), '--app'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
assert.equal(made.status, 0, made.stderr);
const files = (JSON.parse(made.stdout) as { files: Record<string, string> }).files;
const links = [...files['llms.txt']!.matchAll(/\]\((?!https?:)([^)#]+)\)/g)].map((m) => m[1]!);
const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'), 'utf8')).version as string;
const app = await launchApp({ files: { 'settings.json': quietStart } });

try {
  // JSON-RPC: every file, exactly as made from the sources, with the app's version.
  for (const [file, text] of Object.entries(files)) {
    const answer = await app.client.call(docsRead, { file });
    assert.equal(answer.version, version);
    assert.equal(answer.text, text, `${file} is served as made from the sources`);
  }
  assert.equal(files['cadflow.d.ts'], read('packages/api/cadflow.d.ts'));
  console.log(`  docs.read: all ${Object.keys(files).length} files match the sources, version ${version}`);
  for (const file of new Set(links)) {
    const text = files[file];
    assert.ok(text !== undefined, `llms.txt links to ${file}, which the docs have`);
    if (!file.endsWith('.md')) continue;
    assert.match(text, /^# \S/, `${file} starts with its title`);
    assert.doesNotMatch(text.replaceAll(/```[\s\S]*?```/g, ''), /\{%/, `${file} has no Markdoc tags left`);
  }
  console.log(`  docs.read: the ${new Set(links).size} files llms.txt links to are served, each page as plain Markdown`);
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
