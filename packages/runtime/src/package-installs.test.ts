import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Commands } from './commands.ts';
import { GitHub } from './github.ts';
import { packagesAgree } from '@cadflow/contracts/package-install';
import { Keymap } from './keymap.ts';
import { Operations } from './operations.ts';
import { PackageInstalls } from './package-installs.ts';
import { Packages } from './packages.ts';
import { Settings } from './settings.ts';
import { writeZip } from './zip.ts';
import { memorySecrets } from './secrets-fake.ts';

// A folder in the staging folder that another program holds open, which Windows will not delete.
const held = vi.hoisted(() => ({ path: '' }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    rmSync: ((path: string, options?: never) => {
      if (held.path && String(path) === held.path) throw Object.assign(new Error(`EBUSY: resource busy or locked, rm '${held.path}'`), { code: 'EBUSY' });
      fs.rmSync(path, options);
    }) as typeof fs.rmSync,
  };
});

// A release on the test server: the package's files, or a broken release to refuse.
interface Served {
  tag: string;
  files: Record<string, string>;
  /** What the release does wrong, if anything. */
  fault?: 'hash' | 'truncated' | 'no-archive';
  /** GitHub's id for the repository; one of its own for each address unless a test says otherwise. */
  repositoryId?: number;
}

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

// A server on this computer that answers like GitHub, for the releases in `repos`, which a test
// can change between checks. It counts the archives it sent. An address in `moved` redirects by
// repository id, as GitHub's API does for a renamed or transferred repository.
async function github(repos: Map<string, Served>) {
  let origin = '';
  const downloads: string[] = [];
  const moved = new Map<string, number>();
  const assetIds: string[] = [];
  const ids = new Map<string, number>();
  const idOf = (repo: string, served: Served) => served.repositoryId ?? ids.get(repo) ?? (ids.set(repo, 1000 + ids.size), ids.get(repo)!);
  const byId = (id: string) => [...repos].find(([repo, served]) => String(idOf(repo, served)) === id)?.[0];
  const archiveOf = (served: Served) => writeZip(Object.entries(served.files).map(([path, text]) => ({ path, data: Buffer.from(text) })));
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const old = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(url.pathname);
    if (old && !repos.has(old[1]!) && moved.has(old[1]!))
      return void response.writeHead(301, { location: `${origin}/repositories/${moved.get(old[1]!)}${old[2] ?? ''}` }).end();
    const now = /^\/repositories\/(\d+)(\/.*)?$/.exec(url.pathname);
    if (now) url.pathname = `/repos/${byId(now[1]!) ?? 'none/none'}${now[2] ?? ''}`;
    const repository = /^\/repos\/([^/]+\/[^/]+)$/.exec(url.pathname);
    if (repository) {
      const served = repos.get(repository[1]!);
      if (!served) return void response.writeHead(404).end('{}');
      return void response.writeHead(200).end(JSON.stringify({ id: idOf(repository[1]!, served), full_name: repository[1] }));
    }
    if (url.pathname === '/search/repositories') {
      const items = [...repos.keys(), 'acme/other'].map((repo) => ({
        full_name: repo === 'acme/notes' ? 'Acme/Notes' : repo,
        description: null,
        stargazers_count: 2,
      }));
      return void response.writeHead(200).end(JSON.stringify({ items }));
    }
    const latest = /^\/repos\/([^/]+\/[^/]+)\/releases\/latest$/.exec(url.pathname);
    // A release's files, by their own ids, in the repository named; their bytes only for octet-stream, as GitHub's API.
    const asset = /^\/repos\/([^/]+\/[^/]+)\/releases\/assets\/(\d+)$/.exec(url.pathname);
    if (latest) {
      const served = repos.get(latest[1]!);
      if (!served) return void response.writeHead(404).end('{}');
      const etag = `"${served.tag}${served.fault ?? ''}"`;
      if (request.headers['if-none-match'] === etag) return void response.writeHead(304).end();
      const names = served.fault === 'no-archive' ? ['cadflow-package.json'] : ['cadflow-package.json', 'package.zip'];
      const assets = names.map((name) => ({ id: assetIds.push(`${latest[1]}\0${served.tag}\0${name}`), name }));
      return void response.writeHead(200, { etag }).end(JSON.stringify({ tag_name: served.tag, assets }));
    }
    const [repo, tag, name] = asset ? (assetIds[Number(asset[2]) - 1] ?? '').split('\0') : [];
    const served = repo && repo === asset?.[1] ? repos.get(repo) : undefined;
    if (!served || served.tag !== tag) return void response.writeHead(404).end();
    if (request.headers.accept !== 'application/octet-stream') return void response.writeHead(200).end('{"name":"an asset"}');
    const archive = archiveOf(served);
    if (name === 'cadflow-package.json') {
      const sha512 = createHash('sha512')
        .update(served.fault === 'hash' ? Buffer.from('other') : archive)
        .digest('hex');
      return void response.writeHead(200).end(JSON.stringify({ archive: 'package.zip', sha512 }));
    }
    downloads.push(`${repo} ${tag}`);
    response.writeHead(200).end(served.fault === 'truncated' ? archive.subarray(0, archive.length - 40) : archive);
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, downloads, moved };
}

const side = {
  id: 'acme.notes.side',
  title: 'Side',
  type: 'choice',
  options: [
    { value: 'left', label: 'Left' },
    { value: 'right', label: 'Right' },
  ],
  default: 'left',
};
const notes = (version: string, extra: object = {}) =>
  JSON.stringify({
    id: 'acme.notes',
    name: 'Acme notes',
    version,
    developer: 'Acme',
    description: 'Keeps notes.',
    settings: [side],
    ...extra,
  });

// v1 asks for nothing; v1.1 replaces its setting with another; v2 also runs in document tabs.
const v1: Served = { tag: 'v1.0.0', files: { 'manifest.json': notes('1.0.0') } };
const v11: Served = {
  tag: 'v1.1.0',
  files: {
    'manifest.json': notes('1.1.0', {
      settings: [
        {
          id: 'acme.notes.edge',
          title: 'Edge',
          type: 'choice',
          options: [
            { value: 'left', label: 'Left' },
            { value: 'right', label: 'Right' },
          ],
          default: 'left',
        },
      ],
    }),
  },
};
const v2: Served = {
  tag: 'v2.0.0',
  files: {
    'manifest.json': notes('2.0.0', { page: 'page.js', commands: [{ id: 'acme.notes.add', title: 'Add a note', keys: ['Alt+N'] }] }),
    'page.js': 'cadflow.commands.handle("acme.notes.add", () => 1);',
  },
};

async function setUp(repos = new Map<string, Served>([['acme/notes', v1]])) {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-installs-'));
  const commands = new Commands();
  const secrets = memorySecrets();
  const settings = new Settings([], join(folder, 'settings.json'), secrets);
  settings.load();
  const keymap = new Keymap(commands, join(folder, 'keys.json'), 'win32');
  keymap.load();
  const logged: string[] = [];
  const packages = new Packages({
    userFolder: folder,
    commands,
    settings,
    keymap,
    log: (_l, source, message) => logged.push(`${source}: ${message}`),
    onChange: () => {},
  });
  packages.load();
  const server = await github(repos);
  let changes = 0;
  let renames = 0;
  const options = { failRename: (_from: string, _to: string): boolean => false };
  const installs = new PackageInstalls({
    userFolder: folder,
    packages,
    settings,
    github: new GitHub({ testServer: server.origin }),
    log: (_l, source, message) => logged.push(`${source}: ${message}`),
    onChange: () => void changes++,
    rename: (from, to) => {
      renames++;
      if (options.failRename(from, to)) throw Object.assign(new Error('EPERM: the folder is in use'), { code: 'EPERM' });
      renameSync(from, to);
    },
  });
  return { folder, packages, settings, secrets, installs, repos, server, logged, options, renames: () => renames, changes: () => changes };
}

// Every file under a folder with its bytes' hash, to show a folder is exactly as it was.
function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(dir, path)] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  if (existsSync(dir)) walk(dir);
  return files;
}

// What the staging folder still holds, which after any install, update or refusal is nothing.
const leftovers = (folder: string) => (existsSync(join(folder, '.staging')) ? readdirSync(join(folder, '.staging')) : []);

