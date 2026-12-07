import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { docsRead, logsRead, tabsList, tabsOpen, tabsScreenshot, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesInstall } from '@cadflow/contracts/package-install';
import { OperationError, Operations } from '@cadflow/runtime/operations';
import { readZip } from '@cadflow/runtime/zip';
import { main } from './cli.ts';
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
  operations.handle(tabsScreenshot, () => ({ png: Buffer.from('png').toString('base64'), width: 1, height: 1 }));
  operations.handle(logsRead, () => ({
    lines: [{ seq: 0, time: '2026-12-06T10:00:00.000Z', level: 'info' as const, source: 'cadflow', message: 'started' }],
    next: 0,
  }));
  operations.handle(docsRead, ({ file }) => ({ version: '0.1.0', file, text: `the text of ${file}\n` }));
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
      settings: [{ id: 'acme.notes.side', title: 'Side' }],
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

  it('exits with a failing code and the error when an operation fails', async () => {
    const folder = await running();
    const { code, err } = await cli('tabs', 'switch', '999', '--user-folder', folder, '--json');
    expect(code).toBe(1);
    expect(JSON.parse(err)).toEqual({ error: { code: 'tab-not-found', message: 'No open tab has that id.' } });
  });

  it('runs any operation by name', async () => {
    const folder = await running();
    const { out } = await cli('call', 'tabs.open', '{"url":"https://example.net"}', '--user-folder', folder, '--json');
    expect(JSON.parse(out).tab.url).toBe('https://example.net');
  });

  it("prints the running cadflow's docs as they are, and names a file it has not", async () => {
    const folder = await running();
    expect((await cli('docs', '--user-folder', folder)).out).toBe('the text of llms.txt\n');
    expect((await cli('docs', 'cadflow.d.ts', '--user-folder', folder)).out).toBe('the text of cadflow.d.ts\n');
    const wrong = await cli('docs', 'guide.md', '--user-folder', folder);
    expect([wrong.code, wrong.err]).toEqual([2, expect.stringContaining('llms.txt, cadflow.d.ts or manifest.schema.json')]);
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

  it('refuses to pack a release that would leave out its page code (G8)', async () => {
    const source = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
    writeFileSync(join(source, 'manifest.json'), JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: '.built.js' }));
    writeFileSync(join(source, '.built.js'), 'cadflow.log(1);');
    const { code, err } = await cli('pack', source, '--out', join(source, 'out'));
    expect([code, err]).toEqual([1, expect.stringContaining('.built.js')]);
  });

  it('packs a page named with a doubled slash, as the loader reads it (G9)', async () => {
    const source = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
    mkdirSync(join(source, 'dist'));
    writeFileSync(join(source, 'manifest.json'), JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: 'dist//page.js' }));
    writeFileSync(join(source, 'dist', 'page.js'), 'cadflow.log(1);');
    const { code, err } = await cli('pack', source, '--out', `${source}-out`);
    expect([code, err]).toEqual([0, '']);
  });

  it('packs a page named from the folder root with a leading slash, as the loader reads it (C10)', async () => {
    const source = mkdtempSync(join(tmpdir(), 'cadflow-pack-'));
    writeFileSync(join(source, 'manifest.json'), JSON.stringify({ id: 'acme.notes', name: 'Acme notes', version: '2.0.0', developer: 'Acme', page: '/page.js' }));
    writeFileSync(join(source, 'page.js'), 'cadflow.log(1);');
    const { code, err } = await cli('pack', source, '--out', `${source}-out`);
    expect([code, err]).toEqual([0, '']);
  });
});

