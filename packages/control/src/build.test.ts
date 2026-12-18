import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createContext, Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { framesOf, guardHostCode, hostCodeProblem } from '@cadflow/runtime/package-code';
import { lengthsCode } from '@cadflow/runtime/lengths';
import { SourceMaps } from '@cadflow/runtime/source-map';
import { BuildError, buildPackage, createProject, tscOf } from './build.ts';

// The repo's own TypeScript stands in for the one a project installs.
const tsc = tscOf(import.meta.dirname);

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

// Runs built code as cadflow runs host code, with a cadflow that keeps the commands handed to it,
// and any more of cadflow the code is to reach.
function handed(code: string, file = 'host.js', more: object = {}, globals: object = {}) {
  const commands = new Map<string, (args: unknown) => unknown>();
  let failed: unknown;
  const context = createContext({
    ...globals,
    cadflow: { ...more, commands: { handle: (id: string, run: (args: unknown) => unknown) => commands.set(id, run) } },
    __cadflowFailed: (e: unknown) => (failed = e),
  });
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
        result: {
          type: 'object',
          properties: { matches: { type: 'array', items: { type: 'number' } }, count: { type: 'integer' } },
          required: ['matches', 'count'],
        },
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
      {
        'src/twice/index.ts': "export { twice } from './twice.ts';\n",
        'src/twice/twice.ts': '/** Unlike require("fs") or import("./slow"), it only doubles. */\nexport const twice = (n: number): number => n * 2;\n',
      },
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

  it('fails on a type error, such as run answering a type output does not allow, and keeps the last good build', async () => {
    const folder = await project();
    await buildPackage(folder, { tsc });
    const good = readFileSync(join(folder, 'dist', 'host.js'), 'utf8');
    writeFileSync(join(folder, 'src', 'index.ts'), readFileSync(join(folder, 'src', 'index.ts'), 'utf8').replace('count: matches.length', "count: 'many'"));
    const found = await problems(folder);
    expect(found).toEqual([
      expect.objectContaining({
        file: 'src/index.ts',
        line: 14,
        message: expect.stringMatching(/^TS2322: [\s\S]*count[\s\S]*Type 'string' is not assignable to type 'number'/),
      }),
    ]);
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
    expect(await problems(folder)).toEqual([
      expect.objectContaining({ file: 'src/index.ts', line: 4, message: expect.stringMatching(/cadflow is not defined.*use them inside run/) }),
    ]);
    // cadflow fills in only a command's own defaults, so the "cadflow" module refuses one deeper down.
    writeFileSync(
      join(folder, 'src', 'index.ts'),
      `import { command, number, object } from 'cadflow';

const box = object({ width: number({ default: 1 }) });
export default command({ id: 'box', title: 'Box', places: ['app'], input: { box }, run: () => null });
`,
    );
    expect(await problems(folder)).toEqual([
      expect.objectContaining({
        file: 'src/index.ts',
        line: 3,
        message: "A field inside object() cannot have a default: only a command's own input fields have defaults.",
      }),
    ]);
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

  describe('a command that reads the model', () => {
    // The first example of the PRD, as a developer writes it.
    const shortEdges = `import { command, edgeList, pick, positiveLength } from 'cadflow';

const measured = edgeList('length');

export default command({
  id: 'short-edges',
  title: 'Find short edges',
  input: { edges: pick(measured), under: positiveLength('2 mm') },
  output: measured,
  run({ edges, under }) {
    return edges.filter((edge) => edge.length.lt(under));
  },
});
`;
    const observation = { documentId: 'd', workspaceId: 'w', elementId: 'e', place: 'partStudio', configuration: '', microversion: 'm1' };
    const mm = (value: number) => ({ value, unit: 'mm' });
    const read = (lengths: number[], more: object = {}) => ({
      observation,
      edges: lengths.map((value, n) => ({ edge: { id: `E${n}` }, length: mm(value) })),
      complete: true,
      skipped: [],
      ...more,
    });
    // What the page offers the built code: real lengths, and reads that answer what a test says.
    function page(answers: { selected?: object; named?: object; items?: object[]; shown?: object } = {}) {
      const asked: unknown[] = [];
      const cadflow = {
        lengths: new Script(lengthsCode).runInNewContext({}),
        selection: {
          edgeLengths: async () => (asked.push('measured the selection'), answers.selected ?? read([0.31, 0.5, 1.9, 2])),
          items: async () => answers.items ?? [],
        },
        model: {
          edgeLengths: async (edges: unknown, options: unknown) => (asked.push({ edges, options }), answers.named ?? read([0.31, 2])),
          observation: async () => answers.shown ?? observation,
        },
      };
      return { cadflow, asked };
    }
    const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

    it('writes a manifest that picks the edges, takes the limit as text and answers the measured edges', async () => {
      const built = await buildPackage(await project(shortEdges), { tsc });
      expect(built.files).toEqual(['manifest.json', 'page.js', 'page.js.map']);
      const [command] = built.manifest.commands;
      expect(command).toMatchObject({
        id: 'shop.short-edges',
        places: ['partStudio', 'assembly'],
        picks: { edges: 'edges' },
        defaults: { under: '2 mm' },
        args: { properties: { under: { type: 'string', format: 'positive-length' }, edges: { type: 'array' }, observation: { type: 'object' } } },
        result: {
          type: 'array',
          items: { properties: { length: { properties: { unit: { enum: ['mm', 'cm', 'm', 'in', 'ft', 'yd'] } } } }, required: ['id', 'length'] },
        },
      });
      // Only the limit is required, and its default fills it: the edges and the observation may be left out.
      expect(command!.args!.required).toEqual(['under']);
    });

    it("measures the person's selection, or the edges an outside program named against its observation, and compares strictly", async () => {
      const folder = await project(shortEdges);
      await buildPackage(folder, { tsc });
      const code = readFileSync(join(folder, 'dist', 'page.js'), 'utf8');
      const { cadflow, asked } = page();
      const run = handed(code, 'page.js', cadflow).get('shop.short-edges')!;
      // cadflow filled in the default before the code runs.
      expect(plain(await run({ under: '2 mm' }))).toEqual([0, 1, 2].map((n) => ({ id: `E${n}`, length: mm([0.31, 0.5, 1.9][n]!) })));
      expect(plain(await run({ under: '0.5 mm' }))).toEqual([{ id: 'E0', length: mm(0.31) }]);
      // Inches and millimeters compare as lengths: 2 mm is 0.0787401574803 in.
      expect(plain(await run({ under: '0.0787401574803 in' }))).toHaveLength(3);
      expect(plain(await run({ under: '2 mm', edges: [{ id: 'A' }, { id: 'B' }], observation }))).toEqual([{ id: 'E0', length: mm(0.31) }]);
      expect(asked).toEqual([
        'measured the selection',
        'measured the selection',
        'measured the selection',
        { edges: [{ id: 'A' }, { id: 'B' }], options: { observation } },
      ]);
    });

    it('takes edges without their lengths as they are selected or named, measuring none, so no read limit applies', async () => {
      const folder = await project(`import { command, edgeList, pick } from 'cadflow';

export default command({ id: 'count', title: 'Count edges', input: { edges: pick(edgeList()) }, run: ({ edges }) => edges });
`);
      await buildPackage(folder, { tsc });
      const code = readFileSync(join(folder, 'dist', 'page.js'), 'utf8');
      const many = Array.from({ length: 150 }, (_, n) => ({ kind: 'edge', id: `E${n}`, curve: 'line' }));
      const { cadflow, asked } = page({ items: [...many, { kind: 'face', id: 'F1', surface: 'plane' }] });
      expect(plain(await handed(code, 'page.js', cadflow).get('shop.count')!({}))).toHaveLength(150);
      expect(plain(await handed(code, 'page.js', cadflow).get('shop.count')!({ edges: [{ id: 'A' }], observation }))).toEqual([{ id: 'A' }]);
      expect(asked).toEqual([]);
      const refusal = (shown: object) =>
        Promise.resolve(handed(code, 'page.js', page({ shown }).cadflow).get('shop.count')!({ edges: [{ id: 'A' }], observation })).then(
          () => null,
          (e: { code?: string }) => e.code,
        );
      expect(await refusal({ ...observation, elementId: 'e9' })).toBe('wrong-target');
      expect(await refusal({ ...observation, configuration: 'size=2' })).toBe('stale');
      expect(await refusal({ ...observation, microversion: 'm2' })).toBe('stale');
      // A tab that shows a version is no longer the one named.
      const version = {
        ...page().cadflow,
        model: { observation: () => Promise.reject(Object.assign(new Error('Not a workspace.'), { code: 'wrong-place' })) },
      };
      expect(
        await Promise.resolve(handed(code, 'page.js', version).get('shop.count')!({ edges: [{ id: 'A' }], observation })).then(
          () => null,
          (e: { code?: string }) => e.code,
        ),
      ).toBe('wrong-target');
      // While the selection is read, another tab or workspace showing is the wrong target, and an edit is stale.
      const during = async (after: object) => {
        const seen = [observation, after];
        const cadflow = { ...page({ items: many }).cadflow, model: { observation: async () => seen.shift() } };
        return Promise.resolve(handed(code, 'page.js', cadflow).get('shop.count')!({})).then(
          () => null,
          (e: { code?: string }) => e.code,
        );
      };
      expect(await during({ ...observation, elementId: 'e9' })).toBe('wrong-target');
      expect(await during({ ...observation, workspaceId: 'w2' })).toBe('wrong-target');
      expect(await during({ ...observation, microversion: 'm2' })).toBe('stale');
      expect(await during(observation)).toBeNull();
    });

    it('leaves a field named observation to a command that does not pick', async () => {
      const folder = await project(`import { command, text } from 'cadflow';

export default command({ id: 'note', title: 'Note', input: { observation: text() }, run: ({ observation }) => observation });
`);
      await buildPackage(folder, { tsc });
      const run = handed(readFileSync(join(folder, 'dist', 'page.js'), 'utf8'), 'page.js', page().cadflow).get('shop.note')!;
      expect(await run({ observation: 'square' })).toBe('square');
    });

    it('refuses to answer from edges it could not measure, an empty selection, or a read that went stale', async () => {
      const folder = await project(shortEdges);
      await buildPackage(folder, { tsc });
      const code = readFileSync(join(folder, 'dist', 'page.js'), 'utf8');
      const refusal = (run: (args: unknown) => unknown, args: object) =>
        Promise.resolve()
          .then(() => run(args))
          .then(
            () => null,
            (e: { code?: string; message: string }) => ({ code: e.code, message: e.message }),
          );
      const unmeasured = read([0.31], {
        complete: false,
        edges: [
          { edge: { id: 'E0' }, length: mm(0.31) },
          { edge: { id: 'F1' }, error: { code: 'not-an-edge', message: 'F1 is a face.' } },
          { edge: { id: 'E9' }, error: { code: 'limit', message: 'Past the 100 edges one read measures.' } },
        ],
      });
      let run = handed(code, 'page.js', page({ selected: unmeasured }).cadflow).get('shop.short-edges')!;
      expect(await refusal(run, { under: '2 mm' })).toEqual({
        code: 'incomplete',
        message: 'cadflow could not measure 2 of 3 edges: F1: F1 is a face. E9: Past the 100 edges one read measures.',
      });
      // Past a few edges, the message counts the rest rather than naming each.
      const past = Array.from({ length: 8 }, (_, n) => ({ edge: { id: `L${n}` }, error: { code: 'limit', message: 'Past the limit.' } }));
      run = handed(code, 'page.js', page({ selected: read([], { complete: false, edges: past }) }).cadflow).get('shop.short-edges')!;
      expect((await refusal(run, { under: '2 mm' }))?.message).toBe(
        `cadflow could not measure 8 of 8 edges: ${[0, 1, 2, 3, 4].map((n) => `L${n}: Past the limit.`).join(' ')} And 3 more.`,
      );
      run = handed(code, 'page.js', page({ selected: read([], { skipped: [{ id: 'F1', kind: 'face' }] }) }).cadflow).get('shop.short-edges')!;
      expect(await refusal(run, { under: '2 mm' })).toEqual({
        code: 'missing-args',
        message: 'Find short edges needs edges: none of what is selected is an edge. Select edges, then run it again.',
      });
      // An outside program's empty list is an answer, not a missing one.
      run = handed(code, 'page.js', page({ named: read([]) }).cadflow).get('shop.short-edges')!;
      expect(plain(await run({ under: '2 mm', edges: [], observation }))).toEqual([]);
      const stale = Object.assign(new Error('The model changed since the observation.'), { code: 'stale' });
      const cadflow = { ...page().cadflow, model: { edgeLengths: () => Promise.reject(stale) } };
      run = handed(code, 'page.js', cadflow).get('shop.short-edges')!;
      expect(await refusal(run, { under: '2 mm', edges: [{ id: 'A' }], observation })).toEqual({
        code: 'stale',
        message: 'The model changed since the observation.',
      });
    });

    it('draws a panel that keeps a shared rule live while it shows, and proposes only the edits it declares', async () => {
      const folder = await project(`import { command, edgeList, object, panel, pick, positiveLength, text } from 'cadflow';

const edges = edgeList();
export const panelled = panel({
  id: 'short',
  title: 'Short edges',
  place: 'side',
  read: () => 'read',
  draw: (state) => state.status,
});
export default command({
  id: 'round',
  title: 'Round the edges',
  proposes: ['fillet'],
  input: { edges: pick(edges), radius: positiveLength('1 mm') },
  output: object({ proposal: text() }),
  async run({ edges, radius }, { propose }) {
    const proposal = await propose.fillet({ edges, radius });
    return { proposal: proposal.id };
  },
});
`);
      const built = await buildPackage(folder, { tsc });
      // A fillet is proposed in a Part Studio, so the command that proposes one picks only there.
      expect(built.manifest).toMatchObject({
        proposes: ['fillet'],
        panels: [{ id: 'shop.short', title: 'Short edges', place: 'side' }],
        commands: [{ places: ['partStudio'] }],
      });
      const proposed: unknown[] = [];
      const lives: { started: number; stopped: number }[] = [];
      const panels = new Map<string, { draw: () => unknown; onClose: () => void }>();
      const { cadflow } = page({ named: read([1, 2]) });
      const code = readFileSync(join(folder, 'dist', 'page.js'), 'utf8');
      const run = handed(code, 'page.js', {
        ...cadflow,
        propose: { fillet: async (asked: unknown) => (proposed.push(asked), { id: 'p1' }) },
        live: (_read: unknown, _told: unknown) => {
          const live = { started: 0, stopped: 0, state: { status: 'stopped' } };
          lives.push(live);
          return {
            start: () => live.started++,
            stop: () => live.stopped++,
            refresh: () => {},
            get state() {
              return live.state;
            },
          };
        },
        screen: {
          panel: (id: string, draw: () => unknown, options: { onClose: () => void }) => (
            panels.set(id, { draw, onClose: options.onClose }),
            { render: () => {} }
          ),
        },
      }).get('shop.round')!;
      expect(plain(await run({ radius: '1 mm', edges: [{ id: 'A' }, { id: 'B' }], observation }))).toEqual({ proposal: 'p1' });
      // The edges as named, unmeasured, and the observation they were named in, so the proposal is pinned to it.
      expect(plain(proposed)).toEqual([{ edges: ['A', 'B'], radius: { value: 1, unit: 'mm' }, observation }]);
      const shown = panels.get('shop.short')!;
      expect(shown.draw()).toBe('stopped');
      expect(lives).toEqual([{ started: 1, stopped: 0, state: { status: 'stopped' } }]);
      shown.draw();
      shown.onClose();
      expect(lives).toEqual([{ started: 2, stopped: 1, state: { status: 'stopped' } }]);
    });

    it('builds a package that is only panels, and a panel that cannot show leaves the commands working', async () => {
      const panelOnly = await project(`import { panel } from 'cadflow';

export const readout = panel({ id: 'readout', title: 'Readout', place: 'side', read: () => 1, draw: () => 'one' });
`);
      expect((await buildPackage(panelOnly, { tsc })).manifest).toMatchObject({ commands: [], panels: [{ id: 'shop.readout' }] });
      const folder = await project(`import { command, panel } from 'cadflow';

export const readout = panel({ id: 'readout', title: 'Readout', place: 'side', read: () => 1, draw: () => 'one' });
export const after = command({ id: 'after', title: 'After', places: ['partStudio'], run: () => 'ran' });
`);
      await buildPackage(folder, { tsc });
      const warned: unknown[] = [];
      const off = () => {
        throw new Error('The screen is off.');
      };
      const run = handed(
        readFileSync(join(folder, 'dist', 'page.js'), 'utf8'),
        'page.js',
        { live: () => ({}), screen: { panel: off } },
        { console: { warn: (...parts: unknown[]) => warned.push(parts.join(' ')) } },
      ).get('shop.after')!;
      expect(await run({})).toBe('ran');
      expect(warned).toEqual(['Readout cannot show: Error: The screen is off.']);
    });

    it('builds the shop example as it is in the repo, and its command and panel share one rule', async () => {
      const folder = join(mkdtempSync(join(tmpdir(), 'cadflow-build-test-')), 'shop');
      cpSync(join(import.meta.dirname, '../../testing/examples/shop'), folder, {
        recursive: true,
        filter: (from) => !/[\\/](dist|\.cadflow|node_modules)$/.test(from),
      });
      const built = await buildPackage(folder, { tsc });
      expect(built.manifest.commands.map((c) => [c.id, c.places, c.picks]).toSorted()).toEqual([
        ['shop.round-edges', ['partStudio'], { edges: 'edges' }],
        ['shop.short-edges', ['partStudio', 'assembly'], { edges: 'edges' }],
      ]);
      expect(built.manifest).toMatchObject({ name: 'Shop', proposes: ['fillet'], panels: [{ id: 'shop.short-edges', title: 'Short edges', place: 'side' }] });
      const reads: (() => Promise<unknown>)[] = [];
      const { cadflow } = page();
      const code = readFileSync(join(folder, 'dist', 'page.js'), 'utf8');
      const run = handed(code, 'page.js', {
        ...cadflow,
        live: (reader: () => Promise<unknown>) => (reads.push(reader), {}),
        screen: { panel: () => ({}) },
      }).get('shop.short-edges')!;
      const report = plain(await run({ under: '2 mm' }));
      expect(plain(await reads[0]!())).toMatchObject({ short: report, under: { value: 2, unit: 'mm' }, observation });
    });

    it('refuses a pick in the app place and an input named observation beside a pick, at the declaration', async () => {
      const folder = await project(`import { command, edgeList, pick } from 'cadflow';

export const here = command({ id: 'here', title: 'Here', places: ['app'], input: { edges: pick(edgeList()) }, run: () => null });
`);
      expect(await problems(folder)).toEqual([
        expect.objectContaining({
          file: 'src/index.ts',
          line: 3,
          message: 'commands.0.picks: The selection is in a tab, so a command in the app place picks nothing',
        }),
      ]);
      writeFileSync(
        join(folder, 'src', 'index.ts'),
        `import { command, edgeList, pick, text } from 'cadflow';

export const here = command({ id: 'here', title: 'Here', input: { edges: pick(edgeList()), observation: text() }, run: () => null });
`,
      );
      expect(await problems(folder)).toEqual([
        expect.objectContaining({
          file: 'src/index.ts',
          line: 3,
          message: 'observation is the field cadflow gives a command that picks: name your field otherwise.',
        }),
      ]);
    });

    it('refuses, at the declaration, a length or edges where run would get them unread', async () => {
      const folder = await project('');
      const refusals: [string, string][] = [
        [
          'input: { under: list(positiveLength()) }',
          "The item of list() cannot be a positiveLength or a pick: only a command's own input fields are measured and read as lengths.",
        ],
        [
          'input: { box: object({ edges: pick(edgeList()) }) }',
          "A field inside object() cannot be a positiveLength or a pick: only a command's own input fields are measured and read as lengths.",
        ],
        [
          'output: positiveLength()',
          "A command's output cannot be a positiveLength or a pick: only a command's own input fields are measured and read as lengths.",
        ],
        // An edge list taken without pick would take lengths its caller made up.
        [
          "input: { edges: edgeList('length') }",
          'edges holds an edgeList: take edges with pick(), so cadflow measures them rather than trusting lengths it is given.',
        ],
        [
          "input: { sets: list(edgeList('length')) }",
          'sets holds an edgeList: take edges with pick(), so cadflow measures them rather than trusting lengths it is given.',
        ],
        [
          'input: { box: object({ inner: object({ edges: edgeList() }) }) }',
          'box holds an edgeList: take edges with pick(), so cadflow measures them rather than trusting lengths it is given.',
        ],
        ['input: { a: pick(edgeList()), b: pick(edgeList()) }', 'A command picks one list of edges.'],
        ["places: ['app'], proposes: ['fillet']", 'A command in the app place cannot propose: a proposal is made in the tab whose model it reads.'],
        ["places: ['assembly'], proposes: ['fillet']", 'A command that proposes a fillet works in a Part Studio: a fillet is proposed in one.'],
      ];
      for (const [declared, message] of refusals) {
        writeFileSync(
          join(folder, 'src', 'index.ts'),
          `import { command, edgeList, list, object, pick, positiveLength } from 'cadflow';

export const here = command({ id: 'here', title: 'Here', ${declared}, run: () => null as never });
`,
        );
        expect({ declared, problems: await problems(folder) }).toEqual({
          declared,
          problems: [expect.objectContaining({ file: 'src/index.ts', line: 3, message })],
        });
      }
      // Any Onshape document includes Part Studios, so a fillet may be proposed there.
      writeFileSync(
        join(folder, 'src', 'index.ts'),
        `import { command } from 'cadflow';

export const here = command({ id: 'here', title: 'Here', places: ['onshape'], proposes: ['fillet'], run: () => null });
`,
      );
      expect((await buildPackage(folder, { tsc })).manifest.commands).toMatchObject([{ places: ['onshape'] }]);
      // An answer may hold an edge list anywhere.
      writeFileSync(
        join(folder, 'src', 'index.ts'),
        `import { command, edgeList, integer, object, pick } from 'cadflow';

const measured = edgeList('length');
export const here = command({ id: 'here', title: 'Here', input: { edges: pick(measured) }, output: object({ short: measured, count: integer() }), run: ({ edges }) => ({ short: edges, count: edges.length }) });
`,
      );
      await buildPackage(folder, { tsc });
      const run = handed(readFileSync(join(folder, 'dist', 'page.js'), 'utf8'), 'page.js', page().cadflow).get('shop.here')!;
      expect(plain(await run({}))).toMatchObject({ short: [{ id: 'E0', length: { value: 0.31, unit: 'mm' } }, {}, {}, {}], count: 4 });
    });
  });
});
