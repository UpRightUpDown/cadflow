import { pathToFileURL } from 'node:url';
import { net, session, type CustomScheme } from 'electron';
import { shellScheme } from '@cadflow/contracts/shell-page';
import { shellFile, shellPartition } from './own-page.ts';

/** The shell's scheme is a secure origin of its own, as https is, so its scripts run without `file://`'s extra privileges. */
export const shellSchemeEntry: CustomScheme = { scheme: shellScheme, privileges: { standard: true, secure: true } };

/** Serves the built shell from `root`, only in the shell's own session, which is given no permission. */
export function serveShellPages(root: string): void {
  const pages = session.fromPartition(shellPartition);
  pages.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  pages.setPermissionCheckHandler(() => false);
  pages.protocol.handle(shellScheme, (request) => {
    const file = shellFile(root, request.url);
    return file ? net.fetch(pathToFileURL(file).href) : new Response('No such page.', { status: 404 });
  });
}
