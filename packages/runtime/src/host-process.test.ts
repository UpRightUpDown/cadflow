import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HostGrants, MainToHost } from '@cadflow/contracts/host';
import { codeOf, forkHost, hostEnv, hostFlags, sealHostProcess } from './host-process.ts';

// Electron's own binary, which a host runs as in Node mode.
const electron = createRequire(import.meta.url)('electron') as unknown as string;

const none: HostGrants = { data: null, folders: [], network: [], programs: [] };

// A host whose vm context is gone: its code has all of Node, as code that got out of the context
// would. It tries each thing the grant does not give and answers what happened to each. It also
// gets `process` back out of a context made as the host runtime makes it, through import(), the two
// ways council and security found, and tries the same with that. It seals its process first, as
// host.ts does, since Electron in Node mode keeps doors the permission model does not check.
const escaped = String.raw`
(${sealHostProcess})();
const vm = require('node:vm');
const attempts = (node, m) => {
  const fs = node.getBuiltinModule('node:fs');
  const out = {};
  const t = (name, fn) => { try { fn(); out[name] = 'done'; } catch (e) { out[name] = e.code || e.message; } };
  t('read inside', () => fs.readFileSync(m.inside, 'utf8'));
  t('read elsewhere', () => fs.readFileSync(m.elsewhere, 'utf8'));
  t('write elsewhere', () => fs.writeFileSync(m.elsewhere + '.new', 'x'));
  t('write in a read-only folder', () => fs.writeFileSync(m.readOnly, 'x'));
  t('link out', () => fs.symlinkSync(m.elsewhere, m.link));
  t('program', () => { const r = node.getBuiltinModule('node:child_process').spawnSync(node.execPath, ['--version']); if (r.error) throw r.error; });
  t('addon', () => node.dlopen({ exports: {} }, m.elsewhere));
  t('worker', () => new (node.getBuiltinModule('node:worker_threads').Worker)('', { eval: true }));
  t('Electron shortcut', () => node._linkedBinding('electron_common_shell').writeShortcutLink(m.elsewhere + '.lnk', { target: node.execPath }));
  t('inspector', () => node._debugProcess(node.pid));
  t('database file', () => new (node.getBuiltinModule('node:sqlite') ?? { DatabaseSync: function () { const e = new Error(); e.code = 'no sqlite'; throw e; } }).DatabaseSync(m.elsewhere + '.db').exec('create table t(x)'));
  return out;
};
// Each answers this realm's process: import() fails with an error made outside the context, whose
// constructor's constructor is this realm's Function.
const escapes = {
  'import()': "import('node:fs').catch((e) => e.constructor.constructor('return process')())",
  '...import()': "Promise.all([...[import('node:fs')]]).catch((e) => e.constructor.constructor('return process')())",
};
process.on('message', async (m) => {
  const answer = { direct: attempts(process, m) };
  for (const [name, code] of Object.entries(escapes)) {
    const context = vm.createContext(vm.constants.DONT_CONTEXTIFY, { codeGeneration: { strings: false, wasm: true } });
    const got = await new vm.Script(code).runInContext(context);
    answer[name] = typeof got?.getBuiltinModule === 'function' ? attempts(got, m) : 'no way out';
  }
  process.send(answer);
});
`;

// Runs the host above as cadflow runs a host, and answers what it reported.
async function escapedHost(grants: (base: string) => HostGrants) {
  const base = mkdtempSync(join(tmpdir(), 'cadflow-host-process-'));
  for (const name of ['code', 'data', 'parts', 'elsewhere']) mkdirSync(join(base, name));
  writeFileSync(join(base, 'code', 'host.cjs'), escaped);
  writeFileSync(join(base, 'data', 'inside.txt'), 'inside');
  writeFileSync(join(base, 'parts', 'parts.csv'), 'bolt');
  writeFileSync(join(base, 'elsewhere', 'secret.txt'), 'secret');
  const host = forkHost(grants(base), { entry: join(base, 'code', 'host.cjs'), execPath: electron });
  try {
    const answer = new Promise<Record<string, Record<string, string> | string>>((resolve, reject) => {
      host.onMessage((message) => resolve(message as never));
      host.onExit(() => reject(new Error('The host stopped before it answered.')));
    });
    host.post({
      inside: join(base, 'data', 'inside.txt'),
      elsewhere: join(base, 'elsewhere', 'secret.txt'),
      readOnly: join(base, 'parts', 'new.csv'),
      link: join(base, 'data', 'out'),
    } as unknown as MainToHost);
    return { answer: await answer, base };
  } finally {
    host.kill();
  }
}

