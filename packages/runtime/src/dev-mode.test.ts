import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInContext } from 'node:vm';
import { build } from 'rolldown';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MainToPage, PagePackage } from '@cadflow/contracts/page';
import type { OnshapeScreen } from '@cadflow/toolkit/onshape-screen';
import type { OnshapePage } from '@cadflow/toolkit/onshape-toolkit';
import { Commands } from './commands.ts';
import { Keymap } from './keymap.ts';
import { startPage, type PageHost } from './page-runtime.ts';
import { Packages } from './packages.ts';
import { Settings } from './settings.ts';
import { fakeWorld } from './world-fake.ts';

// Dev mode end to end, without Electron: a developer's working folder built by a real bundler,
// loaded in place, and the real page runtime in vm worlds wired to the main process's side as a tab is.

const doc = 'https://cad.onshape.com/documents/0123456789abcdef01234567/w/0123456789abcdef01234567/e/0123456789abcdef01234567';
const manifest = {
  id: 'acme',
  name: 'Acme',
  version: '1.0.0',
  developer: 'Acme',
  page: 'dist/page.js',
  commands: [{ id: 'acme.count', title: 'Count', places: ['partStudio'] }],
};
const helper = [
  'export function count(parts: number): number {',
  '  if (parts > 1) {',
  '    throw new Error(`Cannot count ${parts} parts.`);',
  '  }',
  '  return parts;',
  '}',
  '',
].join('\n');
const working = [
  'import { count } from "./helper.ts";',
  '',
  'declare const cadflow: { commands: { handle(id: string, fn: (args: { parts: number }) => unknown): void } };',
  'cadflow.commands.handle("acme.count", (args) => count(args.parts));',
  '',
].join('\n');
const failing = ['import { count } from "./helper.ts";', '', 'count(5);', ''].join('\n');

async function rebuild(folder: string, page: string, out = 'dist'): Promise<void> {
  writeFileSync(join(folder, 'src', 'page.ts'), page);
  await build({
    cwd: folder,
    input: join(folder, 'src', 'page.ts'),
    output: { file: join(folder, out, 'page.js'), format: 'iife', sourcemap: true },
    logLevel: 'silent',
  });
}

const opened: Packages[] = [];
afterEach(() => {
  for (const packages of opened.splice(0)) packages.closeWatchers();
});

