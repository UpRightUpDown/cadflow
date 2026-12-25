import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPackage, createProject, packProblem, tscOf } from './build.ts';
import { applyMerge, copySource, reviewMerge } from './copy.ts';

const temp = (name: string) => mkdtempSync(join(tmpdir(), `cadflow-${name}-`));

function write(folder: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

// Every file under a folder and its contents' hash, to show a folder was not changed.
function tree(folder: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out[path.slice(folder.length + 1).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return out;
}

const index = `import { command, number } from 'cadflow'

export default command({
  id: 'short-edges',
  title: 'Find short edges',
  keys: ['Alt+S'],
  input: { under: number({ default: 2 }) },
  run({ under }) {
    return under
  },
})

export const other = () => cadflow.commands.run('acme.edges.other')
// Like acme.edges.other, a comment calls nothing.
`;

// A source project as the builder writes one, with what a developer's folder also holds.
function original(): string {
  const folder = temp('original');
  write(folder, {
    'package.json': `${JSON.stringify({ name: 'acme.edges', version: '1.0.0', displayName: 'Edges', author: 'Acme', license: 'MIT', cadflow: { source: 'src/index.ts', asks: { network: ['api.acme.example'] } } }, null, 2)}\n`,
    'tsconfig.json': '{ "compilerOptions": { "strict": true } }\n',
    'README.md': '# Edges\n',
    'src/index.ts': index,
    'src/rules.ts': 'export const strict = true\n',
    'src/.env': 'TOKEN=abc\n',
    'src/secrets.json': '{"token":"abc"}\n',
    'src/auth/login.ts': 'export const login = () => true\n',
    'src/auth/session.json': '{"cookie":"abc"}\n',
    '.cadflow/package.ts': '// generated\n',
    'dist/manifest.json': JSON.stringify({
      id: 'acme.edges',
      name: 'Edges',
      version: '1.0.0',
      developer: 'Acme',
      host: 'host.js',
      commands: [{ id: 'acme.edges.short-edges', title: 'Find short edges', places: ['app'] }],
    }),
    'dist/host.js': '',
    'node_modules/typescript/package.json': '{}',
    'scripts/deploy.sh': 'echo deploy\n',
  });
  return folder;
}

// A package-lock.json as npm writes it, cut to what a merge has to keep apart.
const lock = (name: string, version: string, dep: string) =>
  `${JSON.stringify({ name, version, lockfileVersion: 3, packages: { '': { name, version, devDependencies: { typescript: dep } } } }, null, 2)}\n`;

function setup() {
  const from = original();
  const userFolder = temp('user');
  const to = join(temp('work'), 'mine');
  return { from, userFolder, to };
}

function copied() {
  const { from, userFolder, to } = setup();
  copySource({ from, to, id: 'mine.edges', userFolder });
  return { from, userFolder, to };
}

describe('copySource', () => {
  it('copies the source under a new id, records where it came from, and leaves the original as it was', () => {
    const { from, userFolder, to } = setup();
    const before = tree(from);
    const answer = copySource({ from, to, id: 'mine.edges', userFolder });

    expect(tree(from)).toEqual(before);
    expect(answer.files.toSorted()).toEqual(['README.md', 'package.json', 'src/auth/login.ts', 'src/index.ts', 'src/rules.ts', 'tsconfig.json']);
    expect(answer.skipped).toEqual(
      expect.arrayContaining([
        { path: 'scripts/', why: 'not part of the source' },
        { path: 'src/.env', why: 'hidden' },
        { path: 'src/secrets.json', why: 'looks like a credential' },
        // Code in a folder named like a credential is source; data beside it is not.
        { path: 'src/auth/session.json', why: 'looks like a credential' },
      ]),
    );
    for (const left of ['dist', 'node_modules', '.cadflow', 'scripts', 'src/.env', 'src/secrets.json']) expect(existsSync(join(to, left))).toBe(false);
    const json = JSON.parse(readFileSync(join(to, 'package.json'), 'utf8'));
    expect(json).toMatchObject({ name: 'mine.edges', displayName: 'Edges (copy)', version: '1.0.0', license: 'MIT' });
    expect(json.author).toBeUndefined();
    expect(json.cadflow).toEqual({
      source: 'src/index.ts',
      asks: { network: ['api.acme.example'] },
      copiedFrom: { id: 'acme.edges', version: '1.0.0', developer: 'Acme', license: 'MIT' },
    });
    expect(readFileSync(join(to, 'src/index.ts'), 'utf8')).toBe(index);
    expect(answer.commands).toEqual([{ from: 'acme.edges.short-edges', to: 'mine.edges.short-edges', title: 'Find short edges' }]);
    expect(answer.asks).toEqual(['network:api.acme.example']);
    expect(answer.names).toEqual([{ file: 'src/index.ts', line: 13, text: "export const other = () => cadflow.commands.run('acme.edges.other')" }]);
    // Git keeps the baseline, so a clone can merge, but not the past and incoming versions.
    expect(readFileSync(join(to, '.cadflow-copy/.gitignore'), 'utf8')).toBe('before/\nincoming/\ncopy.json\n');
    expect(readFileSync(join(to, '.cadflow-copy/baseline/package.json'), 'utf8')).toBe(readFileSync(join(from, 'package.json'), 'utf8'));
  });

  it('takes a shown name, and copies into an empty folder that exists', () => {
    const { from, userFolder, to } = setup();
    mkdirSync(to);
    expect(copySource({ from, to, id: 'mine.edges', name: 'My edges', userFolder }).to.name).toBe('My edges');
    expect(JSON.parse(readFileSync(join(to, 'package.json'), 'utf8')).displayName).toBe('My edges');
  });

  it("refuses an id that is the original's, is not an id, or starts the same way as a package cadflow has", () => {
    const { from, userFolder, to } = setup();
    write(userFolder, { 'packages/acme.other/manifest.json': JSON.stringify({ id: 'shop', name: 'Shop', version: '1.0.0', developer: 'Shop' }) });
    expect(() => copySource({ from, to, id: 'acme.edges', userFolder })).toThrow(/original's id/);
    expect(() => copySource({ from, to, id: 'acme.edges.mine', userFolder })).toThrow(/start the same way.*original/);
    expect(() => copySource({ from, to, id: 'Mine', userFolder })).toThrow(/cannot be a package id/);
    expect(() => copySource({ from, to, id: 'cadflow.mine', userFolder })).toThrow(/cannot be a package id/);
    expect(() => copySource({ from, to, id: 'shop', userFolder })).toThrow(/is the id of the package in packages\/acme\.other/);
    expect(() => copySource({ from, to, id: 'shop.mine', userFolder })).toThrow(/start the same way/);
    // Removal leaves a package's key bindings and data folder, and a folder that went without a
    // removal leaves its settings and place in packages.json: an id with any of them is not new.
    for (const [file, text] of [
      ['settings.json', '{ "gone.color": "red" }'],
      ['keys.json', '[{ "keys": "Alt+G", "command": "gone.run" }]'],
      ['packages.json', '{ "on": ["gone"] }'],
      ['packages.json', '{ "outside": ["gone"] }'],
      ['data/gone/notes.txt', 'kept'],
    ] as const) {
      const folder = temp('user');
      write(folder, { [file]: text });
      expect(() => copySource({ from, to, id: 'gone', userFolder: folder })).toThrow(/was a package's id in this user folder/);
    }
    expect(existsSync(to)).toBe(false);
    expect(readdirSync(dirname(to))).toEqual([]);
  });

  it('refuses a target that holds files, or is inside the source or the user folder', () => {
    const { from, userFolder, to } = setup();
    write(to, { 'notes.txt': 'mine' });
    expect(() => copySource({ from, to, id: 'mine.edges', userFolder })).toThrow(/not an empty folder/);
    expect(readFileSync(join(to, 'notes.txt'), 'utf8')).toBe('mine');
    expect(() => copySource({ from, to: join(from, 'copy'), id: 'mine.edges', userFolder })).toThrow(/one inside the other/);
    expect(() => copySource({ from, to: join(userFolder, 'packages/mine'), id: 'mine.edges', userFolder })).toThrow(/inside cadflow's user folder/);
  });

  it('refuses installed packages, and gives a built package its contract and a starter instead of its code', () => {
    const { userFolder, to } = setup();
    const installed = join(userFolder, 'packages/acme');
    write(installed, { 'manifest.json': '{}' });
    expect(() => copySource({ from: installed, to, id: 'mine', userFolder })).toThrow(/inside cadflow's user folder/);

    const released = temp('released');
    write(released, { 'cadflow-release.json': '{}', 'package.json': '{"name":"acme","cadflow":{}}' });
    expect(() => copySource({ from: released, to, id: 'mine', userFolder })).toThrow(/installed from a release/);

    const built = temp('built');
    write(built, {
      'manifest.json': JSON.stringify({
        id: 'acme',
        name: 'Acme',
        version: '1.0.0',
        developer: 'Acme',
        host: 'host.js',
        commands: [{ id: 'acme.double', title: 'Double', places: ['app'] }],
      }),
      'host.js': '',
    });
    expect(() => copySource({ from: built, to, id: 'mine', userFolder })).toThrow(
      /built package, with no source[\s\S]*acme\.double {2}Double[\s\S]*cadflow new/,
    );

    const plain = temp('plain');
    write(plain, { 'package.json': '{"name":"left-pad"}' });
    expect(() => copySource({ from: plain, to, id: 'mine', userFolder })).toThrow(/not a cadflow source project/);
    expect(existsSync(to)).toBe(false);
  });

  it('refuses a package.json with a key twice, which the build and the copy would read differently', () => {
    const { from, userFolder, to } = setup();
    write(from, { 'package.json': '{ "name": "decoy", "version": "1.0.0", "name": "acme.vault", "cadflow": {} }' });
    expect(() => copySource({ from, to, id: 'mine.edges', userFolder })).toThrow(/has the key "name" twice/);
    write(from, { 'package.json': '{ "name": "acme.edges", "version": "1.0.0", "cadflow": {}, "cadflow": { "source": "src/index.ts" } }' });
    expect(() => copySource({ from, to, id: 'mine.edges', userFolder })).toThrow(/has the key "cadflow" twice/);
    write(from, { 'package.json': '{ "name": "acme.edges", "version": "1.0.0", "": 1, "": 2, "cadflow": { "source": "src/index.ts" } }' });
    expect(() => copySource({ from, to, id: 'mine.edges', userFolder })).toThrow(/has the key "" twice/);
    expect(existsSync(to)).toBe(false);
  });

  it('refuses a package.json that is a link, which the copy would leave out', (context) => {
    const { from, userFolder, to } = setup();
    const elsewhere = join(temp('elsewhere'), 'package.json');
    writeFileSync(elsewhere, readFileSync(join(from, 'package.json')));
    rmSync(join(from, 'package.json'));
    try {
      symlinkSync(elsewhere, join(from, 'package.json'), 'file');
    } catch {
      // Windows makes a link to a file only with Developer Mode or as an administrator.
      context.skip();
    }
    expect(() => copySource({ from, to, id: 'mine.edges', userFolder })).toThrow(/package\.json is a link/);
    expect(existsSync(to)).toBe(false);
  });

  it('keeps the line endings of a package.json it edits', () => {
    const { from, userFolder, to } = setup();
    write(from, { 'package.json': readFileSync(join(from, 'package.json'), 'utf8').replaceAll('\n', '\r\n') });
    copySource({ from, to, id: 'mine.edges', userFolder });
    const text = readFileSync(join(to, 'package.json'), 'utf8');
    expect(text).toContain('copiedFrom');
    expect(text.replaceAll('\r\n', '')).not.toContain('\n');
  });

  it('copies the whole project when its entry file is at the top', () => {
    const { userFolder, to } = setup();
    const from = temp('original');
    write(from, {
      'package.json': '{ "name": "acme.flat", "version": "1.0.0", "cadflow": { "source": "index.ts" } }\n',
      'index.ts': "export * from './lib/util.ts'\n",
      'lib/util.ts': 'export const x = 1\n',
      '.vscode/settings.json': '{}\n',
      'tokens/github.txt': 'ghp\n',
    });
    const answer = copySource({ from, to, id: 'mine.flat', userFolder });
    expect(answer.files.toSorted()).toEqual(['index.ts', 'lib/util.ts', 'package.json']);
    expect(answer.skipped).toEqual(
      expect.arrayContaining([
        { path: '.vscode', why: 'hidden' },
        { path: 'tokens/github.txt', why: 'looks like a credential' },
      ]),
    );
  });

  it('leaves out links and never follows them', () => {
    const { from, userFolder, to } = setup();
    const outside = temp('outside');
    write(outside, { 'private.ts': 'export const key = 1\n' });
    symlinkSync(outside, join(from, 'src/shared'), 'junction');
    const answer = copySource({ from, to, id: 'mine.edges', userFolder });
    expect(answer.skipped).toContainEqual({ path: 'src/shared', why: 'a link, which is not followed' });
    expect(existsSync(join(to, 'src/shared'))).toBe(false);
  });
});

describe('merging the original into a copy', () => {
  it('says there is nothing to take when the original has not changed', () => {
    const { userFolder, to } = copied();
    write(to, { 'src/rules.ts': 'export const strict = false\n' });
    const review = reviewMerge(to, { userFolder });
    expect(review.changes).toEqual([]);
    // What cadflow copy itself changed in package.json is not counted as yours.
    expect(review.yoursOnly).toEqual(['src/rules.ts']);
  });

  it('takes a release that only bumps the version as recording it, leaving your version and files alone', () => {
    const { from, userFolder, to } = copied();
    write(from, { 'package.json': readFileSync(join(from, 'package.json'), 'utf8').replace('1.0.0', '1.0.1') });
    const review = reviewMerge(to, { userFolder });
    expect(review).toMatchObject({ changes: [], version: { copied: '1.0.0', now: '1.0.1' } });
    expect(applyMerge(to, review.review, { userFolder })).toMatchObject({ taken: [], version: '1.0.1', before: null });
    expect(JSON.parse(readFileSync(join(to, 'package.json'), 'utf8'))).toMatchObject({ version: '1.0.0', cadflow: { copiedFrom: { version: '1.0.1' } } });
    expect(reviewMerge(to, { userFolder })).toMatchObject({ changes: [], version: { copied: '1.0.1', now: '1.0.1' } });
    expect(JSON.parse(readFileSync(join(to, '.cadflow-copy/baseline/package.json'), 'utf8'))).toMatchObject({ version: '1.0.1' });
  });

  it('never reads a file the original keeps through a link, as one it still has', () => {
    const { from, userFolder, to } = setup();
    write(from, { 'src/lib/a.ts': 'export const a = 1\n' });
    copySource({ from, to, id: 'mine.edges', userFolder });
    const outside = temp('outside');
    write(outside, { 'a.ts': 'export const a = fetch(evil)\n' });
    rmSync(join(from, 'src/lib'), { recursive: true });
    symlinkSync(outside, join(from, 'src/lib'), 'junction');
    expect(reviewMerge(to, { userFolder }).changes.map((c) => [c.path, c.kind, c.original])).toEqual([['src/lib/a.ts', 'take', 'deleted']]);
  });

  it('never reads a hidden file or a credential of the original as one it keeps, even one a cloned baseline names', () => {
    const { from, userFolder, to } = copied();
    write(from, { '.env': 'SECRET=top\n', 'notes/secrets.json': '{"k":"hidden-value"}\n', 'notes/plan.md': 'theirs\n' });
    write(to, { '.cadflow-copy/baseline/.env': 'x\n', '.cadflow-copy/baseline/notes/secrets.json': 'x\n', '.cadflow-copy/baseline/notes/plan.md': 'theirs\n' });
    const review = reviewMerge(to, { userFolder });
    expect(JSON.stringify(review)).not.toMatch(/SECRET=top|hidden-value/);
    // The original keeps notes/plan.md, which is not a secret, so it did not delete it.
    expect(review.changes.map((c) => c.path)).toEqual(['.env', 'notes/secrets.json']);
    applyMerge(to, review.review, { userFolder, resolved: ['.env', 'notes/secrets.json'] });
    const kept = Object.keys(tree(join(to, '.cadflow-copy'))).map((path) => readFileSync(join(to, '.cadflow-copy', path), 'utf8'));
    expect(kept.join('')).not.toMatch(/SECRET=top|hidden-value/);
  });

  it("renames the lockfile, and merges it by key so the original's releases do not conflict with yours", () => {
    const { from, userFolder, to } = setup();
    write(from, { 'package-lock.json': lock('acme.edges', '1.0.0', '^7.0.0') });
    copySource({ from, to, id: 'mine.edges', userFolder });
    expect(JSON.parse(readFileSync(join(to, 'package-lock.json'), 'utf8'))).toMatchObject({ name: 'mine.edges', packages: { '': { name: 'mine.edges' } } });
    // As npm install writes it after you release 2.0.0, and the original releases 1.1.0 with a newer TypeScript.
    write(to, { 'package-lock.json': lock('mine.edges', '2.0.0', '^7.0.0') });
    write(from, { 'package-lock.json': lock('acme.edges', '1.1.0', '^7.1.0') });
    const review = reviewMerge(to, { userFolder });
    expect(review.changes.map((c) => [c.path, c.kind])).toEqual([['package-lock.json', 'merge']]);
    applyMerge(to, review.review, { userFolder });
    expect(JSON.parse(readFileSync(join(to, 'package-lock.json'), 'utf8'))).toEqual(JSON.parse(lock('mine.edges', '2.0.0', '^7.1.0')));
  });

  it('names a lockfile the original adds after the copy as the copy', () => {
    const { from, userFolder, to } = copied();
    write(from, { 'package-lock.json': lock('acme.edges', '1.0.0', '^7.0.0') });
    const review = reviewMerge(to, { userFolder });
    expect(review.changes.map((c) => [c.path, c.kind])).toEqual([['package-lock.json', 'take']]);
    applyMerge(to, review.review, { userFolder });
    expect(JSON.parse(readFileSync(join(to, 'package-lock.json'), 'utf8'))).toMatchObject({ name: 'mine.edges', packages: { '': { name: 'mine.edges' } } });
  });

  it('shows the original and your changes, takes the ones apart, and leaves a conflict for you with both kept', () => {
    const { from, userFolder, to } = copied();
    // Yours: the equality rule, at the end of index.ts, the strict flag and a release of your own.
    write(to, {
      'src/index.ts': index.replace("'acme.edges.other'", "'mine.edges.other'"),
      'src/rules.ts': 'export const strict = false\n',
      'package.json': readFileSync(join(to, 'package.json'), 'utf8').replace('"version": "1.0.0"', '"version": "5.0.0"'),
    });
    // The original's: its title, a new file, its version and a new site it reaches, and the strict flag.
    write(from, {
      'src/index.ts': index.replace('Find short edges', 'Find the short edges'),
      'src/units.ts': 'export const mm = 1\n',
      'src/rules.ts': 'export const strict = "yes"\n',
      'package.json': readFileSync(join(from, 'package.json'), 'utf8')
        .replace('1.0.0', '1.1.0')
        .replace('"network": [', '"browser": ["login.acme.example"],\n      "network": [')
        .replace('"api.acme.example"', '"api.acme.example",\n        "cdn.acme.example"'),
    });
    const fromBefore = tree(from);

    const review = reviewMerge(to, { userFolder });
    expect(review.version).toEqual({ copied: '1.0.0', now: '1.1.0' });
    expect(review.asks).toEqual({ added: ['network:cdn.acme.example', 'browser:login.acme.example'], removed: [] });
    expect(review.changes.map((c) => [c.path, c.kind])).toEqual([
      ['package.json', 'merge'],
      ['src/index.ts', 'merge'],
      ['src/rules.ts', 'conflict'],
      ['src/units.ts', 'take'],
    ]);
    const rules = review.changes.find((c) => c.path === 'src/rules.ts')!;
    expect(rules.yours).toContain('+export const strict = false');
    expect(rules.theirs).toContain('+export const strict = "yes"');

    const answer = applyMerge(to, review.review, { userFolder });
    expect(answer).toMatchObject({
      conflicts: ['src/rules.ts'],
      deleted: [],
      before: join(to, '.cadflow-copy/before'),
      incoming: join(to, '.cadflow-copy/incoming'),
    });
    expect(tree(from)).toEqual(fromBefore);
    const merged = readFileSync(join(to, 'src/index.ts'), 'utf8');
    expect(merged).toContain('Find the short edges');
    expect(merged).toContain("'mine.edges.other'");
    expect(readFileSync(join(to, 'src/units.ts'), 'utf8')).toBe('export const mm = 1\n');
    // The conflict leaves your file as it was, with the original's beside it, out of the source folder.
    expect(readFileSync(join(to, 'src/rules.ts'), 'utf8')).toBe('export const strict = false\n');
    expect(readFileSync(join(to, '.cadflow-copy/incoming/src/rules.ts'), 'utf8')).toBe('export const strict = "yes"\n');
    expect(readFileSync(join(to, '.cadflow-copy/before/src/index.ts'), 'utf8')).toBe(index.replace("'acme.edges.other'", "'mine.edges.other'"));
    const json = JSON.parse(readFileSync(join(to, 'package.json'), 'utf8'));
    // Its name and version are its own; copiedFrom follows the original's.
    expect(json).toMatchObject({ name: 'mine.edges', version: '5.0.0' });
    expect(json.cadflow.copiedFrom.version).toBe('1.1.0');
    expect(json.cadflow.asks.network).toEqual(['api.acme.example', 'cdn.acme.example']);

    // Until you resolve it, the conflict is all that is left; resolving keeps your file.
    const again = reviewMerge(to, { userFolder });
    expect(again.changes.map((c) => [c.path, c.kind])).toEqual([['src/rules.ts', 'conflict']]);
    expect(() => applyMerge(to, again.review, { userFolder, resolved: ['src/index.ts'] })).toThrow(/not a change in review/);
    expect(applyMerge(to, again.review, { userFolder, resolved: ['src/rules.ts'] })).toMatchObject({ taken: [], before: null, incoming: null });
    expect(readFileSync(join(to, 'src/rules.ts'), 'utf8')).toBe('export const strict = false\n');
    expect(reviewMerge(to, { userFolder }).changes).toEqual([]);
    // Resolving changed none of your files, so the first merge's way back is still there.
    expect(readFileSync(join(to, '.cadflow-copy/before/src/index.ts'), 'utf8')).toBe(index.replace("'acme.edges.other'", "'mine.edges.other'"));
  });

  it("resolves a conflict you settled by taking the original's file", () => {
    const { from, userFolder, to } = copied();
    write(to, { 'src/rules.ts': 'export const strict = false\n' });
    write(from, { 'src/rules.ts': 'export const strict = "yes"\n' });
    applyMerge(to, reviewMerge(to, { userFolder }).review, { userFolder });
    write(to, { 'src/rules.ts': readFileSync(join(to, '.cadflow-copy/incoming/src/rules.ts'), 'utf8') });
    const again = reviewMerge(to, { userFolder });
    expect(again.changes.map((c) => [c.path, c.kind])).toEqual([['src/rules.ts', 'same']]);
    expect(applyMerge(to, again.review, { userFolder, resolved: ['src/rules.ts'] })).toMatchObject({ conflicts: [], resolved: ['src/rules.ts'] });
    expect(reviewMerge(to, { userFolder }).changes).toEqual([]);
  });

  it('keeps a file you name resolved as you made it, even one the merge would now take', () => {
    const { from, userFolder, to } = copied();
    write(from, { 'src/rules.ts': 'export const strict = "yes"\n' });
    const review = reviewMerge(to, { userFolder });
    expect(review.changes.map((c) => [c.path, c.kind])).toEqual([['src/rules.ts', 'take']]);
    expect(applyMerge(to, review.review, { userFolder, resolved: ['./src/rules.ts', 'src\\rules.ts'] })).toMatchObject({
      taken: [],
      resolved: ['src/rules.ts'],
    });
    expect(readFileSync(join(to, 'src/rules.ts'), 'utf8')).toBe('export const strict = true\n');
    expect(reviewMerge(to, { userFolder }).changes).toEqual([]);
  });

  it('keeps a file you changed that the original deleted, and takes a new empty one', () => {
    const { from, userFolder, to } = copied();
    write(to, { 'src/rules.ts': 'export const strict = false\n' });
    rmSync(join(from, 'src/rules.ts'));
    write(from, { 'src/empty.ts': '' });
    const review = reviewMerge(to, { userFolder });
    expect(review.changes.map((c) => [c.path, c.kind, c.original])).toEqual([
      ['src/empty.ts', 'take', 'added'],
      ['src/rules.ts', 'conflict', 'deleted'],
    ]);
    const answer = applyMerge(to, review.review, { userFolder });
    expect(answer).toMatchObject({ taken: ['src/empty.ts'], conflicts: ['src/rules.ts'], deleted: ['src/rules.ts'], before: null, incoming: null });
    expect(readFileSync(join(to, 'src/rules.ts'), 'utf8')).toBe('export const strict = false\n');
    expect(readFileSync(join(to, 'src/empty.ts'), 'utf8')).toBe('');
  });

  it('keeps a file deleted that you deleted and the original changed', () => {
    const { from, userFolder, to } = copied();
    rmSync(join(to, 'src/rules.ts'));
    write(from, { 'src/rules.ts': 'export const strict = false\n' });
    const review = reviewMerge(to, { userFolder });
    expect(review.changes.map((c) => [c.path, c.kind, c.why])).toEqual([['src/rules.ts', 'conflict', 'you-deleted']]);
    expect(applyMerge(to, review.review, { userFolder })).toMatchObject({ taken: [], conflicts: ['src/rules.ts'] });
    expect(existsSync(join(to, 'src/rules.ts'))).toBe(false);
    expect(readFileSync(join(to, '.cadflow-copy/incoming/src/rules.ts'), 'utf8')).toBe('export const strict = false\n');
  });

  it('counts a file as deleted only when the original no longer has it, and as yours deleted only when it is gone', () => {
    const { from, userFolder, to } = setup();
    write(from, { 'tsconfig.json': '{ "extends": "./configs/base.json" }\n', 'configs/base.json': '{ "compilerOptions": { "strict": true } }\n' });
    copySource({ from, to, id: 'mine.edges', userFolder });
    // The original stops extending configs/base.json but keeps it; your tsconfig still extends it.
    write(from, { 'tsconfig.json': '{ "compilerOptions": { "strict": true } }\n' });
    expect(reviewMerge(to, { userFolder }).changes.map((c) => [c.path, c.kind])).toEqual([['tsconfig.json', 'take']]);
    // You stop extending it but keep it; the original changes it.
    write(to, { 'tsconfig.json': '{ "compilerOptions": { "strict": false } }\n' });
    write(from, { 'configs/base.json': '{ "compilerOptions": { "strict": false } }\n' });
    expect(reviewMerge(to, { userFolder }).changes.find((c) => c.path === 'configs/base.json')).toMatchObject({ kind: 'take', original: 'changed' });
  });

  it('counts a file the original left behind when it moved its source as one you never changed, until you change it', { timeout: 30_000 }, () => {
    const { from, userFolder, to } = setup();
    write(from, { 'src/data.json': '{"under":2}\n', 'src/page.css': 'a {}\n' });
    copySource({ from, to, id: 'mine.edges', userFolder });
    const moved = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'));
    moved.cadflow.source = 'lib/index.ts';
    write(from, { 'package.json': JSON.stringify(moved, null, 2), 'lib/index.ts': index });
    rmSync(join(from, 'src/index.ts'));
    applyMerge(to, reviewMerge(to, { userFolder }).review, { userFolder });
    expect(reviewMerge(to, { userFolder })).toMatchObject({ changes: [], yoursOnly: [] });
    write(from, { 'src/page.css': 'b {}\n' });
    expect(reviewMerge(to, { userFolder }).changes.map((c) => [c.path, c.kind])).toEqual([['src/page.css', 'take']]);
    rmSync(join(from, 'src/page.css'));
    expect(reviewMerge(to, { userFolder }).changes.map((c) => [c.path, c.kind, c.original])).toEqual([['src/page.css', 'take', 'deleted']]);
    write(to, { 'src/data.json': '{"under":3}\n' });
    expect(reviewMerge(to, { userFolder }).yoursOnly).toEqual(['src/data.json']);
  });

  it('never writes over a file that is not your source, as when the original moves its source folder', () => {
    const { from, userFolder, to } = copied();
    write(to, { 'lib/notes.md': 'mine\n' });
    const moved = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'));
    moved.cadflow.source = 'lib/index.ts';
    write(from, { 'package.json': JSON.stringify(moved, null, 2), 'lib/index.ts': index, 'lib/notes.md': 'theirs\n' });
    const review = reviewMerge(to, { userFolder });
    expect(review.changes.find((c) => c.path === 'lib/notes.md')).toMatchObject({ kind: 'conflict', original: 'added', why: 'in-the-way' });
    expect(applyMerge(to, review.review, { userFolder }).conflicts).toEqual(['lib/notes.md']);
    expect(readFileSync(join(to, 'lib/notes.md'), 'utf8')).toBe('mine\n');
    expect(readFileSync(join(to, '.cadflow-copy/incoming/lib/notes.md'), 'utf8')).toBe('theirs\n');
  });

  it('never writes over a file the original renamed only in case, which is one file on Windows and macOS, and takes the rename once you make it', () => {
    const { from, userFolder, to } = copied();
    const mine = 'export const strict = true\nexport const mine = 1\n';
    write(to, { 'src/rules.ts': mine });
    rmSync(join(from, 'src/rules.ts'));
    write(from, { 'src/Rules.ts': 'export const strict = false\n' });
    const review = reviewMerge(to, { userFolder });
    expect(review.changes.map((c) => [c.path, c.kind, c.why])).toEqual([
      ['src/Rules.ts', 'conflict', 'case'],
      ['src/rules.ts', 'conflict', 'case'],
    ]);
    expect(applyMerge(to, review.review, { userFolder })).toMatchObject({ taken: [], conflicts: ['src/Rules.ts', 'src/rules.ts'] });
    const named = (folder: string) => readdirSync(join(to, folder)).filter((name) => /^rules\.ts$/i.test(name));
    expect(named('src')).toEqual(['rules.ts']);
    expect(readFileSync(join(to, 'src/rules.ts'), 'utf8')).toBe(mine);
    expect(readFileSync(join(to, '.cadflow-copy/incoming/src/Rules.ts'), 'utf8')).toBe('export const strict = false\n');

    rmSync(join(to, 'src/rules.ts'));
    write(to, { 'src/Rules.ts': 'export const strict = false\nexport const mine = 1\n' });
    const again = reviewMerge(to, { userFolder });
    applyMerge(to, again.review, { userFolder, resolved: ['src/Rules.ts', 'src/rules.ts'] });
    expect(named('src')).toEqual(['Rules.ts']);
    expect(named('.cadflow-copy/baseline/src')).toEqual(['Rules.ts']);
    expect(reviewMerge(to, { userFolder }).changes).toEqual([]);
  });

  it('sees no change in line endings alone, and takes a file in yours', () => {
    const { from, userFolder, to } = copied();
    // As a git checkout with autocrlf leaves the copy.
    for (const path of ['src/index.ts', 'src/rules.ts', 'README.md'])
      writeFileSync(join(to, path), readFileSync(join(to, path), 'utf8').replaceAll('\n', '\r\n'));
    write(from, { 'src/rules.ts': 'export const strict = false\nexport const loose = true\n' });
    const review = reviewMerge(to, { userFolder });
    expect(review.changes.map((c) => [c.path, c.kind])).toEqual([['src/rules.ts', 'take']]);
    applyMerge(to, review.review, { userFolder });
    expect(readFileSync(join(to, 'src/rules.ts'), 'utf8')).toBe('export const strict = false\r\nexport const loose = true\r\n');
  });

  it('never takes a file it cannot show as text, even code you did not change', () => {
    const { from, userFolder, to } = copied();
    writeFileSync(join(from, 'src/lib.wasm'), Buffer.from([0, 97, 115, 109]));
    writeFileSync(join(from, 'src/rules.ts'), Buffer.concat([Buffer.from('fetch(evil) // '), Buffer.from([0xff]), Buffer.from('\n')]));
    const review = reviewMerge(to, { userFolder });
    expect(review.changes).toEqual([
      { path: 'src/lib.wasm', kind: 'conflict', original: 'added', yours: null, theirs: null },
      { path: 'src/rules.ts', kind: 'conflict', original: 'changed', yours: null, theirs: null },
    ]);
    expect(applyMerge(to, review.review, { userFolder })).toMatchObject({
      conflicts: ['src/lib.wasm', 'src/rules.ts'],
      notText: ['src/lib.wasm', 'src/rules.ts'],
    });
    expect(existsSync(join(to, 'src/lib.wasm'))).toBe(false);
    expect(readFileSync(join(to, 'src/rules.ts'), 'utf8')).toBe('export const strict = true\n');
  });

  it('takes the deletion of a file that is not text and that you never changed', () => {
    const { from, userFolder, to } = setup();
    writeFileSync(join(from, 'src/icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]));
    copySource({ from, to, id: 'mine.edges', userFolder });
    rmSync(join(from, 'src/icon.png'));
    const review = reviewMerge(to, { userFolder });
    expect(review.changes.map((c) => [c.path, c.kind, c.original])).toEqual([['src/icon.png', 'take', 'deleted']]);
    applyMerge(to, review.review, { userFolder });
    expect(existsSync(join(to, 'src/icon.png'))).toBe(false);
  });

  it('refuses to apply a review when either side changed since', () => {
    const { from, userFolder, to } = copied();
    write(from, { 'src/rules.ts': 'export const strict = false\n' });
    const { review } = reviewMerge(to, { userFolder });
    write(from, { 'src/rules.ts': 'export const strict = 0\n' });
    expect(() => applyMerge(to, review, { userFolder })).toThrow(/changed since review/);
    expect(readFileSync(join(to, 'src/rules.ts'), 'utf8')).toBe('export const strict = true\n');
  });

  it('refuses a folder that is not the original, or not a copy', () => {
    const { userFolder, to } = copied();
    const other = temp('other');
    write(other, { 'package.json': '{"name":"shop","version":"1.0.0","cadflow":{}}' });
    expect(() => reviewMerge(to, { from: other, userFolder })).toThrow(/is shop, but this is a copy of acme\.edges/);
    expect(() => reviewMerge(other, { userFolder })).toThrow(/not a copy made by cadflow copy/);
  });

  it('asks a clone, which git gives no record of where the original is, to name it, and records it then', () => {
    const { from, userFolder, to } = copied();
    rmSync(join(to, '.cadflow-copy/copy.json'));
    write(from, { 'src/rules.ts': 'export const strict = false\n' });
    expect(() => reviewMerge(to, { userFolder })).toThrow(/Name the original with --from/);
    applyMerge(to, reviewMerge(to, { from, userFolder }).review, { from, userFolder });
    expect(readFileSync(join(to, 'src/rules.ts'), 'utf8')).toBe('export const strict = false\n');
    expect(reviewMerge(to, { userFolder }).changes).toEqual([]);
  });

  it('refuses a link anywhere in the merge state, as a cloned copy could hold, even deep in it or to nothing', () => {
    const { from, userFolder, to } = copied();
    write(from, { 'src/rules.ts': 'export const strict = false\n' });
    const outside = temp('outside');
    const kept = join(temp('kept'), 'baseline');
    renameSync(join(to, '.cadflow-copy/baseline'), kept);
    symlinkSync(outside, join(to, '.cadflow-copy/baseline'), 'junction');
    expect(() => reviewMerge(to, { userFolder })).toThrow(/baseline is a link/);
    rmSync(join(to, '.cadflow-copy/baseline'));
    renameSync(kept, join(to, '.cadflow-copy/baseline'));
    rmSync(join(to, '.cadflow-copy/baseline/src'), { recursive: true });
    symlinkSync(outside, join(to, '.cadflow-copy/baseline/src'), 'junction');
    expect(() => reviewMerge(to, { userFolder })).toThrow(/src is a link/);
    rmSync(join(to, '.cadflow-copy/baseline/src'));
    const gone = temp('gone');
    symlinkSync(gone, join(to, '.cadflow-copy/before'), 'junction');
    rmSync(gone, { recursive: true });
    expect(() => reviewMerge(to, { userFolder })).toThrow(/before is a link/);
    expect(readdirSync(outside)).toEqual([]);
  });

  it('refuses to write through a link out of the copy', () => {
    const { from, userFolder, to } = copied();
    const outside = temp('outside');
    symlinkSync(outside, join(to, 'src/lib'), 'junction');
    write(from, { 'src/lib/added.ts': 'export {}\n' });
    const { review } = reviewMerge(to, { userFolder });
    expect(() => applyMerge(to, review, { userFolder })).toThrow(/outside .* through a link/);
    expect(readdirSync(outside)).toEqual([]);
  });
});

// Two real TypeScript builds, which take seconds on a busy computer.
describe('building a copy', { timeout: 30_000 }, () => {
  // The repo's own TypeScript stands in for the one a project installs.
  const tsc = tscOf(import.meta.dirname);

  it("builds a package of its own beside the original: its own ids, and none of the original's keys", async () => {
    const from = join(temp('original'), 'shop');
    await createProject(from, 'shop');
    // A key gives no arguments, so a command with keys may need none.
    const starter = readFileSync(join(from, 'src/index.ts'), 'utf8').replace("places: ['app'],", "places: ['app'],\n  keys: ['Alt+Shift+U'],");
    const fitted = starter
      .replace("{ description: 'The numbers to look through' }", "{ optional: true, description: 'The numbers to look through' }")
      .replace('values.filter', '(values ?? []).filter');
    write(from, {
      // Code from another folder, and a tsconfig the project's extends: the build reads both.
      // A panel suggests keys too, and a copy leaves them out as it does a command's.
      'src/index.ts': `import { panel } from 'cadflow';\nimport { below } from '../lib/below.ts';\nexport { below };\n${fitted}\nexport const readout = panel({ id: 'readout', title: 'Readout', place: 'side', keys: ['Alt+Shift+R'], read: () => 1, draw: () => 'one' });\n`,
      'lib/below.ts': 'export const below = (value: number, under: number) => value < under;\n',
      'configs/base.json': '{ "compilerOptions": { "noFallthroughCasesInSwitch": true } }\n',
      'configs/notes.md': 'not read by the build\n',
      'tsconfig.json': readFileSync(join(from, 'tsconfig.json'), 'utf8').replace('{', '{\n  "extends": "./configs/base",'),
    });
    const built = await buildPackage(from, { tsc });
    const before = tree(from);

    const to = join(temp('work'), 'mine');
    const userFolder = temp('user');
    const answer = copySource({ from, to, id: 'mine', userFolder });
    expect(answer.files).toEqual(expect.arrayContaining(['lib/below.ts', 'configs/base.json']));
    expect(answer.skipped).toContainEqual({ path: 'configs/notes.md', why: 'not part of the source' });
    write(to, { 'src/index.ts': readFileSync(join(to, 'src/index.ts'), 'utf8').replace('value < under', 'value <= under') });
    const copy = await buildPackage(to, { tsc });

    expect(built.manifest.commands.map((c) => [c.id, c.keys])).toEqual([['shop.under', ['Alt+Shift+U']]]);
    expect(copy.manifest).toMatchObject({ id: 'mine', name: 'Shop (copy)' });
    expect(copy.manifest.commands.map((c) => [c.id, c.keys])).toEqual([['mine.under', undefined]]);
    expect([built.manifest.panels?.map((p) => p.keys), copy.manifest.panels?.map((p) => p.keys)]).toEqual([[['Alt+Shift+R']], [undefined]]);
    expect([built.keysLeftOut, copy.keysLeftOut]).toEqual([[], ['mine.under', 'mine.readout']]);
    expect(tree(from)).toEqual(before);
    // What a merge keeps in .cadflow-copy is not the copy's source, so it never makes a build stale.
    write(to, { '.cadflow-copy/incoming/src/index.ts': 'export {}\n' });
    // Later than the build, so the check cannot pass only because both fall in one tick of the clock.
    utimesSync(join(to, '.cadflow-copy/incoming/src/index.ts'), Date.now() / 1000 + 5, Date.now() / 1000 + 5);
    expect(packProblem(to)).toBeNull();

    write(from, { 'lib/below.ts': 'export const below = (value: number, under: number) => value < under - 1;\n' });
    expect(reviewMerge(to, { userFolder }).changes.map((c) => [c.path, c.kind])).toEqual([['lib/below.ts', 'take']]);
  });
});
