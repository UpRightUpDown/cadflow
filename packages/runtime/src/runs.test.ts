import { describe, expect, it } from 'vitest';
import { runLimits } from '@cadflow/contracts/runs';
import type { Access } from '@cadflow/contracts/operation';
import { Commands } from './commands.ts';
import { programsNow } from './on-behalf.ts';
import { OperationError, Operations } from './operations.ts';
import { Runs } from './runs.ts';
import { runsCancel, runsGet, runsList, runsStart } from '@cadflow/contracts/runs';

const person = { access: 'full' as const, via: 'outside' as const };
const program = (id: string, access: Access = 'act') => ({ access, via: 'outside' as const, program: id });

// A command whose code waits to be let go, and a chain that waits too, so each stage can be seen.
function setUp(options: { paired?: Map<string, Access>; tabs?: number[] } = {}) {
  const commands = new Commands();
  const paired =
    options.paired ??
    new Map<string, Access>([
      ['p1', 'act'],
      ['p2', 'act'],
    ]);
  let clock = 0;
  const ran: { args: unknown; tab: unknown; programs: readonly string[] }[] = [];
  const release: ((value: unknown) => void)[] = [];
  const chains: {
    proceed: () => Promise<unknown>;
    answer: (outcome: { value: unknown; stoppedBy?: string }) => void;
    fail: (error: unknown) => void;
    tab: number | undefined;
  }[] = [];
  let holdChains = false;
  commands.setChain((event, final, { tab }) => {
    if (!holdChains) return final(event).then((value) => ({ value }));
    return new Promise((resolve, reject) => chains.push({ proceed: () => final(event), answer: resolve, fail: reject, tab }));
  });
  commands.register({
    id: 'acme.slow',
    title: 'Slow',
    inTab: true,
    capture: ({ tab }) => tab ?? 1,
    run: (args, tab) => new Promise((resolve) => (ran.push({ args, tab, programs: programsNow() }), release.push(resolve))),
  });
  commands.register({ id: 'acme.quick', title: 'Quick', run: (args) => ({ echoed: args }) });
  commands.register({ id: 'acme.manage', title: 'Manage', access: 'full', run: () => 'managed' });
  commands.register({ id: 'acme.answer', title: 'Answer', person: true, run: () => 'answered' });
  commands.register({ id: 'acme.broken', title: 'Broken', run: () => (undefined as unknown as { x: string }).x });
  commands.register({
    id: 'acme.own',
    title: 'Own error',
    run: () => {
      throw new OperationError('no-view', 'No view is open.');
    },
  });
  const logged: string[] = [];
  const tabs = new Set(options.tabs ?? [1, 2]);
  const runs = new Runs({
    commands,
    allowed: (owner, access) =>
      owner === '' || (paired.has(owner) && ['read', 'act', 'full'].indexOf(paired.get(owner)!) >= ['read', 'act', 'full'].indexOf(access)),
    log: (message) => logged.push(message),
    tabOpen: (tab) => tabs.has(tab),
    off: (id) => (id.startsWith('acme.off') ? { code: 'package-off', message: 'Acme off is turned off.' } : undefined),
    now: () => clock,
  });
  return {
    commands,
    runs,
    ran,
    release,
    chains,
    logged,
    paired,
    tabs,
    hold: () => (holdChains = true),
    tick: (ms: number) => (clock += ms),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Runs', () => {
  it('answers at once with a starting run, follows it to its outcome, and keeps what it was given and gave back for its owner', async () => {
    const { runs, ran, release } = setUp();
    const { run, joined } = runs.start({ id: 'acme.slow', args: { edge: 'e1' } }, program('p1'));
    expect(joined).toBe(false);
    expect(run).toMatchObject({ command: 'acme.slow', args: { edge: 'e1' }, status: 'running' });
    expect(run.id.startsWith(`${runs.started}-`)).toBe(true);
    // It ran for the program that asked, through the one command path.
    expect(ran).toEqual([{ args: { edge: 'e1' }, tab: 1, programs: [] }]);
    const waiting = runs.get(run.id, program('p1'), true);
    release[0]!({ count: 2 });
    expect(await waiting).toMatchObject({ status: 'done', result: { count: 2 }, finished: expect.any(String) });
  });

  it('runs a run for the program that asked, through its asynchronous work', async () => {
    const { runs, ran, release } = setUp();
    const operations = new Operations();
    operations.handle(runsStart, (args, caller) => runs.start(args, caller));
    await operations.call('runs.start', { id: 'acme.slow' }, program('p1'));
    expect(ran[0]!.programs).toEqual(['p1']);
    release[0]!(null);
  });

  it('joins a repeated request with the same payload, in any key order, and refuses a different one', async () => {
    const { runs, ran } = setUp();
    const first = runs.start({ id: 'acme.slow', args: { a: 1, b: { c: 2, d: 3 } }, requestId: 'r1', start: runs.started }, program('p1'));
    const again = runs.start({ id: 'acme.slow', args: { b: { d: 3, c: 2 }, a: 1 }, requestId: 'r1', start: runs.started }, program('p1'));
    expect(again).toEqual({ run: first.run, joined: true });
    expect(ran).toHaveLength(1);
    expect(() => runs.start({ id: 'acme.slow', args: { a: 2 }, requestId: 'r1', start: runs.started }, program('p1'))).toThrow(
      expect.objectContaining({ code: 'request-conflict' }),
    );
    expect(() => runs.start({ id: 'acme.slow', args: { a: 1, b: { c: 2, d: 3 } }, tab: 2, requestId: 'r1', start: runs.started }, program('p1'))).toThrow(
      expect.objectContaining({ code: 'request-conflict' }),
    );
    // Another program's request id is its own.
    expect(runs.start({ id: 'acme.slow', args: { a: 1, b: { c: 2, d: 3 } }, requestId: 'r1', start: runs.started }, program('p2')).joined).toBe(false);
    expect(ran).toHaveLength(2);
  });

  it('refuses a request id whose run it no longer keeps, rather than run it again, and one meant for an earlier start of cadflow', async () => {
    const { runs, tick } = setUp();
    const { run } = runs.start({ id: 'acme.quick', requestId: 'r1', start: runs.started }, program('p1'));
    await settle();
    tick(runLimits.keptMinutes * 60_000 + 1);
    await expect(runs.get(run.id, program('p1'))).rejects.toMatchObject({ code: 'run-not-found' });
    expect(() => runs.start({ id: 'acme.quick', requestId: 'r1', start: runs.started }, program('p1'))).toThrow(
      expect.objectContaining({ code: 'request-expired' }),
    );
    expect(() => runs.start({ id: 'acme.quick', requestId: 'r2', start: 'deadbeef' }, program('p1'))).toThrow(expect.objectContaining({ code: 'restarted' }));
    expect(runs.start({ id: 'acme.quick', requestId: 'r2', start: runs.started }, program('p1')).joined).toBe(false);
    await expect(runs.get('deadbeef-0123456789ab', program('p1'))).rejects.toMatchObject({
      code: 'run-not-found',
      message: expect.stringContaining('started again'),
    });
  });

  it('answers a repeated request with its run though its command is gone since, as when its package was turned off', async () => {
    const { runs, commands } = setUp();
    const remove = commands.register({ id: 'acme.gone', title: 'Gone', run: () => 'ran' });
    const { run } = runs.start({ id: 'acme.gone', requestId: 'r1', start: runs.started }, program('p1'));
    await settle();
    remove();
    expect(runs.start({ id: 'acme.gone', requestId: 'r1', start: runs.started }, program('p1'))).toMatchObject({
      run: { id: run.id, status: 'done', result: 'ran' },
      joined: true,
    });
    // Read access cannot join what act access asked for.
    expect(() => runs.start({ id: 'acme.gone', requestId: 'r1', start: runs.started }, program('p1', 'read'))).toThrow(
      expect.objectContaining({ code: 'not-allowed' }),
    );
  });

  it("never shows one caller another's run, its arguments or its result, and says it is not found as for an unknown id", async () => {
    const { runs, release } = setUp();
    const { run } = runs.start({ id: 'acme.slow', args: { secret: 'x' } }, program('p1'));
    const unknown = await runs.get('nope', program('p2')).catch((error: OperationError) => error.code);
    for (const caller of [program('p2'), person]) {
      await expect(runs.get(run.id, caller)).rejects.toMatchObject({ code: unknown });
      expect(() => runs.cancel(run.id, caller)).toThrow(expect.objectContaining({ code: 'run-not-found' }));
      expect(runs.list(caller)).toEqual([]);
    }
    expect(runs.list(program('p1'))).toEqual([expect.not.objectContaining({ args: expect.anything() })]);
    release[0]!('secret result');
    await settle();
    expect(runs.list(program('p1'))[0]).not.toHaveProperty('result');
    expect(runs.list(program('p1'))[0]).toMatchObject({ status: 'done', command: 'acme.slow' });
  });

  it('checks access as commands.run does, before anything runs', () => {
    const { runs, ran } = setUp();
    expect(() => runs.start({ id: 'acme.manage' }, program('p1'))).toThrow(expect.objectContaining({ code: 'not-allowed' }));
    expect(() => runs.start({ id: 'acme.answer' }, person)).toThrow(expect.objectContaining({ code: 'not-allowed' }));
    expect(() => runs.start({ id: 'acme.none' }, person)).toThrow(expect.objectContaining({ code: 'command-not-found' }));
    expect(() => runs.start({ id: 'acme.slow', tab: 9 }, person)).toThrow(expect.objectContaining({ code: 'tab-not-found' }));
    expect(ran).toEqual([]);
  });

  it('says a command whose package is off is off, when asked for and when it goes off in its chain, as commands.run does', async () => {
    const { runs, commands, chains, hold } = setUp();
    expect(() => runs.start({ id: 'acme.off.go' }, person)).toThrow(expect.objectContaining({ code: 'package-off', message: 'Acme off is turned off.' }));
    hold();
    const remove = commands.register({ id: 'acme.off.soon', title: 'Soon off', run: () => 'ran' });
    const { run } = runs.start({ id: 'acme.off.soon' }, person);
    remove();
    chains[0]!.fail(await chains[0]!.proceed().catch((error: unknown) => error));
    expect(await runs.get(run.id, person, true)).toMatchObject({ status: 'failed', error: { code: 'package-off' } });
  });

  it("keeps the fields of a typed command's refusal, as commands.run gives them", async () => {
    const { runs, commands } = setUp();
    commands.register({
      id: 'acme.typed',
      title: 'Typed',
      args: { type: 'object', properties: { over: { type: 'number' } }, required: ['over'] },
      run: () => 'ran',
    });
    const { run } = runs.start({ id: 'acme.typed' }, person);
    expect(await runs.get(run.id, person, true)).toMatchObject({
      status: 'failed',
      error: { code: 'missing-args', fields: [{ path: 'over', message: 'Give a value for it' }] },
    });
  });

  it('keeps a joined request answering after its tab closed', () => {
    const { runs, tabs } = setUp();
    const { run } = runs.start({ id: 'acme.slow', tab: 2, requestId: 'r1', start: runs.started }, program('p1'));
    tabs.delete(2);
    expect(runs.start({ id: 'acme.slow', tab: 2, requestId: 'r1', start: runs.started }, program('p1'))).toEqual({ run, joined: true });
  });

  it('runs a command in the tab named, and refuses a tab for a command that does not act in one', async () => {
    const { runs, ran, release } = setUp();
    runs.start({ id: 'acme.slow', tab: 2 }, person);
    expect(ran[0]!.tab).toBe(2);
    release[0]!(null);
    expect(() => runs.start({ id: 'acme.quick', tab: 2 }, person)).toThrow(expect.objectContaining({ code: 'not-in-tab' }));
  });

  it("cancels a run still in its chain for good, so its command's own code never runs, whatever the chain does next", async () => {
    const { runs, ran, chains, hold } = setUp();
    hold();
    const { run } = runs.start({ id: 'acme.slow' }, program('p1'));
    expect(run.status).toBe('starting');
    expect(runs.cancel(run.id, program('p1'))).toMatchObject({ canceled: true, run: { status: 'canceled' } });
    // A handler goes on and passes the command on: its code still does not run.
    await expect(chains[0]!.proceed()).rejects.toMatchObject({ code: 'canceled' });
    chains[0]!.answer({ value: 'handled' });
    await settle();
    expect(ran).toEqual([]);
    expect(await runs.get(run.id, program('p1'))).toMatchObject({ status: 'canceled' });
  });

  it('cannot stop a run whose code started: it says so, and the run ends with its real outcome', async () => {
    const { runs, release } = setUp();
    const { run } = runs.start({ id: 'acme.slow' }, program('p1'));
    expect(runs.cancel(run.id, program('p1'))).toMatchObject({ canceled: false, run: { status: 'running', cancelRequested: true } });
    release[0]!('made');
    expect(await runs.get(run.id, program('p1'), true)).toMatchObject({ status: 'done', result: 'made', cancelRequested: true });
    expect(runs.cancel(run.id, program('p1'))).toMatchObject({ canceled: false, run: { status: 'done' } });
  });

  it('says a stopped run was stopped, and a failed one as commands.run would', async () => {
    const { runs, commands, logged } = setUp();
    commands.setChain(async () => ({ value: { held: true }, stoppedBy: 'globex.watch' }));
    const stopped = runs.start({ id: 'acme.quick' }, person).run;
    expect(await runs.get(stopped.id, person, true)).toMatchObject({ status: 'stopped', stoppedBy: 'globex.watch', result: { held: true } });
    commands.setChain(async (event, final) => ({ value: await final(event) }));
    const own = runs.start({ id: 'acme.own' }, person).run;
    expect(await runs.get(own.id, person, true)).toMatchObject({ status: 'failed', error: { code: 'failed', message: 'No view is open.' } });
    const broken = runs.start({ id: 'acme.broken' }, person).run;
    expect(await runs.get(broken.id, person, true)).toMatchObject({
      status: 'failed',
      error: { code: 'internal', message: 'acme.broken failed inside cadflow.' },
    });
    expect(logged[0]).toContain('TypeError');
  });

  it("does not start a program's run once it lost the access, even where a handler in its chain catches the refusal", async () => {
    const { runs, ran, chains, hold, paired } = setUp();
    hold();
    const { run } = runs.start({ id: 'acme.slow' }, program('p1'));
    paired.set('p1', 'read');
    await expect(chains[0]!.proceed()).rejects.toMatchObject({ code: 'not-allowed' });
    chains[0]!.answer({ value: 'swallowed' });
    await settle();
    expect(ran).toEqual([]);
    // Read access cannot read what act access asked for.
    await expect(runs.get(run.id, program('p1', 'read'))).rejects.toMatchObject({ code: 'not-allowed' });
    expect(runs.list(program('p1', 'read'))).toEqual([]);
    paired.set('p1', 'act');
    expect(await runs.get(run.id, program('p1'))).toMatchObject({ status: 'failed', error: { code: 'not-allowed' } });
  });

  it("keeps a run's lost access as its failure when a handler answers what its command's result does not allow", async () => {
    const { commands, runs, ran, chains, hold, paired } = setUp();
    commands.register({ id: 'acme.count', title: 'Count', result: { type: 'number' }, run: () => (ran.push({ args: {}, tab: undefined, programs: [] }), 1) });
    hold();
    const { run } = runs.start({ id: 'acme.count' }, program('p1'));
    paired.delete('p1');
    await expect(chains[0]!.proceed()).rejects.toMatchObject({ code: 'not-allowed' });
    chains[0]!.answer({ value: 'swallowed' });
    await settle();
    expect(ran).toEqual([]);
    paired.set('p1', 'act');
    expect(await runs.get(run.id, program('p1'))).toMatchObject({ status: 'failed', error: { code: 'not-allowed' } });
  });

  it('does not answer a read that waited while its program was lowered with what the run made at act', async () => {
    const { runs, release, paired } = setUp();
    const { run } = runs.start({ id: 'acme.slow' }, program('p1'));
    const waiting = runs.get(run.id, program('p1'), true);
    paired.set('p1', 'read');
    release[0]!('made at act');
    await expect(waiting).rejects.toMatchObject({ code: 'not-allowed' });
    expect(runs.list(program('p1'))).toEqual([]);
  });

  it("does not start an unpaired program's run, and keeps its request ids, so asking again never runs it twice", async () => {
    const { runs, ran, chains, hold, paired } = setUp();
    hold();
    const { run } = runs.start({ id: 'acme.slow', requestId: 'r1', start: runs.started }, program('p1'));
    paired.delete('p1');
    await expect(chains[0]!.proceed()).rejects.toMatchObject({ code: 'not-allowed' });
    chains[0]!.answer({ value: 'swallowed' });
    await settle();
    expect(ran).toEqual([]);
    // Its pairing back, as after a programs file that could not be read for a moment.
    paired.set('p1', 'act');
    expect(runs.start({ id: 'acme.slow', requestId: 'r1', start: runs.started }, program('p1'))).toMatchObject({
      run: { id: run.id, status: 'failed' },
      joined: true,
    });
  });

  it('counts a run canceled in its chain as running until its chain ends, so canceling cannot pile up chains', async () => {
    const { runs, chains, hold } = setUp();
    hold();
    for (let i = 0; i < runLimits.running; i++) runs.cancel(runs.start({ id: 'acme.slow' }, program('p1')).run.id, program('p1'));
    expect(() => runs.start({ id: 'acme.slow' }, program('p1'))).toThrow(expect.objectContaining({ code: 'too-many-runs' }));
    for (const chain of chains) chain.answer({ value: null });
    await settle();
    expect(runs.start({ id: 'acme.quick' }, program('p1')).joined).toBe(false);
  });

  it('keeps a long run that finishes after many quick ones, as the newest', async () => {
    const { runs, release, tick } = setUp();
    const { run } = runs.start({ id: 'acme.slow' }, program('p1'));
    const waiting = runs.get(run.id, program('p1'), true);
    for (let i = 0; i < runLimits.kept + 1; i++) {
      tick(1);
      await runs.get(runs.start({ id: 'acme.quick' }, program('p1')).run.id, program('p1'), true);
    }
    tick(1);
    release[0]!('long');
    expect(await waiting).toMatchObject({ status: 'done', result: 'long' });
    expect(runs.list(program('p1'))).toHaveLength(runLimits.kept);
  });

  it('keeps each owner its newest finished runs, for a while, and bounds how many run at once', async () => {
    const { runs, release, tick } = setUp();
    for (let i = 0; i < runLimits.running; i++) runs.start({ id: 'acme.slow' }, program('p1'));
    expect(() => runs.start({ id: 'acme.slow' }, program('p1'))).toThrow(expect.objectContaining({ code: 'too-many-runs' }));
    // Another owner is not held up.
    runs.start({ id: 'acme.quick' }, program('p2'));
    for (const go of release) go(null);
    await settle();
    for (let i = 0; i < runLimits.kept + 5; i++) await runs.get(runs.start({ id: 'acme.quick' }, program('p1')).run.id, program('p1'), true);
    expect(runs.list(program('p1'))).toHaveLength(runLimits.kept);
    expect(runs.list(program('p2'))).toHaveLength(1);
    tick(runLimits.keptMinutes * 60_000 + 1);
    expect(runs.list(program('p1'))).toEqual([]);
  });

  it('forgets the oldest request ids past its limit, never one whose run still goes', async () => {
    const { runs, release } = setUp();
    runs.start({ id: 'acme.slow', requestId: 'held', start: runs.started }, program('p1'));
    for (let i = 0; i < runLimits.requestIds + 1; i++)
      await runs.get(runs.start({ id: 'acme.quick', requestId: `r${i}`, start: runs.started }, program('p1')).run.id, program('p1'), true);
    expect(runs.start({ id: 'acme.slow', requestId: 'held', start: runs.started }, program('p1')).joined).toBe(true);
    // r0 is forgotten, so asking again starts afresh: a request id lasts only so long, as runs.start says.
    expect(runs.start({ id: 'acme.quick', requestId: 'r0', start: runs.started }, program('p1')).joined).toBe(false);
    release[0]!(null);
  });

  it('describes every run operation with its limits and checks its answers against its schema', async () => {
    const { runs, release } = setUp();
    const operations = new Operations();
    operations.handle(runsStart, (args, caller) => runs.start(args, caller));
    operations.handle(runsGet, async ({ id, wait }, caller) => ({ run: await runs.get(id, caller, wait) }));
    operations.handle(runsList, (_args, caller) => ({ start: runs.started, runs: runs.list(caller) }));
    operations.handle(runsCancel, ({ id }, caller) => runs.cancel(id, caller));
    const { run } = (await operations.call('runs.start', { id: 'acme.slow', args: { n: 1 }, tab: 2, requestId: 'r', start: runs.started }, program('p1'))) as {
      run: { id: string };
    };
    release[0]!({ ok: true });
    expect(await operations.call('runs.get', { id: run.id, wait: true }, program('p1'))).toMatchObject({
      run: { status: 'done', result: { ok: true }, tab: 2, requestId: 'r' },
    });
    expect(await operations.call('runs.list', {}, program('p1', 'read'))).toEqual({ start: runs.started, runs: [] });
    await expect(operations.call('runs.cancel', { id: run.id }, program('p1', 'read'))).rejects.toMatchObject({ code: 'not-allowed' });
    // A request id without its start could run again after a restart, so the call is refused, naming start.
    await expect(operations.call('runs.start', { id: 'acme.quick', requestId: 'r3' }, program('p1'))).rejects.toMatchObject({
      code: 'invalid-args',
      message: expect.stringContaining('start:'),
    });
    expect(runsStart.description).toContain(String(runLimits.requestIds));
    expect(runsGet.description).toContain(String(runLimits.keptMinutes));
  });
});
