import { pathToFileURL } from 'node:url';
import { ipcMain, net, protocol, session, type IpcMainEvent, type IpcMainInvokeEvent, type Session } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import { packageTabCall, packageTabScheme, readPackageTabUrl, type PackageTabAnswer } from '@cadflow/contracts/package-tab';
import type { Packages } from '@cadflow/runtime/packages';
import { packageTabPartition } from './tabs.ts';

/**
 * What a package's own page may load: its own package's files, pictures it makes itself, and styles
 * written in the page. No script written in the page, nothing from the network, no other package.
 */
const packageTabPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Before the app is ready: a package tab's address is a secure origin of its own, as https is. */
export function registerPackageTabScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: packageTabScheme, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
}

const refused = (code: string, message: string): PackageTabAnswer => ({ error: { code, message } });

/**
 * Serves package tabs from their package folders, in a session of their own with no network and
 * no permissions, and answers their `cadflow` as the package whose address the page shows.
 */
export function startPackageTabs(packages: Packages): Session {
  const tabs = session.fromPartition(packageTabPartition);
  tabs.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  tabs.setPermissionCheckHandler(() => false);
  // The policy already refuses it; this holds for anything that slips past a policy, such as a link prefetch.
  tabs.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (_details, answer) => answer({ cancel: true }));
  tabs.protocol.handle(packageTabScheme, async (request) => {
    const at = readPackageTabUrl(request.url);
    const file = at && packages.tabFile(at.id, at.path);
    if (!file) return new Response('This package is off, or has no such file.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    const answer = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(answer.headers);
    headers.set('content-security-policy', packageTabPolicy);
    headers.set('x-content-type-options', 'nosniff');
    return new Response(answer.body, { status: answer.status, headers });
  });

  // The package is the one the asking page's address names, never one the message names.
  const packageOf = (event: IpcMainEvent | IpcMainInvokeEvent) => (event.sender.session === tabs ? readPackageTabUrl(event.senderFrame?.url ?? '')?.id : undefined);
  ipcMain.handle(channels.packageTab, (event, value: unknown) => {
    const id = packageOf(event);
    if (!id) return refused('not-available', 'Only a package tab can ask this.');
    const call = packageTabCall.safeParse(value);
    if (!call.success) return refused('invalid-args', call.error.issues[0]?.message ?? 'The call is not one cadflow knows.');
    return packages.tabCall(id, call.data);
  });
  ipcMain.on(channels.packageTabSetting, (event, setting: unknown) => {
    const id = packageOf(event);
    if (!id || typeof setting !== 'string') {
      event.returnValue = refused('not-available', 'Only a package tab can ask this.');
      return;
    }
    event.returnValue = packages.tabCall(id, { type: 'setting', id: setting });
  });
  return tabs;
}