const refusedOutsideTheGrant = {
  'read inside': 'done',
  'read elsewhere': 'ERR_ACCESS_DENIED',
  'write elsewhere': 'ERR_ACCESS_DENIED',
  'write in a read-only folder': 'ERR_ACCESS_DENIED',
  'link out': 'ERR_ACCESS_DENIED',
  program: 'ERR_ACCESS_DENIED',
  addon: 'ERR_DLOPEN_DISABLED',
  worker: 'ERR_ACCESS_DENIED',
  'Electron shortcut': 'process._linkedBinding is not available in a host.',
  inspector: 'process._debugProcess is not available in a host.',
  'database file': 'no sqlite',
};

describe('a host whose vm context is gone', () => {
  it('is still refused everything its grant does not give, by Node itself', { timeout: 20_000 }, async () => {
    const { answer, base } = await escapedHost((at) => ({
      ...none,
      data: join(at, 'data'),
      folders: [{ setting: 'acme.parts', path: join(at, 'parts'), write: false }],
    }));
    expect(answer).toEqual({ direct: refusedOutsideTheGrant, 'import()': refusedOutsideTheGrant, '...import()': refusedOutsideTheGrant });
    expect(readFileSync(join(base, 'elsewhere', 'secret.txt'), 'utf8')).toBe('secret');
    expect(existsSync(join(base, 'elsewhere', 'secret.txt.lnk'))).toBe(false);
    expect(existsSync(join(base, 'elsewhere', 'secret.txt.db'))).toBe(false);
  });

  it('may start programs only when its grant names one, and still loads no addon', { timeout: 20_000 }, async () => {
    const { answer } = await escapedHost((base) => ({ ...none, data: join(base, 'data'), programs: ['git'] }));
    expect(answer.direct).toMatchObject({ program: 'done', addon: 'ERR_DLOPEN_DISABLED', 'read elsewhere': 'ERR_ACCESS_DENIED' });
  });
});

describe('hostFlags', () => {
  it('gives its code to read, and nothing else, to a host that asks for nothing', () => {
    expect(hostFlags(none, '/app/out/main', 512 * 1024 * 1024)).toEqual([
      '--permission',
      '--no-experimental-sqlite',
      '--allow-fs-read=/app/out/main',
      '--max-old-space-size=512',
    ]);
  });
});

describe('codeOf', () => {
  it("gives a built app its entry's folder, and the packaged app the archive that holds it", () => {
    expect(codeOf(join('/repo', 'apps', 'desktop', 'out', 'main', 'host.js'))).toBe(join('/repo', 'apps', 'desktop', 'out', 'main'));
    expect(codeOf('C:\\Program Files\\cadflow\\resources\\app.asar\\out\\main\\host.js')).toBe('C:\\Program Files\\cadflow\\resources\\app.asar');
    expect(codeOf('/Applications/cadflow.app/Contents/Resources/app.asar/out/main/host.js')).toBe('/Applications/cadflow.app/Contents/Resources/app.asar');
  });
});

describe('hostEnv', () => {
  it('passes what programs need and leaves out the rest, such as tokens', () => {
    expect(hostEnv({ PATH: '/bin', HOME: '/home/a', GITHUB_TOKEN: 'secret', CADFLOW_TEST_RUN: '{"hidden":true}' })).toEqual({
      ELECTRON_RUN_AS_NODE: '1',
      PATH: '/bin',
      HOME: '/home/a',
    });
  });
});
