import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { controlFile, controlFileName, type ControlFile } from '@cadflow/contracts/control';

export function controlFilePath(userFolder: string): string {
  return join(userFolder, controlFileName);
}

// Written whole or not at all (PRD Q5), and readable only by its owner on macOS and Linux. On
// Windows the file takes its folder's permissions, which in the home folder are the owner's alone.
export function writeControlFile(userFolder: string, data: ControlFile): void {
  mkdirSync(userFolder, { recursive: true });
  const path = controlFilePath(userFolder);
  const partial = `${path}.${process.pid}.partial`;
  writeFileSync(partial, JSON.stringify(data), { mode: 0o600 });
  renameSync(partial, path);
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
  rmSync(controlFilePath(userFolder), { force: true });
}
