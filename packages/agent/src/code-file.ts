import { closeSync, constants, lstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { ToolError } from './session.ts';

// This program can reach files its agent may not, so only FeatureScript goes between a file and a
// studio. A network path would sign the person in to whichever computer it names, and a colon past
// the drive names a stream hidden in another file.
export const codeFile = z
  .string()
  .refine(
    (path) => isAbsolute(path) && /\.fs$/i.test(path) && (process.platform !== 'win32' || (!/^[\\/]{2}/.test(path) && !path.slice(2).includes(':'))),
    'Give the full path of a .fs file on this computer',
  );

// Set where the system has it, so a link put there after the check is not followed either.
const noLink = constants.O_NOFOLLOW ?? 0;

/** Refuses a link, which could lead to a file that is not FeatureScript. */
function mustBeFile(file: string): void {
  const found = lstatSync(file, { throwIfNoEntry: false });
  if (found && !found.isFile()) throw new Error('it is a link or a folder, not a file');
}

const failed = (file: string, what: string, error: unknown) =>
  new ToolError('failed', `${file} could not be ${what}: ${error instanceof Error ? error.message : String(error)}`);

/** The code in a file, with the line ends Onshape uses. */
export function readCodeFile(file: string): string {
  try {
    mustBeFile(file);
    const open = openSync(file, constants.O_RDONLY | noLink);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(open)).replaceAll('\r\n', '\n');
    } finally {
      closeSync(open);
    }
  } catch (error) {
    throw failed(file, 'read', error);
  }
}

export function writeCodeFile(file: string, text: string): void {
  try {
    mustBeFile(file);
    const open = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | noLink);
    try {
      writeFileSync(open, text);
    } finally {
      closeSync(open);
    }
  } catch (error) {
    throw failed(file, 'written', error);
  }
}
