import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { manifest } from '@cadflow/contracts/package';
import { reachesOf, readPackages } from './package-folder.ts';

function folderWith(packages: Record<string, Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'cadflow-packages-'));
  for (const [name, files] of Object.entries(packages)) {
    mkdirSync(join(root, name));
    for (const [file, text] of Object.entries(files)) writeFileSync(join(root, name, file), text);
  }
  return root;
}

const good = `{
  // Acme's views.
  "id": "acme.views",
  "name": "Acme views",
  "version": "1.0.0",
  "developer": "Acme",
  "page": "page.js",
  "commands": [{ "id": "acme.views.turn", "title": "Turn the view", "places": ["partStudio"], "keys": ["Alt+V"] }],
  "settings": [{ "id": "acme.views.view", "title": "View", "type": "choice", "options": [{ "value": "top", "label": "Top" }], "default": "top" }],
}`;

describe('readPackages', () => {
  it('reads every example package the scenarios use, all but the one with a mistake on purpose', () => {
    const examples = readPackages(fileURLToPath(new URL('../../testing/packages', import.meta.url)));
    expect(examples.length).toBeGreaterThan(10);
    expect(examples.filter((entry) => entry.problems.length > 0).map((entry) => entry.where)).toEqual(['packages/acme.typo']);
  });

  it('reads a package: its manifest, with comments, and its page code', () => {
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': good, 'page.js': 'cadflow.log("hi");' } }));
    expect(entry?.problems).toEqual([]);
    expect(entry?.manifest?.id).toBe('acme.views');
    expect(entry?.manifest?.commands[0]?.places).toEqual(['partStudio']);
    expect(entry?.code).toBe('cadflow.log("hi");');
  });

  it('names the file and line of a manifest mistake, and the field', () => {
    const broken = good.replace('"Acme views"', '""');
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': broken, 'page.js': '' } }));
    expect(entry?.manifest).toBeNull();
    expect(entry?.problems).toEqual([{ file: 'packages/views/manifest.json', line: 4, message: expect.stringContaining('name') }]);
    expect(entry?.id).toBe('acme.views');
  });

  it('keeps the id of a manifest with a syntax mistake after it, and says the package is not used', () => {
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': good.replace('"version": "1.0.0",', '"version": "1.0.0"'), 'page.js': '' } }));
    expect(entry).toMatchObject({ id: 'acme.views', manifest: null });
    expect(entry?.problems[0]).toMatchObject({ line: 6, message: expect.stringContaining('The package is not used until it is fixed.') });
  });

  it("refuses ids that do not start with the package's own", () => {
    const stray = good.replace('"acme.views.turn"', '"other.turn"');
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': stray, 'page.js': '' } }));
    expect(entry?.manifest).toBeNull();
    expect(entry?.problems[0]).toMatchObject({ line: 8, message: expect.stringContaining('acme.views.') });
  });

  it('names the line of a key setting whose default is not keys cadflow can read', () => {
    const keyed = good.replace('"settings": [', '"settings": [{ "id": "acme.views.insert", "title": "Insert", "type": "key", "default": "Hyper+Q" }, ');
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': keyed, 'page.js': '' } }));
    expect(entry?.manifest).toBeNull();
    expect(entry?.problems).toEqual([
      {
        file: 'packages/views/manifest.json',
        line: 9,
        message: 'settings.0.default: Hyper+Q are not keys cadflow can read. Write them as the Keys screen shows keys, such as Alt+Shift+I',
      },
    ]);
  });

  it("refuses a package that takes one of cadflow's own names", () => {
    const taken = good.replaceAll('acme.views', 'tabs.views');
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': taken, 'page.js': '' } }));
    expect(entry?.problems[0]?.message).toContain('belongs to cadflow');
  });

  it('names the line of a syntax error in the page code, without running it', () => {
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': good, 'page.js': 'let a = 1;\nlet b = ;\n' } }));
    expect(entry?.manifest).toBeNull();
    expect(entry?.problems).toEqual([{ file: 'packages/views/page.js', line: 2, message: expect.stringContaining('Unexpected token') }]);
  });

  it('refuses page code that parses alone but not as a tab runs it', () => {
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': good, 'page.js': '#!/usr/bin/env node\ncadflow.log(1);' } }));
    expect(entry?.manifest).toBeNull();
    expect(entry?.problems[0]).toMatchObject({ file: 'packages/views/page.js', line: 1 });
  });

  it('says when the page code named in the manifest is missing', () => {
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': good } }));
    expect(entry?.problems).toEqual([{ file: 'packages/views/manifest.json', message: 'page.js is not in the package folder.' }]);
  });

  it('says when a folder has no manifest, and skips files beside the folders', () => {
    const root = folderWith({ empty: { 'notes.txt': 'x' } });
    writeFileSync(join(root, 'readme.txt'), 'not a package');
    const entries = readPackages(root);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.problems).toEqual([{ file: 'packages/empty', message: 'The folder has no manifest.json.' }]);
  });

  it('answers no packages when the folder does not exist', () => {
    expect(readPackages(join(tmpdir(), 'cadflow-no-such-folder-x'))).toEqual([]);
  });
});

