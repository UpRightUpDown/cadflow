import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { connect, createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * The user folder: `CADFLOW_USER_FOLDER` when a run names one, else `~/.cadflow`.
 */
export function userFolder(env: NodeJS.ProcessEnv, home: string): string {
  return env.CADFLOW_USER_FOLDER ? resolve(env.CADFLOW_USER_FOLDER) : join(home, '.cadflow');
}

/**
 * Whether a user folder is new: missing or empty. cadflow writes its logs there on its first start,
 * so this holds only until then.
 */
export function isNew(folder: string): boolean {
  try {
    return readdirSync(folder).length === 0;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/**
 * Whether two resolved paths name the same place: through links where the place exists, and
 * ignoring case where the file system does. A folder that does not exist yet is compared by its
 * spelling, so a caller that must not merge two folders makes them first.
 */
export function samePath(a: string, b: string): boolean {
  return folded(real(a)) === folded(real(b));
}

function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

function folded(path: string): string {
  return process.platform === 'win32' || process.platform === 'darwin' ? path.toLowerCase() : path;
}

/**
 * Makes the user folder and holds it, so one cadflow at a time on this computer uses it, whatever
 * profile each runs on. When another process holds it, this one answers null, and with `tell` tells
 * it, which calls that process's `onAnother`. When the hold is taken but no one answers, it throws.
 * The hold is a local socket named for the folder's real path.
 */
export async function holdUserFolder(folder: string, onAnother: () => void, tell = true): Promise<Server | null> {
  mkdirSync(folder, { recursive: true });
  const key = createHash('sha256')
    .update(folded(realpathSync.native(folder)))
    .digest('hex')
    .slice(0, 16);
  const name = `cadflow-${key}`;
  // Windows' named pipes and Linux's abstract sockets live only as long as their process. macOS has
  // neither, so its socket is a file, which a cadflow that stopped leaves behind with no one on it.
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : process.platform === 'linux' ? `\0${name}` : join(tmpdir(), `${name}.sock`);
  // Twice, since the holder can close between this start's two looks.
  for (let attempt = 0; attempt < 2; attempt++) {
    const held = await listen(socket, onAnother);
    if (held) return held;
    if (await reach(socket, tell)) return null;
    if (process.platform === 'darwin') rmSync(socket, { force: true });
  }
  throw new Error(`${socket} is taken, and no cadflow answers on it.`);
}

function listen(socket: string, onAnother: () => void): Promise<Server | null> {
  return new Promise((done, fail) => {
    // A start that tells writes to the connection; one that only looks closes it.
    const server = createServer((connection) => {
      connection.on('error', () => {});
      connection.once('data', () => {
        connection.destroy();
        onAnother();
      });
    });
    server.once('error', (error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' ? done(null) : fail(error)));
    server.listen(socket, () => done(server.unref()));
  });
}

function reach(socket: string, tell: boolean): Promise<boolean> {
  return new Promise((done) => {
    const probe = connect(socket, () => {
      if (tell) probe.end('\n');
      else probe.destroy();
      done(true);
    });
    probe.once('error', () => done(false));
  });
}
