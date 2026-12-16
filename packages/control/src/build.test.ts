import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createContext, Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { framesOf, guardHostCode, hostCodeProblem } from '@cadflow/runtime/package-code';
import { SourceMaps } from '@cadflow/runtime/source-map';
import { BuildError, buildPackage, createProject, tscOf } from './build.ts';

// The repo's own TypeScript stands in for the one a project installs.
const tsc = await tscOf(import.meta.dirname);

async function project(source?: string, files: Record<string, string> = {}): Promise<string> {
  const folder = join(mkdtempSync(join(tmpdir(), 'cadflow-build-test-')), 'shop');
  await createProject(folder, 'shop');
  if (source !== undefined) writeFileSync(join(folder, 'src', 'index.ts'), source);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
  return folder;
}

async function problems(folder: string) {
  const error = await buildPackage(folder, { tsc }).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BuildError);
  return (error as BuildError).problems;
}

// Runs built code as cadflow runs host code, with a cadflow that keeps the commands handed to it.
function handed(code: string, file = 'host.js') {
  const commands = new Map<string, (args: unknown) => unknown>();
  let failed: unknown;
  const context = createContext({ cadflow: { commands: { handle: (id: string, run: (args: unknown) => unknown) => commands.set(id, run) } }, __cadflowFailed: (e: unknown) => (failed = e) });
  (new Script(guardHostCode(code), { filename: file }).runInContext(context) as () => void)();
  if (failed) throw failed;
  return commands;
}

