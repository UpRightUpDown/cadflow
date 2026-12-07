import { readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Frame } from '@cadflow/contracts/page';

/** A place in the developer's own source, or in the page file when it has no source map. */
export interface SourcePlace {
  /** Relative to the package folder, with forward slashes, such as src/page.ts; a full path when it is outside. */
  file: string;
  line: number;
  column: number;
}

// Page code larger than this is refused already; a map that size is not read either.
const largestMap = 20 * 1024 * 1024;

/**
 * Maps places in a package's page file to the developer's source through the source map the page
 * file names (PRD V5): inline as a data address, or a file inside the package folder. A map that is
 * missing, outside the folder or broken leaves the places in the page file. Maps are read once per
 * page code.
 */
export class SourceMaps {
  readonly #read = new Map<string, { code: string; map: { map: SourceMap; dir: string } | null }>();

  places(folder: string, page: string, code: string, frames: readonly Frame[]): SourcePlace[] {
    const key = `${folder}\0${page}`;
    let cached = this.#read.get(key);
    if (cached?.code !== code) {
      cached = { code, map: readMap(folder, page, code) };
      this.#read.set(key, cached);
    }
    const map = cached.map;
    const pageFile = page.replaceAll('\\', '/');
    return frames.map((frame) => {
      const found = map?.map.findEntry(frame.line - 1, frame.column - 1);
      if (!map || !found || !('originalSource' in found) || typeof found.originalSource !== 'string') return { file: pageFile, ...frame };
      return { file: shown(folder, sourcePath(map.dir, found.originalSource)), line: found.originalLine + 1, column: found.originalColumn + 1 };
    });
  }

  /** Forgets the maps of a package folder, as when it goes. */
  forget(folder: string): void {
    for (const key of this.#read.keys()) if (key.startsWith(`${folder}\0`)) this.#read.delete(key);
  }
}

function readMap(folder: string, page: string, code: string): { map: SourceMap; dir: string } | null {
  // The last sourceMappingURL comment is the one that counts, as in a browser.
  const address = [...code.matchAll(/^\s*\/\/[#@]\s*sourceMappingURL=(\S+)\s*$/gm)].at(-1)?.[1];
  if (!address) return null;
  const pageDir = dirname(resolve(folder, page));
  try {
    let text: string;
    let dir = pageDir;
    const inline = /^data:application\/json[^,]*?(;base64)?,(.*)$/s.exec(address);
    if (inline) {
      text = inline[1] ? Buffer.from(inline[2]!, 'base64').toString('utf8') : decodeURIComponent(inline[2]!);
    } else {
      if (/^[a-z][a-z0-9+.-]*:/i.test(address)) return null;
      const file = resolve(pageDir, decodeURIComponent(address));
      // Only a file inside the package folder: a page file must not make cadflow read others.
      if (!file.startsWith(resolve(folder) + sep)) return null;
      text = readFileSync(file, 'utf8');
      dir = dirname(file);
    }
    if (text.length > largestMap) return null;
    const payload = JSON.parse(text) as { sourceRoot?: unknown };
    const root = typeof payload.sourceRoot === 'string' ? payload.sourceRoot : '';
    return { map: new SourceMap(payload as never), dir: root && !/^[a-z][a-z0-9+.-]*:/i.test(root) ? resolve(dir, root) : dir };
  } catch {
    return null;
  }
}

// A source as the map names it: a path from the map's folder, a file address, or another address,
// such as webpack://, kept as written.
function sourcePath(dir: string, source: string): string {
  if (source.startsWith('file:')) {
    try {
      return fileURLToPath(source);
    } catch {
      return source;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(source) && !/^[a-z]:[\\/]/i.test(source)) return source;
  return isAbsolute(source) ? source : join(dir, source);
}

function shown(folder: string, path: string): string {
  if (!isAbsolute(path)) return path;
  const inside = relative(resolve(folder), path);
  return inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside.replaceAll('\\', '/') : path;
}
