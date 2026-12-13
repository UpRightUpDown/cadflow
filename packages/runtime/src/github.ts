import { createHash } from 'node:crypto';
import { z } from 'zod';
import { OperationError } from './operations.ts';

/** The asset a package's release carries beside its archive: which asset is the archive, and its SHA-512. */
export const releaseFile = 'cadflow-package.json';

/** The topic that marks a repository as a cadflow package. */
const topic = 'cadflow-package';

/** A package's latest release, as read from GitHub before anything is downloaded. */
export interface Release {
  repo: string;
  tag: string;
  /** The archive's asset name and address. */
  archive: string;
  url: string;
  /** The archive's SHA-512, in hex, from the release's cadflow-package.json. */
  sha512: string;
  /** GitHub's tag for this answer, so a later check that finds nothing new costs nothing. */
  etag?: string;
}

interface Found {
  repo: string;
  description: string;
  stars: number;
}

const owner = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const name = /^[\w.-]{1,100}$/;

/** The `owner/repo` an address or a pasted `owner/repo` names, or null when it names none on GitHub. */
export function repoOf(text: string): string | null {
  const trimmed = text.trim().replace(/\/+$/, '');
  let parts: string[];
  if (/^(https?:\/\/)?(www\.)?github\.com\//i.test(trimmed)) {
    const url = URL.parse(/^https?:/i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (!url) return null;
    parts = url.pathname.split('/').filter(Boolean).slice(0, 2);
  } else {
    parts = trimmed.split('/');
    if (parts.length !== 2) return null;
  }
  const [who, what] = [parts[0] ?? '', (parts[1] ?? '').replace(/\.git$/i, '')];
  if (!owner.test(who) || !name.test(what) || what === '.' || what === '..') return null;
  return `${who}/${what}`;
}

const latestAnswer = z.object({
  tag_name: z.string(),
  assets: z.array(z.object({ id: z.number().int().positive(), name: z.string() })),
});
const releaseManifest = z.object({
  archive: z.string().min(1),
  sha512: z.string().regex(/^[0-9a-f]{128}$/i, 'Give the SHA-512 as 128 hex characters'),
});
const repositoryAnswer = z.object({ id: z.number().int().positive() });
const searchAnswer = z.object({
  items: z.array(z.object({ full_name: z.string(), description: z.string().nullable(), stargazers_count: z.number() })),
});

const largestArchive = 50 * 1024 * 1024;
const largestManifest = 64 * 1024;

// GitHub's API and the hosts its release downloads come from.
const githubHost = /^(api\.)?github\.com$|\.githubusercontent\.com$/;
const loopback = /^(127\.0\.0\.1|localhost|\[::1\])$/;

/**
 * Reads releases and searches repositories on GitHub, and downloads an archive only
 * when it matches the SHA-512 its release names. Every request goes over HTTPS to GitHub's own
 * hosts, without the person's cookies. `token` gives the person's GitHub token, or null, so private
 * repositories answer too; it goes to GitHub's API alone, never on to where a file is served from.
 * `testServer` points a test run at a server on this computer that answers like GitHub; only a
 * loopback address is taken.
 */
export class GitHub {
  readonly #api: string;
  readonly #test: boolean;
  readonly #token: () => Promise<string | null>;
  readonly #refused: (token: string) => void;

  constructor(options: { testServer?: string; token?: () => Promise<string | null>; refused?: (token: string) => void }) {
    const test = options.testServer ? URL.parse(options.testServer) : null;
    if (options.testServer && (!test || !loopback.test(test.hostname))) throw new Error(`${options.testServer} is not on this computer; a test server must be.`);
    this.#api = test ? test.origin : 'https://api.github.com';
    this.#test = test !== null;
    this.#token = options.token ?? (async () => null);
    this.#refused = options.refused ?? (() => {});
  }

  /**
   * The latest release of the repository with GitHub's id `repositoryId`, and the archive it names,
   * or null when GitHub says the release is the one `etag` came with. The release and both of its
   * files are read by the repository's id and their own, so they come from that repository whatever
   * now answers at its address `repo`, which only names it in messages.
   */
  async latest(repo: string, repositoryId: number, etag?: string): Promise<Release | null> {
    const base = `${this.#api}/repositories/${repositoryId}/releases`;
    const response = await this.#get(`${base}/latest`, { api: true, etag });
    if (response.status === 304) return null;
    if (response.status === 404) throw new OperationError('no-release', `GitHub has no release of ${repo}. The repository may have none yet, or be private.${await this.#privateHint()}`);
    await this.#ok(response);
    const parsed = latestAnswer.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new OperationError('github-failed', `GitHub's answer about ${repo}'s latest release could not be read.`);
    const { tag_name: tag, assets } = parsed.data;
    const asset = (wanted: string) => assets.find((a) => a.name === wanted);
    const manifestAsset = asset(releaseFile);
    if (!manifestAsset) throw new OperationError('no-archive', `${repo}'s latest release, ${tag}, has no ${releaseFile}, so cadflow cannot check its archive.`);
    const text = (await this.#body(await this.#get(`${base}/assets/${manifestAsset.id}`, { file: true }), largestManifest)).toString('utf8');
    let value: unknown = null;
    try {
      value = JSON.parse(text);
    } catch {
      // Reported below, as any other mistake in the file.
    }
    const manifest = releaseManifest.safeParse(value);
    if (!manifest.success) throw new OperationError('no-archive', `${repo}'s ${releaseFile} in ${tag} must hold { "archive": "<asset name>", "sha512": "<128 hex characters>" }.`);
    const archive = asset(manifest.data.archive);
    if (!archive) throw new OperationError('no-archive', `${repo}'s ${releaseFile} in ${tag} names ${manifest.data.archive}, which is not attached to the release.`);
    const tagOf = response.headers.get('etag');
    return { repo, tag, archive: archive.name, url: `${base}/assets/${archive.id}`, sha512: manifest.data.sha512.toLowerCase(), ...(tagOf ? { etag: tagOf } : {}) };
  }

  /**
   * GitHub's numeric id for the repository at `owner/repo`. A renamed or transferred repository
   * keeps its id, and GitHub redirects its old address to it; a new repository that takes over the
   * address gets another id.
   */
  async repositoryId(repo: string): Promise<number> {
    const response = await this.#get(`${this.#api}/repos/${repo}`, { api: true });
    if (response.status === 404) throw new OperationError('no-release', `GitHub has no repository ${repo}. It may have been deleted, or be private.${await this.#privateHint()}`);
    await this.#ok(response);
    const parsed = repositoryAnswer.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new OperationError('github-failed', `GitHub's answer about ${repo} could not be read.`);
    return parsed.data.id;
  }

  /** The release's archive, refused unless it matches the SHA-512 its release names. */
  async download(release: Release): Promise<Buffer> {
    const data = await this.#body(await this.#get(release.url, { long: true, file: true }), largestArchive);
    if (createHash('sha512').update(data).digest('hex') !== release.sha512) {
      throw new OperationError('hash-mismatch', `${release.archive} from ${release.repo} ${release.tag} does not match the SHA-512 in its ${releaseFile}, so cadflow refused it.`);
    }
    return data;
  }

  /**
   * Repositories with the cadflow-package topic that match the words: public ones, and unless
   * `private` is false, the private ones the person's token reaches.
   */
  async search(words: string, options: { private?: boolean } = {}): Promise<Found[]> {
    const query = `${words.trim()} topic:${topic}`.trim();
    const response = await this.#get(`${this.#api}/search/repositories?${new URLSearchParams({ q: query, per_page: '30' })}`, { api: true, anonymous: options.private === false });
    await this.#ok(response);
    const parsed = searchAnswer.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new OperationError('github-failed', "GitHub's search answer could not be read.");
    return parsed.data.items.flatMap((item) => (repoOf(item.full_name) ? [{ repo: item.full_name, description: item.description ?? '', stars: item.stargazers_count }] : []));
  }

  // GitHub answers 404 for a private repository it is not shown the person's token for.
  async #privateHint(): Promise<string> {
    return (await this.#token()) ? '' : ' To get a private package, sign in to GitHub through the GitHub CLI.';
  }

  #allowed(url: URL): boolean {
    if (this.#test && url.protocol === 'http:' && loopback.test(url.hostname)) return true;
    return url.protocol === 'https:' && githubHost.test(url.hostname);
  }

  // Follows redirects by hand, so every hop is checked before anything is sent to it.
  async #get(address: string, options: { api?: boolean; file?: boolean; etag?: string | undefined; long?: boolean; anonymous?: boolean }): Promise<Response> {
    let url = URL.parse(address);
    let token = options.anonymous ? null : await this.#token();
    for (let hop = 0; hop < 6; hop++) {
      if (!url || !this.#allowed(url)) throw new OperationError('github-failed', `cadflow downloads packages only from GitHub over HTTPS, and was sent to ${url?.origin ?? address}.`);
      const headers: Record<string, string> = { 'user-agent': 'cadflow' };
      if (options.api) Object.assign(headers, { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' });
      // A release's file, asked of GitHub's API by its id, comes as a redirect to its bytes.
      if (options.file) Object.assign(headers, { accept: 'application/octet-stream', 'x-github-api-version': '2022-11-28' });
      if (options.etag) headers['if-none-match'] = options.etag;
      if (token && url.origin === this.#api) headers.authorization = `Bearer ${token}`;
      let response: Response;
      try {
        response = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(options.long ? 300_000 : 30_000) });
      } catch (error) {
        throw new OperationError('github-failed', `cadflow could not reach GitHub: ${error instanceof Error ? error.message : String(error)}.`);
      }
      // A token GitHub no longer takes, revoked or expired, fails even a public read, so the hop is
      // asked again without it: public packages keep working whatever the GitHub CLI holds.
      if (response.status === 401 && token && headers.authorization) {
        this.#refused(token);
        token = null;
        continue;
      }
      const location = response.headers.get('location');
      if (response.status < 300 || response.status >= 400 || response.status === 304 || !location) return response;
      url = URL.parse(location, url.href);
    }
    throw new OperationError('github-failed', `GitHub sent cadflow on too many times for ${address}.`);
  }

  async #ok(response: Response): Promise<void> {
    if (response.ok) return;
    if ((response.status === 403 || response.status === 429) && response.headers.get('x-ratelimit-remaining') === '0') {
      const reset = Number(response.headers.get('x-ratelimit-reset'));
      const when = reset > 0 ? ` Try again after ${new Date(reset * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : '';
      throw new OperationError('github-failed', `GitHub's limit on requests is used up for now.${when}`);
    }
    throw new OperationError('github-failed', `GitHub answered ${response.status}.`);
  }

  // A body read whole, refused once it passes `largest`.
  async #body(response: Response, largest: number): Promise<Buffer> {
    await this.#ok(response);
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of response.body ?? []) {
        size += chunk.length;
        if (size > largest) throw new OperationError('too-large', `The download is larger than ${Math.round(largest / 1024 / 1024)} MB.`);
        chunks.push(Buffer.from(chunk));
      }
    } catch (error) {
      if (error instanceof OperationError) throw error;
      throw new OperationError('github-failed', `The download from GitHub stopped: ${error instanceof Error ? error.message : String(error)}.`);
    }
    return Buffer.concat(chunks);
  }
}
