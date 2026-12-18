import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostMessage, HostPackage, MainToHost } from '@cadflow/contracts/host';
import { startHost } from './host-runtime.ts';
import { programPathsOf } from './package-hosts.ts';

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
  const grants = pkg.grants ?? { data: null, folders: [], network: [], programs: [] };
  sloppy(listener, {
    type: 'start',
    // The main process finds the programs, as it does for a real host.
    package: {
      id: 'acme',
      name: 'Acme',
      code,
      file: 'packages/acme/host.js',
      settings: {},
      secrets: [],
      functions: ['acme.go'],
      commands: ['acme.run'],
      programPaths: programPathsOf(grants),
      ...pkg,
      grants,
    },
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

  it('names the places in its file where its code stopped as it started', async () => {
    const h = host('const a = 1;\nnull.boom;');
    expect(await h.started()).toEqual({ type: 'failed', message: expect.stringContaining('null'), frames: [{ line: 2, column: 6 }] });
    // On its first line too, where the guard stands before the code.
    expect(await host('null.boom;').started()).toMatchObject({ frames: [{ line: 1, column: 6 }] });
  });

  it('names the places in its file where a function threw, as the file counts them', async () => {
    const h = host("function deep() {\n  throw new Error('Deep.');\n}\ncadflow.functions.handle('acme.go', () => deep());");
    await h.started();
    h.send({ type: 'call', call: 1, function: 'acme.go', args: {}, caller: 'globex' });
    expect(await h.next((m) => m.type === 'error')).toEqual({
      type: 'error',
      call: 1,
      code: 'failed',
      message: 'Deep.',
      frames: [
        { line: 2, column: 9 },
        { line: 4, column: 43 },
      ],
    });
  });

  it('takes only its own functions and commands', async () => {
    const h = host(
      go(`
      const codes = [];
      for (const hand of [() => cadflow.functions.handle('globex.go', () => 1), () => cadflow.functions.handle('acme.other', () => 1), () => cadflow.commands.handle('globex.run', () => 1)]) {
        try { hand(); } catch (e) { codes.push(e.code); }
      }
      return codes;`),
    );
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

  it('asks cadflow to change its own setting and to open a tab, and gets the answers', async () => {
    const h = host(go("return [await cadflow.settings.set('acme.on', true), await cadflow.tabs.open('https://example.com/')];"));
    const answer = h.call();
    const set = await h.next((m) => m.type === 'service');
    expect(set).toEqual({ type: 'service', call: expect.any(Number), request: { name: 'settings.set', id: 'acme.on', value: true } });
    h.send({ type: 'answer', call: (set as { call: number }).call, value: true });
    const open = await h.next((m) => m.type === 'service' && m.request.name === 'tabs.open');
    h.send({ type: 'answer', call: (open as { call: number }).call, value: 3 });
    expect(await answer).toEqual({ value: [true, 3] });
  });

  it('reads and sets its secret through cadflow, and refuses anything but text or null without asking', async () => {
    const h = host(
      go(
        "let code; try { await cadflow.secrets.set('acme.key', 5); } catch (e) { code = e.code; } return [code, await cadflow.secrets.get('acme.key'), await cadflow.secrets.set('acme.key', 'k2')];",
      ),
    );
    const answer = h.call();
    const get = await h.next((m) => m.type === 'service');
    expect(get).toEqual({ type: 'service', call: expect.any(Number), request: { name: 'secrets.get', id: 'acme.key' } });
    h.send({ type: 'answer', call: (get as { call: number }).call, value: 'k1' });
    const set = await h.next((m) => m.type === 'service' && m.request.name === 'secrets.set');
    expect((set as { request: unknown }).request).toEqual({ name: 'secrets.set', id: 'acme.key', value: 'k2' });
    h.send({ type: 'answer', call: (set as { call: number }).call, value: null });
    expect(await answer).toEqual({ value: ['invalid-args', 'k1', null] });
  });

  it('refuses a setting value that is not one, without asking cadflow', async () => {
    const h = host(go("try { await cadflow.settings.set('acme.on', { deep: 1 }); } catch (e) { return e.code; }"));
    expect(await h.call()).toEqual({ value: 'invalid-args' });
    expect(h.posted.some((m) => m.type === 'service')).toBe(false);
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

  it('says the toolkit and events work in page code, not the host', async () => {
    const h = host(go("try { await cadflow.view.fit(); } catch (e) { return e.code + ': ' + e.message; }"));
    expect(await h.call()).toEqual({ value: expect.stringMatching(/^not-available: .*page code/) });
  });

  it("runs another package's command through cadflow in the tab it names, and tells its own command's code who ran it", async () => {
    const h = host(
      `${go("return await cadflow.commands.run('globex.short', { under: 2 }, { tab: 7 });")} cadflow.commands.handle('acme.run', (args, info) => info.package ?? 'the person');`,
    );
    const answer = h.call();
    const asked = await h.next((m) => m.type === 'command');
    expect(asked).toEqual({ type: 'command', call: expect.any(Number), command: 'globex.short', args: { under: 2 }, tab: 7 });
    h.send({ type: 'answer', call: (asked as { call: number }).call, value: { result: [0.5] } });
    expect(await answer).toEqual({ value: { result: [0.5] } });
    h.send({ type: 'run', call: 50, command: 'acme.run', args: {}, from: 'globex' });
    expect(await h.next((m) => m.type === 'result' && m.call === 50)).toMatchObject({ value: 'globex' });
    expect(await h.run()).toEqual({ value: 'the person' });
  });

  it('refuses a tab that is not a tab id before asking cadflow', async () => {
    const h = host(
      go(
        "const codes = []; for (const tab of [1.5, null, '101', 0, -1]) { try { await cadflow.commands.run('globex.short', {}, { tab }); } catch (e) { codes.push(e.code); } } return codes;",
      ),
    );
    expect(await h.call()).toEqual({ value: ['invalid-args', 'invalid-args', 'invalid-args', 'invalid-args', 'invalid-args'] });
  });

  it("says settings.read works in a package's own tab, not the host", async () => {
    const h = host(go("try { await cadflow.settings.read('acme.view'); return 'read'; } catch (e) { return e.code + ': ' + e.message; }"), {
      settings: { 'acme.view': 'top' },
    });
    expect(await h.call()).toEqual({ value: expect.stringMatching(/^not-available: .*own tab/) });
  });
});

describe('what host code can reach', () => {
  it('has nothing of Node or the web: no require, process, fetch or Buffer', async () => {
    const h = host(go('return [typeof require, typeof process, typeof fetch, typeof Buffer, typeof module, typeof globalThis.global];'));
    expect(await h.call()).toEqual({ value: ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined'] });
  });

  // Node answers import() with an error made outside the context, which would lead back to process,
  // and a utility process cannot be given the flag that lets cadflow answer it instead.
  it.each([
    "import('node:fs')",
    'import /* x */ (`node:fs`)',
    "import <!-- x\n('node:fs')",
    "import\n// x\n('node:fs')",
    "({ ...import('node:fs') })",
    "[...import('node:fs')]",
  ])('refuses to start host code that holds an import(): %s', async (call) => {
    const h = host(`${go(`try { await ${call}; } catch (e) { return e.constructor.constructor('return typeof process')(); }`)}`);
    expect(await h.started()).toEqual({ type: 'failed', message: expect.stringContaining('import()'), frames: [{ line: 1, column: expect.any(Number) }] });
  });

  it('cannot make code from text, so it cannot write an import() that cadflow did not read', async () => {
    const h = host(
      go(`
      const made = [];
      for (const make of [() => eval("1"), () => new Function("return 1")(), () => (async () => {}).constructor("return 1")()]) {
        try { make(); made.push('made'); } catch (e) { made.push(e.constructor.constructor === Function ? e.name : 'outside'); }
      }
      return made;`),
    );
    expect(await h.call()).toEqual({ value: ['EvalError', 'EvalError', 'EvalError'] });
  });

  it('starts host code that names import only as a word', async () => {
    const h = host(go("const text = 'Import the parts list, or import nothing.'; return text.length;"));
    expect(await h.call()).toEqual({ value: 41 });
  });

  // An object from outside the context would lead back out of it: its constructor's constructor would
  // be another realm's Function. Each must be the context's own.
  it('gets nothing from outside the context through what cadflow gives it', async () => {
    const h = host(
      go(`
      const own = (value) => value.constructor.constructor === Function;
      const asked = cadflow.net.fetch('x');
      asked.catch(() => {});
      const found = [own(this), own(cadflow.files.read), own(cadflow), own(setTimeout), own(Object.getPrototypeOf(asked))];
      try { await cadflow.files.read('/nowhere'); } catch (e) { found.push(own(e)); }
      try { cadflow.functions.handle(); } catch (e) { found.push(own(e)); }
      return found;`),
    );
    expect(await h.call()).toEqual({ value: [true, true, true, true, true, true, true] });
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
              try { const value = get(); if (value !== undefined && value !== null && value.constructor.constructor !== Function) found.push('outside'); } catch { found.push('threw'); }
            }
          }
          return 'looked';
        };
        return new Error('look').stack;
      };
      const looked = [look()];
      setTimeout(() => looked.push(look()), 0);
      ${go('looked.push(look()); await new Promise((ran) => setTimeout(ran, 0)); return { looked, found };')}`);
    expect(await h.call()).toEqual({ value: { looked: ['looked', 'looked', 'looked'], found: [] } });
  });
});

describe('files', () => {
  it('reads and writes in its own data folder, by a path inside it', async () => {
    const data = folder();
    const h = host(
      go(
        "await cadflow.files.write('lists/parts.csv', 'bolt,2'); return [await cadflow.files.read('lists/parts.csv'), await cadflow.files.list('lists'), cadflow.files.dataFolder()];",
      ),
      {
        grants: { data, folders: [], network: [], programs: [] },
      },
    );
    expect(await h.call()).toEqual({ value: ['bolt,2', [{ name: 'parts.csv', folder: false }], data] });
    expect(readFileSync(join(data, 'lists', 'parts.csv'), 'utf8')).toBe('bolt,2');
  });

  it('refuses to write more than 50 MB of bytes from base64', async () => {
    const data = folder();
    const h = host(
      go("try { await cadflow.files.write('big.bin', 'AAAA'.repeat(17_476_268), { as: 'base64' }); return 'written'; } catch (e) { return e.code; }"),
      {
        grants: { data, folders: [], network: [], programs: [] },
      },
    );
    expect(await h.call()).toEqual({ value: 'too-large' });
    expect(existsSync(join(data, 'big.bin'))).toBe(false);
  });

  it('writes and reads bytes as base64 when asked, and refuses text that is not base64', async () => {
    const data = folder();
    const mesh = Buffer.from([0x00, 0xff, 0xfe, 0x80, 0x0d, 0x0a, 0x73, 0x74, 0x6c]);
    const h = host(
      go(
        "try { if (args.write !== undefined) await cadflow.files.write('part.stl', args.write, { as: args.as }); return await cadflow.files.read('part.stl', args.as === undefined ? undefined : { as: args.as }); } catch (e) { return e.code; }",
      ),
      {
        grants: { data, folders: [], network: [], programs: [] },
      },
    );
    expect(await h.call({ write: mesh.toString('base64'), as: 'base64' })).toEqual({ value: mesh.toString('base64') });
    expect(readFileSync(join(data, 'part.stl'))).toEqual(mesh);
    expect(await h.call({})).toEqual({ value: mesh.toString('utf8') });
    expect(await h.call({ write: 'not base64!', as: 'base64' })).toEqual({ value: 'invalid-args' });
    expect(await h.call({ write: 'x', as: 'hex' })).toEqual({ value: 'invalid-args' });
    expect(readFileSync(join(data, 'part.stl'))).toEqual(mesh);
  });

  it('reads in a chosen folder, but changes it only when the setting allows', async () => {
    const chosen = folder();
    writeFileSync(join(chosen, 'parts.csv'), 'nut,4');
    const h = host(
      go("try { return await (args.write ? cadflow.files.write(args.path, 'x') : cadflow.files.read(args.path)); } catch (e) { return e.code; }"),
      {
        grants: { data: null, folders: [{ setting: 'acme.parts', path: chosen, write: false }], network: [], programs: [] },
      },
    );
    expect(await h.call({ path: join(chosen, 'parts.csv') })).toEqual({ value: 'nut,4' });
    expect(await h.call({ path: join(chosen, 'bolts.csv') })).toEqual({ value: 'file-not-found' });
    expect(await h.call({ path: join(chosen, 'parts.csv'), write: true })).toEqual({ value: 'not-allowed' });
    expect(readFileSync(join(chosen, 'parts.csv'), 'utf8')).toBe('nut,4');
  });

  it('says there is no such file when asked to remove one that is not there', async () => {
    const h = host(go("try { await cadflow.files.remove('missing.csv'); } catch (e) { return e.code; }"), {
      grants: { data: folder(), folders: [], network: [], programs: [] },
    });
    expect(await h.call()).toEqual({ value: 'file-not-found' });
  });

  it('changes a folder that one setting gives to read and another to change', async () => {
    const chosen = folder();
    const h = host(go("await cadflow.files.write(args.path, 'x'); return 'written';"), {
      grants: {
        data: null,
        folders: [
          { setting: 'acme.parts', path: chosen, write: false },
          { setting: 'acme.out', path: chosen, write: true },
        ],
        network: [],
        programs: [],
      },
    });
    expect(await h.call({ path: join(chosen, 'out.txt') })).toEqual({ value: 'written' });
  });

  it('is refused outside what it was granted, however the path is written', async () => {
    const outside = folder();
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    const chosen = join(outside, 'chosen');
    mkdirSync(chosen);
    // A link inside the chosen folder that leads out of it.
    symlinkSync(outside, join(chosen, 'way-out'), 'junction');
    const h = host(go('try { return await cadflow.files.read(args.path); } catch (e) { return e.code; }'), {
      grants: { data: null, folders: [{ setting: 'acme.parts', path: chosen, write: true }], network: [], programs: [] },
    });
    for (const path of [
      join(outside, 'secret.txt'),
      join(chosen, '..', 'secret.txt'),
      join(chosen, 'way-out', 'secret.txt'),
      'secret.txt',
      `${chosen}-other${'/'}secret.txt`,
    ]) {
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
        if (request.url === '/away')
          return void response.writeHead(302, { location: `http://127.0.0.1:${(server.address() as { port: number }).port}/` }).end();
        response.writeHead(200, { 'x-parts': '3' }).end(`${request.method} ${request.url}`);
      }).listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port));
    });

  it('sends requests only to the hosts it named, and follows a redirect only to one of them', async () => {
    const port = await serve();
    const h = host(
      go(
        "try { const r = await cadflow.net.fetch(args.url, { method: args.method }); return [r.status, r.text, r.headers['x-parts']]; } catch (e) { return e.code; }",
      ),
      {
        grants: { data: null, folders: [], network: ['localhost'], programs: [] },
      },
    );
    expect(await h.call({ url: `http://localhost:${port}/parts`, method: 'POST' })).toEqual({ value: [200, 'POST /parts', '3'] });
    expect(await h.call({ url: `http://127.0.0.1:${port}/parts` })).toEqual({ value: 'not-allowed' });
    expect(await h.call({ url: `http://localhost:${port}/away` })).toEqual({ value: 'not-allowed' });
    expect(await h.call({ url: 'file:///C:/Windows/win.ini' })).toEqual({ value: 'not-allowed' });
  });

  it('answers the body as base64 when asked, so bytes that are not text arrive whole', async () => {
    const picture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe]);
    server = createServer((_request, response) => response.writeHead(200, { 'content-type': 'image/png' }).end(picture));
    const port = await new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
    const h = host(go('const r = await cadflow.net.fetch(args.url, args.as ? { as: args.as } : undefined); return [r.text, r.data];'), {
      grants: { data: null, folders: [], network: ['localhost'], programs: [] },
    });
    const url = `http://localhost:${port}/part.png`;
    expect(await h.call({ url, as: 'base64' })).toEqual({ value: [null, picture.toString('base64')] });
    expect(await h.call({ url })).toEqual({ value: [picture.toString('utf8'), null] });
  });

  it('reaches any host when it asked for every site', async () => {
    const port = await serve();
    const h = host(go('try { return (await cadflow.net.fetch(args.url)).status; } catch (e) { return e.code; }'), {
      grants: { data: null, folders: [], network: ['*'], programs: [] },
    });
    expect(await h.call({ url: `http://127.0.0.1:${port}/parts` })).toEqual({ value: 200 });
    expect(await h.call({ url: 'file:///C:/Windows/win.ini' })).toEqual({ value: 'not-allowed' });
  });

  it('sends a text body as text, as before, and refuses an unknown as even with no body', async () => {
    let type: string | undefined;
    server = createServer((request, response) => {
      type = request.headers['content-type'];
      response.end('ok');
    });
    const port = await new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
    const h = host(go('try { return (await cadflow.net.fetch(args.url, args.init)).text; } catch (e) { return e.code; }'), {
      grants: { data: null, folders: [], network: ['localhost'], programs: [] },
    });
    const url = `http://localhost:${port}/`;
    expect(await h.call({ url, init: { method: 'POST', body: 'bolt,2' } })).toEqual({ value: 'ok' });
    expect(type).toBe('text/plain;charset=UTF-8');
    expect(await h.call({ url, init: { as: 'hex' } })).toEqual({ value: 'invalid-args' });
  });

  it('sends a body given as base64 as its bytes', async () => {
    const mesh = Buffer.from([0x00, 0xff, 0xfe, 0x80, 0x0d, 0x0a]);
    let received: Buffer | null = null;
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        received = Buffer.concat(chunks);
        response.end('ok');
      });
    });
    const port = await new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
    const h = host(
      go("try { return (await cadflow.net.fetch(args.url, { method: 'POST', body: args.body, as: args.as })).data; } catch (e) { return e.code; }"),
      {
        grants: { data: null, folders: [], network: ['localhost'], programs: [] },
      },
    );
    const url = `http://localhost:${port}/upload`;
    expect(await h.call({ url, body: mesh.toString('base64'), as: 'base64' })).toEqual({ value: Buffer.from('ok').toString('base64') });
    expect(received).toEqual(mesh);
    expect(await h.call({ url, body: 'not base64!', as: 'base64' })).toEqual({ value: 'invalid-args' });
  });
});

