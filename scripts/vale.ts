// Runs Vale, the prose linter, with the arguments given. The first run downloads the pinned release
// from errata-ai/vale, checks it against the checksum below and keeps it in node_modules/.cache.
// To upgrade, change the version and copy the new hashes from the release's checksums.txt.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './run.ts';

const version = '3.31.0';
const assets: Record<string, [file: string, sha256: string]> = {
  'linux-x64': ['Linux_64-bit.tar.gz', '78a1eb4c3ba135e90867cad31d4c3833aa14fb996a1ac1c8c15b1bdadf95c407'],
  'linux-arm64': ['Linux_arm64.tar.gz', '629043e627a97d05001d1a81bf5dde2b8aa338428d126b233c070273a4f61be0'],
  'win32-x64': ['Windows_64-bit.zip', '414c2baf39a70fa38c326bc39bc9b34c5aa78aa2a0e1bb28750ea5ff0bbe4aba'],
  'win32-arm64': ['Windows_arm64.zip', '521bcc94fd626ab885331c3a4ff5f2bcd219b2c5fa6b2ed7f782bdf6204f1277'],
  'darwin-x64': ['macOS_64-bit.tar.gz', 'a8bd4e7a1fd1c812d07b77f96c45939b9df1d2b5230ff8ec7bf9cbafe579593e'],
  'darwin-arm64': ['macOS_arm64.tar.gz', '4571cb8807e5fd5e008f1ac2c57ef390c699dd73936024328383952e8fc37e20'],
};

async function vale(): Promise<string> {
  const folder = join(root, 'node_modules', '.cache', 'vale', version);
  const binary = join(folder, process.platform === 'win32' ? 'vale.exe' : 'vale');
  if (existsSync(binary)) return binary;

  const asset = assets[`${process.platform}-${process.arch}`];
  if (!asset) throw new Error(`Vale has no release for ${process.platform} on ${process.arch}.`);
  const [file, sha256] = asset;
  const url = `https://github.com/errata-ai/vale/releases/download/v${version}/vale_${version}_${file}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download Vale from ${url}: ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const got = createHash('sha256').update(bytes).digest('hex');
  if (got !== sha256) throw new Error(`Vale's download from ${url} has checksum ${got}, not the pinned ${sha256}. Nothing was run.`);

  mkdirSync(folder, { recursive: true });
  const archive = join(folder, file);
  writeFileSync(archive, bytes);
  // Windows' own tar unpacks .zip too; a GNU tar earlier on the PATH, as in Git Bash, does not.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-xf', archive, '-C', folder]);
  return binary;
}

process.exit(spawnSync(await vale(), process.argv.slice(2), { cwd: root, stdio: 'inherit' }).status ?? 1);
