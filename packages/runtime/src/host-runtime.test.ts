import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostMessage, HostPackage, MainToHost } from '@cadflow/contracts/host';
import { startHost } from './host-runtime.ts';

const folder = () => mkdtempSync(join(tmpdir(), 'cadflow-host-'));

// One host, run in this process the way its own process runs it, with the messages it posts.
function host(code: string, pkg: Partial<HostPackage> = {}) {
  const posted: HostMessage[] = [];
  const waiting: { test: (m: HostMessage) => boolean; resolve: (m: HostMessage) => void }[] = [];
  let listener!: (message: MainToHost) => void;
  // Messages arrive through a function that is not in strict mode, whose frame a stack trace could
  // hand to the package's code if that code ran beneath it.
  const sloppy = runInThisContext('(function sloppy(listener, message) { listener(message); })') as (l: typeof listener, m: MainToHost) => void;
  startHost({
    post(message) {
      posted.push(message);
      for (const w of waiting.filter((each) => each.test(message))) {
        waiting.splice(waiting.indexOf(w), 1);
        w.resolve(message);
      }
    },
    onMessage: (l) => (listener = l),
  });
  const next = (test: (m: HostMessage) => boolean) => {
    const found = posted.find(test);
    return found ? Promise.resolve(found) : new Promise<HostMessage>((resolve) => waiting.push({ test, resolve }));
  };
  let calls = 0;
  const answer = async (message: MainToHost & { call: number }) => {
    sloppy(listener, message);
    const got = await next((m) => (m.type === 'result' || m.type === 'error') && m.call === message.call);
    return got.type === 'result' ? { value: got.value } : { error: { code: (got as { code: string }).code, message: (got as { message: string }).message } };
  };
  sloppy(listener, {
    type: 'start',
    package: { id: 'acme', name: 'Acme', code, file: 'packages/acme/host.js', settings: {}, functions: ['acme.go'], commands: ['acme.run'], grants: { data: null, folders: [], network: [], programs: [] }, ...pkg },
  });
  return {
    posted,
    next,
    send: (message: MainToHost) => sloppy(listener, message),
    started: () => next((m) => m.type === 'started' || m.type === 'failed'),
    call: (args: Record<string, unknown> = {}, caller = 'globex') => answer({ type: 'call', call: ++calls, function: 'acme.go', args: args as never, caller }),
    run: (args: Record<string, unknown> = {}) => answer({ type: 'run', call: ++calls, command: 'acme.run', args: args as never }),
  };
}

// Host code whose function acme.go runs `body` with `args` and answers what it returns.
const go = (body: string) => `cadflow.functions.handle('acme.go', async (args, info) => { ${body} });`;