// Uint8Array.fromBase64 and toBase64 come with Electron's V8, not yet with the Node tests run on:
// the pictures scenario reads a JSON answer to bytes in the real host.
describe('text and bytes', () => {
  it('encodes and decodes UTF-8 as the web does, on text and bytes that are not well formed too', async () => {
    const texts = ['', 'bolt', 'M6 × 20 — ⌀6', 'emoji 🔩 and 中文', 'lone \ud800 high', 'lone \udc00 low', 'ends high \ud83d'];
    const bytes = [
      [],
      [0x41],
      [0xef, 0xbb, 0xbf, 0x41],
      [0xc3, 0xa9],
      [0xc3],
      [0xc3, 0x41],
      [0x80],
      [0xff, 0xfe],
      [0xe2, 0x82],
      [0xe2, 0x82, 0xac],
      [0xe0, 0x80, 0x80],
      [0xed, 0xa0, 0x80],
      [0xf0, 0x9f, 0x94, 0xa9],
      [0xf0, 0x9f, 0x94],
      [0xf4, 0x90, 0x80, 0x80],
      [0xf5, 0x41],
      [0xc0, 0xaf],
      [0xf0, 0x80, 0x80, 0x41],
      // Longer than one 8192-unit chunk of the string the decoder builds, broken in places.
      Array.from(new TextEncoder().encode('M6 × 20 🔩 '.repeat(2000))).map((b, i) => (i % 997 === 0 ? 0xff : b)),
    ];
    const h = host(
      go(
        "const d = new TextDecoder(); const kept = new TextDecoder('utf-8', { ignoreBOM: true }); return { encoded: args.texts.map((t) => Array.from(new TextEncoder().encode(t))), decoded: args.bytes.map((b) => d.decode(new Uint8Array(b))), kept: kept.decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])), view: d.decode(new DataView(new Uint8Array([0x41, 0x42, 0x43]).buffer, 1, 2)), whole: d.decode(new Uint8Array([0x41, 0x42]).buffer), into: [4, 5, 7, 10].flatMap((size) => args.texts.map((t) => { const out = new Uint8Array(size); const { read, written } = new TextEncoder().encodeInto(t, out); return [read, written, Array.from(out.subarray(0, written))]; })) };",
      ),
    );
    expect(await h.call({ texts, bytes })).toEqual({
      value: {
        encoded: texts.map((t) => Array.from(new TextEncoder().encode(t))),
        decoded: bytes.map((b) => new TextDecoder().decode(new Uint8Array(b))),
        kept: new TextDecoder('utf-8', { ignoreBOM: true }).decode(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])),
        view: 'BC',
        whole: 'AB',
        // Sizes that stop before a character with room left, and inside a surrogate pair.
        into: [4, 5, 7, 10].flatMap((size) =>
          texts.map((t) => {
            const out = new Uint8Array(size);
            const { read, written } = new TextEncoder().encodeInto(t, out);
            return [read, written, Array.from(out.subarray(0, written))];
          }),
        ),
      },
    });
  });

  it('refuses what is not UTF-8 when told to be strict, and every encoding but UTF-8', async () => {
    const h = host(
      go(
        "const caught = (f) => { try { f(); return 'no error'; } catch (e) { return e.name; } }; return [caught(() => new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xc3]))), caught(() => new TextDecoder('latin1')), caught(() => new TextDecoder().decode('text')), new TextDecoder(' UTF8 ').encoding, new TextDecoder('utf-8', { fatal: true }).fatal];",
      ),
    );
    expect(await h.call({})).toEqual({ value: ['TypeError', 'RangeError', 'TypeError', 'utf-8', true] });
  });
});

describe('programs', () => {
  it('runs only the programs it named, by name', async () => {
    const h = host(go('try { return await cadflow.programs.run(args.name, args.args); } catch (e) { return e.code; }'), {
      grants: { data: null, folders: [], network: [], programs: ['node', 'cadflow-no-such-program'] },
    });
    expect(await h.call({ name: 'node', args: ['-e', "process.stdout.write('hi')"] })).toEqual({ value: { code: 0, stdout: 'hi', stderr: '' } });
    expect(await h.call({ name: 'cadflow-no-such-program', args: [] })).toEqual({ value: 'program-not-found' });
    expect(await h.call({ name: 'git', args: ['--version'] })).toEqual({ value: 'not-allowed' });
    expect(await h.call({ name: process.execPath, args: [] })).toEqual({ value: 'not-allowed' });
  });
});
