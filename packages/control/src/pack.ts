import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, posix, relative, resolve, sep } from 'node:path';
import { problemText } from '@cadflow/contracts/operations';
import { releaseFile } from '@cadflow/runtime/github';
import { readPackage, releaseRecord } from '@cadflow/runtime/package-folder';
import { writeZip, type ZipFile } from '@cadflow/runtime/zip';

export class PackError extends Error {}

/**
 * Writes a package's release files from its built folder: a zip archive of the folder
 * and the cadflow-package.json that names it and its SHA-512. The manifest and the code are
 * checked first, as cadflow will check them, so a release cadflow would refuse is never made.
 * Hidden files and node_modules stay out.
 */
export function pack(folder: string, out: string): { archive: string; release: string } {
  const root = resolve(folder);
  const entry = readPackage(root, basename(root), root);
  if (!entry.manifest) {
    const lines = entry.problems.map(problemText);
    throw new PackError(`The package cannot be released until this is fixed:\n${lines.join('\n')}`);
  }
  const target = resolve(out);
  const files: ZipFile[] = [];
  const walk = (dir: string) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, item.name);
      // The release folder itself, when it sits inside the package folder, is left out too.
      if (item.name.startsWith('.') || item.name === 'node_modules' || path === target) continue;
      if (item.isDirectory()) walk(path);
      else if (item.isFile() && !(dir === root && item.name === releaseRecord))
        files.push({ path: relative(root, path).split(sep).join('/'), data: readFileSync(path) });
    }
  };
  walk(root);
  for (const [code, what] of [
    [entry.manifest.page, 'page code'],
    [entry.manifest.host, 'host code'],
    ...entry.manifest.tabs.map((t) => [t.page, `${t.id} tab's page`] as const),
  ]) {
    // Compared as the loader reads it, which joins the path: ./page.js and dist//page.js are fine.
    if (code !== undefined && !files.some((f) => f.path === posix.normalize(code).replace(/^\//, ''))) {
      throw new PackError(`${code}, the manifest's ${what}, would be left out: a hidden file or one in node_modules is not packed. Rename it.`);
    }
  }
  const archive = writeZip(files);
  const name = `${entry.manifest.id}-${entry.manifest.version.replaceAll(/[^\w.-]/g, '-')}.zip`;
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, name), archive);
  const sha512 = createHash('sha512').update(archive).digest('hex');
  writeFileSync(join(target, releaseFile), `${JSON.stringify({ archive: name, sha512 }, null, 2)}\n`);
  return { archive: join(target, name), release: join(target, releaseFile) };
}