const userFiles = (folder: string) => ({
  packages: snapshot(join(folder, 'packages')),
  json: existsSync(join(folder, 'packages.json')) ? readFileSync(join(folder, 'packages.json'), 'utf8') : null,
});

describe('installing a package from GitHub', () => {
  it('waits for review with what it adds and asks for, and changes nothing until the person agrees', async () => {
    const { folder, packages, installs } = await setUp(new Map([['acme/notes', v2]]));
    const before = userFiles(folder);
    const review = await installs.install('https://github.com/acme/notes');
    expect(review).toMatchObject({
      id: 'acme.notes',
      name: 'Acme notes',
      version: '2.0.0',
      developer: 'Acme',
      on: false,
      source: { type: 'github', repo: 'acme/notes', tag: 'v2.0.0' },
      commands: [{ id: 'acme.notes.add', title: 'Add a note', keys: ['Alt+N'] }],
      settings: [{ id: 'acme.notes.side', title: 'Side', secret: false }],
      reaches: [expect.stringContaining('Onshape document tabs')],
    });
    expect(installs.waiting.map((p) => p.id)).toEqual(['acme.notes']);
    expect(userFiles(folder)).toEqual(before);
    expect(packages.list()).toEqual([]);

    const installed = await installs.agree('acme.notes');
    expect(installed).toMatchObject({ id: 'acme.notes', on: true, version: '2.0.0', source: { type: 'github', repo: 'acme/notes', tag: 'v2.0.0' } });
    expect(installs.waiting).toEqual([]);
    expect(JSON.parse(readFileSync(join(folder, 'packages', 'acme.notes', 'cadflow-release.json'), 'utf8'))).toMatchObject({
      repo: 'acme/notes',
      tag: 'v2.0.0',
    });
    expect(leftovers(folder)).toEqual([]);
  });

  it('installs by owner/repo too, and drops a declined install without a trace', async () => {
    const { folder, installs } = await setUp();
    const before = userFiles(folder);
    await installs.install('acme/notes');
    installs.decline('acme.notes');
    expect(installs.waiting).toEqual([]);
    expect(userFiles(folder)).toEqual(before);
    expect(leftovers(folder)).toEqual([]);
    expect(() => installs.decline('acme.notes')).toThrow(expect.objectContaining({ code: 'nothing-waiting' }));
  });

  it.each([
    ['hash', 'hash-mismatch'],
    ['truncated', 'hash-mismatch'],
    ['no-archive', 'no-archive'],
  ] as const)('refuses a release with a %s fault, and nothing changes', async (fault, code) => {
    const { folder, installs } = await setUp(new Map([['acme/notes', { ...v1, fault }]]));
    const before = userFiles(folder);
    await expect(installs.install('acme/notes')).rejects.toMatchObject({ code });
    expect(installs.waiting).toEqual([]);
    expect(userFiles(folder)).toEqual(before);
    expect(leftovers(folder)).toEqual([]);
  });

  it('refuses an archive with no usable package in it, naming the file', async () => {
    const { installs } = await setUp(new Map([['acme/notes', { tag: 'v1', files: { 'manifest.json': '{ "id": "acme.notes" }' } }]]));
    await expect(installs.install('acme/notes')).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('manifest.json') });
  });

  it('refuses an address that names no repository, and a second package with an installed id', async () => {
    const { installs } = await setUp();
    await expect(installs.install('acme')).rejects.toMatchObject({ code: 'bad-address' });
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    await expect(installs.install('acme/notes')).rejects.toMatchObject({ code: 'installed' });
  });
});

describe('installing a package from a folder', () => {
  it('loads it in place, saved in packages.json, and never updates it', async () => {
    const { folder, packages, installs, server } = await setUp();
    const mine = mkdtempSync(join(tmpdir(), 'cadflow-mine-'));
    writeFileSync(join(mine, 'manifest.json'), notes('0.1.0'));
    const before = snapshot(mine);
    const review = await installs.install(mine);
    expect(review).toMatchObject({ id: 'acme.notes', version: '0.1.0', source: { type: 'folder', path: mine } });
    expect(packages.list()).toEqual([]);
    await installs.agree('acme.notes');
    expect(packages.info('acme.notes')).toMatchObject({ on: true, folder: mine, source: { type: 'folder', path: mine } });
    expect(JSON.parse(readFileSync(join(folder, 'packages.json'), 'utf8').replace(/^\/\/.*$/m, ''))).toMatchObject({ folders: [mine] });
    expect(existsSync(join(folder, 'packages', 'acme.notes'))).toBe(false);

    expect(await installs.checkUpdates()).toEqual({ updated: [], waiting: [], failed: [] });
    expect(server.downloads).toEqual([]);
    expect(snapshot(mine)).toEqual(before);
  });

  it('refuses a folder with no package in it', async () => {
    const { installs } = await setUp();
    const empty = mkdtempSync(join(tmpdir(), 'cadflow-empty-'));
    await expect(installs.install(empty)).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('manifest.json') });
    await expect(installs.install(join(empty, 'none'))).rejects.toMatchObject({ code: 'bad-address' });
  });
});

