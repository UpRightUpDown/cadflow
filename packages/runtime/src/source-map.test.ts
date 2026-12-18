import { mkdirSync, mkdtempSync as makeTemp, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { build } from 'rolldown';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codeUrl, framesOf, guardCode } from './package-code.ts';
import { SourceMaps } from './source-map.ts';

// How much the source map reader takes from the disk, and a map that grows after its size is checked.
const disk = vi.hoisted(() => ({ read: 0, grown: false }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    statSync: ((path: string, options?: never) => {
      const stats = fs.statSync(path, options);
      return disk.grown && stats && String(path).endsWith('.map') ? Object.assign(stats, { size: 1 }) : stats;
    }) as typeof fs.statSync,
    readSync: ((...args: Parameters<typeof fs.readSync>) => {
      const got = fs.readSync(...args);
      disk.read += got;
      return got;
    }) as typeof fs.readSync,
    readFileSync: ((...args: Parameters<typeof fs.readFileSync>) => {
      const got = fs.readFileSync(...args);
      disk.read += typeof got === 'string' ? Buffer.byteLength(got) : got.length;
      return got;
    }) as typeof fs.readFileSync,
  };
});

const temps: string[] = [];
const mkdtempSync = (prefix: string) => {
  const folder = makeTemp(prefix);
  temps.push(folder);
  return folder;
};
afterEach(() => {
  disk.grown = false;
  for (const folder of temps.splice(0)) rmSync(folder, { recursive: true, force: true });
});

