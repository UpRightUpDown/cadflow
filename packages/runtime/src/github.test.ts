import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { GitHub, repoOf } from './github.ts';

type Route = (url: URL, headers: Record<string, string | string[] | undefined>) => { status?: number; headers?: Record<string, string>; body?: string | Buffer } | undefined;

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function serve(route: Route): Promise<string> {
  const server = createServer((request, response) => {
    const answer = route(new URL(request.url ?? '/', 'http://127.0.0.1'), request.headers);
    if (!answer) return void response.writeHead(404).end('{"message":"Not Found"}');
    response.writeHead(answer.status ?? 200, answer.headers ?? {}).end(answer.body ?? '');
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const archive = Buffer.from('the archive');
const sha512 = createHash('sha512').update(archive).digest('hex');

// A release of the repository with id 1 as GitHub's API answers it, with its files served by
// their ids: 1 is cadflow-package.json, 2 the archive, and their bytes only for octet-stream.
function releaseServer(options: { manifest?: unknown; archive?: Buffer; assets?: string[] } = {}): Promise<string> {
  const ids = ['cadflow-package.json', 'acme.notes-1.0.0.zip'];
  return serve((url, headers) => {
    if (url.pathname === '/repositories/1/releases/latest') {
      if (headers['if-none-match'] === '"v1"') return { status: 304 };
      const names = options.assets ?? ids;
      return {
        headers: { etag: '"v1"', 'content-type': 'application/json' },
        body: JSON.stringify({ tag_name: 'v1.0.0', assets: names.map((name) => ({ id: ids.indexOf(name) + 1, name, size: 1, browser_download_url: `https://elsewhere.example/${name}` })) }),
      };
    }
    if (headers.accept !== 'application/octet-stream') return undefined;
    if (url.pathname === '/repositories/1/releases/assets/1') return { body: JSON.stringify(options.manifest ?? { archive: 'acme.notes-1.0.0.zip', sha512 }) };
    if (url.pathname === '/repositories/1/releases/assets/2') return { body: options.archive ?? archive };
    return undefined;
  });
}

describe('repository addresses', () => {
  it.each([
    ['acme/notes', 'acme/notes'],
    ['https://github.com/acme/notes', 'acme/notes'],
    ['github.com/acme/notes.git', 'acme/notes'],
    ['https://github.com/Acme-Co/notes.js/releases/tag/v1', 'Acme-Co/notes.js'],
    ['  acme/notes/  ', 'acme/notes'],
  ])('reads %s as %s', (text, repo) => {
    expect(repoOf(text)).toBe(repo);
  });

  it.each(['acme', 'https://gitlab.com/acme/notes', 'C:\\packages\\acme', 'acme/../x', 'acme/notes?x=1'])('finds no repository in %s', (text) => {
    expect(repoOf(text)).toBeNull();
  });
});

describe('GitHub releases', () => {
  it('reads the latest release and downloads its archive, checked against its SHA-512', async () => {
    const github = new GitHub({ testServer: await releaseServer() });
    const release = await github.latest('acme/notes', 1);
    expect(release).toMatchObject({ repo: 'acme/notes', tag: 'v1.0.0', archive: 'acme.notes-1.0.0.zip', sha512, etag: '"v1"' });
    expect((await github.download(release!)).toString()).toBe('the archive');
  });

  it('answers null when the release has not changed since the tag it was given', async () => {
    const github = new GitHub({ testServer: await releaseServer() });
    expect(await github.latest('acme/notes', 1, '"v1"')).toBeNull();
  });

  it('refuses an archive that does not match its hash, as a truncated one would not', async () => {
    const github = new GitHub({ testServer: await releaseServer({ archive: archive.subarray(0, 5) }) });
    const release = await github.latest('acme/notes', 1);
    await expect(github.download(release!)).rejects.toMatchObject({ code: 'hash-mismatch' });
  });

  it('refuses a release with no cadflow-package.json, or none naming an attached archive', async () => {
    const none = new GitHub({ testServer: await releaseServer({ assets: ['acme.notes-1.0.0.zip'] }) });
    await expect(none.latest('acme/notes', 1)).rejects.toMatchObject({ code: 'no-archive' });
    const missing = new GitHub({ testServer: await releaseServer({ assets: ['cadflow-package.json'] }) });
    await expect(missing.latest('acme/notes', 1)).rejects.toMatchObject({ code: 'no-archive', message: expect.stringContaining('acme.notes-1.0.0.zip') });
    const bad = new GitHub({ testServer: await releaseServer({ manifest: { archive: 'acme.notes-1.0.0.zip', sha512: 'abc' } }) });
    await expect(bad.latest('acme/notes', 1)).rejects.toMatchObject({ code: 'no-archive' });
  });

  it('says how to reach a private repository when the person is not signed in to GitHub', async () => {
    const origin = await serve(() => undefined);
    const hint = 'sign in to GitHub through the GitHub CLI';
    await expect(new GitHub({ testServer: origin }).repositoryId('acme/hidden')).rejects.toMatchObject({ code: 'no-release', message: expect.stringContaining(hint) });
    await expect(new GitHub({ testServer: origin, token: async () => 'gho_x' }).repositoryId('acme/hidden')).rejects.toMatchObject({ message: expect.not.stringContaining(hint) });
  });

  it('says when a repository has no release', async () => {
    const github = new GitHub({ testServer: await serve(() => undefined) });
    await expect(github.latest('acme/none', 2)).rejects.toMatchObject({ code: 'no-release', message: expect.stringContaining('acme/none') });
  });

  it("reads a repository's id, following GitHub's redirect for a renamed one", async () => {
    // As GitHub's API answers for a renamed or transferred repository: a 301 to /repositories/<id>.
    const origin = await serve((url) => {
      if (url.pathname === '/repos/acme/notes') return { status: 301, headers: { location: '/repositories/7' } };
      if (url.pathname === '/repositories/7') return { body: JSON.stringify({ id: 7, full_name: 'acme/jotter' }) };
      return undefined;
    });
    const github = new GitHub({ testServer: origin });
    expect(await github.repositoryId('acme/notes')).toBe(7);
    // Given the id, the release is read by it, whatever answers at the address.
    await expect(github.latest('acme/notes', 8)).rejects.toMatchObject({ code: 'no-release' });
    await expect(github.repositoryId('acme/none')).rejects.toMatchObject({ code: 'no-release', message: expect.stringContaining('acme/none') });
  });

  it('follows a download only to GitHub over HTTPS, or to the test server', async () => {
    const origin = await serve((url) => (url.pathname === '/away' ? { status: 302, headers: { location: 'http://example.com/archive.zip' } } : undefined));
    const github = new GitHub({ testServer: origin });
    await expect(github.download({ repo: 'acme/notes', tag: 'v1', archive: 'a.zip', url: `${origin}/away`, sha512 })).rejects.toMatchObject({ code: 'github-failed', message: expect.stringContaining('example.com') });
    await expect(new GitHub({}).download({ repo: 'acme/notes', tag: 'v1', archive: 'a.zip', url: 'http://github.com/a.zip', sha512 })).rejects.toMatchObject({ code: 'github-failed' });
  });

  it('takes a test server only on this computer', () => {
    expect(() => new GitHub({ testServer: 'http://example.com' })).toThrow('not on this computer');
  });

  it('searches for repositories with the cadflow-package topic', async () => {
    let asked = '';
    const github = new GitHub({
      testServer: await serve((url) => {
        asked = url.searchParams.get('q') ?? '';
        return { body: JSON.stringify({ items: [{ full_name: 'acme/notes', description: 'Notes', stargazers_count: 3, owner: { login: 'acme' } }] }) };
      }),
    });
    expect(await github.search('notes')).toEqual([{ repo: 'acme/notes', description: 'Notes', stars: 3 }]);
    expect(asked).toBe('notes topic:cadflow-package');
  });

  it("sends the person's GitHub token to GitHub's API only, never on to where a file is served from", async () => {
    const seen: Record<string, string | undefined> = {};
    const files = await serve((url, headers) => {
      seen.file = headers.authorization as string | undefined;
      return url.pathname === '/archive' ? { body: archive } : undefined;
    });
    const api = await serve((url, headers) => {
      seen[url.pathname] = headers.authorization as string | undefined;
      if (url.pathname === '/repos/acme/private') return { body: JSON.stringify({ id: 1 }) };
      if (url.pathname === '/repositories/1/releases/latest') return { body: JSON.stringify({ tag_name: 'v1', assets: [{ id: 1, name: 'cadflow-package.json' }, { id: 2, name: 'a.zip' }] }) };
      if (url.pathname === '/repositories/1/releases/assets/1') return { body: JSON.stringify({ archive: 'a.zip', sha512 }) };
      if (url.pathname === '/repositories/1/releases/assets/2') return { status: 302, headers: { location: `${files}/archive` } };
      return undefined;
    });
    const github = new GitHub({ testServer: api, token: async () => 'gho_secret' });
    const release = (await github.latest('acme/private', await github.repositoryId('acme/private')))!;
    expect(await github.download(release)).toEqual(archive);
    expect(seen['/repos/acme/private']).toBe('Bearer gho_secret');
    expect(seen['/repositories/1/releases/assets/2']).toBe('Bearer gho_secret');
    expect(seen.file).toBeUndefined();
  });

  it('still reaches public repositories when the GitHub CLI holds a token GitHub no longer takes', async () => {
    const github = new GitHub({
      testServer: await serve((_url, headers) => (headers.authorization ? { status: 401, body: '{"message":"Bad credentials"}' } : { body: JSON.stringify({ items: [] }) })),
      token: async () => 'gho_revoked',
    });
    expect(await github.search('notes')).toEqual([]);
  });

  it('says which token GitHub refused, so the sign-in can show it', async () => {
    const refused: string[] = [];
    const github = new GitHub({
      testServer: await serve((_url, headers) => (headers.authorization ? { status: 401, body: '{}' } : { body: JSON.stringify({ items: [] }) })),
      token: async () => 'gho_revoked',
      refused: (token) => refused.push(token),
    });
    await github.search('notes');
    expect(refused).toEqual(['gho_revoked']);
  });

  it('searches public repositories alone, without the token, when asked for no private ones', async () => {
    let sent: unknown = 'none asked';
    const github = new GitHub({
      testServer: await serve((_url, headers) => {
        sent = headers.authorization;
        return { body: JSON.stringify({ items: [] }) };
      }),
      token: async () => 'gho_secret',
    });
    await github.search('notes', { private: false });
    expect(sent).toBeUndefined();
    await github.search('notes');
    expect(sent).toBe('Bearer gho_secret');
  });

  it('sends no token when the person is not signed in to GitHub', async () => {
    let sent: unknown = 'none asked';
    const github = new GitHub({
      testServer: await serve((_url, headers) => {
        sent = headers.authorization;
        return { body: JSON.stringify({ items: [] }) };
      }),
      token: async () => null,
    });
    await github.search('notes');
    expect(sent).toBeUndefined();
  });

  it('says when GitHub refuses for its rate limit', async () => {
    const github = new GitHub({ testServer: await serve(() => ({ status: 403, headers: { 'x-ratelimit-remaining': '0' }, body: '{}' })) });
    await expect(github.search('')).rejects.toMatchObject({ code: 'github-failed', message: expect.stringContaining('limit') });
  });
});
