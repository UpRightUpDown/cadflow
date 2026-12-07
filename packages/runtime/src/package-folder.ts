import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { findNodeAtLocation, getNodeValue } from 'jsonc-parser';
import type { Problem } from '@cadflow/contracts/operations';
import { manifest as manifestSchema, packageId, type Manifest } from '@cadflow/contracts/package';
import { JsoncFile } from './jsonc-file.ts';
import { guardCode } from './page-runtime.ts';

/** One folder in the user folder's packages folder, as read from disk. */
export interface PackageEntry {
  /** The folder's name, inside `packages/`. */
  folder: string;
  /** The id its manifest declares, when the manifest can be read even if the package cannot be used. */
  id?: string;
  /** Null when the package cannot be used; `problems` says why. */
  manifest: Manifest | null;
  code: string | null;
  problems: Problem[];
}

// Page code larger than this is refused: it is sent to every Onshape tab.
const largestCode = 5 * 1024 * 1024;

/**
 * Reads every package folder without running any package code (PRD P2). A mistake becomes a
 * problem naming the file and line, and that package is not used; the others are (B23).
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
  return names.map((folder) => readPackage(join(dir, folder), folder));
}

export function readPackage(path: string, folder: string): PackageEntry {
  const shown = `packages/${folder}`;
  const file = new JsoncFile(join(path, 'manifest.json'), '');
  const text = file.readText();
  if (text === null) return { folder, manifest: null, code: null, problems: [{ file: shown, message: 'The folder has no manifest.json.' }] };

  const { root, problems, lineOf } = file.parse(text);
  const value: unknown = root ? getNodeValue(root) : undefined;
  // A mistake elsewhere in the manifest leaves the package its id, read from the same value the
  // schema checks, so it stops in place and can still be turned off.
  const readId = packageId.safeParse((value as { id?: unknown } | undefined)?.id);
  const kept = readId.success ? { id: readId.data } : {};
  // Unlike a settings file, none of a manifest with a mistake is used.
  const named = problems.map((p) => ({ ...p, file: `${shown}/manifest.json`, message: p.message.replace('The rest of the file is in use.', 'The package is not used until it is fixed.') }));
  if (named.length > 0) return { folder, ...kept, manifest: null, code: null, problems: named };
  const parsed = manifestSchema.safeParse(value);
  if (!parsed.success) {
    const mistakes = parsed.error.issues.map((issue) => {
      const node = root && findNodeAtLocation(root, issue.path as (string | number)[]);
      // A missing field has no node: its object's line is the nearest.
      const nearest = node ?? (root && findNodeAtLocation(root, issue.path.slice(0, -1) as (string | number)[]));
      const field = issue.path.join('.') || 'The manifest';
      return { file: `${shown}/manifest.json`, line: lineOf(nearest?.parent?.offset ?? nearest?.offset ?? 0), message: `${field}: ${issue.message}` };
    });
    return { folder, ...kept, manifest: null, code: null, problems: mistakes };
  }

  const manifest = parsed.data;
  if (manifest.page === undefined) return { folder, manifest, code: null, problems: [] };
  let code: string;
  try {
    code = readFileSync(join(path, manifest.page), 'utf8');
  } catch {
    return { folder, id: manifest.id, manifest: null, code: null, problems: [{ file: `${shown}/manifest.json`, message: `${manifest.page} is not in the package folder.` }] };
  }
  if (code.length > largestCode) {
    return { folder, id: manifest.id, manifest: null, code: null, problems: [{ file: `${shown}/${manifest.page}`, message: 'The page code is larger than 5 MB.' }] };
  }
  const syntax = syntaxError(code, `${shown}/${manifest.page}`);
  if (syntax) return { folder, id: manifest.id, manifest: null, code: null, problems: [syntax] };
  return { folder, manifest, code, problems: [] };
}

// Compiles the page code here, without running it, so a syntax error is named with its line
// before the code reaches a tab, where an error in it could not be seen.
function syntaxError(code: string, file: string): Problem | null {
  try {
    // The form a tab runs, so what passes here also parses there.
    void new Script(guardCode(code), { filename: file });
    return null;
  } catch (error) {
    if (!(error instanceof SyntaxError)) return null;
    const line = Number(new RegExp(`${file.replaceAll(/[.*+?^${}()|[\]\\/]/g, '\\$&')}:(\\d+)`).exec(error.stack ?? '')?.[1]);
    return { file, ...(line > 0 ? { line } : {}), message: error.message };
  }
}
