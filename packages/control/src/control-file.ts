import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { controlFile, controlFileName, portFileName, type ControlFile } from '@cadflow/contracts/control';
import { writeWhole } from '@cadflow/runtime/jsonc-file';

export function controlFilePath(userFolder: string): string {
  return join(userFolder, controlFileName);
}

// Written whole or not at all, and readable only by its owner on macOS and Linux. On
// Windows the file takes its folder's permissions, which in the home folder are the owner's alone.
// port.json follows it with the port alone, for a paired program that must not read the token.
export function writeControlFile(userFolder: string, data: ControlFile): void {
  mkdirSync(userFolder, { recursive: true });
  writeWhole(controlFilePath(userFolder), JSON.stringify(data), { mode: 0o600 });
  writeWhole(join(userFolder, portFileName), JSON.stringify({ port: data.port }), { mode: 0o600 });
}

/** The running cadflow's port and token, or null when the file is missing or not whole. */
export function readControlFile(userFolder: string): ControlFile | null {
  try {
    return controlFile.parse(JSON.parse(readFileSync(controlFilePath(userFolder), 'utf8')));
  } catch {
    return null;
  }
}

export function removeControlFile(userFolder: string): void {
  rmSync(join(userFolder, portFileName), { force: true });
  rmSync(controlFilePath(userFolder), { force: true });
}
