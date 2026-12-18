import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readZip, writeZip } from './zip.ts';

const text = (value: string) => Buffer.from(value);

describe('zip archives', () => {
  it('reads back what was written, deflated', () => {
    const archive = writeZip([
      { path: 'manifest.json', data: text('{"id":"acme"}') },
      { path: 'lib/page.js', data: text('cadflow.log("hi");'.repeat(50)) },
    ]);
    expect(readZip(archive).map((f) => [f.path, f.data.toString()])).toEqual([
      ['manifest.json', '{"id":"acme"}'],
      ['lib/page.js', 'cadflow.log("hi");'.repeat(50)],
    ]);
  });

  it('takes the files out of the one folder a zipped folder puts them in', () => {
    const archive = writeZip([
      { path: 'acme/', data: Buffer.alloc(0) },
      { path: 'acme/manifest.json', data: text('{}') },
      { path: 'acme/page.js', data: text('') },
    ]);
    expect(readZip(archive).map((f) => f.path)).toEqual(['manifest.json', 'page.js']);
  });

  it('reads paths written with backslashes, as some Windows tools write them', () => {
    const archive = writeZip([{ path: 'lib\\page.js', data: text('x') }]);
    expect(readZip(archive).map((f) => f.path)).toEqual(['lib/page.js']);
  });

  it.each([
    ['../escape.js', 'leaves the folder'],
    ['lib/../../escape.js', 'leaves the folder'],
    ['/etc/passwd', 'leaves the folder'],
    ['C:/Windows/x.js', 'leaves the folder'],
    ['page.js:hidden', 'cannot be a file name'],
    ['lib/CON.js', 'cannot be a file name'],
    ['lib./page.js', 'cannot be a file name'],
  ])('refuses %s, whose path %s', (path, why) => {
    expect(() => readZip(writeZip([{ path, data: text('x') }]))).toThrow(why);
  });

  it('refuses two files whose names differ only in case, which are one file on Windows', () => {
    expect(() =>
      readZip(
        writeZip([
          { path: 'Page.js', data: text('a') },
          { path: 'page.js', data: text('b') },
        ]),
      ),
    ).toThrow('twice');
  });

  it('refuses a symbolic link', () => {
    const archive = writeZip([{ path: 'link', data: text('/etc/passwd') }]);
    // Made by Unix (3), with the link's mode in the high half of the external attributes.
    const central = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    archive.writeUInt16LE((3 << 8) | 20, central + 4);
    archive.writeUInt32LE((0o120777 << 16) >>> 0, central + 38);
    expect(() => readZip(archive)).toThrow('link');
  });

  it('refuses an archive cut short, and one whose contents changed', () => {
    const archive = writeZip([{ path: 'page.js', data: text('cadflow.log("hi");'.repeat(100)) }]);
    expect(() => readZip(archive.subarray(0, archive.length - 30))).toThrow('not a zip');
    const changed = Buffer.from(archive);
    changed[40] = changed[40]! ^ 0xff;
    expect(() => readZip(changed)).toThrow('damaged');
  });

  it('refuses one that unpacks to more than it may', () => {
    const big = Buffer.alloc(2 * 1024 * 1024);
    expect(() => readZip(writeZip([{ path: 'a.bin', data: big }]), { largest: 1024 * 1024 })).toThrow('larger than');
  });

  it('refuses one whose stated size is smaller than what it inflates to', () => {
    const archive = writeZip([{ path: 'a.bin', data: Buffer.alloc(1000) }]);
    const central = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    archive.writeUInt32LE(10, central + 24);
    expect(() => readZip(archive)).toThrow('damaged');
  });

  it('refuses an encrypted entry and an unknown method', () => {
    const archive = writeZip([{ path: 'a.js', data: text('x') }]);
    const central = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    const locked = Buffer.from(archive);
    locked.writeUInt16LE(1, central + 8);
    expect(() => readZip(locked)).toThrow('encrypted');
    const odd = Buffer.from(archive);
    odd.writeUInt16LE(12, central + 10);
    expect(() => readZip(odd)).toThrow('method');
  });

  it('is deflate as zlib writes it', () => {
    const data = text('abc'.repeat(100));
    const archive = writeZip([{ path: 'a.txt', data }]);
    expect(archive.includes(deflateRawSync(data))).toBe(true);
  });
});
