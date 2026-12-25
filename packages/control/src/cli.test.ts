import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventsRead } from '@cadflow/contracts/events';
import {
  docsRead,
  logsRead,
  tabsClose,
  tabsList,
  tabsMove,
  tabsNavigate,
  tabsOpen,
  tabsReopen,
  tabsScreenshot,
  tabsSwitch,
} from '@cadflow/contracts/operations';
import { type PackageInfo } from '@cadflow/contracts/package';
import { packagesLog } from '@cadflow/contracts/package-dev';
import { packagesDev, packagesInstall } from '@cadflow/contracts/package-install';
import { OperationError, Operations } from '@cadflow/runtime/operations';
import { OutsideEvents } from '@cadflow/runtime/outside-events';
import { readZip } from '@cadflow/runtime/zip';
import { main } from './cli.ts';
import { Programs } from './programs.ts';
import { startControlServer, type ControlServer } from './server.ts';

const servers: ControlServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

const page = { id: 1, url: 'https://example.com/', title: 'Example Domain', active: true, loading: false, canGoBack: false, canGoForward: false };

async function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join(''), err: err.join('') };
}

async function running() {
  const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
  const operations = new Operations();
  operations.handle(tabsList, () => ({ tabs: [page] }));
  operations.handle(tabsOpen, ({ url, background }) => ({ tab: { ...page, id: 2, url, active: !background } }));
  operations.handle(tabsSwitch, () => {
    throw new OperationError('tab-not-found', 'No open tab has that id.');
  });
  operations.handle(tabsNavigate, ({ id, to }) => ({ tab: { ...page, id: id ?? 1, url: `https://${to}/` } }));
  operations.handle(tabsMove, ({ id, index }) => ({
    tabs: [
      { ...page, id: id + 1 },
      { ...page, id: index + 10 },
    ],
  }));
  operations.handle(tabsReopen, () => ({ tab: { ...page, id: 3 } }));
  operations.handle(tabsClose, () => ({}));
  operations.handle(tabsScreenshot, () => ({ png: Buffer.from('png').toString('base64'), width: 1, height: 1 }));
  operations.handle(logsRead, () => ({
    lines: [{ seq: 0, time: '2026-12-06T10:00:00.000Z', level: 'info' as const, source: 'cadflow', message: 'started' }],
    next: 0,
  }));
  operations.handle(docsRead, ({ file }) => {
    if (file === 'nothing.md') throw new OperationError('no-file', 'The docs have no nothing.md. llms.txt links to every file they have.');
    return { version: '0.1.0', file, text: `the text of ${file}\n` };
  });
  operations.handle(packagesInstall, ({ from }) => ({
    package: {
      id: 'acme.notes',
      name: 'Acme notes',
      version: '2.0.0',
      developer: 'Acme',
      description: '',
      folder: from,
      on: false,
      state: 'off' as const,
      commands: [{ id: 'acme.notes.add', title: 'Add a note', places: ['onshape' as const], keys: ['Alt+N'] }],
      settings: [{ id: 'acme.notes.side', title: 'Side', secret: false }],
      functions: [],
      events: [],
      needs: [],
      outside: false,
      reaches: ['Your Onshape document tabs.'],
      source: { type: 'github' as const, repo: from, tag: 'v2.0.0' },
    },
  }));
  servers.push(await startControlServer({ operations, userFolder, log: () => {} }));
  return userFolder;
}