// Each build starts the project's TypeScript, which takes seconds on a busy machine.
describe('buildPackage', { timeout: 30_000 }, () => {
  it('builds the starter into a package whose manifest names, types and defaults its command', async () => {
    const folder = await project();
    const built = await buildPackage(folder, { tsc });
    expect(built.files).toEqual(['host.js', 'host.js.map', 'manifest.json']);
    const manifest = JSON.parse(readFileSync(join(folder, 'dist', 'manifest.json'), 'utf8'));
    expect(manifest).toMatchObject({ id: 'shop', name: 'Shop', version: '0.1.0', developer: 'Shop', host: 'host.js' });
    expect(manifest.page).toBeUndefined();
    expect(manifest.commands).toEqual([
      {
        id: 'shop.under',
        title: 'Find numbers under a limit',
        places: ['app'],
        args: {
          type: 'object',
          properties: {
            values: { type: 'array', items: { type: 'number' }, description: 'The numbers to look through' },
            under: { type: 'number', minimum: 0, description: 'Keep the numbers below this' },
          },
          required: ['values', 'under'],
        },
        result: { type: 'object', properties: { matches: { type: 'array', items: { type: 'number' } }, count: { type: 'integer' } }, required: ['matches', 'count'] },
        defaults: { under: 2 },
      },
    ]);
    const code = readFileSync(join(folder, 'dist', 'host.js'), 'utf8');
    // cadflow refuses host code with an import() in it, so the bundle must have none.
    expect(hostCodeProblem(code)).toBeNull();
    const run = handed(code).get('shop.under')!;
    expect(await run({ values: [0.31, 0.5, 1.9, 2], under: 2 })).toEqual({ matches: [0.31, 0.5, 1.9], count: 3 });
  });

  it('splits commands between page code and host code, follows imports of its own files and folders, and drops comments', async () => {
    const folder = await project(
      `import { command, number } from 'cadflow';
import { twice } from './twice';
export const doubled = command({ id: 'doubled', title: 'Doubled', places: ['app'], input: { n: number() }, output: number(), run: ({ n }) => twice(n) });
export default command({ id: 'here', title: 'Here', places: ['partStudio'], run: () => twice(1) });
`,
      { 'src/twice/index.ts': "export { twice } from './twice.ts';\n", 'src/twice/twice.ts': '/** Unlike require("fs") or import("./slow"), it only doubles. */\nexport const twice = (n: number): number => n * 2;\n' },
    );
    const built = await buildPackage(folder, { tsc });
    expect(built.manifest.page).toBe('page.js');
    expect(built.manifest.host).toBe('host.js');
    const page = handed(readFileSync(join(folder, 'dist', 'page.js'), 'utf8'), 'page.js');
    const host = handed(readFileSync(join(folder, 'dist', 'host.js'), 'utf8'));
    expect([...page.keys()]).toEqual(['shop.here']);
    expect([...host.keys()]).toEqual(['shop.doubled']);
    expect(hostCodeProblem(readFileSync(join(folder, 'dist', 'host.js'), 'utf8'))).toBeNull();
    expect(await host.get('shop.doubled')!({ n: 4 })).toBe(8);
  });

  it("fails on a type error, such as run answering a type output does not allow, and keeps the last good build", async () => {
    const folder = await project();
    await buildPackage(folder, { tsc });
    const good = readFileSync(join(folder, 'dist', 'host.js'), 'utf8');
    writeFileSync(join(folder, 'src', 'index.ts'), readFileSync(join(folder, 'src', 'index.ts'), 'utf8').replace('count: matches.length', "count: 'many'"));
    const found = await problems(folder);
    expect(found).toEqual([expect.objectContaining({ file: 'src/index.ts', line: 14, message: expect.stringMatching(/^TS2322: [\s\S]*count[\s\S]*Type 'string' is not assignable to type 'number'/) })]);
    expect(readFileSync(join(folder, 'dist', 'host.js'), 'utf8')).toBe(good);
  });

  it('names the declaration a manifest problem is in', async () => {
    const folder = await project(`import { command } from 'cadflow';

export const a = command({ id: 'same', title: 'A', places: ['app'], run: () => 1 });
export const b = command({ id: 'same', title: 'B', places: ['app'], run: () => 2 });
export const c = command({ id: 'Bad id!', title: 'C', places: ['app'], run: () => 3 });
`);
    expect(await problems(folder)).toEqual([
      { file: 'src/index.ts', line: 4, column: expect.any(Number), message: 'commands.1.id: shop.same is declared twice' },
      { file: 'src/index.ts', line: 5, column: expect.any(Number), message: expect.stringMatching(/^commands\.2\.id: /) },
    ]);
  });

  it('says where top-level code failed as the build read it', async () => {
    const folder = await project(`import { command } from 'cadflow';

declare const cadflow: { settings: { get(id: string): unknown } };
const view = cadflow.settings.get('shop.view');
export default command({ id: 'view', title: 'View', places: ['app'], run: () => String(view) });
`);
    expect(await problems(folder)).toEqual([expect.objectContaining({ file: 'src/index.ts', line: 4, message: expect.stringMatching(/cadflow is not defined.*use them inside run/) })]);
    // cadflow fills in only a command's own defaults, so the "cadflow" module refuses one deeper down.
    writeFileSync(join(folder, 'src', 'index.ts'), `import { command, number, object } from 'cadflow';

const box = object({ width: number({ default: 1 }) });
export default command({ id: 'box', title: 'Box', places: ['app'], input: { box }, run: () => null });
`);
    expect(await problems(folder)).toEqual([expect.objectContaining({ file: 'src/index.ts', line: 3, message: 'A field inside object() cannot have a default: only a command\'s own input fields have defaults.' })]);
  });

  it('refuses an import from outside the project and a source that exports no command', async () => {
    const folder = await project(`import { command } from 'cadflow';
import { readFileSync } from 'node:fs';
export default command({ id: 'read', title: 'Read', places: ['app'], run: () => typeof readFileSync });
`);
    writeFileSync(join(folder, 'src', 'node.d.ts'), "declare module 'node:fs' { export function readFileSync(path: string): string; }\n");
    expect(await problems(folder)).toEqual([{ file: 'src/index.ts', message: expect.stringMatching(/Cannot bundle "node:fs"/) }]);
    writeFileSync(join(folder, 'src', 'index.ts'), 'export const nothing = 1;\n');
    expect(await problems(folder)).toEqual([{ file: 'src/index.ts', message: expect.stringMatching(/exports no command/) }]);
  });

  it("maps an error in the built code back to the line in the developer's source", async () => {
    const folder = await project(`import { command } from 'cadflow';

export default command({
  id: 'boom',
  title: 'Boom',
  places: ['app'],
  run: () => {
    throw new Error('boom');
  },
});
`);
    await buildPackage(folder, { tsc });
    const code = readFileSync(join(folder, 'dist', 'host.js'), 'utf8');
    const stack = await Promise.resolve()
      .then(() => handed(code).get('shop.boom')!({}))
      .then(
        () => '',
        (e: Error) => e.stack ?? '',
      );
    const places = new SourceMaps().places(join(folder, 'dist'), 'host.js', code, framesOf(stack, 'host.js', code, 'host'));
    // dist/ is the package folder, so the source beside it is named in full.
    expect(places[0]).toEqual({ file: join(folder, 'src', 'index.ts'), line: 8, column: expect.any(Number) });
  });
});
