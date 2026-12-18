import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { MainToHost } from '@cadflow/contracts/host';
import type { JsonObject } from '@cadflow/contracts/page';
import { FakeHostProcess as Fake } from './host-fake.ts';
import type { Manifest } from '@cadflow/contracts/package';
import { Hosts, type HostLimits, type HostSpec } from './hosts.ts';
import { PackageLog } from './package-log.ts';

const spec = (code: string, more: Partial<HostSpec> = {}): HostSpec => ({
  id: 'acme',
  name: 'Acme',
  revision: 1,
  code,
  file: 'packages/acme/host.js',
  settings: {},
  secrets: [],
  functions: ['acme.go'],
  commands: ['acme.run'],
  grants: { data: null, folders: [], network: [], programs: [] },
  ...more,
});

// A host function as its manifest declares it, with the error codes it lists.
const fn = (id: string, errors: Record<string, string> = {}): Manifest['functions'][number] => ({ id, description: 'Does it.', host: true, errors });

const answers = "cadflow.functions.handle('acme.go', (args) => args.n * 2); cadflow.commands.handle('acme.run', () => 'ran');";

type Pick = (asked: { package: string; save: boolean; title: string; filters: { name: string; extensions: string[] }[] }) => Promise<string | null>;

function hosts(
  limits: Partial<HostLimits> = {},
  options: {
    memory?: number;
    callOut?: (from: string, id: string, args: JsonObject) => Promise<never>;
    runFor?: (from: string, command: string, args: JsonObject, tab: number | undefined) => Promise<never>;
    pick?: Pick;
  } = {},
) {
  const made: Fake[] = [];
  const said: string[] = [];
  const watchers: (() => void)[] = [];
  const logged: string[] = [];
  const packageLog = new PackageLog();
  const h = new Hosts({
    spawn: () => {
      const fake = new Fake();
      if (options.memory !== undefined) fake.memory = options.memory;
      made.push(fake);
      return fake;
    },
    log: (level, source, message) => logged.push(`${level} ${source}: ${message}`),
    say: (text) => said.push(text),
    packageLog,
    // As a source map would place them: in the developer's own file.
    locate: (_pkg, frames) => frames.map((f) => ({ at: `src/host.ts:${f.line}:${f.column}`, file: 'packages/acme/src/host.ts', line: f.line })),
    onChange: () => watchers.splice(0).forEach((w) => w()),
    callOut: options.callOut ?? (async () => ({ value: null }) as never),
    runFor: options.runFor ?? (async () => ({ value: {} }) as never),
    ...(options.pick ? { pick: options.pick } : {}),
    notify: (from, text) => said.push(`${from}: ${text}`),
    serve: async () => ({ value: null }),
    limits: { idle: 60_000, checkEvery: 60_000, hungAfter: 60_000, ...limits },
  });
  // Resolves once the host's state fits, checked each time the hosts change.
  const until = (test: () => boolean) =>
    new Promise<void>((resolve) => {
      const look = () => (test() ? resolve() : watchers.push(look));
      look();
    });
  const entries = async () => (await packageLog.read('acme', { limit: 100, wait: false })).entries;
  return { h, made, said, logged, entries, until };
}

