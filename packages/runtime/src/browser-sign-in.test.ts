import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { connect, type Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { browserAddress, browserSignIn } from './browser-sign-in.ts';

describe('browserAddress', () => {
  const read = (address: string) => {
    try {
      return browserAddress(address, ['login.acme.example', '127.0.0.1', 'localhost']).href;
    } catch (error) {
      return (error as { code: string }).code;
    }
  };

  it('takes HTTPS at a host the manifest names, and HTTP only on this computer', () => {
    expect(read('https://login.acme.example/authorize?a=1')).toBe('https://login.acme.example/authorize?a=1');
    expect(read('http://127.0.0.1:3773/authorize')).toBe('http://127.0.0.1:3773/authorize');
    expect(read('http://localhost:3773/')).toBe('http://localhost:3773/');
    expect(read('http://login.acme.example/')).toBe('not-allowed');
  });

  it('refuses another host, another kind of address, and one with a name and password in it', () => {
    for (const address of [
      'https://acme.example/',
      'https://evil.login.acme.example/',
      'https://login.acme.example.evil.example/',
      'https://login.acme.example@evil.example/',
      'https://me:secret@login.acme.example/',
      'file:///C:/Windows/System32/calc.exe',
      'ms-settings:privacy',
      'javascript:alert(1)',
    ])
      expect(read(address)).toBe('not-allowed');
    expect(read('login.acme.example')).toBe('invalid-args');
  });
});

describe('browserSignIn', () => {
  // The person's browser: it is handed the sign-in's address, and visits what the test tells it to.
  function start(options: { limit?: number; address?: string } = {}) {
    const stop = new AbortController();
    let opened: (url: URL) => void;
    const page = new Promise<URL>((resolve) => (opened = resolve));
    const signedIn = browserSignIn(new URL(options.address ?? 'https://login.acme.example/authorize?client_id=cadflow&state=mine'), {
      name: 'Acme <parts>',
      open: async (url) => opened(new URL(url)),
      signal: stop.signal,
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    // Each test reads how it ended; until then a refusal is not unhandled.
    signedIn.catch(() => {});
    return { stop, page, signedIn };
  }
  const visit = (redirect: string, query: Record<string, string>, { host, method = 'GET' }: { host?: string; method?: string } = {}) =>
    new Promise<{ status: number; body: string; headers: NodeJS.Dict<string | string[]> }>((resolve, reject) => {
      const url = new URL(redirect);
      url.search = new URLSearchParams(query).toString();
      request(url, { method, headers: host === undefined ? {} : { host } }, (response) => {
        let body = '';
        response.on('data', (part) => (body += part));
        response.on('end', () => resolve({ status: response.statusCode!, body, headers: response.headers }));
      })
        .on('error', reject)
        .end();
    });
  // A request whose path no client library would send, as any program on this computer can.
  const raw = (redirect: string, path: string) =>
    new Promise<string>((resolve, reject) => {
      const { hostname, port, host } = new URL(redirect);
      let answer = '';
      connect(Number(port), hostname, function (this: Socket) {
        this.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\n\r\n`);
      })
        .on('data', (part) => (answer += String(part)))
        .on('close', () => resolve(answer))
        .on('error', reject);
    });
  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'signed in',
      (error: { code: string }) => error.code,
    );

  it('opens the address with its own state and a PKCE challenge, and answers the code with what redeems it', async () => {
    const { page, signedIn } = start();
    const asked = (await page).searchParams;
    const redirect = asked.get('redirect_uri')!;
    expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect([asked.get('client_id'), asked.get('response_type'), asked.get('code_challenge_method')]).toEqual(['cadflow', 'code', 'S256']);
    expect(asked.getAll('state')).toHaveLength(1);
    expect(asked.get('state')).toMatch(/^[\w-]{43}$/);

    const shown = await visit(redirect, { code: 'abc', state: asked.get('state')! });
    expect(shown.status).toBe(200);
    expect(shown.body).toContain('Acme &lt;parts&gt;');
    expect(shown.headers['content-security-policy']).toContain("default-src 'none'");
    expect(shown.headers['cache-control']).toBe('no-store');
    const answer = await signedIn;
    expect(answer).toEqual({ code: 'abc', codeVerifier: expect.stringMatching(/^[\w-]{43}$/), redirectUri: redirect });
    expect(createHash('sha256').update(answer.codeVerifier).digest('base64url')).toBe(asked.get('code_challenge'));
    // It answered once, and nothing listens there any more.
    await expect(visit(redirect, { code: 'abc', state: asked.get('state')! })).rejects.toThrow(/ECONNREFUSED|socket hang up|ECONNRESET/);
  });

  it('goes on waiting past a visit that is not the answer it asked for', async () => {
    const { page, signedIn } = start();
    const asked = (await page).searchParams;
    const redirect = asked.get('redirect_uri')!;
    const state = asked.get('state')!;
    expect((await visit(redirect, { code: 'forged', state: 'guess' })).status).toBe(400);
    // As long as the real one in characters, and longer in bytes.
    expect((await visit(redirect, { code: 'forged', state: 'é'.repeat(state.length) })).status).toBe(400);
    expect((await visit(redirect, { error: 'access_denied' })).status).toBe(400);
    expect((await visit(redirect, { state })).status).toBe(400);
    expect((await visit(redirect, { code: 'forged', error: 'access_denied', state })).status).toBe(400);
    expect((await visit(redirect, { code: 'forged', state }, { method: 'POST' })).status).toBe(404);
    expect((await visit(redirect.replace('/callback', '/favicon.ico'), {})).status).toBe(404);
    // Another site's name pointed at this computer reaches the port, but not under its own name.
    expect((await visit(redirect, { code: 'forged', state }, { host: 'evil.example' })).status).toBe(404);
    expect(await raw(redirect, 'http://[')).toContain('404');
    await visit(redirect, { code: 'real', state });
    expect((await signedIn).code).toBe('real');
  });

  it('takes a long code, and passes over parameters the site left empty', async () => {
    const { page, signedIn } = start();
    const asked = (await page).searchParams;
    const code = 'c'.repeat(6000);
    expect((await visit(asked.get('redirect_uri')!, { code, state: asked.get('state')!, error: '', error_description: '' })).status).toBe(200);
    expect((await signedIn).code).toBe(code);
  });

  it('fails with declined when the person refuses, and failed when the site cannot sign them in', async () => {
    for (const [error, code] of [
      ['access_denied', 'declined'],
      ['server_error', 'failed'],
    ] as const) {
      const { page, signedIn } = start();
      const asked = (await page).searchParams;
      const shown = await visit(asked.get('redirect_uri')!, { error, state: asked.get('state')! });
      expect(shown.status).toBe(200);
      expect(await codeOf(signedIn)).toBe(code);
    }
  });

  it('stops listening when it is canceled, runs out of time, or the browser cannot open', async () => {
    const canceled = start();
    const redirect = (await canceled.page).searchParams.get('redirect_uri')!;
    canceled.stop.abort();
    expect(await codeOf(canceled.signedIn)).toBe('canceled');
    await expect(visit(redirect, {})).rejects.toThrow(/ECONNREFUSED|socket hang up|ECONNRESET/);

    expect(await codeOf(start({ limit: 20 }).signedIn)).toBe('timed-out');

    // Before it listens, or as it begins to: then no page opens, whose answer nothing would hear.
    let pages = 0;
    const early = new AbortController();
    const none = browserSignIn(new URL('https://login.acme.example/'), { name: 'Acme', open: async () => void pages++, signal: early.signal });
    early.abort();
    expect(await codeOf(none)).toBe('canceled');
    expect(pages).toBe(0);
    const site = new URL('https://login.acme.example/');
    const broken = browserSignIn(site, { name: 'Acme', open: () => Promise.reject(new Error('No browser.')), signal: new AbortController().signal });
    await expect(broken).rejects.toThrow('No browser.');
    // Even a browser that never says it opened does not outlast the time limit.
    const stuck = browserSignIn(site, { name: 'Acme', open: () => new Promise(() => {}), signal: new AbortController().signal, limit: 20 });
    expect(await codeOf(stuck)).toBe('timed-out');
  });
});