describe('the cadflow command line', () => {
  it('prints any answer as JSON', async () => {
    const folder = await running();
    const { code, out } = await cli('tabs', 'list', '--user-folder', folder, '--json');
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual({ tabs: [page] });
  });

  it('prints answers for a person without --json', async () => {
    const folder = await running();
    expect((await cli('tabs', 'open', 'https://example.org', '--user-folder', folder)).out).toContain('* 2\t');
    expect((await cli('tabs', 'open', 'https://example.org', '--background', '--user-folder', folder)).out).toBe('  2\tExample Domain\thttps://example.org\n');
    expect((await cli('logs', '--user-folder', folder)).out).toBe('2026-12-06T10:00:00.000Z info cadflow: started\n');
  });

  it('prints the events asked for, and follows them until cadflow closes', async () => {
    const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
    const operations = new Operations();
    const events = new OutsideEvents({ onWatch: () => {}, now: () => new Date('2026-12-12T10:00:00Z') });
    let reads = 0;
    operations.handle(eventsRead, (args) => (reads++, events.read(args)));
    const server = await startControlServer({ operations, userFolder, log: () => {} });
    servers.push(server);
    events.add('tab.opened', { url: 'https://cad.onshape.com/' }, 2);
    events.add('command.finished', { command: 'palette.open', source: 'key' });

    const named = await cli('events', '--name', 'tab.opened,tab.closed', '--user-folder', userFolder);
    expect(named.out).toBe('2026-12-12T10:00:00.000Z tab.opened tab 2 {"url":"https://cad.onshape.com/"}\n');
    // A package's event is named by its dotted id, so a name with no dot is no event.
    const wrong = await cli('events', '--name', 'exploded', '--user-folder', userFolder);
    expect(wrong.code).toBe(2);
    expect(wrong.err).toContain('exploded');

    const before = reads;
    const following = cli('events', '--follow', '--json', '--user-folder', userFolder);
    // Its first read answers what happened so far; its second waits for what happens next.
    await vi.waitFor(() => expect(reads).toBe(before + 2));
    events.add('tab.closed', {}, 2);
    await vi.waitFor(() => expect(reads).toBe(before + 3));
    await server.close();
    events.close();
    const followed = await following;
    expect(followed.code).toBe(0);
    expect(
      followed.out
        .trim()
        .split('\n')
        .map((line) => (JSON.parse(line) as { name: string }).name),
    ).toEqual(['tab.opened', 'command.finished', 'tab.closed']);
  });

  it('exits with a failing code and the error when an operation fails', async () => {
    const folder = await running();
    const { code, err } = await cli('tabs', 'switch', '999', '--user-folder', folder, '--json');
    expect(code).toBe(1);
    expect(JSON.parse(err)).toEqual({ error: { code: 'tab-not-found', message: 'No open tab has that id.' } });
  });

  it('goes to an address, moves a tab and reopens one, as their operations do', async () => {
    const folder = await running();
    expect((await cli('tabs', 'navigate', 'example.org', '--user-folder', folder)).out).toBe('* 1\tExample Domain\thttps://example.org/\n');
    expect(JSON.parse((await cli('tabs', 'navigate', 'example.net', '--tab', '2', '--user-folder', folder, '--json')).out).tab.id).toBe(2);
    expect((await cli('tabs', 'move', '1', '0', '--user-folder', folder, '--json')).out).toBe(
      `${JSON.stringify({
        tabs: [
          { ...page, id: 2 },
          { ...page, id: 10 },
        ],
      })}\n`,
    );
    expect(await cli('tabs', 'close', '1', '--user-folder', folder)).toEqual({ code: 0, out: 'Closed.\n', err: '' });
    expect((await cli('tabs', 'reopen', '--user-folder', folder)).out).toBe('* 3\tExample Domain\thttps://example.com/\n');
    expect((await cli('tabs', 'navigate', 'onshape', 'gears', '--user-folder', folder)).out).toContain('https://onshape gears/');
    expect((await cli('tabs', 'move', '1', '', '--user-folder', folder)).code).toBe(2);
    const { code, err } = await cli('tabs', 'move', '1', '--user-folder', folder);
    expect(code).toBe(2);
    expect(err).toContain('is not a place in the tab list');
  });

  it('runs any operation by name', async () => {
    const folder = await running();
    const { out } = await cli('call', 'tabs.open', '{"url":"https://example.net"}', '--user-folder', folder, '--json');
    expect(JSON.parse(out).tab.url).toBe('https://example.net');
  });

  it("prints the running cadflow's docs as they are, and names a file it has not", async () => {
    const folder = await running();
    expect((await cli('docs', '--user-folder', folder)).out).toBe('the text of llms.txt\n');
    expect((await cli('docs', 'guides/toolkit.md', '--user-folder', folder)).out).toBe('the text of guides/toolkit.md\n');
    const wrong = await cli('docs', 'nothing.md', '--user-folder', folder);
    expect([wrong.code, wrong.err]).toEqual([1, expect.stringContaining('llms.txt links to every file')]);
  });

  it('writes a screenshot to the file asked for', async () => {
    const folder = await running();
    const file = join(folder, 'shot.png');
    expect((await cli('screenshot', '--out', file, '--user-folder', folder)).code).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('png');
  });

  it('says when cadflow is not running on the folder', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
    const { code, err } = await cli('tabs', 'list', '--user-folder', folder);
    expect(code).toBe(1);
    expect(err).toContain('cadflow launch');
  });

  it('explains how to use it when the command is wrong', async () => {
    const { code, err } = await cli('fly');
    expect(code).toBe(2);
    expect(err).toContain('Usage');
  });

  it('asks cadflow to install a package from GitHub or a folder, and says it waits for the person', async () => {
    const folder = await running();
    const { code, out, err } = await cli('install', 'acme/notes', '--user-folder', folder);
    expect([code, err]).toEqual([0, '']);
    expect(out).toContain('Acme notes 2.0.0 by Acme, from acme/notes v2.0.0');
    expect(out).toContain('Adds: Add a note (Alt+N), 1 setting');
    expect(out).toContain('Asks for: Your Onshape document tabs.');
    expect(out).toContain('packages.agree');
    const local = await cli('install', '.', '--user-folder', folder, '--json');
    expect(JSON.parse(local.out).package.folder).toBe(process.cwd());
  });

  it('packs a package folder into an archive and the cadflow-package.json that names its SHA-512', async () => {
    const source = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
    writeFileSync(
      join(source, 'manifest.json'),
      JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: 'page.js' }),
    );
    mkdirSync(join(source, 'lib'));
    writeFileSync(join(source, 'page.js'), 'cadflow.log("hi");');
    writeFileSync(join(source, 'lib', 'data.json'), '[]');
    mkdirSync(join(source, '.git'));
    writeFileSync(join(source, '.git', 'HEAD'), 'x');
    const out = `${source}-release`;
    const { code, out: printed } = await cli('pack', source, '--out', out);
    expect(code).toBe(0);
    const release = JSON.parse(readFileSync(join(out, 'cadflow-package.json'), 'utf8'));
    expect(release.archive).toBe('acme.notes-2.0.0.zip');
    const archive = readFileSync(join(out, release.archive));
    expect(release.sha512).toBe(createHash('sha512').update(archive).digest('hex'));
    expect(
      readZip(archive)
        .map((f) => f.path)
        .toSorted(),
    ).toEqual(['lib/data.json', 'manifest.json', 'page.js']);
    expect(printed).toContain('gh release create');
  });

  it('refuses to pack a folder whose manifest has a mistake, naming the line', async () => {
    const source = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
    writeFileSync(join(source, 'manifest.json'), JSON.stringify({ id: 'acme.notes' }, null, 2));
    const { code, err } = await cli('pack', source, '--out', join(source, 'out'));
    expect(code).toBe(1);
    expect(err).toContain('manifest.json');
  });

  it('refuses to pack a release that would leave out its page code', async () => {
    const source = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
    writeFileSync(
      join(source, 'manifest.json'),
      JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: '.built.js' }),
    );
    writeFileSync(join(source, '.built.js'), 'cadflow.log(1);');
    const { code, err } = await cli('pack', source, '--out', join(source, 'out'));
    expect([code, err]).toEqual([1, expect.stringContaining('.built.js')]);
  });

  it('packs a page named with a doubled slash, as the loader reads it', async () => {
    const source = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
    mkdirSync(join(source, 'dist'));
    writeFileSync(
      join(source, 'manifest.json'),
      JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: 'dist//page.js' }),
    );
    writeFileSync(join(source, 'dist', 'page.js'), 'cadflow.log(1);');
    const { code, err } = await cli('pack', source, '--out', `${source}-out`);
    expect([code, err]).toEqual([0, '']);
  });

  it('packs a page named from the folder root with a leading slash, as the loader reads it', async () => {
    const source = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
    writeFileSync(
      join(source, 'manifest.json'),
      JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: '/page.js' }),
    );
    writeFileSync(join(source, 'page.js'), 'cadflow.log(1);');
    const { code, err } = await cli('pack', source, '--out', `${source}-out`);
    expect([code, err]).toEqual([0, '']);
  });

  it('loads a working folder in place in one call, and follows its log', async () => {
    const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
    const working = mkdtempSync(join(tmpdir(), 'cadflow-acme-'));
    const operations = new Operations();
    const asked: string[] = [];
    const acme: PackageInfo = {
      id: 'acme',
      name: 'Acme',
      version: '1.0.0',
      developer: 'Acme',
      description: '',
      folder: working,
      on: true,
      state: 'on',
      commands: [],
      settings: [],
      functions: [],
      events: [],
      needs: [],
      outside: false,
      reaches: [],
      source: { type: 'folder', path: working },
    };
    operations.handle(packagesDev, ({ folder }) => {
      asked.push(folder);
      return { package: acme, logAfter: -1 };
    });
    let reads = 0;
    operations.handle(packagesLog, ({ after }) => {
      if (++reads === 2) throw new OperationError('internal', 'closed');
      return {
        entries:
          after === -1
            ? [
                {
                  seq: 1,
                  time: '2026-12-07T10:00:00.123Z',
                  package: 'acme',
                  kind: 'command' as const,
                  name: 'acme.count',
                  ms: 2.5,
                  error: { message: 'Cannot count 3 parts.', at: 'src/helper.ts:3:11' },
                  values: { parts: 3 },
                },
              ]
            : [],
        next: 1,
      };
    });
    servers.push(await startControlServer({ operations, userFolder, log: () => {} }));
    const first = await cli('dev', working, '--user-folder', userFolder);
    expect([first.code, first.err]).toEqual([0, '']);
    expect(first.out).toBe(`Acme 1.0.0 runs from ${working}: on\ncadflow reads it again each time you build it.\n`);
    // The log is followed from where dev said it stood, so what the start logged is printed.
    const again = await cli('dev', working, '--follow', '--user-folder', userFolder);
    expect(asked).toEqual([working, working]);
    expect(again.out).toContain('10:00:00.123 command acme.count 2.5 ms failed: Cannot count 3 parts. at src/helper.ts:3:11 given {"parts":3}\n');
  });

  // Each build starts the project's TypeScript, which takes seconds on a busy machine.
  describe('a package written in TypeScript', { timeout: 30_000 }, () => {
    // A new project, with the repo's TypeScript where npm install would put the project's own.
    async function made() {
      const folder = join(mkdtempSync(join(tmpdir(), 'cadflow-ts-')), 'shop');
      expect(await cli('new', folder)).toMatchObject({ code: 0, err: '' });
      mkdirSync(join(folder, 'node_modules'));
      symlinkSync(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), join(folder, 'node_modules', 'typescript'), 'junction');
      return folder;
    }

    it('makes a project, builds it, and packs only what it built', async () => {
      const folder = await made();
      expect(readdirSync(folder).toSorted()).toEqual(['.cadflow', '.gitignore', 'node_modules', 'package.json', 'src', 'tsconfig.json']);
      expect(await cli('new', folder)).toMatchObject({ code: 1, err: expect.stringContaining('not empty') });
      const out = mkdtempSync(join(tmpdir(), 'cadflow-ts-out-'));
      // Packing never builds, so a project that was never built has nothing to pack.
      expect(await cli('pack', folder, '--out', out)).toMatchObject({ code: 1, err: expect.stringContaining('cadflow build') });
      // A const enum's value is built into the code, so its file is in no source map.
      writeFileSync(join(folder, 'src', 'limits.ts'), 'export const enum Limit { Under = 2 }\n');
      const index = join(folder, 'src', 'index.ts');
      writeFileSync(index, `import { Limit } from './limits.ts';\n${readFileSync(index, 'utf8').replace('default: 2', 'default: Limit.Under')}`);
      expect(await cli('build', folder)).toEqual({ code: 0, out: 'Built shop 0.1.0: shop.under\n', err: '' });
      expect((await cli('pack', folder, '--out', out)).code).toBe(0);
      const archive = readFileSync(join(out, 'shop-0.1.0.zip'));
      expect(
        readZip(archive)
          .map((f) => f.path)
          .toSorted(),
      ).toEqual(['host.js', 'host.js.map', 'manifest.json']);
      // A source saved after the build would ship old code under the same version, so pack refuses.
      writeFileSync(join(folder, 'src', 'limits.ts'), 'export const enum Limit { Under = 3 }\n');
      expect(await cli('pack', folder, '--out', out)).toMatchObject({ code: 1, err: expect.stringContaining('src/limits.ts changed after the last build') });
    });

    it('builds again while watching after npm install, and on a save that keeps an older time', async () => {
      const folder = join(mkdtempSync(join(tmpdir(), 'cadflow-ts-')), 'shop');
      expect((await cli('new', folder)).code).toBe(0);
      let printed = '';
      let heard: (() => void) | undefined;
      const hear = (text: string) => {
        printed += text;
        heard?.();
      };
      const watching = main(['build', folder, '--watch'], { out: hear, err: hear });
      const until = async (pattern: RegExp, count: number) => {
        while ((printed.match(pattern)?.length ?? 0) < count) await new Promise<void>((resolve) => (heard = resolve));
      };
      await until(/TypeScript is not installed/g, 1);
      // What npm install does: TypeScript in node_modules, which is not watched, and a new lock file.
      mkdirSync(join(folder, 'node_modules'));
      symlinkSync(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), join(folder, 'node_modules', 'typescript'), 'junction');
      writeFileSync(join(folder, 'package-lock.json'), '{}\n');
      await until(/^Built /gm, 1);
      // A restored backup keeps its older time, and copying keeps it on Windows.
      const index = join(folder, 'src', 'index.ts');
      const backup = join(dirname(folder), 'index.ts');
      writeFileSync(backup, readFileSync(index, 'utf8').replace(/title: '[^']*'/, "title: 'Restored'"));
      utimesSync(backup, new Date(2020, 0, 1), new Date(2020, 0, 1));
      copyFileSync(backup, index);
      await until(/^Built /gm, 2);
      expect(JSON.parse(readFileSync(join(folder, 'dist', 'manifest.json'), 'utf8'))).toMatchObject({ commands: [{ title: 'Restored' }] });
      rmSync(dirname(folder), { recursive: true, force: true });
      expect(await watching).toBe(1);
    });

    it('builds before dev loads it, and loads what it built', async () => {
      const folder = await made();
      const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
      const operations = new Operations();
      const asked: string[] = [];
      const shop: PackageInfo = {
        id: 'shop',
        name: 'Shop',
        version: '0.1.0',
        developer: 'Shop',
        description: '',
        folder,
        on: true,
        state: 'on',
        commands: [],
        settings: [],
        functions: [],
        events: [],
        needs: [],
        outside: false,
        reaches: [],
        source: { type: 'folder', path: folder },
      };
      operations.handle(packagesDev, ({ folder: loaded }) => {
        asked.push(loaded);
        return { package: shop, logAfter: -1 };
      });
      servers.push(await startControlServer({ operations, userFolder, log: () => {} }));
      const dev = await cli('dev', folder, '--user-folder', userFolder);
      expect([dev.code, dev.err]).toEqual([0, '']);
      expect(dev.out).toMatch(/^Built shop 0\.1\.0: shop\.under\nShop 0\.1\.0 runs from /);
      expect(asked).toEqual([join(folder, 'dist')]);
    });
  });

  describe('pairing', () => {
    async function pairing() {
      const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
      const operations = new Operations();
      operations.handle(tabsList, () => ({ tabs: [page] }));
      operations.handle(tabsOpen, ({ url }) => ({ tab: { ...page, id: 2, url } }));
      const programs = new Programs(userFolder);
      servers.push(await startControlServer({ operations, userFolder, programs, log: () => {} }));
      return { userFolder, programs };
    }

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('asks to pair, waits for the person and prints the token', async () => {
      const { userFolder, programs } = await pairing();
      programs.subscribe(() => programs.waiting && programs.approve());
      const { code, out, err } = await cli('pair', 'My script', '--access', 'read', '--user-folder', userFolder);
      expect(code).toBe(0);
      expect(err).toContain('Programs screen');
      expect(programs.list()).toEqual([expect.objectContaining({ name: 'My script', access: 'read' })]);
      const token = out.trim();
      expect(programs.find(token)).toMatchObject({ access: 'read' });

      // With the token, the command line calls as that program.
      vi.stubEnv('CADFLOW_TOKEN', token);
      expect((await cli('tabs', 'list', '--user-folder', userFolder)).code).toBe(0);
      const refused = await cli('tabs', 'open', 'https://example.org', '--user-folder', userFolder, '--json');
      expect(refused.code).toBe(1);
      expect(JSON.parse(refused.err).error.code).toBe('not-allowed');
    });

    it('says when the person turns it away', async () => {
      const { userFolder, programs } = await pairing();
      programs.subscribe(() => programs.waiting && programs.decline());
      const { code, err } = await cli('pair', 'My script', '--user-folder', userFolder);
      expect(code).toBe(1);
      expect(err).toContain('turned it away');
    });

    it('refuses an access level it does not know', async () => {
      const { userFolder } = await pairing();
      expect((await cli('pair', 'My script', '--access', 'root', '--user-folder', userFolder)).code).toBe(2);
    });
  });
});

