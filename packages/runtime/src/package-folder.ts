import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { Script } from 'node:vm';
import { findNodeAtLocation, getNodeValue } from 'jsonc-parser';
import { z } from 'zod';
import type { Problem } from '@cadflow/contracts/operations';
import { manifest as manifestSchema, packageId, type Manifest } from '@cadflow/contracts/package';
import { JsoncFile } from './jsonc-file.ts';
import { parseKeys } from './keys.ts';
import { framesOf, guardCode, guardHostCode, hostCodeProblem } from './package-code.ts';

/** The file cadflow writes into a package it installed from GitHub: where to look for updates. */
export const releaseRecord = 'cadflow-release.json';

const release = z.object({
  repo: z.string(),
  tag: z.string(),
  sha512: z.string().regex(/^[0-9a-f]{128}$/),
  // GitHub's id for the repository it came from: an update comes only from the same one.
  repositoryId: z.number().int().positive(),
});
export type ReleaseRecord = z.infer<typeof release>;

/** One package folder, as read from disk. */
export interface PackageEntry {
  /** The folder's name inside `packages/`, or its full path for a folder loaded in place. */
  folder: string;
  /** The folder as the person sees it in messages: packages/<name>, or the full path. */
  where: string;
  /** Its full path on disk. */
  path: string;
  /** The GitHub release it was installed from, when cadflow installed it; only those are updated. */
  release?: ReleaseRecord;
  /** A folder the person picked, loaded where it is and never updated. */
  inPlace?: boolean;
  /** The id its manifest declares, when the manifest can be read even if the package cannot be used. */
  id?: string;
  /** Null when the package cannot be used; `problems` says why. */
  manifest: Manifest | null;
  code: string | null;
  /** The host code, when the manifest names one. */
  hostCode?: string | null;
  problems: Problem[];
}

/**
 * What a package asks for, in plain words, by kind. An update that asks for a kind the
 * installed version does not waits for the person, so each folder, host and program is a kind
 * of its own.
 */
export function reachesOf(manifest: Manifest): { kind: string; text: string }[] {
  // Any page code can get round its world's policy, through a frame or an inline handler that runs
  // in Onshape's own world, so the review says what a hostile package could do (see world-policy.ts).
  const reaches = manifest.page
    ? [
        {
          kind: 'pages',
          text: 'Your Onshape document tabs, as you: its code runs inside them, where it can do anything you can in Onshape and send what it reads to any site.',
        },
      ]
    : [];
  const asks = manifest.asks ?? { browser: [], data: false, network: [], onshape: false, programs: [], workspaces: false };
  // Page code reaches sites and Onshape without a host; * reaches Onshape too, since a page's policy cannot leave one site out.
  const any = [
    `Any site on the internet${manifest.host ? ', this computer and your network' : ''}.`,
    ...(manifest.page ? ['Onshape included: its page code can change anything you can in Onshape.'] : []),
  ].join(' ');
  const sites = (): void => {
    for (const host of asks.network) {
      reaches.push(host === '*' ? { kind: 'network:*', text: any } : { kind: `network:${host}`, text: `The internet, at ${host} only.` });
    }
    if (asks.onshape) reaches.push({ kind: 'onshape', text: 'Everything you can do in Onshape, in every document you can open, as you.' });
    if (asks.workspaces)
      reaches.push({
        kind: 'workspaces',
        text: 'Delete workspaces of your documents, which undo cannot bring back. Main and workspaces open in cadflow are never deleted.',
      });
    // Another package's command does what it would for you, so the person sees each one it runs.
    for (const need of manifest.needs) {
      for (const command of need.commands ?? [])
        reaches.push({ kind: `command:${need.id}:${command}`, text: `The command ${command} of ${need.id}, which it runs as you would from the palette.` });
    }
  };
  if (!manifest.host) {
    sites();
    return reaches;
  }
  reaches.push({ kind: 'host', text: 'A process of its own on your computer, apart from your tabs, which runs while it has work to do.' });
  if (asks.data) reaches.push({ kind: 'data', text: `Its own folder in your user folder, data/${manifest.id}, to keep files in.` });
  for (const s of manifest.settings) {
    if (s.type !== 'folder') continue;
    reaches.push(
      s.write
        ? { kind: `folder-write:${s.id}`, text: `The files in the folder you choose for ${s.title}, to read and change.` }
        : { kind: `folder:${s.id}`, text: `The files in the folder you choose for ${s.title}, to read.` },
    );
  }
  sites();
  for (const host of asks.browser) reaches.push({ kind: `browser:${host}`, text: `Your own browser, to open pages at ${host}, such as to sign you in there.` });
  for (const program of asks.programs)
    reaches.push({ kind: `program:${program}`, text: `The program ${program} on your computer, which can do anything ${program} can.` });
  return reaches;
}

// Code larger than this is refused: page code is sent to every Onshape tab.
const largestCode = 5 * 1024 * 1024;

/**
 * Reads every package folder without running any package code. A mistake becomes a
 * problem naming the file and line, and that package is not used; the others are.
 */
export function readPackages(dir: string): PackageEntry[] {
  let names: string[];
  try {
    names = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .toSorted();
  } catch {
    return [];
  }
  return names.map((folder) => {
    const entry = readPackage(join(dir, folder), folder, `packages/${folder}`);
    const record = readRelease(join(dir, folder));
    return record ? { ...entry, release: record } : entry;
  });
}