async function setUp() {
  const user = mkdtempSync(join(tmpdir(), 'cadflow-user-'));
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-acme-'));
  mkdirSync(join(folder, 'src'));
  mkdirSync(join(folder, 'node_modules', 'left-pad'), { recursive: true });
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest));
  writeFileSync(join(folder, 'src', 'helper.ts'), helper);
  await rebuild(folder, working);
  writeFileSync(join(user, 'packages.json'), JSON.stringify({ on: ['acme'], folders: [folder] }));
  const commands = new Commands();
  const settings = new Settings([], join(user, 'settings.json'));
  settings.load();
  const keymap = new Keymap(commands, join(user, 'keys.json'), 'win32');
  keymap.load();
  const logged: string[] = [];
  const packages = new Packages({
    userFolder: user,
    commands,
    settings,
    keymap,
    log: (_level, source, message) => logged.push(`${source}: ${message}`),
    onChange: () => {},
  });
  opened.push(packages);
  packages.load();

  // One tab: what the main process sends reaches the page runtime, and back, as JSON, as over IPC.
  const sent: MainToPage[] = [];
  let toPage: ((message: MainToPage) => void) | null = null;
  const worlds = new Map<number, Record<string, unknown>>();
  const toolkit: OnshapePage = {
    ready: () => true,
    selfTest: () => [],
    place: () => 'partStudio',
    call: () => ({ value: { name: 'Part Studio 1' } }),
    element: () => null,
    workspace: () => null,
    watch: () => null,
    lost: () => {},
    calls: {},
  };
  const host: PageHost = {
    origin: 'https://cad.onshape.com',
    send: (message) => packages.pages.receive(1, JSON.parse(JSON.stringify(message))),
    onMessage: (fn) => (toPage = fn),
    // The screen's part of the toolkit finds nothing on screen.
    toolkit: () => ({
      toolkit,
      screen: {
        rects: () => ({ view: null, document: null }),
        theme: () => 'light',
        watch: () => null,
        makeRoom: () => true,
        hovered: () => null,
      } as unknown as OnshapeScreen,
    }),
    world: async (id, _name, api, scripts) => {
      const context = fakeWorld(api);
      worlds.set(id, context);
      for (const { code, url } of scripts) runInContext(code, context, { filename: url });
    },
    run: async (id, { code, url }) => {
      runInContext(code, worlds.get(id)!, { filename: url });
    },
  };
  packages.pages.attach({
    id: 1,
    url: () => doc,
    going: () => null,
    send: (message) => {
      sent.push(message);
      queueMicrotask(() => toPage?.(JSON.parse(JSON.stringify(message)) as MainToPage));
    },
    awake: () => {},
  });
  packages.pages.setActive(() => 1);
  startPage(host);
  const started = (revision?: number) =>
    new Promise<void>((resolve) => {
      const wait = () =>
        packages.list()[0]?.state === 'on' && packages.pages.canRun('acme', ['partStudio']) && (revision === undefined || code()?.revision === revision)
          ? resolve()
          : setTimeout(wait, 5);
      wait();
    });
  const code = (): PagePackage | undefined =>
    sent
      .filter((m) => m.type === 'packages')
      .at(-1)
      ?.packages.find((p) => p.id === 'acme');
  await started();
  return { user, folder, packages, logged, sent, code, started };
}

