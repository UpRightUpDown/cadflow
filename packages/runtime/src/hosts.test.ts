import { describe, expect, it } from 'vitest';
import type { JsonObject } from '@cadflow/contracts/page';
import { FakeHostProcess as Fake } from './host-fake.ts';
import { Hosts, type HostLimits, type HostSpec } from './hosts.ts';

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

const answers = "cadflow.functions.handle('acme.go', (args) => args.n * 2); cadflow.commands.handle('acme.run', () => 'ran');";

function hosts(limits: Partial<HostLimits> = {}, options: { memory?: number; callOut?: (from: string, id: string, args: JsonObject) => Promise<never> } = {}) {
  const made: Fake[] = [];
  const said: string[] = [];
  const watchers: (() => void)[] = [];
  const h = new Hosts({
    spawn: () => {
      const fake = new Fake();
      if (options.memory !== undefined) fake.memory = options.memory;
      made.push(fake);
      return fake;
    },
    log: () => {},
    say: (text) => said.push(text),
    onChange: () => watchers.splice(0).forEach((w) => w()),
    callOut: options.callOut ?? (async () => ({ value: null }) as never),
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
  return { h, made, said, until };
}

describe('Hosts', () => {
  it('starts a host on the first call, and only one for many calls', async () => {
    const { h, made } = hosts();
    h.sync([spec(answers)]);
    expect(h.state('acme')).toEqual({ state: 'stopped' });
    const [a, b] = await Promise.all([h.call('acme', 'acme.go', { n: 2 }, 'globex'), h.call('acme', 'acme.go', { n: 3 }, 'globex')]);
    expect([a, b]).toEqual([{ value: 4 }, { value: 6 }]);
    expect(await h.run('acme', 'acme.run', {})).toBe('ran');
    expect(made).toHaveLength(1);
    expect(h.state('acme')).toEqual({ state: 'running', pid: made[0]!.pid });
  });

  // A command whose change for a program the person refused says so, as it does from a tab.
  it("keeps a command's refused failure, and calls any other failed", async () => {
    const { h } = hosts();
    h.sync([spec("cadflow.commands.handle('acme.no', () => { throw Object.assign(new Error('You said no.'), { code: 'refused' }); }); cadflow.commands.handle('acme.odd', () => { throw Object.assign(new Error('Odd.'), { code: 'odd' }); });", { commands: ['acme.no', 'acme.odd'] })]);
    await expect(h.run('acme', 'acme.no', {})).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('You said no.') });
    await expect(h.run('acme', 'acme.odd', {})).rejects.toMatchObject({ code: 'failed' });
  });

  it('stops a host with nothing to do, and starts it again on the next call', async () => {
    const { h, made, until } = hosts({ idle: 20 });
    h.sync([spec(answers)]);
    await h.call('acme', 'acme.go', { n: 1 }, 'globex');
    await until(() => h.state('acme')?.state === 'stopped');
    expect(made[0]!.alive).toBe(false);
    expect(await h.call('acme', 'acme.go', { n: 5 }, 'globex')).toEqual({ value: 10 });
    expect(made).toHaveLength(2);
  });

  it('fails the call in flight when the host stops by itself, says so once, and starts it again', async () => {
    const { h, made, said } = hosts();
    h.sync([spec("cadflow.functions.handle('acme.go', () => new Promise(() => {}));")]);
    const waiting = h.call('acme', 'acme.go', {}, 'globex');
    await Promise.resolve().then(() => new Promise((resolve) => setTimeout(resolve, 5)));
    made[0]!.kill();
    expect(await waiting).toEqual({ error: { code: 'host-stopped', message: 'The host of Acme stopped before it answered: it quit unexpectedly.' } });
    expect(said).toEqual(['The host of Acme quit unexpectedly. It starts again when next needed.']);
    h.sync([spec(answers)]);
    expect(await h.call('acme', 'acme.go', { n: 1 }, 'globex')).toEqual({ value: 2 });
  });

  it('leaves a host off after it stops by itself twice, until its package changes', async () => {
    const { h, made, said, until } = hosts();
    h.sync([spec(answers)]);
    for (const time of [0, 1]) {
      await h.call('acme', 'acme.go', { n: 1 }, 'globex');
      made[time]!.kill();
      await until(() => h.state('acme')?.state !== 'running');
    }
    expect(h.state('acme')).toEqual({ state: 'off', problem: expect.stringContaining('stopped twice') });
    expect(await h.call('acme', 'acme.go', { n: 1 }, 'globex')).toEqual({ error: { code: 'host-off', message: expect.stringContaining('Turn Acme off and on') } });
    expect(said.at(-1)).toBe('The host of Acme quit unexpectedly again, so cadflow left it off.');
    expect(made).toHaveLength(2);
    h.sync([spec(answers, { revision: 2 })]);
    expect(await h.call('acme', 'acme.go', { n: 1 }, 'globex')).toEqual({ value: 2 });
  });

  it('counts afresh once a host stopped because it was idle', async () => {
    const { h, made, until } = hosts({ idle: 20 });
    h.sync([spec(answers)]);
    await h.call('acme', 'acme.go', { n: 1 }, 'globex');
    made[0]!.kill();
    await until(() => h.state('acme')?.state === 'stopped');
    await h.call('acme', 'acme.go', { n: 1 }, 'globex');
    await until(() => h.state('acme')?.state === 'stopped' && !made[1]!.alive);
    await h.call('acme', 'acme.go', { n: 1 }, 'globex');
    made[2]!.kill();
    await until(() => h.state('acme')?.state !== 'running');
    expect(h.state('acme')).toEqual({ state: 'stopped' });
  });

  it('stops a host that stops answering, and fails its call', async () => {
    const { h, made, until } = hosts({ checkEvery: 10, hungAfter: 40 });
    h.sync([spec("cadflow.functions.handle('acme.go', () => new Promise(() => {}));")]);
    const waiting = h.call('acme', 'acme.go', {}, 'globex');
    await until(() => h.state('acme')?.state === 'running');
    made[0]!.hung = true;
    expect(await waiting).toEqual({ error: { code: 'host-stopped', message: 'The host of Acme stopped before it answered: it stopped answering for 0 seconds.' } });
    expect(made[0]!.alive).toBe(false);
  });

  it('stops a host that uses more memory than it may', async () => {
    const { h, made } = hosts({ checkEvery: 10, memory: 1000 }, { memory: 2000 });
    h.sync([spec("cadflow.functions.handle('acme.go', () => new Promise(() => {}));")]);
    expect(await h.call('acme', 'acme.go', {}, 'globex')).toEqual({ error: { code: 'host-stopped', message: 'The host of Acme stopped before it answered: it used more than 0 MB of memory.' } });
    expect(made[0]!.alive).toBe(false);
  });

  it('stops a host when its package stops running or changes, and gives it new settings without a restart', async () => {
    const { h, made } = hosts();
    const reads = "cadflow.functions.handle('acme.go', () => cadflow.settings.get('acme.view'));";
    h.sync([spec(reads, { settings: { 'acme.view': 'top' } })]);
    expect(await h.call('acme', 'acme.go', {}, 'globex')).toEqual({ value: 'top' });
    h.sync([spec(reads, { settings: { 'acme.view': 'front' } })]);
    expect(await h.call('acme', 'acme.go', {}, 'globex')).toEqual({ value: 'front' });
    expect(made).toHaveLength(1);
    h.sync([spec(reads, { settings: { 'acme.view': 'front' }, grants: { data: null, folders: [], network: ['api.acme.example'], programs: [] } })]);
    expect(made[0]!.alive).toBe(false);
    h.sync([]);
    expect(h.state('acme')).toBeUndefined();
    expect(await h.call('acme', 'acme.go', {}, 'globex')).toEqual({ error: { code: 'package-off', message: expect.any(String) } });
  });

  it('leaves off a host whose code fails as it starts, naming the line', async () => {
    const { h, said } = hosts();
    h.sync([spec('const a = 1;\nnull.boom;')]);
    expect(await h.call('acme', 'acme.go', {}, 'globex')).toEqual({ error: { code: 'host-off', message: expect.stringContaining('packages/acme/host.js, line 2') } });
    expect(h.state('acme')).toMatchObject({ state: 'off' });
    expect(said).toEqual([expect.stringContaining('The host code of Acme stopped as it started')]);
  });

  it('answers a call that waits for the host to start when its package stops meanwhile', async () => {
    const { h } = hosts();
    h.sync([spec(answers)]);
    const waiting = h.call('acme', 'acme.go', { n: 1 }, 'globex');
    h.sync([]);
    expect(await waiting).toEqual({ error: { code: 'host-stopped', message: expect.stringContaining('its package stopped running') } });
  });

  it('answers a call with an error when the host cannot start', async () => {
    const h = new Hosts({ spawn: () => { throw new Error('no process'); }, log: () => {}, say: () => {}, onChange: () => {}, callOut: async () => ({ value: null }), notify: () => {}, serve: async () => ({ value: null }) });
    h.sync([spec(answers)]);
    expect(await h.call('acme', 'acme.go', {}, 'globex')).toEqual({ error: { code: 'failed', message: expect.stringContaining('no process') } });
  });

  it("passes the host code's own calls to the runtime, as its package", async () => {
    const asked: unknown[] = [];
    const { h } = hosts({}, { callOut: async (from, id, args) => (asked.push([from, id, args]), { value: 'bolt' }) as never });
    h.sync([spec("cadflow.functions.handle('acme.go', () => cadflow.functions.call('globex.parts', { n: 1 }));")]);
    expect(await h.call('acme', 'acme.go', {}, 'globex')).toEqual({ value: 'bolt' });
    expect(asked).toEqual([['acme', 'globex.parts', { n: 1 }]]);
  });
});