describe('updating packages', () => {
  async function installed(served: Served = v1) {
    const set = await setUp(new Map([['acme/notes', served]]));
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    return set;
  }

  it('applies a release that asks for nothing new by itself, where a setting with a new id starts at its default', async () => {
    const { folder, packages, settings, installs, repos } = await installed();
    settings.set('acme.notes.side', 'right');
    expect(await installs.checkUpdates()).toEqual({ updated: [], waiting: [], failed: [] });
    repos.set('acme/notes', v11);
    expect(await installs.checkUpdates()).toEqual({ updated: ['acme.notes'], waiting: [], failed: [] });
    expect(packages.info('acme.notes')).toMatchObject({ version: '1.1.0', on: true, source: { tag: 'v1.1.0' } });
    expect(settings.get('acme.notes.edge')).toBe('left');
    expect(leftovers(folder)).toEqual([]);
  });

  it('holds a release whose page code newly asks for workspaces, and says so', async () => {
    const { packages, installs, repos } = await installed();
    repos.set('acme/notes', v2);
    expect(await installs.checkUpdates()).toEqual({ updated: [], waiting: ['acme.notes'], failed: [] });
    expect(await installs.agree('acme.notes')).toMatchObject({ version: '2.0.0' });
    const v3: Served = {
      tag: 'v3.0.0',
      files: {
        ...v2.files,
        'manifest.json': notes('3.0.0', {
          page: 'page.js',
          asks: { workspaces: true },
          commands: [{ id: 'acme.notes.add', title: 'Add a note', keys: ['Alt+N'] }],
        }),
      },
    };
    repos.set('acme/notes', v3);
    expect(await installs.checkUpdates()).toEqual({ updated: [], waiting: ['acme.notes'], failed: [] });
    expect(packages.info('acme.notes')).toMatchObject({
      version: '2.0.0',
      update: { version: '3.0.0', reaches: [expect.stringContaining('Delete workspaces of your documents')] },
    });
  });

  it('asks GitHub with the tag of its last answer, so an unchanged release is not downloaded again', async () => {
    const { installs, server } = await installed();
    await installs.checkUpdates();
    await installs.checkUpdates();
    expect(server.downloads).toEqual(['acme/notes v1.0.0']);
  });

  it('holds a release that asks for more until the person agrees, and says what it asks for', async () => {
    const { folder, packages, installs, repos } = await installed();
    repos.set('acme/notes', v2);
    const before = snapshot(join(folder, 'packages'));
    expect(await installs.checkUpdates()).toEqual({ updated: [], waiting: ['acme.notes'], failed: [] });
    expect(snapshot(join(folder, 'packages'))).toEqual(before);
    expect(packages.info('acme.notes')).toMatchObject({
      version: '1.0.0',
      update: { version: '2.0.0', tag: 'v2.0.0', reaches: [expect.stringContaining('Onshape document tabs')] },
    });
    // Found again, it still waits, and is not downloaded twice.
    expect(await installs.checkUpdates()).toEqual({ updated: [], waiting: ['acme.notes'], failed: [] });

    expect(await installs.agree('acme.notes')).toMatchObject({ version: '2.0.0', on: true });
    expect(packages.info('acme.notes').update).toBeUndefined();
    expect(readFileSync(join(folder, 'packages', 'acme.notes', 'page.js'), 'utf8')).toContain('acme.notes.add');
  });

  it('holds a release whose host asks for a new address, program or folder, and applies one whose host asks for the same', async () => {
    const hosted = (version: string, asks: object, settings: object[] = []) => ({
      tag: `v${version}`,
      files: { 'manifest.json': notes(version, { host: 'host.js', asks, settings }), 'host.js': 'cadflow.log("host");' },
    });
    const folder = { id: 'acme.notes.folder', title: 'Notes folder', type: 'folder' };
    const { packages, installs, repos } = await installed(hosted('1.0.0', { network: ['api.acme.example'] }));
    repos.set('acme/notes', hosted('1.1.0', { network: ['api.acme.example'] }));
    expect(await installs.checkUpdates()).toEqual({ updated: ['acme.notes'], waiting: [], failed: [] });
    for (const [version, asks, settings, more] of [
      ['2.0.0', { network: ['api.acme.example', 'other.example'] }, [], 'The internet, at other.example only.'],
      ['3.0.0', { network: ['api.acme.example'], programs: ['git'] }, [], 'The program git'],
      ['4.0.0', { network: ['api.acme.example'] }, [folder], 'Notes folder, to read.'],
      ['5.0.0', { network: ['api.acme.example'] }, [{ ...folder, write: true }], 'Notes folder, to read and change.'],
    ] as const) {
      repos.set('acme/notes', hosted(version, asks, [...settings] as object[]));
      expect(await installs.checkUpdates()).toEqual({ updated: [], waiting: ['acme.notes'], failed: [] });
      expect(packages.info('acme.notes')).toMatchObject({ version: '1.1.0', update: { version, reaches: [expect.stringContaining(more)] } });
    }
  });

  it.each(['hash', 'truncated', 'no-archive'] as const)('leaves the installed version byte for byte after a release with a %s fault', async (fault) => {
    const { folder, packages, installs, repos } = await installed();
    const before = snapshot(join(folder, 'packages'));
    repos.set('acme/notes', { ...v11, fault });
    const result = await installs.checkUpdates();
    expect(result).toMatchObject({ updated: [], waiting: [], failed: [{ id: 'acme.notes' }] });
    expect(snapshot(join(folder, 'packages'))).toEqual(before);
    expect(packages.info('acme.notes')).toMatchObject({ version: '1.0.0', on: true });
    expect(leftovers(folder)).toEqual([]);
  });

  it('puts the installed version back when the new one cannot be moved into place', async () => {
    const { folder, packages, installs, repos, options } = await installed();
    const before = snapshot(join(folder, 'packages'));
    repos.set('acme/notes', v11);
    options.failRename = (from) => from.includes('.staging') && !from.endsWith('.previous');
    expect(await installs.checkUpdates()).toMatchObject({ updated: [], failed: [{ id: 'acme.notes', message: expect.stringContaining('in use') }] });
    expect(snapshot(join(folder, 'packages'))).toEqual(before);
    expect(packages.info('acme.notes')).toMatchObject({ version: '1.0.0' });
  });

  it('refuses a release of another package', async () => {
    const { installs, repos } = await installed();
    repos.set('acme/notes', { tag: 'v9', files: { 'manifest.json': notes('9.0.0', { id: 'acme.other', settings: [] }) } });
    expect(await installs.checkUpdates()).toMatchObject({ failed: [{ id: 'acme.notes', message: expect.stringContaining('acme.other') }] });
  });

  it('finds an update left half done by a stop, and puts the installed version back at start', async () => {
    const { folder, packages, settings, logged } = await installed();
    const staging = join(folder, '.staging');
    const aside = join(staging, 'acme.notes.0123456789ab.previous');
    renameSync(join(folder, 'packages', 'acme.notes'), aside);
    const restarted = new PackageInstalls({
      userFolder: folder,
      packages,
      settings,
      github: new GitHub({}),
      log: (_l, s, m) => logged.push(`${s}: ${m}`),
      onChange: () => {},
    });
    expect(restarted.waiting).toEqual([]);
    expect(existsSync(join(folder, 'packages', 'acme.notes', 'manifest.json'))).toBe(true);
    expect(readdirSync(staging)).toEqual([]);
  });
});

