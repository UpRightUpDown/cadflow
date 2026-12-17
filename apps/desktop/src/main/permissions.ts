import type { Session } from 'electron';

// What a page in a tab may have without asking. Electron grants every request when no handler is
// set, so any page could take the camera or launch other programs; a browser would ask first.
// The rest is refused.
const allowed = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);

export function permitted(permission: string): boolean {
  return allowed.has(permission);
}

export function limitPermissions(session: Session): void {
  session.setPermissionRequestHandler((_contents, permission, answer) => answer(permitted(permission)));
  session.setPermissionCheckHandler((_contents, permission) => permitted(permission));
}
