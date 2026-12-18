import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { pack } from '@cadflow/control/pack';
import { serveSite, type TestSite } from './site.ts';

/** A package release as a scenario serves it: its files, and what is wrong with it, if anything. */
interface Fixture {
  tag: string;
  files: Record<string, string>;
  fault?: 'hash' | 'truncated' | 'no-archive';
  /** GitHub's id for the repository. A new address gets an id of its own; give one to put another repository at an address. */
  repositoryId?: number;
}

interface Served {
  tag: string;
  fault?: Fixture['fault'];
  archive: Buffer;
  sha512: string;
  repositoryId: number;
}

/**
 * A server on this computer that answers like GitHub's API for package releases, so a scenario can
 * install and update packages without publishing anything. Start cadflow with
 * `test: { github: <origin> }`. `set` changes a repository's latest release between checks. Each
 * release is made by `cadflow pack`, as a developer makes one. `rename` moves a repository to a new
 * address, and the old one redirects by its id, as GitHub's API does.
 */
export async function serveReleases(): Promise<TestSite & { set(repo: string, release: Fixture): void; rename(from: string, to: string): void }> {
  const repos = new Map<string, Served>();
  const moved = new Map<string, number>();
  const assetIds: string[] = [];
  let nextId = 101;
  const work = mkdtempSync(join(tmpdir(), 'cadflow-releases-'));
  let origin = '';
  const site = await serveSite({}, (request, response) => {
    let path = new URL(request.url ?? '/', 'http://localhost').pathname;
    const json = (status: number, value: unknown, headers: Record<string, string> = {}) =>
      response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(value));
    const old = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(path);
    if (old && !repos.has(old[1]!) && moved.has(old[1]!))
      return void response.writeHead(301, { location: `${origin}/repositories/${moved.get(old[1]!)}${old[2] ?? ''}` }).end();
    const byId = /^\/repositories\/(\d+)(\/.*)?$/.exec(path);
    if (byId) path = `/repos/${[...repos].find(([, served]) => String(served.repositoryId) === byId[1])?.[0] ?? 'none/none'}${byId[2] ?? ''}`;
    if (path === '/search/repositories') {
      return json(200, {
        items: [...repos.keys()].map((repo) => ({ full_name: repo, description: 'A package for trying out cadflow.', stargazers_count: 3 })),
      });
    }
    const repository = /^\/repos\/([^/]+\/[^/]+)$/.exec(path);
    if (repository) {
      const served = repos.get(repository[1]!);
      return served ? json(200, { id: served.repositoryId, full_name: repository[1] }) : json(404, { message: 'Not Found' });
    }
    const latest = /^\/repos\/([^/]+\/[^/]+)\/releases\/latest$/.exec(path);
    if (latest) {
      const release = repos.get(latest[1]!);
      if (!release) return json(404, { message: 'Not Found' });
      const etag = `"${release.tag}-${release.fault ?? 'whole'}"`;
      if (request.headers['if-none-match'] === etag) return void response.writeHead(304).end();
      const names = release.fault === 'no-archive' ? ['cadflow-package.json'] : ['cadflow-package.json', 'package.zip'];
      const assets = names.map((name) => ({ id: assetIds.push(`${latest[1]}\0${release.tag}\0${name}`), name }));
      return json(200, { tag_name: release.tag, assets }, { etag });
    }
    // A release's files by their own ids, in the repository named, and their bytes only for
    // octet-stream, as GitHub's API answers.
    const asset = /^\/repos\/([^/]+\/[^/]+)\/releases\/assets\/(\d+)$/.exec(path);
    const [repo, tag, name] = asset ? (assetIds[Number(asset[2]) - 1] ?? '').split('\0') : [];
    const release = repo && repo === asset?.[1] ? repos.get(repo) : undefined;
    if (!release || release.tag !== tag) return json(404, { message: 'Not Found' });
    if (request.headers.accept !== 'application/octet-stream') return json(200, { name });
    if (name === 'cadflow-package.json') return json(200, { archive: 'package.zip', sha512: release.fault === 'hash' ? '0'.repeat(128) : release.sha512 });
    response
      .writeHead(200, { 'content-type': 'application/octet-stream' })
      .end(release.fault === 'truncated' ? release.archive.subarray(0, release.archive.length - 40) : release.archive);
  });
  origin = site.origin;
  return {
    ...site,
    set(repo, fixture) {
      const folder = join(work, repo.replace('/', '-'), fixture.tag);
      for (const [name, text] of Object.entries(fixture.files)) {
        mkdirSync(dirname(join(folder, 'package', name)), { recursive: true });
        writeFileSync(join(folder, 'package', name), text);
      }
      const written = pack(join(folder, 'package'), join(folder, 'release'));
      const { sha512 } = JSON.parse(readFileSync(written.release, 'utf8')) as { sha512: string };
      const repositoryId = fixture.repositoryId ?? repos.get(repo)?.repositoryId ?? nextId++;
      repos.set(repo, { tag: fixture.tag, ...(fixture.fault ? { fault: fixture.fault } : {}), archive: readFileSync(written.archive), sha512, repositoryId });
    },
    rename(from, to) {
      const served = repos.get(from);
      if (!served) throw new Error(`There is no repository ${from} to rename.`);
      repos.delete(from);
      repos.set(to, served);
      moved.set(from, served.repositoryId);
    },
  };
}

/** Every file under a folder with its bytes' hash, to show it is exactly as it was. */
export function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(dir, path)] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  walk(dir);
  return files;
}