describe('removing packages', () => {
  it("removes the person's values for its settings with it", async () => {
    const { folder, packages, settings, installs } = await setUp();
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    settings.set('acme.notes.side', 'right');
    await installs.remove('acme.notes');
    expect(packages.list()).toEqual([]);
    expect(existsSync(join(folder, 'packages', 'acme.notes'))).toBe(false);
    expect(readFileSync(join(folder, 'settings.json'), 'utf8')).not.toContain('acme.notes');
    expect(settings.problems).toEqual([]);

    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    expect(settings.get('acme.notes.side')).toBe('left');
  });

  it('clears every one of its secrets, since a package installed later can take its id', async () => {
    const two = [
      { id: 'acme.notes.token', title: 'Token', type: 'secret' },
      { id: 'acme.notes.key', title: 'Key', type: 'secret' },
    ];
    const vault: Served = { tag: 'v1.0.0', files: { 'manifest.json': notes('1.0.0', { settings: two }) } };
    const { settings, secrets, installs } = await setUp(new Map([['acme/notes', vault]]));
    // As the desktop's listener does: a change is read back as it is heard.
    settings.onChange((ids) => ids.forEach((id) => settings.get(id)));
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    settings.set('acme.notes.token', 'tk-1');
    settings.set('acme.notes.key', 'k-1');
    await installs.remove('acme.notes');
    expect([...secrets.kept.keys()]).toEqual([]);
  });

  it('keeps the package, its folder and its values when its secrets cannot be cleared, so removing it again clears them', async () => {
    const vault: Served = {
      tag: 'v1.0.0',
      files: { 'manifest.json': notes('1.0.0', { settings: [side, { id: 'acme.notes.token', title: 'Token', type: 'secret' }] }) },
    };
    const { folder, packages, settings, secrets, installs } = await setUp(new Map([['acme/notes', vault]]));
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    settings.set('acme.notes.side', 'right');
    settings.set('acme.notes.token', 'tk-1');
    const { forget } = secrets;
    secrets.forget = () => {
      throw new Error('The key store is locked.');
    };
    await expect(installs.remove('acme.notes')).rejects.toMatchObject({
      code: 'not-saved',
      message: expect.stringContaining('Acme notes is not removed: The key store is locked. Removing it again tries again.'),
    });
    expect(packages.info('acme.notes').on).toBe(true);
    expect(settings.get('acme.notes.side')).toBe('right');
    expect(existsSync(join(folder, 'packages', 'acme.notes', 'manifest.json'))).toBe(true);
    expect(leftovers(folder)).toEqual([]);
    secrets.forget = forget;
    await installs.remove('acme.notes');
    expect(packages.entry('acme.notes')).toBeUndefined();
    expect([...secrets.kept.keys()]).toEqual([]);
  });

  it('keeps the package and its secrets when its values cannot be cleared, so removing it again clears both', async () => {
    const vault: Served = {
      tag: 'v1.0.0',
      files: { 'manifest.json': notes('1.0.0', { settings: [side, { id: 'acme.notes.token', title: 'Token', type: 'secret' }] }) },
    };
    const { folder, packages, settings, secrets, installs } = await setUp(new Map([['acme/notes', vault]]));
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    settings.set('acme.notes.side', 'right');
    settings.set('acme.notes.token', 'tk-1');
    // A mistake the person made in settings.json stops cadflow changing it.
    const good = readFileSync(join(folder, 'settings.json'), 'utf8');
    writeFileSync(join(folder, 'settings.json'), `${good.trimEnd()} x`);
    await expect(installs.remove('acme.notes')).rejects.toMatchObject({ code: 'not-saved', message: expect.stringContaining('Acme notes is not removed') });
    expect(packages.info('acme.notes').on).toBe(true);
    expect(settings.secret('acme.notes.token')).toBe('tk-1');
    writeFileSync(join(folder, 'settings.json'), good);
    settings.load();
    await installs.remove('acme.notes');
    expect(packages.entry('acme.notes')).toBeUndefined();
    expect([...secrets.kept.keys()]).toEqual([]);
    expect(readFileSync(join(folder, 'settings.json'), 'utf8')).not.toContain('acme.notes.side');
  });

  it('keeps the package and its secrets when packages.json cannot be saved, so removing it again finishes', async () => {
    const vault: Served = {
      tag: 'v1.0.0',
      files: { 'manifest.json': notes('1.0.0', { settings: [{ id: 'acme.notes.token', title: 'Token', type: 'secret' }] }) },
    };
    const { folder, packages, settings, secrets, installs } = await setUp(new Map([['acme/notes', vault]]));
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    settings.set('acme.notes.token', 'tk-1');
    const good = readFileSync(join(folder, 'packages.json'), 'utf8');
    writeFileSync(join(folder, 'packages.json'), '{ "on": [ }');
    await expect(installs.remove('acme.notes')).rejects.toMatchObject({
      code: 'not-saved',
      message: expect.stringMatching(/^Acme notes is not removed: .* Removing it again tries again\.$/),
    });
    expect(packages.entry('acme.notes')).toBeDefined();
    expect([...secrets.kept.keys()]).toEqual(['acme.notes.token']);
    writeFileSync(join(folder, 'packages.json'), good);
    packages.load();
    await installs.remove('acme.notes');
    expect(packages.entry('acme.notes')).toBeUndefined();
    expect([...secrets.kept.keys()]).toEqual([]);
  });

  it('keeps a picked folder that is off, and its secrets, when its secrets cannot be cleared', async () => {
    const { folder, packages, settings, secrets, installs } = await setUp();
    const mine = mkdtempSync(join(tmpdir(), 'cadflow-mine-'));
    writeFileSync(join(mine, 'manifest.json'), notes('0.1.0', { settings: [{ id: 'acme.notes.token', title: 'Token', type: 'secret' }] }));
    await installs.install(mine);
    await installs.agree('acme.notes');
    settings.set('acme.notes.token', 'tk-1');
    packages.turnOff('acme.notes');
    const before = readFileSync(join(folder, 'packages.json'), 'utf8');
    const { forget } = secrets;
    secrets.forget = () => {
      throw new Error('The key store is locked.');
    };
    await expect(installs.remove('acme.notes')).rejects.toMatchObject({ code: 'not-saved' });
    expect(readFileSync(join(folder, 'packages.json'), 'utf8')).toBe(before);
    expect(packages.entry('acme.notes')?.path).toBe(mine);
    expect([...secrets.kept.keys()]).toEqual(['acme.notes.token']);
    secrets.forget = forget;
    await installs.remove('acme.notes');
    expect(packages.list()).toEqual([]);
    expect([...secrets.kept.keys()]).toEqual([]);
  });

  it('puts back a folder it could not move back before the next piece of work, so removing it again finishes', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    set.settings.set('acme.notes.side', 'right');
    const good = readFileSync(join(set.folder, 'settings.json'), 'utf8');
    writeFileSync(join(set.folder, 'settings.json'), `${good.trimEnd()} x`);
    set.options.failRename = (from) => from.endsWith('.previous');
    await expect(set.installs.remove('acme.notes')).rejects.toMatchObject({
      code: 'not-saved',
      message: expect.stringMatching(/puts it back as soon as it can\. Removing it again tries again\.$/),
    });
    // It is on again in packages.json, its folder still set aside.
    expect(set.packages.list().map((p) => p.id)).toEqual(['acme.notes']);
    set.options.failRename = () => false;
    writeFileSync(join(set.folder, 'settings.json'), good);
    set.settings.load();
    await set.installs.remove('acme.notes');
    expect(set.packages.list()).toEqual([]);
    expect(existsSync(join(set.folder, 'packages', 'acme.notes'))).toBe(false);
    expect(readFileSync(join(set.folder, 'settings.json'), 'utf8')).not.toContain('acme.notes.side');
    expect(leftovers(set.folder)).toEqual([]);
  });

  it('clears a secret its folder no longer declares', async () => {
    const { packages, settings, secrets, installs } = await setUp();
    const mine = mkdtempSync(join(tmpdir(), 'cadflow-mine-'));
    const token = { id: 'acme.notes.token', title: 'Token', type: 'secret' };
    writeFileSync(join(mine, 'manifest.json'), notes('0.1.0', { settings: [token, { id: 'acme.notes.old', title: 'Old', type: 'secret' }] }));
    await installs.install(mine);
    await installs.agree('acme.notes');
    settings.set('acme.notes.old', 'tk-old');
    writeFileSync(join(mine, 'manifest.json'), notes('0.1.1', { settings: [token] }));
    packages.load();
    await installs.remove('acme.notes');
    expect([...secrets.kept.keys()]).toEqual([]);
  });

  it('forgets a folder loaded in place without deleting it', async () => {
    const { folder, packages, installs } = await setUp();
    const mine = mkdtempSync(join(tmpdir(), 'cadflow-mine-'));
    mkdirSync(join(mine, 'data'));
    writeFileSync(join(mine, 'manifest.json'), notes('0.1.0'));
    await installs.install(mine);
    await installs.agree('acme.notes');
    await installs.remove('acme.notes');
    expect(packages.list()).toEqual([]);
    expect(existsSync(join(mine, 'manifest.json'))).toBe(true);
    expect(readFileSync(join(folder, 'packages.json'), 'utf8')).not.toContain('cadflow-mine');
  });

  it('removes a package with no values in settings.json while that file has a mistake, and leaves the file alone', async () => {
    const { folder, packages, installs } = await setUp();
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    writeFileSync(join(folder, 'settings.json'), '{ "tabs.restore": false, }}');
    await installs.remove('acme.notes');
    expect(packages.entry('acme.notes')).toBeUndefined();
    expect(readFileSync(join(folder, 'settings.json'), 'utf8')).toBe('{ "tabs.restore": false, }}');
  });

  it('refuses to remove a package that is not there', async () => {
    const { installs } = await setUp();
    await expect(installs.remove('acme.none')).rejects.toMatchObject({ code: 'package-not-found' });
  });
});

describe('searching', () => {
  it('marks the repositories whose package is installed', async () => {
    const { installs } = await setUp();
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    expect(await installs.search('notes')).toEqual([
      { repo: 'Acme/Notes', description: '', stars: 2, installed: true },
      { repo: 'acme/other', description: '', stars: 2, installed: false },
    ]);
  });
});