describe('a package with host code', () => {
  const hosted = good.replace('"page": "page.js",', '"page": "page.js", "host": "host.js", "asks": { "data": true },');

  it('reads the host code beside the page code', () => {
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': hosted, 'page.js': '', 'host.js': 'cadflow.log("host");' } }));
    expect(entry?.problems).toEqual([]);
    expect(entry?.hostCode).toBe('cadflow.log("host");');
  });

  it('names a missing host file, and a syntax mistake in host code with its line', () => {
    const [missing] = readPackages(folderWith({ views: { 'manifest.json': hosted, 'page.js': '' } }));
    expect(missing).toMatchObject({ manifest: null, problems: [{ message: 'host.js is not in the package folder.' }] });
    const [broken] = readPackages(folderWith({ views: { 'manifest.json': hosted, 'page.js': '', 'host.js': '\n\nconst = 1;' } }));
    expect(broken).toMatchObject({ manifest: null, problems: [{ file: 'packages/views/host.js', line: 3 }] });
  });

  it('refuses host code that holds an import(), naming its line', () => {
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': hosted, 'page.js': '', 'host.js': 'const a = 1;\nimport("node:fs");' } }));
    expect(entry).toMatchObject({ manifest: null, problems: [{ file: 'packages/views/host.js', line: 2, message: expect.stringContaining('import()') }] });
  });

  // Each import could start a search that reads the rest of the file, so a package could hang the
  // main process with comments alone.
  it.each([
    ['many line comments on one line', `// import${' //'.repeat(40)}`],
    ['many block comments on one line', `// import${' /* */'.repeat(40)}`],
    ['an unclosed block comment after every import', '// import /* x\n'.repeat(100_000)],
    ['an import on every line', '// import\n'.repeat(200_000)],
  ])('reads host code whose comments name import, quickly: %s', (_, code) => {
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': hosted, 'page.js': '', 'host.js': code } }));
    expect(entry?.problems).toEqual([]);
  });

  it('still finds an import() after text that opens a comment', () => {
    const code = 'const opens = "import /*";\nimport("node:fs"); /* */';
    const [entry] = readPackages(folderWith({ views: { 'manifest.json': hosted, 'page.js': '', 'host.js': code } }));
    expect(entry).toMatchObject({ manifest: null, problems: [{ line: 2, message: expect.stringContaining('import()') }] });
  });
});

describe('reachesOf', () => {
  const base = { id: 'acme', name: 'Acme', version: '1.0.0', developer: 'Acme' };

  it('names each thing a host asks for as a kind of its own, so an update that adds one waits', () => {
    const m = manifest.parse({
      ...base,
      host: 'host.js',
      asks: { data: true, network: ['api.acme.example', 'parts.acme.example'], browser: ['login.acme.example'], programs: ['git'] },
      settings: [
        { id: 'acme.parts', title: 'Parts folder', type: 'folder' },
        { id: 'acme.out', title: 'Export folder', type: 'folder', write: true },
      ],
    });
    expect(reachesOf(m).map((reach) => reach.kind)).toEqual([
      'host',
      'data',
      'folder:acme.parts',
      'folder-write:acme.out',
      'network:api.acme.example',
      'network:parts.acme.example',
      'browser:login.acme.example',
      'program:git',
    ]);
    expect(reachesOf(m).map((reach) => reach.text)).toEqual([
      expect.stringContaining('A process of its own'),
      expect.stringContaining('data/acme'),
      expect.stringContaining('Parts folder'),
      expect.stringContaining('Export folder'),
      expect.stringContaining('api.acme.example'),
      expect.stringContaining('parts.acme.example'),
      expect.stringContaining('Your own browser, to open pages at login.acme.example'),
      expect.stringContaining('git'),
    ]);
  });

  it('names sites page code asks for without a host, any site, and Onshape', () => {
    const listed = manifest.parse({ ...base, page: 'page.js', asks: { network: ['api.acme.example'] } });
    expect(reachesOf(listed).map((reach) => reach.kind)).toEqual(['pages', 'network:api.acme.example']);
    const all = manifest.parse({ ...base, page: 'page.js', asks: { network: ['*'], onshape: true } });
    expect(reachesOf(all).map((reach) => reach.kind)).toEqual(['pages', 'network:*', 'onshape']);
    expect(reachesOf(all).map((reach) => reach.text)).toEqual([
      expect.stringContaining('do anything you can in Onshape'),
      expect.stringContaining('Onshape included'),
      expect.stringContaining('in every document'),
    ]);
    const hostOnly = manifest.parse({ ...base, host: 'host.js', asks: { network: ['*'] } });
    expect(reachesOf(hostOnly).at(-1)?.text).toBe('Any site on the internet, this computer and your network.');
  });

  it('names deleting workspaces, which only page code can ask for', () => {
    const m = manifest.parse({ ...base, page: 'page.js', asks: { workspaces: true } });
    expect(reachesOf(m).map((reach) => reach.kind)).toEqual(['pages', 'workspaces']);
    expect(reachesOf(m).at(-1)?.text).toBe(
      'Delete workspaces of your documents, which undo cannot bring back. Main and workspaces open in cadflow are never deleted.',
    );
    expect(manifest.safeParse({ ...base, host: 'host.js', asks: { workspaces: true } }).error?.issues).toEqual([
      expect.objectContaining({ path: ['asks', 'workspaces'] }),
    ]);
  });

  it('names each command of another package it runs, so a release that runs one more waits for you', () => {
    const m = manifest.parse({ ...base, page: 'page.js', needs: [{ id: 'shop', commands: ['shop.short'] }] });
    expect(reachesOf(m)).toEqual([
      expect.objectContaining({ kind: 'pages' }),
      { kind: 'command:shop:shop.short', text: 'The command shop.short of shop, which it runs as you would from the palette.' },
    ]);
  });

  it('asks for no folder when there is no host to read it', () => {
    const m = manifest.parse({ ...base, page: 'page.js', settings: [{ id: 'acme.parts', title: 'Parts folder', type: 'folder' }] });
    expect(reachesOf(m).map((reach) => reach.kind)).toEqual(['pages']);
  });
});