function sourceProject(): string {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-source-'));
  mkdirSync(join(folder, 'src'));
  writeFileSync(
    join(folder, 'package.json'),
    `${JSON.stringify({ name: 'acme', version: '1.0.0', author: 'Acme', cadflow: { source: 'src/index.ts' } }, null, 2)}\n`,
  );
  writeFileSync(join(folder, 'src/index.ts'), 'export const limit = 2\n');
  return folder;
}

describe('copy and merge', () => {
  it('copies with no cadflow running, says what it did and what runs next, and reviews then takes the changes', async () => {
    const from = sourceProject();
    const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-user-'));
    const to = join(mkdtempSync(join(tmpdir(), 'cadflow-work-')), 'mine');
    const copied = await cli('copy', from, to, '--id', 'mine', '--user-folder', userFolder);
    expect(copied.code).toBe(0);
    expect(copied.out).toContain(`Copied acme 1.0.0 by Acme to ${to}, as mine ("Acme (copy)")`);
    expect(copied.out).toContain('nothing in it ran');
    expect(copied.out).toContain('License: none given');
    expect(copied.out).toContain('npm install runs the scripts');

    writeFileSync(join(from, 'src/index.ts'), 'export const limit = 3\n');
    const review = await cli('merge', to, '--user-folder', userFolder, '--json');
    const { review: id } = JSON.parse(review.out);
    const shown = await cli('merge', to, '--user-folder', userFolder);
    expect(shown.out).toContain('take     src/index.ts');
    expect(shown.out).toContain('+export const limit = 3');
    expect(shown.out).toContain(`--apply ${id}`);

    expect((await cli('merge', to, '--apply', 'stale', '--user-folder', userFolder, '--json')).err).toContain('"code":"invalid"');
    const applied = await cli('merge', to, '--apply', id, '--user-folder', userFolder);
    expect(applied.code).toBe(0);
    expect(readFileSync(join(to, 'src/index.ts'), 'utf8')).toBe('export const limit = 3\n');
  });

  it('asks for an id', async () => {
    const result = await cli('copy', sourceProject(), 'elsewhere');
    expect(result.code).toBe(2);
    expect(result.err).toContain('--id');
  });
});