describe('council round 1', () => {
  it('installs only the release the person reviewed', async () => {
    const { installs, repos } = await setUp();
    const review = await installs.install('acme/notes');
    repos.set('acme/notes', v2);
    await expect(installs.install('acme/notes')).rejects.toMatchObject({ code: 'waiting' });
    await expect(installs.agree('acme.notes', 'not-this-one')).rejects.toMatchObject({ code: 'changed' });
    expect(await installs.agree('acme.notes', review.review)).toMatchObject({ version: '1.0.0' });
  });

  it('refuses a picked folder that changed after the review', async () => {
    const { packages, installs } = await setUp();
    const mine = mkdtempSync(join(tmpdir(), 'cadflow-mine-'));
    writeFileSync(join(mine, 'manifest.json'), notes('0.1.0'));
    await installs.install(mine);
    writeFileSync(join(mine, 'manifest.json'), notes('0.2.0'));
    await expect(installs.agree('acme.notes')).rejects.toMatchObject({ code: 'changed' });
    expect(packages.list()).toEqual([]);
    expect(installs.waiting.map((p) => p.version)).toEqual(['0.2.0']);
  });

  it('never deletes a picked folder, even when another folder has its id', async () => {
    const { folder, packages, installs } = await setUp();
    const mine = mkdtempSync(join(tmpdir(), 'cadflow-mine-'));
    writeFileSync(join(mine, 'manifest.json'), notes('0.1.0'));
    await installs.install(mine);
    await installs.agree('acme.notes');
    mkdirSync(join(folder, 'packages', 'copy'), { recursive: true });
    writeFileSync(join(folder, 'packages', 'copy', 'manifest.json'), notes('0.1.0'));
    packages.load();
    // While the two clash, the picked folder's row is known by its path.
    expect(packages.info(mine)).toMatchObject({ state: 'invalid', source: { type: 'folder', path: mine } });
    await installs.remove(mine);
    expect(existsSync(join(mine, 'manifest.json'))).toBe(true);
  });

  it('refuses a package whose id nests with an installed one', async () => {
    const { installs, packages } = await setUp(
      new Map([
        ['acme/notes', v1],
        ['acme/base', { tag: 'v1', files: { 'manifest.json': JSON.stringify({ id: 'acme', name: 'Acme', version: '1.0.0', developer: 'Acme' }) } }],
      ]),
    );
    await installs.install('acme/base');
    await installs.agree('acme');
    await expect(installs.install('acme/notes')).rejects.toMatchObject({ code: 'installed', message: expect.stringContaining('acme') });
    expect(packages.info('acme').state).toBe('on');
  });

  it('installs nothing when it cannot also turn the package on', async () => {
    const { folder, installs } = await setUp();
    writeFileSync(join(folder, 'packages.json'), '{ "on": [ }');
    const before = userFiles(folder);
    await installs.install('acme/notes');
    await expect(installs.agree('acme.notes')).rejects.toMatchObject({ code: 'not-saved' });
    expect(userFiles(folder)).toEqual(before);
    expect(installs.waiting.map((p) => p.id)).toEqual(['acme.notes']);
  });

  it('clears a value under its id that no other listed package owns', async () => {
    const { folder, settings, installs } = await setUp(
      new Map([
        [
          'acme/base',
          {
            tag: 'v1',
            files: {
              'manifest.json': JSON.stringify({
                id: 'acme',
                name: 'Acme',
                version: '1.0.0',
                developer: 'Acme',
                settings: [{ id: 'acme.size', title: 'Size', type: 'text', default: 'a' }],
              }),
            },
          },
        ],
      ]),
    );
    writeFileSync(join(folder, 'settings.json'), '{ "acme.notes.side": "right" }');
    settings.load();
    await installs.install('acme/base');
    await installs.agree('acme');
    settings.set('acme.size', 'b');
    await installs.remove('acme');
    const text = readFileSync(join(folder, 'settings.json'), 'utf8');
    expect(text).not.toContain('acme.notes.side');
    expect(text).not.toContain('acme.size');
  });

  it('puts the installed version back even when the folder is busy for a moment', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    const before = snapshot(join(set.folder, 'packages'));
    set.repos.set('acme/notes', v11);
    let busy = 1;
    set.options.failRename = (from) => {
      if (from.includes('.staging') && !from.endsWith('.previous')) return true;
      if (from.endsWith('.previous') && busy-- > 0) return true;
      return false;
    };
    expect((await set.installs.checkUpdates()).failed.map((f) => f.id)).toEqual(['acme.notes']);
    expect(snapshot(join(set.folder, 'packages'))).toEqual(before);
  });

  it('offers a declined update again at the next check', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    set.repos.set('acme/notes', v2);
    expect((await set.installs.checkUpdates()).waiting).toEqual(['acme.notes']);
    set.installs.decline('acme.notes');
    expect((await set.installs.checkUpdates()).waiting).toEqual(['acme.notes']);
  });
});

describe('council round 2', () => {
  it('applies only the update the person reviewed, even when a release reuses its version', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    set.repos.set('acme/notes', v2);
    await set.installs.checkUpdates();
    const seen = set.packages.info('acme.notes').update!.review;
    set.repos.set('acme/notes', { tag: 'v2.0.0-again', files: { ...v2.files, 'page.js': 'cadflow.log("other");' } });
    await set.installs.checkUpdates();
    expect(set.packages.info('acme.notes').update).toMatchObject({ version: '2.0.0' });
    await expect(set.installs.agree('acme.notes', seen)).rejects.toMatchObject({ code: 'changed' });
    expect(await set.installs.agree('acme.notes', set.packages.info('acme.notes').update!.review)).toMatchObject({ version: '2.0.0' });
  });

  it('leaves settings.json and packages.json as they were when an install is taken back', async () => {
    const { folder, installs } = await setUp();
    writeFileSync(join(folder, 'settings.json'), '{ "acme.notes.side": "right" }\n');
    const mine = mkdtempSync(join(tmpdir(), 'cadflow-mine-'));
    writeFileSync(
      join(mine, 'manifest.json'),
      notes('0.1.0', {
        needs: [{ id: 'acme.views' }],
        settings: [
          {
            id: 'acme.notes.edge',
            title: 'Edge',
            type: 'choice',
            options: [
              { value: 'left', label: 'Left' },
              { value: 'right', label: 'Right' },
            ],
            default: 'left',
          },
        ],
      }),
    );
    const settingsBefore = readFileSync(join(folder, 'settings.json'), 'utf8');
    await installs.install(mine);
    await expect(installs.agree('acme.notes')).rejects.toMatchObject({ code: 'needs' });
    expect(readFileSync(join(folder, 'settings.json'), 'utf8')).toBe(settingsBefore);
    expect(existsSync(join(folder, 'packages.json'))).toBe(false);
  });

  it('removes the values of settings an earlier version dropped', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    set.settings.set('acme.notes.side', 'right');
    set.repos.set('acme/notes', { tag: 'v1.5.0', files: { 'manifest.json': notes('1.5.0', { settings: [] }) } });
    expect((await set.installs.checkUpdates()).updated).toEqual(['acme.notes']);
    await set.installs.remove('acme.notes');
    expect(readFileSync(join(set.folder, 'settings.json'), 'utf8')).not.toContain('acme.notes.side');
  });

  it('puts the version before back in the same run when every retry failed, and says so', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    const before = snapshot(join(set.folder, 'packages'));
    set.repos.set('acme/notes', v11);
    let refusals = 0;
    set.options.failRename = (from) => from.includes('.staging') && (!from.endsWith('.previous') || refusals++ < 5);
    const { failed } = await set.installs.checkUpdates();
    expect(failed[0]?.message).toMatch(/puts it back/);
    expect(failed[0]?.message).not.toMatch(/Nothing changed/);
    set.options.failRename = () => false;
    // The next piece of work puts it back first.
    set.repos.set('acme/notes', v1);
    await set.installs.checkUpdates();
    expect(snapshot(join(set.folder, 'packages'))).toEqual(before);
  });

  it('never brings back a version whose replacement or removal finished', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    await set.installs.remove('acme.notes');
    const staging = join(set.folder, '.staging');
    mkdirSync(join(staging, 'acme.notes.0123456789ab.previous'), { recursive: true });
    writeFileSync(join(staging, 'acme.notes.0123456789ab.previous', 'manifest.json'), notes('0.9.0'));
    writeFileSync(join(staging, 'acme.notes.0123456789ab.previous.done'), '');
    expect(
      new PackageInstalls({ userFolder: set.folder, packages: set.packages, settings: set.settings, github: new GitHub({}), log: () => {}, onChange: () => {} })
        .waiting,
    ).toEqual([]);
    expect(existsSync(join(set.folder, 'packages', 'acme.notes'))).toBe(false);
    expect(leftovers(set.folder)).toEqual([]);
  });
});

