import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventsRead } from '@cadflow/contracts/events';
import { appQuit, docsRead, logsRead, tabsClose, tabsList, tabsMove, tabsNavigate, tabsOpen, tabsReopen, tabsScreenshot, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesList, packagesReload, type PackageInfo } from '@cadflow/contracts/package';
import { packagesLog } from '@cadflow/contracts/package-dev';
import { packagesAgree, packagesInstall } from '@cadflow/contracts/package-install';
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
  operations.handle(tabsOpen, ({ url }) => ({ tab: { ...page, id: 2, url } }));
  operations.handle(tabsSwitch, () => {
    throw new OperationError('tab-not-found', 'No open tab has that id.');
  });
  operations.handle(tabsNavigate, ({ id, to }) => ({ tab: { ...page, id: id ?? 1, url: `https://${to}/` } }));
  operations.handle(tabsMove, ({ id, index }) => ({ tabs: [{ ...page, id: id + 1 }, { ...page, id: index + 10 }] }));
  operations.handle(tabsReopen, () => ({ tab: { ...page, id: 3 } }));
  operations.handle(tabsClose, ({ id }) => (id === 2 ? { stoppedBy: 'acme.drafts' } : {}));
  operations.handle(appQuit, () => ({ stoppedBy: 'acme.drafts' }));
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
    expect((await cli('tabs', 'open', 'https://example.org', '--user-folder', folder)).out).toContain('https://example.org');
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
    expect(followed.out.trim().split('\n').map((line) => (JSON.parse(line) as { name: string }).name)).toEqual(['tab.opened', 'command.finished', 'tab.closed']);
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
    expect((await cli('tabs', 'move', '1', '0', '--user-folder', folder, '--json')).out).toBe(`${JSON.stringify({ tabs: [{ ...page, id: 2 }, { ...page, id: 10 }] })}\n`);
    expect((await cli('tabs', 'reopen', '--user-folder', folder)).out).toBe('* 3\tExample Domain\thttps://example.com/\n');
    expect((await cli('tabs', 'navigate', 'onshape', 'gears', '--user-folder', folder)).out).toContain('https://onshape gears/');
    expect((await cli('tabs', 'move', '1', '', '--user-folder', folder)).code).toBe(2);
    const { code, err } = await cli('tabs', 'move', '1', '--user-folder', folder);
    expect(code).toBe(2);
    expect(err).toContain('is not a place in the tab strip');
  });

  it('says which package kept a tab or cadflow open, and exits with a failing code', async () => {
    const folder = await running();
    expect(await cli('tabs', 'close', '1', '--user-folder', folder)).toEqual({ code: 0, out: 'Closed.\n', err: '' });
    expect(await cli('tabs', 'close', '2', '--user-folder', folder)).toEqual({ code: 1, out: '', err: 'acme.drafts kept the tab open.\n' });
    const quit = await cli('quit', '--user-folder', folder, '--json');
    expect(quit.code).toBe(1);
    expect(JSON.parse(quit.err)).toEqual({ error: { code: 'stopped', message: 'acme.drafts kept cadflow open.' } });
  });

  it('runs any operation by name', async () => {
    const folder = await running();
    const { out } = await cli('call', 'tabs.open', '{"url":"https://example.net"}', '--user-folder', folder, '--json');
    expect(JSON.parse(out).tab.url).toBe('https://example.net');
  });

  it("prints the running cadflow's docs as they are, and names a file it has not", async () => {
    const folder = await running();
    expect((await cli('docs', '--user-folder', folder)).out).toBe('the text of llms.txt\n');
    expect((await cli('docs', 'guides/03_toolkit.md', '--user-folder', folder)).out).toBe('the text of guides/03_toolkit.md\n');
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
    writeFileSync(join(source, 'manifest.json'), JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: 'page.js' }));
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
    expect(readZip(archive).map((f) => f.path).toSorted()).toEqual(['lib/data.json', 'manifest.json', 'page.js']);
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
    writeFileSync(join(source, 'manifest.json'), JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: '.built.js' }));
    writeFileSync(join(source, '.built.js'), 'cadflow.log(1);');
    const { code, err } = await cli('pack', source, '--out', join(source, 'out'));
    expect([code, err]).toEqual([1, expect.stringContaining('.built.js')]);
  });

  it('packs a page named with a doubled slash, as the loader reads it', async () => {
    const source = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
    mkdirSync(join(source, 'dist'));
    writeFileSync(join(source, 'manifest.json'), JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: 'dist//page.js' }));
    writeFileSync(join(source, 'dist', 'page.js'), 'cadflow.log(1);');
    const { code, err } = await cli('pack', source, '--out', `${source}-out`);
    expect([code, err]).toEqual([0, '']);
  });

  it('packs a page named from the folder root with a leading slash, as the loader reads it', async () => {
    const source = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
    writeFileSync(join(source, 'manifest.json'), JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: '/page.js' }));
    writeFileSync(join(source, 'page.js'), 'cadflow.log(1);');
    const { code, err } = await cli('pack', source, '--out', `${source}-out`);
    expect([code, err]).toEqual([0, '']);
  });

  it('loads a working folder in place and turns it on, or starts it again once it is loaded, and follows its log', async () => {
    const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
    const working = mkdtempSync(join(tmpdir(), 'cadflow-acme-'));
    const operations = new Operations();
    const asked: string[] = [];
    const acme = (on: boolean): PackageInfo => ({ id: 'acme', name: 'Acme', version: '1.0.0', developer: 'Acme', description: '', folder: working, on, state: on ? 'on' : 'off', commands: [], settings: [], functions: [], events: [], needs: [], outside: false, reaches: [], source: { type: 'folder', path: working }, ...(on ? {} : { review: 'r1' }) });
    let installed = false;
    operations.handle(packagesList, () => ({ packages: installed ? [acme(true)] : [], installs: [], problems: [] }));
    operations.handle(packagesInstall, ({ from }) => {
      asked.push(`install ${from}`);
      return { package: acme(false) };
    });
    operations.handle(packagesAgree, ({ id, review }) => {
      asked.push(`agree ${id} ${review}`);
      installed = true;
      return { package: acme(true) };
    });
    operations.handle(packagesReload, ({ id }) => {
      asked.push(`reload ${id}`);
      return { package: acme(true) };
    });
    let reads = 0;
    operations.handle(packagesLog, ({ after }) => {
      reads++;
      if (reads === 4) throw new OperationError('internal', 'closed');
      return { entries: after === undefined ? [] : [{ seq: 1, time: '2026-12-07T10:00:00.123Z', package: 'acme', kind: 'command' as const, name: 'acme.count', ms: 2.5, error: { message: 'Cannot count 3 parts.', at: 'src/helper.ts:3:11' }, values: { parts: 3 } }], next: 1 };
    });
    servers.push(await startControlServer({ operations, userFolder, log: () => {} }));
    const first = await cli('dev', working, '--user-folder', userFolder);
    expect([first.code, first.err]).toEqual([0, '']);
    expect(first.out).toBe(`Acme 1.0.0 runs from ${working}: on\ncadflow reads it again each time you build it.\n`);
    const again = await cli('dev', working, '--follow', '--user-folder', userFolder);
    expect(asked).toEqual([`install ${working}`, 'agree acme r1', 'reload acme']);
    expect(again.out).toContain('10:00:00.123 command acme.count 2.5 ms failed: Cannot count 3 parts. at src/helper.ts:3:11 given {"parts":3}\n');
  });

  it('follows from before the package starts, so a failure its start logged is printed', async () => {
    const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
    const working = mkdtempSync(join(tmpdir(), 'cadflow-acme-'));
    const operations = new Operations();
    const acme: PackageInfo = { id: 'acme', name: 'Acme', version: '1.0.0', developer: 'Acme', description: '', folder: working, on: true, state: 'on', commands: [], settings: [], functions: [], events: [], needs: [], outside: false, reaches: [], source: { type: 'folder', path: working } };
    const entries: { seq: number; time: string; package: string; kind: 'started'; name: string; ms: number; error: { message: string } }[] = [];
    operations.handle(packagesList, () => ({ packages: [acme], installs: [], problems: [] }));
    // Starting again fails at once, and the failure is in the log before the command line reads it.
    operations.handle(packagesReload, () => {
      entries.push({ seq: 7, time: '2026-12-07T10:00:00.000Z', package: 'acme', kind: 'started', name: 'acme', ms: 1, error: { message: 'page.js threw at start' } });
      return { package: acme };
    });
    let follows = 0;
    operations.handle(packagesLog, ({ after, limit }) => {
      if (after === undefined) return { entries: entries.slice(-limit), next: entries.at(-1)?.seq ?? 0 };
      if (++follows > 1) throw new OperationError('internal', 'closed');
      const newer = entries.filter((e) => e.seq > after);
      return { entries: newer, next: newer.at(-1)?.seq ?? after };
    });
    servers.push(await startControlServer({ operations, userFolder, log: () => {} }));
    // The stub ends the follow by failing its second read, as the test above does.
    const { out } = await cli('dev', working, '--follow', '--user-folder', userFolder);
    expect(out).toContain('page.js threw at start');
  });

  it('follows a package it installs fresh from its first entry, without reading a log it does not have yet', async () => {
    const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-cli-'));
    const working = mkdtempSync(join(tmpdir(), 'cadflow-acme-'));
    const operations = new Operations();
    const acme = (on: boolean): PackageInfo => ({ id: 'acme', name: 'Acme', version: '1.0.0', developer: 'Acme', description: '', folder: working, on, state: on ? 'on' : 'off', commands: [], settings: [], functions: [], events: [], needs: [], outside: false, reaches: [], source: { type: 'folder', path: working }, ...(on ? {} : { review: 'r1' }) });
    let agreed = false;
    const entries: { seq: number; time: string; package: string; kind: 'started'; name: string; ms: number; error: { message: string } }[] = [];
    operations.handle(packagesList, () => ({ packages: [], installs: [], problems: [] }));
    operations.handle(packagesInstall, () => ({ package: acme(false) }));
    // Agreeing starts it, and its start fails at once.
    operations.handle(packagesAgree, () => {
      agreed = true;
      entries.push({ seq: 3, time: '2026-12-07T10:00:00.000Z', package: 'acme', kind: 'started', name: 'acme', ms: 1, error: { message: 'page.js threw at start' } });
      return { package: acme(true) };
    });
    let follows = 0;
    // As cadflow does, the log answers only for an installed package.
    operations.handle(packagesLog, ({ after }) => {
      if (!agreed) throw new OperationError('package-not-found', 'There is no package acme.');
      if (++follows > 1) throw new OperationError('internal', 'closed');
      const newer = entries.filter((e) => e.seq > (after ?? -1));
      return { entries: newer, next: newer.at(-1)?.seq ?? after ?? 0 };
    });
    servers.push(await startControlServer({ operations, userFolder, log: () => {} }));
    // The stub ends the follow by failing its second read, as the tests above do.
    const { out, err } = await cli('dev', working, '--follow', '--user-folder', userFolder);
    expect(err).not.toContain('There is no package');
    expect(out).toContain('page.js threw at start');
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
