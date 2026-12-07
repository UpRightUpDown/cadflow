import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { build } from 'rolldown';
import { describe, expect, it } from 'vitest';
import { codeUrl, framesOf, guardCode } from './page-runtime.ts';
import { SourceMaps } from './source-map.ts';

// A package as a developer builds it: two TypeScript files bundled by a real bundler into one
// script, with its source map beside it.
async function built(options: { sourcemap: boolean | 'inline'; out?: string } = { sourcemap: true }) {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-dev-'));
  mkdirSync(join(folder, 'src'));
  writeFileSync(join(folder, 'src', 'helper.ts'), ['export function count(parts: number): number {', '  const doubled: number = parts * 2;', '  throw new Error(`Cannot count ${doubled} parts.`);', '}', ''].join('\n'));
  writeFileSync(join(folder, 'src', 'page.ts'), ['import { count } from "./helper.ts";', '', 'declare const cadflow: unknown;', 'export const unused = typeof cadflow;', 'count(2);', ''].join('\n'));
  const out = options.out ?? 'dist/page.js';
  await build({ cwd: folder, input: join(folder, 'src', 'page.ts'), output: { file: join(folder, out), format: 'iife', sourcemap: options.sourcemap }, logLevel: 'silent' });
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

  it('reads a map again when its file changes or first appears, even when the page code does not', async () => {
    const { folder, page, code } = await built();
    const maps = new SourceMaps();
    const frames = framesOf(stackOf(code), codeUrl({ id: 'acme', file: 'page.js' }));
    const map = readFileSync(join(folder, 'dist', 'page.js.map'), 'utf8');
    expect(maps.places(folder, page, code, frames)[0]?.file).toBe('src/helper.ts');
    // A build that rewrites only the map, here naming the helper by another path.
    writeFileSync(join(folder, 'dist', 'page.js.map'), map.replace('"src/helper.ts"', '"lib/helper.ts"').replace('"../src/helper.ts"', '"../lib/helper.ts"'));
    expect(maps.places(folder, page, code, frames)[0]?.file).toBe('lib/helper.ts');
    // Gone, then back.
    rmSync(join(folder, 'dist', 'page.js.map'));
    expect(maps.places(folder, page, code, frames)[0]?.file).toBe('dist/page.js');
    writeFileSync(join(folder, 'dist', 'page.js.map'), map);
    expect(maps.places(folder, page, code, frames)[0]?.file).toBe('src/helper.ts');
  });
});