describe('council round 3', () => {
  it('agrees only to the folder reviewed, not a copy elsewhere', async () => {
    const { installs } = await setUp();
    const [a, b] = [mkdtempSync(join(tmpdir(), 'cadflow-mine-')), mkdtempSync(join(tmpdir(), 'cadflow-mine-'))];
    for (const dir of [a, b]) writeFileSync(join(dir, 'manifest.json'), notes('0.1.0'));
    const seen = (await installs.install(a)).review;
    installs.decline('acme.notes');
    await installs.install(b);
    await expect(installs.agree('acme.notes', seen)).rejects.toMatchObject({ code: 'changed' });
  });

  it('checks a package can be turned on before anything is placed', async () => {
    const set = await setUp(new Map([['acme/notes', { tag: 'v1', files: { 'manifest.json': notes('0.1.0', { needs: [{ id: 'acme.views' }] }) } }]]));
    await set.installs.install('acme/notes');
    const renames = set.renames();
    await expect(set.installs.agree('acme.notes')).rejects.toMatchObject({ code: 'needs' });
    expect(set.renames()).toBe(renames);
  });

  it("clears every setting under its id, even with its manifest unreadable, and leaves another package's", async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    // A package packages.json names, though its folder is gone, keeps the values under its id.
    const json = JSON.parse(readFileSync(join(set.folder, 'packages.json'), 'utf8').replace(/^\/\/.*$/m, ''));
    writeFileSync(join(set.folder, 'packages.json'), JSON.stringify({ ...json, on: [...json.on, 'acme.notes.extra'] }));
    writeFileSync(
      join(set.folder, 'settings.json'),
      '{ "acme.notes.side": "right", "acme.notes.gone": 1, "acme.notes.extra.size": 2, "acme.notesy.view": 3, "globex.size": 4 }',
    );
    set.settings.load();
    writeFileSync(join(set.folder, 'packages', 'acme.notes', 'manifest.json'), '{ "id": "acme.notes" }');
    set.packages.load();
    await set.installs.remove('acme.notes');
    expect(existsSync(join(set.folder, 'packages', 'acme.notes'))).toBe(false);
    expect(Object.keys(JSON.parse(readFileSync(join(set.folder, 'settings.json'), 'utf8')))).toEqual([
      'acme.notes.extra.size',
      'acme.notesy.view',
      'globex.size',
    ]);
  });

  it('keeps a version it could not put back at start, and leaves reading packages to the start', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    const aside = join(set.folder, '.staging', 'acme.notes.0123456789ab.previous');
    renameSync(join(set.folder, 'packages', 'acme.notes'), aside);
    let changes = 0;
    const options = {
      userFolder: set.folder,
      packages: set.packages,
      settings: set.settings,
      github: new GitHub({}),
      log: () => {},
      onChange: () => changes++,
    };
    expect(
      new PackageInstalls({
        ...options,
        rename: () => {
          throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
        },
      }).waiting,
    ).toEqual([]);
    expect(existsSync(aside)).toBe(true);
    expect(new PackageInstalls(options).waiting).toEqual([]);
    expect(existsSync(join(set.folder, 'packages', 'acme.notes', 'manifest.json'))).toBe(true);
    expect(changes).toBe(0);
  });
});

describe('council round 4', () => {
  const needsBack = (id: string, other: string, optional: boolean) =>
    JSON.stringify({ id, name: id, version: '1.0.0', developer: 'Acme', needs: [{ id: other, optional }] });

  it('takes back only its own entry in packages.json when turning on fails after the checks', async () => {
    const { folder, packages, installs } = await setUp();
    const b = mkdtempSync(join(tmpdir(), 'cadflow-b-'));
    writeFileSync(join(b, 'manifest.json'), needsBack('acme.b', 'acme.a', true));
    await installs.install(b);
    await installs.agree('acme.b');
    const a = mkdtempSync(join(tmpdir(), 'cadflow-a-'));
    writeFileSync(join(a, 'manifest.json'), needsBack('acme.a', 'acme.b', false));
    await installs.install(a);
    // A loop of needs passes the checks before placing, and turning on refuses it.
    await expect(installs.agree('acme.a')).rejects.toMatchObject({ code: 'needs' });
    const text = readFileSync(join(folder, 'packages.json'), 'utf8');
    expect(text).toContain(JSON.stringify(b).slice(1, -1));
    expect(text).not.toContain(JSON.stringify(a).slice(1, -1));
    expect(packages.info('acme.b').on).toBe(true);
  });

  it('keeps the package and its folder when a removal cannot save packages.json', async () => {
    const { folder, installs } = await setUp();
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    const before = userFiles(folder);
    writeFileSync(join(folder, 'packages.json'), `${before.json!.trimEnd()} x`);
    const broken = userFiles(folder);
    await expect(installs.remove('acme.notes')).rejects.toMatchObject({ code: 'not-saved' });
    expect(userFiles(folder)).toEqual(broken);
    expect(leftovers(folder)).toEqual([]);
  });

  it('removes a package whose id is a name objects already have', async () => {
    const { packages, installs } = await setUp();
    const mine = mkdtempSync(join(tmpdir(), 'cadflow-mine-'));
    writeFileSync(join(mine, 'manifest.json'), JSON.stringify({ id: 'constructor', name: 'C', version: '1.0.0', developer: 'Acme' }));
    await installs.install(mine);
    await installs.agree('constructor');
    await installs.remove('constructor');
    expect(packages.list()).toEqual([]);
  });

  it('keeps the package when its settings cannot be cleared, so removing it again clears them', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    set.settings.set('acme.notes.side', 'right');
    const good = readFileSync(join(set.folder, 'settings.json'), 'utf8');
    writeFileSync(join(set.folder, 'settings.json'), `${good.trimEnd()} x`);
    await expect(set.installs.remove('acme.notes')).rejects.toMatchObject({ code: 'not-saved', message: expect.stringContaining('Acme notes is not removed') });
    expect(set.packages.entry('acme.notes')).toBeDefined();
    writeFileSync(join(set.folder, 'settings.json'), good);
    set.settings.load();
    await set.installs.remove('acme.notes');
    expect(set.packages.entry('acme.notes')).toBeUndefined();
    expect(readFileSync(join(set.folder, 'settings.json'), 'utf8')).not.toContain('acme.notes.side');
  });
});

describe('council round 5', () => {
  const needsBack = (id: string, other: string, optional: boolean) =>
    JSON.stringify({ id, name: id, version: '1.0.0', developer: 'Acme', needs: [{ id: other, optional }] });

  it('keeps what packages.json says about a package when its install is taken back', async () => {
    const { folder, packages, installs } = await setUp();
    const b = mkdtempSync(join(tmpdir(), 'cadflow-b-'));
    writeFileSync(join(b, 'manifest.json'), needsBack('acme.b', 'acme.a', true));
    await installs.install(b);
    await installs.agree('acme.b');
    const json = JSON.parse(readFileSync(join(folder, 'packages.json'), 'utf8').replace(/^\/\/.*$/m, ''));
    writeFileSync(join(folder, 'packages.json'), JSON.stringify({ ...json, outside: ['acme.a'] }));
    packages.load();
    const a = mkdtempSync(join(tmpdir(), 'cadflow-a-'));
    writeFileSync(join(a, 'manifest.json'), needsBack('acme.a', 'acme.b', false));
    await installs.install(a);
    await expect(installs.agree('acme.a')).rejects.toMatchObject({ code: 'needs' });
    expect(JSON.parse(readFileSync(join(folder, 'packages.json'), 'utf8')).outside).toEqual(['acme.a']);
  });

  it('leaves a package on, and allowed outside, when its folder cannot be moved to remove it', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    const json = JSON.parse(readFileSync(join(set.folder, 'packages.json'), 'utf8').replace(/^\/\/.*$/m, ''));
    writeFileSync(join(set.folder, 'packages.json'), JSON.stringify({ ...json, outside: ['acme.notes'] }));
    set.packages.load();
    set.options.failRename = (_from, to) => to.endsWith('.previous');
    await expect(set.installs.remove('acme.notes')).rejects.toMatchObject({
      code: 'not-saved',
      message: expect.stringContaining('Removing it again tries again'),
    });
    expect(set.packages.info('acme.notes')).toMatchObject({ on: true, outside: true });
  });
});

