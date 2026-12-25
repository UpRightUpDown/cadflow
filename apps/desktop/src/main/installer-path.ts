// Run as Node by the Windows installer and uninstaller (build/installer.nsh), with `add` or `remove`
// and the folder that holds the `cadflow` launcher. The installer's own strings are too short for a
// long Path, which would be cut, so it leaves the change to this.
import { addToPath, removeFromPath } from './command-line.ts';

const [change, folder] = process.argv.slice(2);
if (!folder || (change !== 'add' && change !== 'remove')) throw new Error('Give add or remove, and a folder.');
await (change === 'add' ? addToPath : removeFromPath)(folder);
