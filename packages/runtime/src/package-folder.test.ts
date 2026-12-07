import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readPackages } from './package-folder.ts';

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