describe('council round 6', () => {
  const doc = 'https://cad.onshape.com/documents/0123456789abcdef01234567/w/0123456789abcdef01234567/e/0123456789abcdef01234567';
  type Sent = { type: string; packages?: { id: string; revision: number }[] };
  const tab = (packages: Packages, sent: Sent[]) => {
    packages.pages.attach({ id: 1, url: () => doc, going: () => null, send: (message) => sent.push(message as never), awake: () => {} });
    packages.pages.receive(1, { type: 'hello' });
  };

  it('starts a package that needs the one being installed only once that one is there', async () => {
    const { packages, installs } = await setUp();
    const b = mkdtempSync(join(tmpdir(), 'cadflow-b-'));
    writeFileSync(
      join(b, 'manifest.json'),
      JSON.stringify({ id: 'acme.b', name: 'B', version: '1.0.0', developer: 'Acme', page: 'page.js', needs: [{ id: 'acme.a', optional: true }] }),
    );
    writeFileSync(join(b, 'page.js'), 'cadflow.log(1);');
    await installs.install(b);
    await installs.agree('acme.b');
    const sent: Sent[] = [];
    tab(packages, sent);
    const a = mkdtempSync(join(tmpdir(), 'cadflow-a-'));
    writeFileSync(join(a, 'manifest.json'), JSON.stringify({ id: 'acme.a', name: 'A', version: '1.0.0', developer: 'Acme', page: 'page.js' }));
    writeFileSync(join(a, 'page.js'), 'cadflow.log(2);');
    await installs.install(a);
    await installs.agree('acme.a');
    const lists = sent.filter((m) => m.type === 'packages').map((m) => m.packages!.map((p) => `${p.id}@${p.revision}`));
    const first = lists[0]!.find((p) => p.startsWith('acme.b@'));
    // B starts again only together with A, and does start again once A is there.
    const restartedAlone = lists.filter((list) => list.find((p) => p.startsWith('acme.b@')) !== first && !list.some((p) => p.startsWith('acme.a@')));
    expect(restartedAlone).toEqual([]);
    expect(lists.at(-1)!.map((p) => p.split('@')[0])).toEqual(['acme.b', 'acme.a']);
    expect(lists.at(-1)![0]).not.toBe(first);
  });

  it('leaves open tabs alone when a removal cannot move the folder', async () => {
    const set = await setUp(new Map([['acme/notes', v2]]));
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    const sent: Sent[] = [];
    tab(set.packages, sent);
    set.options.failRename = (_from, to) => to.endsWith('.previous');
    await expect(set.installs.remove('acme.notes')).rejects.toMatchObject({ code: 'not-saved' });
    expect(
      sent
        .filter((m) => m.type === 'packages')
        .at(-1)
        ?.packages?.map((p) => p.id),
    ).toContain('acme.notes');
  });

  it('keeps a waiting update when a removal cannot finish', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    set.repos.set('acme/notes', v2);
    await set.installs.checkUpdates();
    set.options.failRename = (_from, to) => to.endsWith('.previous');
    await expect(set.installs.remove('acme.notes')).rejects.toMatchObject({ code: 'not-saved' });
    expect(set.packages.info('acme.notes').update?.version).toBe('2.0.0');
  });
});

describe('council round 7', () => {
  const doc = 'https://cad.onshape.com/documents/0123456789abcdef01234567/w/0123456789abcdef01234567/e/0123456789abcdef01234567';
  type Sent = { type: string; name?: string; packages?: { id: string; revision: number }[] };
  const tab = (packages: Packages, record: string[]) => {
    packages.pages.attach({
      id: 1,
      url: () => doc,
      going: () => null,
      send: (message) => {
        const m = message as Sent & { event?: { package: string; on: boolean } };
        if (m.type === 'event') record.push(`event ${m.event?.package} ${m.event?.on}`);
        if (m.type === 'packages') record.push(`packages ${m.packages!.map((p) => `${p.id}@${p.revision}`).join(',')}`);
      },
      awake: () => {},
    });
    packages.pages.receive(1, { type: 'hello' });
    packages.pages.receive(1, { type: 'listening', listeners: [{ name: 'package.changed', filter: null }] });
  };
  const folderPackage = (id: string, extra: object = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'cadflow-p-'));
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ id, name: id, version: '1.0.0', developer: 'Acme', page: 'page.js', ...extra }));
    writeFileSync(join(dir, 'page.js'), 'cadflow.log(1);');
    return dir;
  };

  it('stops a removed package in place in a page before telling it the package went', async () => {
    const set = await setUp(new Map([['acme/notes', v2]]));
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    await set.installs.install(folderPackage('acme.keep'));
    await set.installs.agree('acme.keep');
    const record: string[] = [];
    tab(set.packages, record);
    record.length = 0;
    await set.installs.remove('acme.notes');
    const stopped = record.findIndex((line) => line.startsWith('packages') && !line.includes('acme.notes'));
    expect(stopped).toBeGreaterThanOrEqual(0);
    expect(record.indexOf('event acme.notes false')).toBeGreaterThan(stopped);
  });

  it('changes nothing in a tab when a removal ends restored', async () => {
    const set = await setUp(new Map([['acme/notes', v2]]));
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    await set.installs.install(folderPackage('acme.b', { needs: [{ id: 'acme.notes', optional: true }] }));
    await set.installs.agree('acme.b');
    const record: string[] = [];
    tab(set.packages, record);
    record.length = 0;
    set.options.failRename = (_from, to) => to.endsWith('.previous');
    await expect(set.installs.remove('acme.notes')).rejects.toMatchObject({ code: 'not-saved' });
    expect(record.filter((r) => r !== 'packages acme.notes@' && !r.startsWith('packages'))).toEqual([]);
    const lists = new Set(record.filter((r) => r.startsWith('packages')));
    expect(lists.size).toBeLessThanOrEqual(1);
  });

  it('leaves a package that needs one being installed running when that install is refused', async () => {
    const { folder, packages, installs } = await setUp();
    await installs.install(folderPackage('acme.b', { needs: [{ id: 'acme.a', optional: true }] }));
    await installs.agree('acme.b');
    const json = JSON.parse(readFileSync(join(folder, 'packages.json'), 'utf8').replace(/^\/\/.*$/m, ''));
    writeFileSync(join(folder, 'packages.json'), JSON.stringify({ ...json, on: [...json.on, 'acme.a'] }));
    packages.load();
    const record: string[] = [];
    tab(packages, record);
    record.length = 0;
    await installs.install(folderPackage('acme.a', { needs: [{ id: 'acme.b', optional: true }] }));
    await expect(installs.agree('acme.a')).rejects.toMatchObject({ code: 'needs' });
    expect(record.filter((r) => r.startsWith('packages') && !r.includes('acme.b@'))).toEqual([]);
  });

  it('says once what state a removal left when it cannot even make the staging folder', async () => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    rmSync(join(set.folder, '.staging'), { recursive: true, force: true });
    writeFileSync(join(set.folder, '.staging'), 'a file where the folder goes');
    await expect(set.installs.remove('acme.notes')).rejects.toMatchObject({ code: 'not-saved' });
    expect(set.packages.info('acme.notes').on).toBe(true);
  });
});