function readRelease(path: string): ReleaseRecord | undefined {
  try {
    return release.parse(JSON.parse(readFileSync(join(path, releaseRecord), 'utf8')));
  } catch {
    return undefined;
  }
}

function unreadableKeys(manifest: Manifest): { path: (string | number)[]; message: string }[] {
  return manifest.settings.flatMap((s, index) =>
    s.type === 'key' && s.default !== '' && parseKeys(s.default, process.platform) === null
      ? [
          {
            path: ['settings', index, 'default'],
            message: `${s.default} are not keys cadflow can read. Write them as the Keys screen shows keys, such as Alt+Shift+I`,
          },
        ]
      : [],
  );
}

/** Reads one package folder. `shown` names it in messages, such as packages/acme or a full path. */
export function readPackage(path: string, folder: string, shown: string): PackageEntry {
  const place = { folder, where: shown, path };
  const file = new JsoncFile(join(path, 'manifest.json'), '');
  const text = file.readText();
  if (text === null) return { ...place, manifest: null, code: null, problems: [{ file: shown, message: 'The folder has no manifest.json.' }] };

  const { root, problems, lineOf } = file.parse(text);
  const value: unknown = root ? getNodeValue(root) : undefined;
  // A mistake elsewhere in the manifest leaves the package its id, read from the same value the
  // schema checks, so it stops in place and can still be turned off.
  const readId = packageId.safeParse((value as { id?: unknown } | undefined)?.id);
  const kept = readId.success ? { id: readId.data } : {};
  // Unlike a settings file, none of a manifest with a mistake is used.
  const named = problems.map((p) => ({
    ...p,
    file: `${shown}/manifest.json`,
    message: p.message.replace('The rest of the file is in use.', 'The package is not used until it is fixed.'),
  }));
  if (named.length > 0) return { ...place, ...kept, manifest: null, code: null, problems: named };
  const parsed = manifestSchema.safeParse(value);
  // Keys are read by the runtime's parser, which the manifest's schema cannot reach.
  const issues = parsed.success ? unreadableKeys(parsed.data) : parsed.error.issues;
  if (!parsed.success || issues.length > 0) {
    const mistakes = issues.map((issue) => {
      const node = root && findNodeAtLocation(root, issue.path as (string | number)[]);
      // A missing field has no node: its object's line is the nearest.
      const nearest = node ?? (root && findNodeAtLocation(root, issue.path.slice(0, -1) as (string | number)[]));
      const field = issue.path.join('.') || 'The manifest';
      return { file: `${shown}/manifest.json`, line: lineOf(nearest?.parent?.offset ?? nearest?.offset ?? 0), message: `${field}: ${issue.message}` };
    });
    return { ...place, ...kept, manifest: null, code: null, problems: mistakes };
  }

  const manifest = parsed.data;
  const page = manifest.page === undefined ? null : readCode(path, shown, manifest.page, 'page');
  const host = manifest.host === undefined ? null : readCode(path, shown, manifest.host, 'host');
  const failed = [page, host].find((code) => typeof code === 'object' && code !== null);
  const tabMissing = manifest.tabs.find((tab) => !isFileInside(path, tab.page));
  const missing = tabMissing ? { file: `${shown}/manifest.json`, message: `${tabMissing.page} is not in the package folder.` } : null;
  const problem = failed ?? missing;
  if (problem) return { ...place, id: manifest.id, manifest: null, code: null, problems: [problem as Problem] };
  return { ...place, manifest, code: page as string | null, ...(manifest.host === undefined ? {} : { hostCode: host as string }), problems: [] };
}

// A file in the folder, links followed, as cadflow serves it. Any error is a no: a path through a
// file throws ENOTDIR on macOS and Linux, not ENOENT.
function isFileInside(folder: string, file: string): boolean {
  try {
    const real = realpathSync(join(folder, file));
    const inside = relative(realpathSync(folder), real);
    return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside) && statSync(real).isFile();
  } catch {
    return false;
  }
}

// Reads one of a package's code files, or the problem with it.
function readCode(path: string, shown: string, file: string, kind: 'page' | 'host'): string | Problem {
  let code: string;
  try {
    code = readFileSync(join(path, file), 'utf8');
  } catch {
    return { file: `${shown}/manifest.json`, message: `${file} is not in the package folder.` };
  }
  if (code.length > largestCode) return { file: `${shown}/${file}`, message: `The ${kind} code is larger than 5 MB.` };
  const refused = kind === 'host' ? hostCodeProblem(code) : null;
  if (refused) return { file: `${shown}/${file}`, line: refused.line, message: refused.message };
  return syntaxError(code, `${shown}/${file}`, kind === 'host' ? guardHostCode : guardCode) ?? code;
}

// Compiles the code here, without running it, so a syntax error is named with its line before the
// code reaches a tab or a host, where an error in it could not be seen.
function syntaxError(code: string, file: string, guard: (code: string) => string): Problem | null {
  try {
    // The form it runs in, so what passes here also parses there.
    void new Script(guard(code), { filename: file });
    return null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) return null;
    const line = framesOf(error.stack ?? '', file)[0]?.line;
    return { file, ...(line ? { line } : {}), message: error.message };
  }
}
