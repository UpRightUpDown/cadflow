// A picture from a site outside Onshape, on the scratch document. Acme catalogue's manifest names
// localhost, where this run serves a part's picture. Its host fetches the picture as base64, and its
// page code, which has no network, shows it in a panel as a data: address. Page code cannot load the
// picture by its address, and the host is refused it at an address the manifest does not name.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { deflateSync, crc32 } from 'node:zlib';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { commandsRun } from '@cadflow/contracts/shell';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

// One chunk of a PNG: its length, type, data and check.
function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}

// A 32 by 32 PNG of a bolt's head: a grey hexagon with a hole, on clear.
function boltPicture(): Buffer {
  const size = 32;
  const rows: number[] = [];
  for (let y = 0; y < size; y++) {
    rows.push(0);
    for (let x = 0; x < size; x++) {
      const inside = Math.abs(x - 15.5) + Math.abs(y - 15.5) / 2 < 14 && Math.abs(y - 15.5) < 13;
      const hole = (x - 15.5) ** 2 + (y - 15.5) ** 2 < 25;
      rows.push(...(inside && !hole ? [120, 130, 140, 255] : [0, 0, 0, 0]));
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
}

const picture = boltPicture();
const catalogue = createServer((_request, response) => response.writeHead(200, { 'content-type': 'image/png' }).end(picture));
const port = await new Promise<number>((resolve) => catalogue.listen(0, () => resolve((catalogue.address() as { port: number }).port)));

const app = await launchOnshape({ packages: ['acme.catalogue'], files: { 'packages.json': '{ "on": ["acme.catalogue"] }\n' } });
const { client, document } = app;
const show = async (url: string) => (await client.call(commandsRun, { id: 'acme.catalogue.show', args: { url, name: 'Hex bolt M6' } })).result;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.catalogue: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  // The host fetched the picture whole, and the page drew it at its own size.
  assert.deepEqual(await show(`http://localhost:${port}/bolt.png`), { shown: true, width: 32 });
  console.log(`  the catalogue's picture came through the host as ${picture.length} bytes and drew in the document`);
  // Two frames of the page, so the panel is on screen for the picture.
  await client.call(packagesEval, { id: 'acme.catalogue', code: 'await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;' });
  await app.windowShot('picture');

  // Page code still has no network: the same picture by its address does not load, even from the
  // site the manifest names.
  const loads = (await client.call(packagesEval, {
    id: 'acme.catalogue',
    code: `const image = new Image(); return await new Promise((done) => { image.onload = () => done(true); image.onerror = () => done(false); image.src = 'http://localhost:${port}/bolt.png'; });`,
  })).result;
  assert.equal(loads, false);
  console.log('  page code could not load the picture by its address');

  // The same picture at an address the manifest does not name.
  await assert.rejects(show(`http://127.0.0.1:${port}/bolt.png`), (error: { message: string }) => {
    assert.match(error.message, /did not name 127\.0\.0\.1/);
    console.log(`  refused an address it did not name: ${error.message}`);
    return true;
  });
} finally {
  await app.quit();
  catalogue.close();
}
