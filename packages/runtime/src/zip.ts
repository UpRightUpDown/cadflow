import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/** One file in an archive, by its path inside the package folder, with `/` between folders. */
export interface ZipFile {
  path: string;
  data: Buffer;
}

const endSignature = 0x06054b50;
const centralSignature = 0x02014b50;
const localSignature = 0x04034b50;

// Names Windows keeps for devices, which no file may take, with or without an extension.
const devices = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

class ZipError extends Error {}

// The path inside the package folder, or a refusal: nothing may land outside the folder, or under
// a name Windows reads as something else (a stream after ':', a device, a name it trims).
function safePath(raw: string): string {
  const path = raw.replaceAll('\\', '/');
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.split('/').includes('..')) throw new ZipError(`${raw} leaves the folder.`);
  for (const part of path.split('/').filter(Boolean)) {
    // oxlint-disable-next-line no-control-regex -- control characters are exactly what is refused
    if (/[<>:"|?*\u0000-\u001f]/.test(part) || devices.test(part) || /[. ]$/.test(part)) throw new ZipError(`${raw}: ${part} cannot be a file name.`);
  }
  return path;
}

/**
 * Reads a zip archive whole, refusing anything cadflow could not unpack safely (PRD X3, D6):
 * encryption, links, paths that leave the folder, and more than `largest` bytes unpacked. When
 * every file sits in one folder, as when a folder itself was zipped, the files come out of it.
 */
export function readZip(archive: Buffer, limits: { largest?: number; most?: number } = {}): ZipFile[] {
  const largest = limits.largest ?? 100 * 1024 * 1024;
  const most = limits.most ?? 10_000;
  // The end record sits in the last 22 bytes, before a comment of up to 64 KB.
  let end = -1;
  for (let at = archive.length - 22; at >= Math.max(0, archive.length - 22 - 0xffff); at--) {
    if (archive.readUInt32LE(at) === endSignature) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new ZipError('The archive is not a zip, or it was cut short.');
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) throw new ZipError('The archive is a zip64, which cadflow does not read.');
  if (count > most) throw new ZipError(`The archive holds more than ${most} files.`);

  const files: ZipFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > archive.length || archive.readUInt32LE(at) !== centralSignature) throw new ZipError('The archive is not a zip, or it was cut short.');
    const madeBy = archive.readUInt16LE(at + 4) >> 8;
    const flags = archive.readUInt16LE(at + 8);
    const method = archive.readUInt16LE(at + 10);
    const crc = archive.readUInt32LE(at + 16);
    const packed = archive.readUInt32LE(at + 20);
    const size = archive.readUInt32LE(at + 24);
    const nameLength = archive.readUInt16LE(at + 28);
    const skip = nameLength + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
    const mode = archive.readUInt32LE(at + 38) >>> 16;
    const local = archive.readUInt32LE(at + 42);
    const raw = archive.toString(flags & 0x800 ? 'utf8' : 'latin1', at + 46, at + 46 + nameLength);
    at += 46 + skip;

    const path = safePath(raw);
    if (flags & 1) throw new ZipError(`${raw} is encrypted.`);
    if (madeBy === 3 && (mode & 0o170000) === 0o120000) throw new ZipError(`${raw} is a link, which a package may not hold.`);
    if (path.endsWith('/')) continue;
    if (method !== 0 && method !== 8) throw new ZipError(`${raw} is packed with method ${method}; use deflate.`);
    const key = path.toLowerCase();
    if (seen.has(key)) throw new ZipError(`${raw} is in the archive twice.`);
    seen.add(key);
    total += size;
    if (total > largest) throw new ZipError(`The archive unpacks to larger than ${Math.round(largest / 1024 / 1024)} MB.`);

    if (local + 30 > archive.length || archive.readUInt32LE(local) !== localSignature) throw new ZipError('The archive is not a zip, or it was cut short.');
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    if (start + packed > archive.length) throw new ZipError('The archive is not a zip, or it was cut short.');
    const stored = archive.subarray(start, start + packed);
    let data: Buffer;
    try {
      // Inflating stops at the size the archive states, so a small file cannot unpack to a large one.
      data = method === 0 ? Buffer.from(stored) : inflateRawSync(stored, { maxOutputLength: Math.max(size, 1) });
    } catch {
      throw new ZipError(`${raw} cannot be unpacked: the archive is damaged.`);
    }
    if (data.length !== size || crc32(data) !== crc) throw new ZipError(`${raw} does not match its checksum: the archive is damaged.`);
    files.push({ path, data });
  }

  // A zipped folder: every file under one top folder, with the manifest in it.
  const tops = new Set(files.map((f) => (f.path.includes('/') ? f.path.split('/')[0] : '')));
  const [top] = tops;
  if (tops.size === 1 && top && seen.has(`${top}/manifest.json`.toLowerCase())) return files.map((f) => ({ path: f.path.slice(top.length + 1), data: f.data }));
  return files;
}

/** Writes a zip archive of the files, each deflated, as `cadflow pack` releases a package. */
export function writeZip(files: readonly ZipFile[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.path, 'utf8');
    const folder = file.path.endsWith('/');
    const packed = folder ? Buffer.alloc(0) : deflateRawSync(file.data);
    const crc = folder ? 0 : crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(localSignature, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(folder ? 0 : 8, 8);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(centralSignature, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(folder ? 0 : 8, 10);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(endSignature, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
