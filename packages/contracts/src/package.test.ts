import { describe, expect, it } from 'vitest';
import { acmeManifest, manifest } from './package.ts';

describe('manifest', () => {
  it('keeps the name, version and developer on one line, since the generated types put them in comments', () => {
    expect(manifest.safeParse({ ...acmeManifest, name: 'Acme\nViews' }).success).toBe(false);
    expect(manifest.safeParse({ ...acmeManifest, version: '1.0.0\n*/ declare const x: 1; /*' }).success).toBe(false);
    expect(manifest.safeParse({ ...acmeManifest, developer: 'Acme\rInc' }).success).toBe(false);
    expect(manifest.safeParse(acmeManifest).success).toBe(true);
  });
});

describe('a manifest with host code', () => {
  const hosted = {
    id: 'acme',
    name: 'Acme',
    version: '1.0.0',
    developer: 'Acme',
    page: 'page.js',
    host: 'host.js',
    asks: { data: true, network: ['api.acme.example'], programs: ['git'] },
    commands: [
      { id: 'acme.count', title: 'Count the features', places: ['partStudio'] },
      { id: 'acme.tally', title: 'Tally the parts', places: ['app'] },
    ],
    functions: [
      { id: 'acme.features', description: 'Answers how many features there are.' },
      { id: 'acme.parts', description: 'Answers the parts list.', host: true },
    ],
    settings: [{ id: 'acme.folder', title: 'Parts folder', type: 'folder', default: '' }],
  };
  const problems = (value: unknown) => manifest.safeParse(value).error?.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) ?? [];

  it('takes host code, what it asks for, host functions, app commands and folder settings', () => {
    expect(problems(hosted)).toEqual([]);
    expect(manifest.parse(hosted).settings.at(-1)).toMatchObject({ type: 'folder', write: false });
  });

  it('refuses asks, host functions and app commands without host code', () => {
    const { host: _host, ...pageOnly } = hosted;
    expect(problems(pageOnly)).toEqual([
      'asks: Only host code can use what asks names. Add host',
      'commands.1.places: A command in the app place runs in host code. Add host',
      'functions.1.host: A host function runs in host code. Add host',
    ]);
  });

  it('keeps the app place on its own, since a command runs either in the host or in a tab', () => {
    const mixed = { ...hosted, commands: [{ id: 'acme.tally', title: 'Tally', places: ['app', 'partStudio'] }] };
    expect(problems(mixed)).toEqual(['commands.0.places: app runs in the host, so it cannot share a command with a place in a tab']);
  });

  it('takes network hosts and programs only by name, never an address or a path', () => {
    expect(problems({ ...hosted, asks: { network: ['https://api.acme.example/'] } })).toEqual([expect.stringMatching(/^asks\.network\.0: /)]);
    expect(problems({ ...hosted, asks: { network: ['api.acme.example:8080'] } })).toEqual([expect.stringMatching(/^asks\.network\.0: /)]);
    expect(problems({ ...hosted, asks: { programs: ['C:\\Windows\\cmd.exe'] } })).toEqual([expect.stringMatching(/^asks\.programs\.0: /)]);
    expect(problems({ ...hosted, asks: { programs: ['../git'] } })).toEqual([expect.stringMatching(/^asks\.programs\.0: /)]);
  });

  it('starts a folder setting with no folder chosen, as only the person chooses one', () => {
    const chosen = { ...hosted, settings: [{ id: 'acme.folder', title: 'Parts folder', type: 'folder', default: 'C:\\parts' }] };
    expect(problems(chosen)).toEqual([expect.stringMatching(/^settings\.0\.default: /)]);
  });
});