describe('host code', () => {
  it('starts, offers its functions and commands, and gets the arguments and who called', async () => {
    const h = host(`${go('return { twice: args.n * 2, caller: info.caller };')} cadflow.commands.handle('acme.run', (args) => 'ran ' + args.what);`);
    expect(await h.started()).toEqual({ type: 'started' });
    expect(await h.call({ n: 21 })).toEqual({ value: { twice: 42, caller: 'globex' } });
    expect(await h.run({ what: 'it' })).toEqual({ value: 'ran it' });
  });

  it('fails on purpose with a code, and any other error as failed', async () => {
    const h = host(go("if (args.on) { const e = new Error('No parts.'); e.code = 'no-parts'; throw e; } throw 'plain';"));
    expect(await h.call({ on: true })).toEqual({ error: { code: 'no-parts', message: 'No parts.' } });
    expect(await h.call({})).toEqual({ error: { code: 'failed', message: 'plain' } });
  });

  it('names the line where its code stopped as it started', async () => {
    const h = host('const a = 1;\nnull.boom;');
    expect(await h.started()).toEqual({ type: 'failed', message: expect.stringContaining('null'), line: 2 });
  });

  it('takes only its own functions and commands', async () => {
    const h = host(go(`
      const codes = [];
      for (const hand of [() => cadflow.functions.handle('globex.go', () => 1), () => cadflow.functions.handle('acme.other', () => 1), () => cadflow.commands.handle('globex.run', () => 1)]) {
        try { hand(); } catch (e) { codes.push(e.code); }
      }
      return codes;`));
    expect(await h.call()).toEqual({ value: ['not-yours', 'function-not-found', 'not-yours'] });
  });

  it('reads its settings and hears when they change', async () => {
    const h = host(go("return cadflow.settings.get('acme.view');"), { settings: { 'acme.view': 'top' } });
    expect(await h.call()).toEqual({ value: 'top' });
    h.send({ type: 'settings', values: { 'acme.view': 'front' } });
    expect(await h.call()).toEqual({ value: 'front' });
  });

  it('has timers, and logs and notices that reach cadflow', async () => {
    const h = host(go("await new Promise((resolve) => setTimeout(resolve, 5)); console.log('waited', 5); cadflow.notify('Done.'); return 'ok';"));
    expect(await h.call()).toEqual({ value: 'ok' });
    expect(h.posted).toContainEqual({ type: 'log', level: 'info', message: 'waited 5' });
    expect(h.posted).toContainEqual({ type: 'notice', text: 'Done.' });
  });

  it('answers a ping, so cadflow knows it has not hung', async () => {
    const h = host('');
    h.send({ type: 'ping' });
    expect(await h.next((m) => m.type === 'pong')).toEqual({ type: 'pong' });
  });

  it('calls a function through cadflow and gets its answer', async () => {
    const h = host(go("return await cadflow.functions.call('globex.parts', { n: 1 });"));
    const answer = h.call();
    const asked = await h.next((m) => m.type === 'call');
    expect(asked).toEqual({ type: 'call', call: expect.any(Number), function: 'globex.parts', args: { n: 1 } });
    h.send({ type: 'answer', call: (asked as { call: number }).call, value: ['bolt'] });
    expect(await answer).toEqual({ value: ['bolt'] });
  });

  it("says the toolkit and events work in page code, not the host", async () => {
    const h = host(go("try { await cadflow.view.fit(); } catch (e) { return e.code + ': ' + e.message; }"));
    expect(await h.call()).toEqual({ value: expect.stringMatching(/^not-available: .*page code/) });
  });
});

