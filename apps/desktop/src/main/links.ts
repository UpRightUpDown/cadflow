import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from 'electron';

/** The link type cadflow registers with the system: `cadflow://open?url=<address>`. */
export const linkScheme = 'cadflow';

/**
 * What the person adds to another browser as a bookmark. Clicked on an Onshape page, it sends that
 * page to cadflow. The browser asks before it opens cadflow, as it does for any app's links.
 */
// void: a bookmarklet that ends in a value replaces the page with that value in some browsers.
export const bookmarklet = `javascript:${encodeURIComponent(`void(location.href='${linkScheme}://open?url='+encodeURIComponent(location.href))`)}`;

/**
 * The address a cadflow link asks to open. Any web page can send a cadflow link, so only Onshape's
 * own pages open, never another site's.
 */
export function readLink(link: string): { url: string } | { problem: string } {
  const parsed = URL.canParse(link) ? new URL(link) : null;
  const url = parsed?.protocol === `${linkScheme}:` && parsed.hostname.toLowerCase() === 'open' ? parsed.searchParams.get('url') : null;
  if (!url) return { problem: 'The cadflow link named no page to open.' };
  const address = URL.canParse(url) ? new URL(url) : null;
  if (address?.protocol !== 'https:' || !/^([a-z0-9-]+\.)*onshape\.com$/.test(address.hostname)) {
    return { problem: 'Only Onshape pages open from a cadflow link.' };
  }
  return { url: address.href };
}

/** The cadflow link among the arguments cadflow was started with, as Windows and Linux pass it. */
export function linkIn(args: readonly string[]): string | undefined {
  return args.find((arg) => arg.toLowerCase().startsWith(`${linkScheme}:`));
}

/**
 * Linux finds a link's app through a desktop entry. An AppImage brings none of its own, so cadflow
 * writes one that starts it with the link, and hides it from the app menu.
 */
export function desktopEntry(executable: string): string {
  // Quoting escapes ", `, $ and \ with a backslash; the file then escapes each backslash again,
  // and % is doubled because Exec gives it a meaning.
  const quoted = `"${executable.replace(/["`$\\]/g, (c) => `\\${c}`).replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`;
  return ['[Desktop Entry]', 'Type=Application', 'Name=cadflow', `Exec=${quoted} %u`, `MimeType=x-scheme-handler/${linkScheme};`, 'NoDisplay=true', ''].join('\n');
}

/**
 * Makes the system send cadflow links to this cadflow. Only an installed build does this: a
 * development or test run would point the system at a build that may be gone tomorrow.
 */
export function registerLinkScheme(app: App, warn: (message: string) => void): void {
  try {
    if (process.platform === 'linux') {
      // An AppImage runs from a mount that changes each start; APPIMAGE is the file itself.
      const executable = process.env.APPIMAGE ?? process.execPath;
      const folder = join(process.env.XDG_DATA_HOME || join(app.getPath('home'), '.local', 'share'), 'applications');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'cadflow-links.desktop'), desktopEntry(executable));
      execFile('xdg-mime', ['default', 'cadflow-links.desktop', `x-scheme-handler/${linkScheme}`], (error) => {
        if (error) warn(`cadflow links could not be registered: ${error.message}`);
      });
      return;
    }
    // `--` ends the switches: Electron would otherwise read switches a link smuggles in after
    // itself, such as --gpu-launcher, from a program that passes quotes on unescaped.
    if (!app.setAsDefaultProtocolClient(linkScheme, process.execPath, ['--'])) warn('cadflow links could not be registered.');
  } catch (error) {
    warn(`cadflow links could not be registered: ${String(error)}`);
  }
}