describe('updates come only from the repository installed from', () => {
  const recordOf = (folder: string) =>
    JSON.parse(readFileSync(join(folder, 'packages', 'acme.notes', 'cadflow-release.json'), 'utf8')) as Record<string, unknown>;
  async function installed() {
    const set = await setUp(new Map([['acme/notes', { ...v1, repositoryId: 7 }]]));
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    return set;
  }

  it("records GitHub's id for the repository at install", async () => {
    const { folder } = await installed();
    expect(recordOf(folder)).toMatchObject({ repo: 'acme/notes', repositoryId: 7 });
  });

  it('applies an update from the same repository, and keeps its id', async () => {
    const { folder, packages, installs, repos } = await installed();
    repos.set('acme/notes', { ...v11, repositoryId: 7 });
    expect(await installs.checkUpdates()).toEqual({ updated: ['acme.notes'], waiting: [], failed: [] });
    expect(packages.info('acme.notes')).toMatchObject({ version: '1.1.0' });
    expect(recordOf(folder)).toMatchObject({ tag: 'v1.1.0', repositoryId: 7 });
  });

  it('refuses an update from another repository at the same address, and says so until the repository is back', async () => {
    const { folder, packages, installs, repos, server } = await installed();
    const before = snapshot(join(folder, 'packages'));
    repos.set('acme/notes', { ...v11, repositoryId: 8 });
    const notice = 'Acme notes was not updated: the repository at acme/notes is no longer the one it was installed from. The installed version keeps working.';
    expect(await installs.checkUpdates()).toEqual({ updated: [], waiting: [], failed: [{ id: 'acme.notes', message: notice }] });
    expect(packages.info('acme.notes')).toMatchObject({ version: '1.0.0', on: true, refused: notice });
    expect(snapshot(join(folder, 'packages'))).toEqual(before);
    expect(server.downloads).toEqual(['acme/notes v1.0.0']);
    expect(leftovers(folder)).toEqual([]);
    // Asked again, it is refused again; once the address holds the repository again, it updates.
    expect((await installs.checkUpdates()).failed).toHaveLength(1);
    repos.set('acme/notes', { ...v11, repositoryId: 7 });
    expect(await installs.checkUpdates()).toEqual({ updated: ['acme.notes'], waiting: [], failed: [] });
    expect(packages.info('acme.notes').refused).toBeUndefined();
  });

  it('forgets a refusal when the package is removed', async () => {
    const { packages, installs, repos } = await installed();
    repos.set('acme/notes', { ...v11, repositoryId: 8 });
    await installs.checkUpdates();
    await installs.remove('acme.notes');
    repos.set('acme/notes', { ...v1, repositoryId: 7 });
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    expect(packages.info('acme.notes').refused).toBeUndefined();
  });

  it('follows a renamed repository, whose old address GitHub redirects to the same id', async () => {
    const { packages, installs, repos, server } = await installed();
    repos.delete('acme/notes');
    repos.set('acme/jotter', { ...v11, repositoryId: 7 });
    server.moved.set('acme/notes', 7);
    expect(await installs.checkUpdates()).toEqual({ updated: ['acme.notes'], waiting: [], failed: [] });
    expect(packages.info('acme.notes')).toMatchObject({ version: '1.1.0' });
  });

  it("refuses another repository at the address even when its release is broken, and reads releases only by the installed repository's id", async () => {
    const { packages, installs, repos, server } = await installed();
    repos.set('acme/notes', { ...v11, repositoryId: 8, fault: 'no-archive' });
    const result = await installs.checkUpdates();
    expect(result.failed).toEqual([{ id: 'acme.notes', message: expect.stringContaining('no longer the one it was installed from') }]);
    expect(packages.info('acme.notes').refused).toContain('no longer the one it was installed from');
    expect(server.downloads).toEqual(['acme/notes v1.0.0']);
  });

  it('tells the screen when a notice goes, even when nothing else changed', async () => {
    const { packages, installs, repos, changes } = await installed();
    repos.set('acme/notes', { ...v11, repositoryId: 8 });
    await installs.checkUpdates();
    const before = changes();
    repos.set('acme/notes', { ...v1, repositoryId: 7 });
    expect(await installs.checkUpdates()).toEqual({ updated: [], waiting: [], failed: [] });
    expect(packages.info('acme.notes').refused).toBeUndefined();
    expect(changes()).toBe(before + 1);
  });

  it('refuses an update while another repository answers at the address, even when the one installed from still has releases under a new name', async () => {
    const { folder, packages, installs, repos, server } = await installed();
    const before = snapshot(join(folder, 'packages'));
    repos.delete('acme/notes');
    repos.set('acme/jotter', { ...v11, repositoryId: 7 });
    repos.set('acme/notes', { ...v2, repositoryId: 8 });
    expect((await installs.checkUpdates()).failed).toEqual([{ id: 'acme.notes', message: expect.stringContaining('no longer the one it was installed from') }]);
    expect(packages.info('acme.notes')).toMatchObject({ version: '1.0.0', refused: expect.stringContaining('acme/notes') });
    expect(snapshot(join(folder, 'packages'))).toEqual(before);
    expect(server.downloads).toEqual(['acme/notes v1.0.0']);
  });

  it('refuses an update that waited for the person when another repository has taken the address since', async () => {
    const { folder, packages, installs, repos } = await installed();
    repos.set('acme/notes', { ...v2, repositoryId: 7 });
    expect(await installs.checkUpdates()).toMatchObject({ waiting: ['acme.notes'] });
    const before = snapshot(join(folder, 'packages'));
    repos.delete('acme/notes');
    repos.set('acme/jotter', { ...v2, repositoryId: 7 });
    repos.set('acme/notes', { ...v1, repositoryId: 8 });
    await expect(installs.agree('acme.notes')).rejects.toMatchObject({ code: 'other-repository' });
    expect(snapshot(join(folder, 'packages'))).toEqual(before);
    expect(packages.info('acme.notes')).toMatchObject({ version: '1.0.0', refused: expect.stringContaining('no longer the one it was installed from') });
    expect(packages.info('acme.notes').update).toBeUndefined();
    expect(leftovers(folder)).toEqual([]);
  });

  it('tells outside control why a waiting update was refused, by its own code', async () => {
    const { installs, repos } = await installed();
    repos.set('acme/notes', { ...v2, repositoryId: 7 });
    await installs.checkUpdates();
    repos.set('acme/notes', { ...v2, repositoryId: 8 });
    const operations = new Operations();
    operations.handle(packagesAgree, async ({ id, review }) => ({ package: await installs.agree(id, review) }));
    await expect(operations.call('packages.agree', { id: 'acme.notes' }, { access: 'full', via: 'outside' })).rejects.toMatchObject({
      code: 'other-repository',
    });
  });

  it('applies nothing when the person declines a waiting update while its address is read', async () => {
    const { folder, packages, installs, repos } = await installed();
    repos.set('acme/notes', { ...v2, repositoryId: 7 });
    await installs.checkUpdates();
    const before = snapshot(join(folder, 'packages'));
    const read = GitHub.prototype.repositoryId;
    GitHub.prototype.repositoryId = async function (this: GitHub, repo: string) {
      installs.decline('acme.notes');
      return read.call(this, repo);
    };
    try {
      await expect(installs.agree('acme.notes')).rejects.toMatchObject({ code: 'nothing-waiting' });
    } finally {
      GitHub.prototype.repositoryId = read;
    }
    expect(snapshot(join(folder, 'packages'))).toEqual(before);
    expect(packages.info('acme.notes')).toMatchObject({ version: '1.0.0', on: true });
  });
});

describe('starting', () => {
  afterEach(() => {
    held.path = '';
  });

  it('starts and installs when a leftover in the staging folder cannot be cleared, and clears it at the next start', async () => {
    const set = await setUp();
    const leftover = join(set.folder, '.staging', '0123456789ab');
    mkdirSync(leftover, { recursive: true });
    writeFileSync(join(leftover, 'manifest.json'), notes('0.9.0'));
    held.path = leftover;
    const logged: string[] = [];
    const options = {
      userFolder: set.folder,
      packages: set.packages,
      settings: set.settings,
      github: new GitHub({ testServer: set.server.origin }),
      log: (_l: string, _s: string, m: string) => logged.push(m),
      onChange: () => {},
    };
    const installs = new PackageInstalls(options);
    expect(logged).toEqual([expect.stringContaining('when cadflow next starts')]);
    await installs.install('acme/notes');
    await installs.agree('acme.notes');
    expect(existsSync(join(set.folder, 'packages', 'acme.notes', 'manifest.json'))).toBe(true);
    held.path = '';
    expect(new PackageInstalls(options).waiting).toEqual([]);
    expect(leftovers(set.folder)).toEqual([]);
  });

  // A version set aside by an update that finished, which start could not delete.
  it.each([
    ['marked done by the update', true],
    ['left unmarked when cadflow stopped before deleting it', false],
  ])('never brings back a removed package whose old version start could not delete, %s', async (_case, marked) => {
    const set = await setUp();
    await set.installs.install('acme/notes');
    await set.installs.agree('acme.notes');
    const aside = join(set.folder, '.staging', 'acme.notes.0123456789ab.previous');
    mkdirSync(aside, { recursive: true });
    writeFileSync(join(aside, 'manifest.json'), notes('0.9.0'));
    if (marked) {
      await set.installs.remove('acme.notes');
      writeFileSync(`${aside}.done`, '');
    }
    held.path = aside;
    const installs = new PackageInstalls({
      userFolder: set.folder,
      packages: set.packages,
      settings: set.settings,
      github: new GitHub({ testServer: set.server.origin }),
      log: () => {},
      onChange: () => {},
    });
    if (!marked) await installs.remove('acme.notes');
    held.path = '';
    await installs.checkUpdates();
    expect(existsSync(join(set.folder, 'packages', 'acme.notes'))).toBe(false);
  });
});