describe('dev mode', () => {
  it('sends a rebuild to every tab within a second, and reads nothing for a change to the source or node_modules', async () => {
    const { folder, packages, logged, code, started } = await setUp();
    let reads = 0;
    packages.watch(() => reads++);
    const first = code()!.revision;
    writeFileSync(join(folder, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1;');
    writeFileSync(join(folder, 'node_modules', 'left-pad', 'index.js.map'), '{}');
    writeFileSync(join(folder, 'src', 'helper.ts'), `${helper}// changed\n`);
    // oxlint-disable-next-line cadflow/no-wait-in-tests -- this proves nothing is read, so there is nothing to wait for.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(reads).toBe(0);
    expect(code()!.revision).toBe(first);

    const saved = Date.now();
    await rebuild(folder, working.replace('count(args.parts)', 'count(args.parts) + 0'));
    await new Promise<void>((resolve) => {
      const wait = () => (code()!.revision !== first ? resolve() : setTimeout(wait, 5));
      wait();
    });
    expect(Date.now() - saved).toBeLessThan(1000);
    expect(code()!.code).toContain('+ 0');
    expect(logged).toContain(`acme: Read again from ${folder}: its code restarts in every tab where it runs.`);
    // It started again in place: the tab did not load again.
    await started(code()!.revision);
  });

  it('reads a folder added while watching once, not again when its watch begins', async () => {
    const { packages } = await setUp();
    let reads = 0;
    packages.watch(() => reads++);
    const other = mkdtempSync(join(tmpdir(), 'cadflow-globex-'));
    writeFileSync(join(other, 'manifest.json'), JSON.stringify({ ...manifest, id: 'globex', name: 'Globex', commands: [] }));
    packages.addFolder(other);
    expect(packages.list().map((p) => p.id)).toContain('globex');
    // oxlint-disable-next-line cadflow/no-wait-in-tests -- this proves nothing is read, so there is nothing to wait for.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(reads).toBe(0);
  });

  it("reads a rebuild that replaces the page code's whole folder", async () => {
    const { folder, packages, code } = await setUp();
    packages.watch(() => {});
    const first = code()!.revision;
    // Built aside, then swapped in by renames, as some build tools do: the watch hears only folder names.
    await rebuild(folder, working.replace('count(args.parts)', 'count(args.parts) + 1'), 'next');
    renameSync(join(folder, 'dist'), join(folder, 'old'));
    renameSync(join(folder, 'next'), join(folder, 'dist'));
    await vi.waitFor(() => expect(code()!.code).toContain('+ 1'), { timeout: 1000 });
    expect(code()!.revision).not.toBe(first);
    // Later builds into the swapped-in folder are seen too.
    await rebuild(folder, working.replace('count(args.parts)', 'count(args.parts) + 2'));
    await vi.waitFor(() => expect(code()!.code).toContain('+ 2'), { timeout: 1000 });
    await rebuild(folder, working.replace('count(args.parts)', 'count(args.parts) + 3'));
    await vi.waitFor(() => expect(code()!.code).toContain('+ 3'), { timeout: 1000 });
  });

  it('reads a rebuild within a second while something keeps writing to node_modules', async () => {
    const { folder, packages, code } = await setUp();
    packages.watch(() => {});
    let writes = 0;
    const write = () => writeFileSync(join(folder, 'node_modules', 'left-pad', 'log.txt'), String(writes++));
    // Already writing when the build starts. Nothing waits for the interval to run, since a busy computer runs it late.
    write();
    const busy = setInterval(write, 20);
    try {
      await rebuild(folder, working.replace('count(args.parts)', 'count(args.parts) + 4'));
      await vi.waitFor(() => expect(code()!.code).toContain('+ 4'), { timeout: 1000 });
    } finally {
      clearInterval(busy);
    }
  });

  it('reads a build that landed after the folder was read but before the watch began', async () => {
    const { folder, packages, code } = await setUp();
    await rebuild(folder, working.replace('count(args.parts)', 'count(args.parts) + 5'));
    packages.watch(() => {});
    await vi.waitFor(() => expect(code()!.code).toContain('+ 5'), { timeout: 1000 });
  });

  it('reads a manifest that names other page code, even when packages.json is saved meanwhile', async () => {
    const { folder, packages, code } = await setUp();
    packages.watch(() => {});
    await rebuild(folder, working.replace('count(args.parts)', 'count(args.parts) + 6'), 'out');
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ ...manifest, page: 'out/page.js' }));
    // A save to packages.json that reads no folder, before the watch's own check comes round.
    packages.allowOutside('acme', true);
    await vi.waitFor(() => expect(code()?.code).toContain('+ 6'), { timeout: 1500 });
  });

  it('keeps watching, and keeps running, when the manifest names page code no package could have', async () => {
    const { folder, packages, logged } = await setUp();
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ ...manifest, page: 'dist/p\u0000age.js' }));
    packages.load();
    expect(() => packages.watch(() => {})).not.toThrow();
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest));
    await vi.waitFor(() => expect(packages.list()[0]?.state).not.toBe('invalid'), { timeout: 1000 });
    expect(logged.filter((line) => line.includes('is not watched'))).toEqual([]);
  });

  it("names the developer's own file and line, and the arguments, when a command fails", async () => {
    const { packages, logged } = await setUp();
    await packages.pages.run('acme', 'acme.count', { parts: 1 }).then((value) => expect(value).toBe(1));
    await expect(packages.pages.run('acme', 'acme.count', { parts: 3 })).rejects.toThrow('Acme: Cannot count 3 parts.');
    await vi.waitFor(async () => expect((await packages.log('acme', { limit: 10, wait: false })).entries).toHaveLength(3), { timeout: 1000 });
    const { entries } = await packages.log('acme', { limit: 10, wait: false });
    expect(entries.map((e) => e.kind)).toEqual(['started', 'command', 'command']);
    expect(entries[2]).toMatchObject({
      package: 'acme',
      kind: 'command',
      name: 'acme.count',
      error: { code: 'failed', message: 'Cannot count 3 parts.', at: 'src/helper.ts:3:11' },
      values: { parts: 3 },
    });
    expect(entries[2]!.error!.stack).toEqual(['src/helper.ts:3:11', 'src/page.ts:4:49']);
    // cadflow's log, which a program that may only read reads, leaves a command's arguments out.
    expect(logged).toContain('acme: Cannot count 3 parts at src/helper.ts:3:11, in acme.count.');
    expect(logged.join('\n')).not.toContain('"parts":3');
    // Wherever it was run from, the person sees one quiet notice naming the package.
    expect(packages.notice).toEqual({ text: 'Acme: Cannot count 3 parts.', tone: 'warning' });
  });

  it("names the developer's own file and line for code that fails as it starts, in the package's problem", async () => {
    const { folder, packages, logged } = await setUp();
    await rebuild(folder, failing);
    packages.reload('acme');
    await new Promise<void>((resolve) => {
      const wait = () => (packages.list()[0]?.state === 'failed' ? resolve() : setTimeout(wait, 5));
      wait();
    });
    expect(packages.list()[0]?.problem).toBe(`${folder}/src/helper.ts, line 3: Cannot count 5 parts.`);
    expect(logged).toContain('acme: Cannot count 5 parts at src/helper.ts:3:11, as it started.');
  });

  it('waits for the next entry of a package log, and refuses a package that is not there', async () => {
    const { packages } = await setUp();
    const { next } = await packages.log('acme', { limit: 10, wait: false });
    const waiting = packages.log('acme', { after: next, limit: 10, wait: true });
    void packages.pages.run('acme', 'acme.count', { parts: 1 });
    expect((await waiting).entries).toMatchObject([{ kind: 'command', name: 'acme.count' }]);
    expect(() => packages.log('acme.nothing', { limit: 10, wait: false })).toThrow(expect.objectContaining({ code: 'package-not-found' }));
  });

  it('starts the log afresh for a package removed and installed again, so following it shows only the new install', async () => {
    const { folder, packages } = await setUp();
    await packages.pages.run('acme', 'acme.count', { parts: 1 });
    await vi.waitFor(async () => expect((await packages.log('acme', { limit: 10, wait: false })).entries.map((e) => e.kind)).toContain('command'), {
      timeout: 1000,
    });
    packages.forget('acme', folder);
    packages.addFolder(folder);
    packages.turnOn('acme');
    // As `cadflow dev --follow` reads a fresh install: from the start of the package's log.
    const { entries } = await packages.log('acme', { after: -1, limit: 10, wait: false });
    expect(entries.map((e) => e.kind)).not.toContain('command');
  });

  it("runs code in the package's world for an outside program, answers what it threw with its code, and refuses code that does not parse", async () => {
    const { packages } = await setUp();
    await expect(packages.evaluate('acme', 'return [typeof cadflow.commands.handle, 6 * 7];', 1)).resolves.toEqual({ result: ['function', 42] });
    await expect(packages.evaluate('acme', 'cadflow.log("ran");', 1)).resolves.toEqual({});
    await expect(packages.evaluate('acme', 'const a = 1;\nreturn a +;', 1)).rejects.toMatchObject({
      code: 'invalid-args',
      message: expect.stringContaining('line 2 of the code'),
    });
    // What the code throws is its answer, as a function's own error is: with its code, or failed.
    await expect(packages.evaluate('acme', 'const a = 1;\nthrow Object.assign(new Error("Not here."), { code: "wrong-place" });', 1)).resolves.toEqual({
      error: { code: 'wrong-place', message: 'Not here. (line 2 of the code)' },
    });
    await expect(packages.evaluate('acme', 'throw new Error("No.");', 1)).resolves.toEqual({
      error: { code: 'failed', message: expect.stringContaining('No.') },
    });
    await expect(packages.evaluate('acme', 'return { at: 1n };', 1)).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringContaining('cannot be turned into JSON'),
    });
    packages.turnOff('acme');
    await expect(packages.evaluate('acme', 'return 1;', 1)).rejects.toMatchObject({ code: 'package-off' });
  });
});