describe('Hosts', () => {
  it('starts a host on the first call, and only one for many calls', async () => {
    const { h, made } = hosts();
    h.sync([spec(answers)]);
    expect(h.state('acme')).toEqual({ state: 'stopped' });
    const [a, b] = await Promise.all([h.call('acme', fn('acme.go'), { n: 2 }, 'globex'), h.call('acme', fn('acme.go'), { n: 3 }, 'globex')]);
    expect([a, b]).toEqual([{ value: 4 }, { value: 6 }]);
    expect(await h.run('acme', 'acme.run', {})).toBe('ran');
    expect(made).toHaveLength(1);
    expect(h.state('acme')).toEqual({ state: 'running', pid: made[0]!.pid });
  });

  // A command whose change for a program the person refused says so, as it does from a tab.
  it("keeps a command's refused failure, and calls any other failed", async () => {
    const { h } = hosts();
    h.sync([
      spec(
        "cadflow.commands.handle('acme.no', () => { throw Object.assign(new Error('You said no.'), { code: 'refused' }); }); cadflow.commands.handle('acme.odd', () => { throw Object.assign(new Error('Odd.'), { code: 'odd' }); });",
        { commands: ['acme.no', 'acme.odd'] },
      ),
    ]);
    await expect(h.run('acme', 'acme.no', {})).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('You said no.') });
    await expect(h.run('acme', 'acme.odd', {})).rejects.toMatchObject({ code: 'failed' });
  });

  it('puts its start, each function it answers and each command it runs in the package log', async () => {
    const { h, entries } = hosts();
    h.sync([spec(answers)]);
    await h.call('acme', fn('acme.go'), { n: 2 }, 'globex');
    await h.run('acme', 'acme.run', {});
    expect(await entries()).toEqual([
      expect.objectContaining({ kind: 'started', name: 'host', ms: expect.any(Number) }),
      expect.objectContaining({ kind: 'function', name: 'acme.go', ms: expect.any(Number) }),
      expect.objectContaining({ kind: 'command', name: 'acme.run', ms: expect.any(Number) }),
    ]);
    expect((await entries()).some((e) => e.error)).toBe(false);
  });

  // As page code's are: the error the caller gets, at its place in the developer's source, with what
  // it was given; one the manifest does not list is a fault the person hears of.
  it('logs a function that threw at its place in your source, as the caller gets it', async () => {
    const code =
      "function deep(why, code) {\n  throw Object.assign(new Error(why), { code });\n}\ncadflow.functions.handle('acme.go', (args) => deep(args.why, args.code));";
    const { h, entries, said, logged } = hosts();
    h.sync([spec(code)]);
    const go = fn('acme.go', { 'no-parts': 'There are no parts.' });
    expect(await h.call('acme', go, { why: 'None.', code: 'no-parts' }, 'globex')).toEqual({ error: { code: 'no-parts', message: 'None.' } });
    expect(await h.call('acme', go, { why: 'Odd.', code: 'odd' }, 'globex')).toEqual({ error: { code: 'failed', message: 'Odd.' } });
    const [listed, odd] = (await entries()).filter((e) => e.kind === 'function');
    expect(listed).toMatchObject({
      name: 'acme.go',
      error: { code: 'no-parts', message: 'None.', at: 'src/host.ts:2:23' },
      values: { why: 'None.', code: 'no-parts' },
    });
    expect(odd).toMatchObject({
      error: { code: 'failed', message: 'Odd.', at: 'src/host.ts:2:23', stack: ['src/host.ts:2:23', expect.stringMatching(/^src\/host\.ts:4:/)] },
    });
    expect(said).toEqual(['Acme: Odd.']);
    expect(logged).toContain('error acme: Odd at src/host.ts:2:23, in acme.go. It was given: {"why":"Odd.","code":"odd"}');
  });

  it('logs a command that failed, and the functions its code called', async () => {
    const { h, entries, said } = hosts({}, { callOut: async () => ({ error: { code: 'package-off', message: 'Globex is off.' } }) as never });
    h.sync([spec("cadflow.commands.handle('acme.run', async () => { await cadflow.functions.call('globex.count', {}); });")]);
    // The shell shows the command's failure too: the same text, so it is one notice that names the package.
    await expect(h.run('acme', 'acme.run', {})).rejects.toMatchObject({ code: 'failed', message: 'Acme: Globex is off.' });
    expect(await entries()).toEqual([
      expect.objectContaining({ kind: 'started' }),
      expect.objectContaining({ kind: 'call', name: 'globex.count', error: { code: 'package-off', message: 'Globex is off.' } }),
      expect.objectContaining({ kind: 'command', name: 'acme.run', error: { code: 'package-off', message: 'Globex is off.' } }),
    ]);
    expect(said).toEqual(['Acme: Globex is off.']);
  });

  it('logs host code that stopped as it started, and names the place in your source', async () => {
    const { h, entries, logged } = hosts();
    h.sync([spec('const a = 1;\nnull.boom;')]);
    await h.call('acme', fn('acme.go'), {}, 'globex');
    expect(await entries()).toEqual([
      expect.objectContaining({
        kind: 'started',
        name: 'host',
        error: expect.objectContaining({ message: expect.stringContaining('null'), at: 'src/host.ts:2:6' }),
      }),
    ]);
    expect(logged).toContainEqual(expect.stringMatching(/^error acme: .*null.* at src\/host\.ts:2:6, as it started\.$/));
  });

  it('stops a host with nothing to do, and starts it again on the next call', async () => {
    const { h, made, until } = hosts({ idle: 20 });
    h.sync([spec(answers)]);
    await h.call('acme', fn('acme.go'), { n: 1 }, 'globex');
    await until(() => h.state('acme')?.state === 'stopped');
    expect(made[0]!.alive).toBe(false);
    expect(await h.call('acme', fn('acme.go'), { n: 5 }, 'globex')).toEqual({ value: 10 });
    expect(made).toHaveLength(2);
  });

  it('fails the call in flight when the host stops by itself, says so once, and starts it again', async () => {
    const { h, made, said } = hosts();
    h.sync([spec("cadflow.functions.handle('acme.go', () => new Promise(() => {}));")]);
    const waiting = h.call('acme', fn('acme.go'), {}, 'globex');
    await Promise.resolve().then(() => new Promise((resolve) => setTimeout(resolve, 5)));
    made[0]!.kill();
    expect(await waiting).toEqual({ error: { code: 'host-stopped', message: 'The host of Acme stopped before it answered: it quit unexpectedly.' } });
    expect(said).toEqual(['The host of Acme quit unexpectedly. It starts again when next needed.']);
    h.sync([spec(answers)]);
    expect(await h.call('acme', fn('acme.go'), { n: 1 }, 'globex')).toEqual({ value: 2 });
  });

  it('leaves a host off after it stops by itself twice, until its package changes', async () => {
    const { h, made, said, until } = hosts();
    h.sync([spec(answers)]);
    for (const time of [0, 1]) {
      await h.call('acme', fn('acme.go'), { n: 1 }, 'globex');
      made[time]!.kill();
      await until(() => h.state('acme')?.state !== 'running');
    }
    expect(h.state('acme')).toEqual({ state: 'off', problem: expect.stringContaining('stopped twice') });
    expect(await h.call('acme', fn('acme.go'), { n: 1 }, 'globex')).toEqual({
      error: { code: 'host-off', message: expect.stringContaining('Turn Acme off and on') },
    });
    expect(said.at(-1)).toBe('The host of Acme quit unexpectedly again, so cadflow left it off.');
    expect(made).toHaveLength(2);
    h.sync([spec(answers, { revision: 2 })]);
    expect(await h.call('acme', fn('acme.go'), { n: 1 }, 'globex')).toEqual({ value: 2 });
  });

  it('counts afresh once a host stopped because it was idle', async () => {
    const { h, made, until } = hosts({ idle: 20 });
    h.sync([spec(answers)]);
    await h.call('acme', fn('acme.go'), { n: 1 }, 'globex');
    made[0]!.kill();
    await until(() => h.state('acme')?.state === 'stopped');
    await h.call('acme', fn('acme.go'), { n: 1 }, 'globex');
    await until(() => h.state('acme')?.state === 'stopped' && !made[1]!.alive);
    await h.call('acme', fn('acme.go'), { n: 1 }, 'globex');
    made[2]!.kill();
    await until(() => h.state('acme')?.state !== 'running');
    expect(h.state('acme')).toEqual({ state: 'stopped' });
  });

  it('stops a host that stops answering, and fails its call', async () => {
    const { h, made, until } = hosts({ checkEvery: 10, hungAfter: 40 });
    h.sync([spec("cadflow.functions.handle('acme.go', () => new Promise(() => {}));")]);
    const waiting = h.call('acme', fn('acme.go'), {}, 'globex');
    await until(() => h.state('acme')?.state === 'running');
    made[0]!.hung = true;
    expect(await waiting).toEqual({
      error: { code: 'host-stopped', message: 'The host of Acme stopped before it answered: it stopped answering for 0 seconds.' },
    });
    expect(made[0]!.alive).toBe(false);
  });

  it('stops a host that uses more memory than it may', async () => {
    const { h, made } = hosts({ checkEvery: 10, memory: 1000 }, { memory: 2000 });
    h.sync([spec("cadflow.functions.handle('acme.go', () => new Promise(() => {}));")]);
    expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({
      error: { code: 'host-stopped', message: 'The host of Acme stopped before it answered: it used more than 0 MB of memory.' },
    });
    expect(made[0]!.alive).toBe(false);
  });

  it('stops a host when its package stops running or changes, and gives it new settings without a restart', async () => {
    const { h, made } = hosts();
    const reads = "cadflow.functions.handle('acme.go', () => cadflow.settings.get('acme.view'));";
    h.sync([spec(reads, { settings: { 'acme.view': 'top' } })]);
    expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: 'top' });
    h.sync([spec(reads, { settings: { 'acme.view': 'front' } })]);
    expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: 'front' });
    expect(made).toHaveLength(1);
    h.sync([spec(reads, { settings: { 'acme.view': 'front' }, grants: { data: null, folders: [], network: ['api.acme.example'], programs: [] } })]);
    expect(made[0]!.alive).toBe(false);
    h.sync([]);
    expect(h.state('acme')).toBeUndefined();
    expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ error: { code: 'package-off', message: expect.any(String) } });
  });

  it('leaves off a host whose code fails as it starts, naming the place in your source', async () => {
    const { h, said } = hosts();
    h.sync([spec('const a = 1;\nnull.boom;')]);
    expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ error: { code: 'host-off', message: expect.stringContaining('(src/host.ts:2:6)') } });
    expect(h.state('acme')).toMatchObject({ state: 'off' });
    expect(said).toEqual([expect.stringContaining('The host code of Acme stopped as it started')]);
  });

  it('answers a call that waits for the host to start when its package stops meanwhile', async () => {
    const { h } = hosts();
    h.sync([spec(answers)]);
    const waiting = h.call('acme', fn('acme.go'), { n: 1 }, 'globex');
    h.sync([]);
    expect(await waiting).toEqual({ error: { code: 'host-stopped', message: expect.stringContaining('its package stopped running') } });
  });

  it('answers a call with an error when the host cannot start', async () => {
    const h = new Hosts({
      spawn: () => {
        throw new Error('no process');
      },
      log: () => {},
      say: () => {},
      packageLog: new PackageLog(),
      locate: () => [],
      onChange: () => {},
      callOut: async () => ({ value: null }),
      runFor: async () => ({ value: {} }),
      notify: () => {},
      serve: async () => ({ value: null }),
    });
    h.sync([spec(answers)]);
    expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ error: { code: 'failed', message: expect.stringContaining('no process') } });
  });

  it("passes the host code's own calls to the runtime, as its package", async () => {
    const asked: unknown[] = [];
    const { h } = hosts({}, { callOut: async (from, id, args) => (asked.push([from, id, args]), { value: 'bolt' }) as never });
    h.sync([spec("cadflow.functions.handle('acme.go', () => cadflow.functions.call('globex.parts', { n: 1 }));")]);
    expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: 'bolt' });
    expect(asked).toEqual([['acme', 'globex.parts', { n: 1 }]]);
  });

  describe('a file the person picked', () => {
    const files = () => {
      const dir = mkdtempSync(join(tmpdir(), 'cadflow-picked-'));
      const part = join(dir, 'bracket.csv');
      writeFileSync(part, 'bolt,2');
      return { dir, part, other: join(dir, 'other.csv') };
    };
    const tryIt = (body: string) => `cadflow.functions.handle('acme.go', async (args) => { try { ${body} } catch (e) { return e.code + ': ' + e.message; } });`;

    it('reads a file the person picked to open, named in a dialog of the package', async () => {
      const { part } = files();
      const asked: unknown[] = [];
      const { h } = hosts({}, { pick: async (request) => (asked.push(request), part) });
      h.sync([
        spec(
          tryIt(
            "const file = await cadflow.files.pick({ title: 'Choose a parts list', filters: [{ name: 'Lists', extensions: ['csv'] }] }); return [file.name, await cadflow.files.read(file)];",
          ),
        ),
      ]);
      expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: ['bracket.csv', 'bolt,2'] });
      expect(asked).toEqual([{ package: 'Acme', save: false, title: 'Choose a parts list', filters: [{ name: 'Lists', extensions: ['csv'] }] }]);
    });

    it('answers null when the person cancels the dialog', async () => {
      const { h } = hosts({}, { pick: async () => null });
      h.sync([spec(tryIt('return await cadflow.files.pick();'))]);
      expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: null });
    });

    it('holds a write to a picked file to 50 MB and to real base64 in the main process too, whatever the host sends', async () => {
      const { other } = files();
      const { h, made } = hosts({}, { pick: async () => other });
      h.sync([spec(tryIt('return (await cadflow.files.pick({ save: true })).picked;'))]);
      const { value: picked } = (await h.call('acme', fn('acme.go'), {}, 'globex')) as { value: number };
      const answers: MainToHost[] = [];
      const post = made[0]!.post.bind(made[0]);
      made[0]!.post = (message) => (answers.push(message), post(message));
      // Three bytes each: past 50 MB, though under the most characters a message may carry.
      made[0]!.fromHost({ type: 'writePicked', call: 901, picked, text: '€'.repeat(17_500_000), as: 'utf8' });
      made[0]!.fromHost({ type: 'writePicked', call: 902, picked, text: 'not base64!', as: 'base64' });
      await vi.waitUntil(() => answers.filter((m) => m.type === 'answer').length === 2, { timeout: 10_000 });
      expect(answers.filter((m) => m.type === 'answer').map((m) => [m.call, 'error' in m ? m.error?.code : 'written'])).toEqual([
        [901, 'too-large'],
        [902, 'invalid-args'],
      ]);
      expect(existsSync(other)).toBe(false);
    });

    it('refuses to read or write a picked item that is not a file, such as a pipe, before opening it', async () => {
      const { dir } = files();
      for (const save of [false, true]) {
        const { h } = hosts({}, { pick: async () => dir });
        h.sync([
          spec(
            tryIt(
              `const file = await cadflow.files.pick({ save: ${save} }); return ${save} ? await cadflow.files.write(file, 'x') : await cadflow.files.read(file);`,
            ),
          ),
        ]);
        expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: expect.stringMatching(/^not-allowed: The picked item is not a file/) });
      }
    });

    it('refuses to change a file picked to open', async () => {
      const { part } = files();
      const { h } = hosts({}, { pick: async () => part });
      h.sync([spec(tryIt("await cadflow.files.write(await cadflow.files.pick(), 'nut,1'); return 'written';"))]);
      expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: expect.stringMatching(/^not-allowed: /) });
      expect(readFileSync(part, 'utf8')).toBe('bolt,2');
    });

    it('writes and reads a file picked to save', async () => {
      const { other } = files();
      const { h } = hosts({}, { pick: async () => other });
      h.sync([
        spec(tryIt("const file = await cadflow.files.pick({ save: true }); await cadflow.files.write(file, 'nut,1'); return await cadflow.files.read(file);")),
      ]);
      expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: 'nut,1' });
      expect(readFileSync(other, 'utf8')).toBe('nut,1');
    });

    it('writes and reads the bytes of a file picked to save as base64, and refuses text that is not base64', async () => {
      const { other } = files();
      const { h } = hosts({}, { pick: async () => other });
      h.sync([
        spec(
          tryIt(
            "const file = await cadflow.files.pick({ save: true }); await cadflow.files.write(file, 'AAH/', { as: 'base64' }); const bad = await cadflow.files.write(file, 'not base64!', { as: 'base64' }).catch((e) => e.code); return [await cadflow.files.read(file, { as: 'base64' }), bad];",
          ),
        ),
      ]);
      expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: ['AAH/', 'invalid-args'] });
      expect([...readFileSync(other)]).toEqual([0, 1, 255]);
    });

    it('reaches only the file picked: not another by path, nor a handle it made up', async () => {
      const { part, other } = files();
      writeFileSync(other, 'secret');
      const { h } = hosts({}, { pick: async () => part });
      h.sync([
        spec(
          tryIt(
            `await cadflow.files.pick(); const a = await cadflow.files.read(${JSON.stringify(other)}).catch((e) => e.code); const b = await cadflow.files.read({ picked: 2, name: 'other.csv' }).catch((e) => e.code); return [a, b];`,
          ),
        ),
      ]);
      expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: ['not-allowed', 'file-not-found'] });
    });

    it('forgets what was picked when the host stops, so its number reaches no file picked later', async () => {
      const { part, other } = files();
      writeFileSync(other, 'picked later');
      const picks = [part, other];
      const { h, until } = hosts({ idle: 20 }, { pick: async () => picks.shift()! });
      h.sync([
        spec(
          "cadflow.functions.handle('acme.go', async (args) => { if (args.pick) return (await cadflow.files.pick()).picked; return cadflow.files.read({ picked: args.n, name: 'x' }).catch((e) => e.code); });",
        ),
      ]);
      const n = (await h.call('acme', fn('acme.go'), { pick: true }, 'globex')) as { value: number };
      await until(() => h.state('acme')?.state === 'stopped');
      await h.call('acme', fn('acme.go'), { pick: true }, 'globex');
      expect(await h.call('acme', fn('acme.go'), { n: n.value }, 'globex')).toEqual({ value: 'file-not-found' });
    });

    it('says a picked file is missing by its name alone, not its folder', async () => {
      const { dir } = files();
      const { h } = hosts({}, { pick: async () => join(dir, 'unwritten.csv') });
      h.sync([spec(tryIt('await cadflow.files.read(await cadflow.files.pick({ save: true }));'))]);
      const answer = (await h.call('acme', fn('acme.go'), {}, 'globex')) as { value: string };
      expect(answer.value).toMatch(/^file-not-found: .*unwritten\.csv/);
      expect(answer.value).not.toContain(dir);
    });

    it('cannot pick when cadflow has no dialog to show', async () => {
      const { h } = hosts();
      h.sync([spec(tryIt('return await cadflow.files.pick();'))]);
      expect(await h.call('acme', fn('acme.go'), {}, 'globex')).toEqual({ value: expect.stringMatching(/^not-available: /) });
    });
  });

  describe('progress', () => {
    // A command that counts in steps the test lets through, with a note it updates and ends.
    const counting = `
      const waiting = [];
      cadflow.functions.handle('acme.step', () => { waiting.splice(0).forEach((wake) => wake()); });
      cadflow.functions.handle('acme.note', () => { cadflow.screen.progress('Waiting'); });
      cadflow.functions.handle('acme.go', async (args) => {
        let stopped = false;
        let wake;
        const note = cadflow.screen.progress('Counting', args.cancel ? { onCancel: () => { stopped = true; wake(); } } : {});
        for (let n = 1; n <= 3; n++) {
          await new Promise((resolve) => waiting.push((wake = resolve)));
          if (stopped) return 'stopped at ' + n;
          note.update('Counting ' + n + ' of 3', n / 3);
        }
        note.end();
        return 'counted';
      });`;
    const counter = (limits: Partial<HostLimits> = {}) => {
      const made = hosts(limits);
      made.h.sync([spec(counting, { functions: ['acme.go', 'acme.step', 'acme.note'] })]);
      return made;
    };

    it('lists the note as the host code updates it, and drops it when it ends', async () => {
      const { h, until } = counter();
      const going = h.call('acme', fn('acme.go'), {}, 'globex');
      await until(() => h.tasks().length === 1);
      expect(h.tasks()).toEqual([{ id: 'acme/1', package: 'acme', text: 'Counting', cancelable: false }]);
      await h.call('acme', fn('acme.step'), {}, 'globex');
      await until(() => h.tasks()[0]?.done !== undefined);
      expect(h.tasks()).toEqual([{ id: 'acme/1', package: 'acme', text: 'Counting 1 of 3', done: 1 / 3, cancelable: false }]);
      await h.call('acme', fn('acme.step'), {}, 'globex');
      await h.call('acme', fn('acme.step'), {}, 'globex');
      expect(await going).toEqual({ value: 'counted' });
      await until(() => h.tasks().length === 0);
    });

    it('cancels the newest note it can, which calls its onCancel and takes it away', async () => {
      const { h, until } = counter();
      const plain = h.call('acme', fn('acme.go'), {}, 'globex');
      await until(() => h.tasks().length === 1);
      const going = h.call('acme', fn('acme.go'), { cancel: true }, 'globex');
      await until(() => h.tasks().length === 2);
      expect(h.tasks().map((t) => [t.id, t.cancelable])).toEqual([
        ['acme/1', false],
        ['acme/2', true],
      ]);
      expect(h.cancel()).toBe(true);
      expect(h.tasks().map((t) => t.id)).toEqual(['acme/1']);
      expect(await going).toEqual({ value: 'stopped at 1' });
      // The note without onCancel cannot be canceled, by name or as the newest.
      expect(h.cancel('acme/1')).toBe(false);
      expect(h.cancel()).toBe(false);
      for (let n = 0; n < 3; n++) await h.call('acme', fn('acme.step'), {}, 'globex');
      expect(await plain).toEqual({ value: 'counted' });
    });

    it('cancels the newest note of all the hosts, whichever host started first', async () => {
      const made = hosts();
      const notes = (id: string) =>
        spec(`cadflow.functions.handle('${id}.note', () => { cadflow.screen.progress('Waiting', { onCancel: () => {} }); });`, {
          id,
          name: id,
          functions: [`${id}.note`],
        });
      made.h.sync([notes('alpha'), notes('beta')]);
      for (const id of ['alpha', 'beta', 'alpha']) await made.h.call(id, fn(`${id}.note`), {}, 'globex');
      await made.until(() => made.h.tasks().length === 3);
      expect(made.h.cancel()).toBe(true);
      expect(
        made.h
          .tasks()
          .map((t) => t.id)
          .toSorted(),
      ).toEqual(['alpha/1', 'beta/1']);
    });

    it('keeps a canceled note away when an update to it was already on its way', async () => {
      const { h, made, until } = counter();
      void h.call('acme', fn('acme.go'), { cancel: true }, 'globex');
      await until(() => h.tasks().length === 1);
      expect(h.cancel()).toBe(true);
      made[0]!.fromHost({ type: 'progress', task: 1, text: 'Counting 1 of 3', done: 1 / 3, cancelable: true });
      expect(h.tasks()).toEqual([]);
    });

    it('keeps the host running while a note shows, and drops its notes when it stops', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const { h, made, until } = counter({ idle: 20 });
        await h.call('acme', fn('acme.note'), {}, 'globex');
        await until(() => h.tasks().length === 1);
        await vi.advanceTimersByTimeAsync(1000);
        expect(made[0]!.alive).toBe(true);
        made[0]!.kill();
        await until(() => h.tasks().length === 0);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