// A package as a developer builds it: two TypeScript files bundled by a real bundler into one
// script, with its source map beside it.
async function built(options: { sourcemap: boolean | 'inline'; out?: string } = { sourcemap: true }) {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-dev-'));
  mkdirSync(join(folder, 'src'));
  writeFileSync(
    join(folder, 'src', 'helper.ts'),
    [
      'export function count(parts: number): number {',
      '  const doubled: number = parts * 2;',
      '  throw new Error(`Cannot count ${doubled} parts.`);',
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(folder, 'src', 'page.ts'),
    ['import { count } from "./helper.ts";', '', 'declare const cadflow: unknown;', 'export const unused = typeof cadflow;', 'count(2);', ''].join('\n'),
  );
  const out = options.out ?? 'dist/page.js';
  await build({
    cwd: folder,
    input: join(folder, 'src', 'page.ts'),
    output: { file: join(folder, out), format: 'iife', sourcemap: options.sourcemap },
    logLevel: 'silent',
  });
  return { folder, page: out, code: readFileSync(join(folder, out), 'utf8') };
}

// The stack the code throws as a tab would run it: guarded, under the package's address.
function stackOf(code: string, pkg = { id: 'acme', file: 'C:\\work\\acme/dist/page.js' }): string {
  let stack = '';
  runInNewContext(guardCode(code), { __cadflowRaw: { failed: (_message: string, s: string) => (stack = s) } }, { filename: codeUrl(pkg) });
  return stack;
}

describe('SourceMaps', () => {
  it("maps an error in a bundled package to the developer's own file and line", async () => {
    const { folder, page, code } = await built();
    const frames = framesOf(stackOf(code), codeUrl({ id: 'acme', file: 'x/dist/page.js' }));
    expect(frames.length).toBeGreaterThanOrEqual(2);
    const places = new SourceMaps().places(folder, page, code, frames);
    expect(places[0]).toMatchObject({ file: 'src/helper.ts', line: 3 });
    expect(places[1]).toMatchObject({ file: 'src/page.ts', line: 5 });
  });

  it('reads a map written into the page file', async () => {
    const { folder, page, code } = await built({ sourcemap: 'inline' });
    expect(code).toContain('sourceMappingURL=data:application/json');
    const places = new SourceMaps().places(folder, page, code, framesOf(stackOf(code), codeUrl({ id: 'acme', file: 'page.js' })));
    expect(places[0]).toMatchObject({ file: 'src/helper.ts', line: 3 });
  });

  it('keeps the page file when its map is missing or outside the package folder', async () => {
    const { folder, page, code } = await built();
    const frames = [{ line: 5, column: 3 }];
    const missing = code.replace('sourceMappingURL=page.js.map', 'sourceMappingURL=gone.js.map');
    expect(new SourceMaps().places(folder, page, missing, frames)).toEqual([{ file: 'dist/page.js', line: 5, column: 3 }]);
    // A map outside the package folder is not read, even one that would map.
    const outside = mkdtempSync(join(tmpdir(), 'cadflow-outside-'));
    writeFileSync(join(outside, 'page.js.map'), readFileSync(join(folder, 'dist', 'page.js.map')));
    const escaping = code.replace('sourceMappingURL=page.js.map', `sourceMappingURL=../../${outside.split(/[\\/]/).at(-1)}/page.js.map`);
    expect(new SourceMaps().places(join(folder, 'dist'), 'page.js', escaping, frames)).toEqual([{ file: 'page.js', line: 5, column: 3 }]);
  });

  it('does not follow a link or junction in the package folder that leads outside it', async () => {
    const { folder, page, code } = await built();
    const frames = [{ line: 5, column: 3 }];
    const outside = mkdtempSync(join(tmpdir(), 'cadflow-outside-'));
    writeFileSync(join(outside, 'page.js.map'), readFileSync(join(folder, 'dist', 'page.js.map')));
    // A junction needs no rights on Windows; elsewhere it is a plain link to the folder.
    symlinkSync(outside, join(folder, 'dist', 'linked'), 'junction');
    const linked = code.replace('sourceMappingURL=page.js.map', 'sourceMappingURL=linked/page.js.map');
    expect(new SourceMaps().places(folder, page, linked, frames)).toEqual([{ file: 'dist/page.js', line: 5, column: 3 }]);
  });

  it('does not read a map file larger than the limit, even one whose text is shorter', async () => {
    const { folder, page, code } = await built();
    const frames = framesOf(stackOf(code), codeUrl({ id: 'acme', file: 'page.js' }));
    const map = JSON.parse(readFileSync(join(folder, 'dist', 'page.js.map'), 'utf8')) as Record<string, unknown>;
    // 7 million characters of three bytes each: 21 MB on disk, under the limit as text.
    writeFileSync(join(folder, 'dist', 'page.js.map'), JSON.stringify({ ...map, x_padding: '\u20ac'.repeat(7_000_000) }));
    expect(new SourceMaps().places(folder, page, code, frames)[0]?.file).toBe('dist/page.js');
  });

  it('stops reading a map at the limit when the file grew after its size was checked', async () => {
    const { folder, page, code } = await built();
    const frames = framesOf(stackOf(code), codeUrl({ id: 'acme', file: 'page.js' }));
    const map = JSON.parse(readFileSync(join(folder, 'dist', 'page.js.map'), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(folder, 'dist', 'page.js.map'), JSON.stringify({ ...map, x_padding: '€'.repeat(7_000_000) }));
    disk.grown = true;
    disk.read = 0;
    expect(new SourceMaps().places(folder, page, code, frames)[0]?.file).toBe('dist/page.js');
    expect(disk.read).toBeLessThanOrEqual(20 * 1024 * 1024 + 1);
  });

  it('reads a map again when it is swapped for another of the same size and time', async () => {
    const { folder, page, code } = await built();
    const maps = new SourceMaps();
    const frames = framesOf(stackOf(code), codeUrl({ id: 'acme', file: 'page.js' }));
    const file = join(folder, 'dist', 'page.js.map');
    const map = readFileSync(file, 'utf8');
    // A whole second, so the time put back is the same to the last digit.
    const time = new Date('2026-01-01T00:00:00Z');
    utimesSync(file, time, time);
    const before = statSync(file);
    expect(maps.places(folder, page, code, frames)[0]?.file).toBe('src/helper.ts');
    // A path of the same length, with the old time put back. Swapped in by a rename, as a build
    // writes it, so the file is a new one whatever the clock does between the two writes.
    writeFileSync(`${file}.new`, map.replace('"src/helper.ts"', '"lib/helper.ts"').replace('"../src/helper.ts"', '"../lib/helper.ts"'));
    utimesSync(`${file}.new`, time, time);
    renameSync(`${file}.new`, file);
    expect(statSync(file)).toMatchObject({ size: before.size, mtimeMs: before.mtimeMs });
    expect(maps.places(folder, page, code, frames)[0]?.file).toBe('lib/helper.ts');
  });

  it('reads a map again when its file changes or first appears, even when the page code does not', async () => {
    const { folder, page, code } = await built();
    const maps = new SourceMaps();
    const frames = framesOf(stackOf(code), codeUrl({ id: 'acme', file: 'page.js' }));
    const map = readFileSync(join(folder, 'dist', 'page.js.map'), 'utf8');
    expect(maps.places(folder, page, code, frames)[0]?.file).toBe('src/helper.ts');
    // A build that rewrites only the map, here naming the helper by another path. Swapped in by a
    // rename, since a rewrite in place of the same size can keep its times on Windows' clock.
    writeFileSync(
      join(folder, 'dist', 'page.js.map.new'),
      map.replace('"src/helper.ts"', '"lib/helper.ts"').replace('"../src/helper.ts"', '"../lib/helper.ts"'),
    );
    renameSync(join(folder, 'dist', 'page.js.map.new'), join(folder, 'dist', 'page.js.map'));
    expect(maps.places(folder, page, code, frames)[0]?.file).toBe('lib/helper.ts');
    // Gone, then back.
    rmSync(join(folder, 'dist', 'page.js.map'));
    expect(maps.places(folder, page, code, frames)[0]?.file).toBe('dist/page.js');
    writeFileSync(join(folder, 'dist', 'page.js.map'), map);
    expect(maps.places(folder, page, code, frames)[0]?.file).toBe('src/helper.ts');
  });
});