describe('featurescript', () => {
  const feature = (name: string, title: string, body: string) => `
annotation { "Feature Type Name" : "${title}" }
export const ${name} = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "Depth" }
        isLength(definition.depth, LENGTH_BOUNDS);
    }
    {
        ${body}
    });
`;
  const head = 'FeatureScript 2960;\nimport(path : "onshape/std/common.fs", version : "2960.0");\n';
  const sound = head + feature('post', 'Post', 'opPoint(context, id + "point", { "point" : WORLD_ORIGIN * definition.depth / meter });');
  const unused = head + feature('post', 'Post', 'const spare = definition.depth;');
  const broken = head + feature('post', 'Post', 'println(definition.depth + widht);');

  function studio(text: string): string {
    const file = join(mkdtempSync(join(tmpdir(), 'cadflow-fs-')), 'post.fs');
    writeFileSync(file, text);
    return file;
  }

  it('finds nothing in a sound file, with no cadflow running', async () => {
    expect(await cli('featurescript', 'check', studio(sound))).toEqual({ code: 0, out: '0 errors and 0 warnings in 1 file.\n', err: '' });
  });

  it('prints each mistake at its place, and fails only when one is an error', async () => {
    const [warned, wrong] = [studio(unused), studio(broken)];
    const warning = await cli('featurescript', 'check', warned);
    expect(warning).toMatchObject({ code: 0, err: '' });
    expect(warning.out).toBe(`${warned}:12:15 warning unused-variable  Nothing uses spare. Take it out, or use it.\n0 errors and 1 warning in 1 file.\n`);
    const both = await cli('featurescript', 'check', warned, wrong);
    expect(both).toMatchObject({ code: 1, err: '' });
    expect(both.out).toContain(`${wrong}:12:36 error undefined  Nothing is called widht here.`);
    expect(both.out).toMatch(/\n1 error and 1 warning in 2 files\.\n$/);
  });

  it('answers the findings of each file as one JSON', async () => {
    const [clean, wrong] = [studio(sound), studio(broken)];
    const { code, out } = await cli('featurescript', 'check', clean, wrong, '--json');
    expect(code).toBe(1);
    expect(JSON.parse(out)).toEqual({
      errors: 1,
      warnings: 0,
      files: [
        { file: clean, findings: [] },
        { file: wrong, findings: [expect.objectContaining({ level: 'error', rule: 'undefined', line: 12, column: 36, endLine: 12, endColumn: 41 })] },
      ],
    });
  });

  it('says which file it cannot read', async () => {
    const missing = join(tmpdir(), 'cadflow-no-such.fs');
    expect(await cli('featurescript', 'check', studio(broken), missing)).toEqual({ code: 1, out: '', err: `Cannot read ${missing}: there is no such file.\n` });
    expect(await cli('featurescript', 'check', tmpdir())).toEqual({ code: 1, out: '', err: `Cannot read ${tmpdir()}: it is a folder.\n` });
    const mockup = await cli('featurescript', 'mockup', missing, '--out', 'never.html', '--json');
    expect(JSON.parse(mockup.err)).toEqual({ error: { code: 'failed', message: `Cannot read ${missing}: there is no such file.` } });
  });

  it('checks every file a pattern names, for shells that hand the pattern on', async () => {
    const folder = dirname(studio(broken));
    writeFileSync(join(folder, 'hole.fs'), sound);
    expect(await cli('featurescript', 'check', join(folder, '*.fs'))).toMatchObject({
      code: 1,
      out: expect.stringMatching(/1 error and 0 warnings in 2 files\.\n$/),
    });
    expect(await cli('featurescript', 'check', join(folder, '*.txt'))).toMatchObject({ code: 1, err: expect.stringContaining('there is no such file') });
  });

  it('writes a page only where one can go, and never over the FeatureScript', async () => {
    const file = studio(sound);
    const folder = dirname(file);
    expect(await cli('featurescript', 'mockup', file, '--out', folder)).toEqual({ code: 1, out: '', err: `Cannot write ${folder}: it is a folder.\n` });
    const inside = join(file, 'post.html');
    expect(await cli('featurescript', 'mockup', file, '--out', inside)).toEqual({
      code: 1,
      out: '',
      err: `Cannot write ${inside}: a file is where its folder would go.\n`,
    });
    expect(await cli('featurescript', 'mockup', file, '--out', file)).toMatchObject({ code: 2, err: expect.stringContaining('the FeatureScript file itself') });
    expect(await cli('featurescript', 'mockup', file, file, '--out', join(folder, 'post.html'))).toMatchObject({
      code: 2,
      err: expect.stringContaining('Name one file'),
    });
    expect(readFileSync(file, 'utf8')).toBe(sound);
  });

  it('prints text from a file with its control characters written out, one finding to a line', async () => {
    const file = studio(sound.replace('onshape/std/common.fs', 'onshape/std/\u001b[2J\u202e\n0 errors.fs'));
    const { code, out } = await cli('featurescript', 'check', file);
    expect(code).toBe(1);
    expect(out).toContain(String.raw`\u001b[2J\u202e\n0 errors.fs`);
    expect(['\u001b', '\u202e'].filter((c) => out.includes(c))).toEqual([]);
    expect(out.split('\n').filter((line) => line.startsWith('0 errors'))).toEqual([]);
    const json = await cli('featurescript', 'check', file, '--json');
    expect(['\u001b', '\u202e'].filter((c) => json.out.includes(c))).toEqual([]);
    expect(JSON.parse(json.out).files[0].findings[0].message).toContain('\u001b[2J\u202e\n0 errors.fs');
  });

  it("writes a feature's dialog as a page, and says what it could not tell", async () => {
    const text = sound.replace('"Post" }', '"Post", "Editing Logic Function" : "postLogic" }');
    const out = join(mkdtempSync(join(tmpdir(), 'cadflow-fs-')), 'pages', 'post.html');
    const note = 'postLogic runs in Onshape as the dialog changes, and can set values. It does not run here.';
    expect(await cli('featurescript', 'mockup', studio(text), '--out', out)).toEqual({ code: 0, out: `${out}\nNote: ${note}\n`, err: '' });
    expect(readFileSync(out, 'utf8')).toContain('"label":"Depth"');
    expect(JSON.parse((await cli('featurescript', 'mockup', studio(text), '--out', out, '--json')).out)).toEqual({ out, feature: 'post', notes: [note] });
    expect(await cli('featurescript', 'mockup', studio(text))).toMatchObject({ code: 2, err: expect.stringContaining('--out <file.html>') });
  });

  it('asks which feature when a file holds several', async () => {
    const file = studio(sound + feature('hole', 'Round hole', ''));
    const out = join(dirname(file), 'hole.html');
    expect(await cli('featurescript', 'mockup', file, '--out', out)).toEqual({
      code: 1,
      out: '',
      err: `This text holds several features. Name one: post, hole.\n`,
    });
    expect((await cli('featurescript', 'mockup', file, '--out', out, '--name', 'Round hole')).code).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('"title":"Round hole"');
  });
});