describe('what host code can reach', () => {
  it('has nothing of Node or the web: no require, process, fetch or import', async () => {
    const h = host(go(`
      const kinds = [typeof require, typeof process, typeof fetch, typeof Buffer, typeof module, typeof globalThis.global];
      let imported = 'no';
      try { await import('node:fs'); imported = 'yes'; } catch {}
      return [...kinds, imported];`));
    expect(await h.call()).toEqual({ value: ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'no'] });
  });

  it('cannot reach out through the constructors of what cadflow gives it', async () => {
    const h = host(go(`
      const tries = [
        () => this.constructor.constructor('return typeof process')(),
        () => cadflow.files.read.constructor('return typeof process')(),
        () => cadflow.constructor.constructor('return typeof process')(),
        () => setTimeout.constructor('return typeof process')(),
        () => { const asked = cadflow.net.fetch('x'); asked.catch(() => {}); return Object.getPrototypeOf(asked).constructor.constructor('return typeof process')(); },
      ];
      const found = tries.map((t) => { try { return t(); } catch (e) { return 'threw'; } });
      try { await cadflow.files.read('/nowhere'); } catch (e) { found.push(e.constructor.constructor('return typeof process')()); }
      try { cadflow.functions.handle(); } catch (e) { found.push(e.constructor.constructor('return typeof process')()); }
      return found;`));
    expect(await h.call()).toEqual({ value: ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined'] });
  });

  it('cannot reach out through the frames of a stack trace', async () => {
    // Its code looks as it starts, in a timer and in a call, each with cadflow below it on the stack.
    const h = host(`
      const found = [];
      Error.stackTraceLimit = Infinity;
      const look = () => {
        Error.prepareStackTrace = (error, frames) => {
          for (const frame of frames) {
            for (const get of [() => frame.getThis(), () => frame.getFunction()]) {
              try { const value = get(); if (value !== undefined && value !== null) found.push(typeof value.constructor === 'function' ? value.constructor.constructor('return typeof process')() : 'value'); } catch { found.push('threw'); }
            }
          }
          return 'looked';
        };
        return new Error('look').stack;
      };
      const looked = [look()];
      setTimeout(() => looked.push(look()), 0);
      ${go("looked.push(look()); return { looked, found: found.filter((each) => each !== 'undefined') };")}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await h.call()).toEqual({ value: { looked: ['looked', 'looked', 'looked'], found: [] } });
  });
});

describe('files', () => {
  it('reads and writes in its own data folder, by a path inside it', async () => {
    const data = folder();
    const h = host(go("await cadflow.files.write('lists/parts.csv', 'bolt,2'); return [await cadflow.files.read('lists/parts.csv'), await cadflow.files.list('lists'), cadflow.files.dataFolder()];"), {
      grants: { data, folders: [], network: [], programs: [] },
    });
    expect(await h.call()).toEqual({ value: ['bolt,2', [{ name: 'parts.csv', folder: false }], data] });
    expect(readFileSync(join(data, 'lists', 'parts.csv'), 'utf8')).toBe('bolt,2');
  });

  it('reads in a chosen folder, but changes it only when the setting allows', async () => {
    const chosen = folder();
    writeFileSync(join(chosen, 'parts.csv'), 'nut,4');
    const h = host(go("try { return await (args.write ? cadflow.files.write(args.path, 'x') : cadflow.files.read(args.path)); } catch (e) { return e.code; }"), {
      grants: { data: null, folders: [{ setting: 'acme.parts', path: chosen, write: false }], network: [], programs: [] },
    });
    expect(await h.call({ path: join(chosen, 'parts.csv') })).toEqual({ value: 'nut,4' });
    expect(await h.call({ path: join(chosen, 'parts.csv'), write: true })).toEqual({ value: 'not-allowed' });
    expect(readFileSync(join(chosen, 'parts.csv'), 'utf8')).toBe('nut,4');
  });

  it('is refused outside what it was granted, however the path is written', async () => {
    const outside = folder();
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    const chosen = join(outside, 'chosen');
    mkdirSync(chosen);
    // A link inside the chosen folder that leads out of it.
    symlinkSync(outside, join(chosen, 'way-out'), 'junction');
    const h = host(go("try { return await cadflow.files.read(args.path); } catch (e) { return e.code; }"), {
      grants: { data: null, folders: [{ setting: 'acme.parts', path: chosen, write: true }], network: [], programs: [] },
    });
    for (const path of [join(outside, 'secret.txt'), join(chosen, '..', 'secret.txt'), join(chosen, 'way-out', 'secret.txt'), 'secret.txt', `${chosen}-other${'/'}secret.txt`]) {
      expect(await h.call({ path })).toEqual({ value: 'not-allowed' });
    }
  });
});

describe('network', () => {
  let server: Server;
  afterEach(() => server?.close());
  const serve = () =>
    new Promise<number>((resolve) => {
      server = createServer((request, response) => {
        if (request.url === '/away') return void response.writeHead(302, { location: `http://127.0.0.1:${(server.address() as { port: number }).port}/` }).end();
        response.writeHead(200, { 'x-parts': '3' }).end(`${request.method} ${request.url}`);
      }).listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port));
    });

  it('sends requests only to the hosts it named, and follows a redirect only to one of them', async () => {
    const port = await serve();
    const h = host(go("try { const r = await cadflow.net.fetch(args.url, { method: args.method }); return [r.status, r.text, r.headers['x-parts']]; } catch (e) { return e.code; }"), {
      grants: { data: null, folders: [], network: ['localhost'], programs: [] },
    });
    expect(await h.call({ url: `http://localhost:${port}/parts`, method: 'POST' })).toEqual({ value: [200, 'POST /parts', '3'] });
    expect(await h.call({ url: `http://127.0.0.1:${port}/parts` })).toEqual({ value: 'not-allowed' });
    expect(await h.call({ url: `http://localhost:${port}/away` })).toEqual({ value: 'not-allowed' });
    expect(await h.call({ url: 'file:///C:/Windows/win.ini' })).toEqual({ value: 'not-allowed' });
  });
});

describe('programs', () => {
  it('runs only the programs it named, by name', async () => {
    const h = host(go("try { return await cadflow.programs.run(args.name, args.args); } catch (e) { return e.code; }"), {
      grants: { data: null, folders: [], network: [], programs: ['node'] },
    });
    expect(await h.call({ name: 'node', args: ['-e', "process.stdout.write('hi')"] })).toEqual({ value: { code: 0, stdout: 'hi', stderr: '' } });
    expect(await h.call({ name: 'git', args: ['--version'] })).toEqual({ value: 'not-allowed' });
    expect(await h.call({ name: process.execPath, args: [] })).toEqual({ value: 'not-allowed' });
  });
});
