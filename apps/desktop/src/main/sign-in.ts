import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { safeStorage, type WebContents } from 'electron';
import { z } from 'zod';
import { writeWhole } from '@cadflow/runtime/jsonc-file';
import { OperationError } from '@cadflow/runtime/operations';
import type { Login, LoginStore, SignInTab } from '@cadflow/runtime/sign-back-in';
import { typedSignIn } from '@cadflow/contracts/page';
import { keepAwake } from './awake.ts';

const file = z.object({ login: z.string().optional(), paused: z.boolean().optional() });

// Where Linux has no secret store, safeStorage falls back to a fixed key, which hides nothing.
const encrypts = () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');

/**
 * Keeps the Onshape login in the profile, encrypted with the system's key store. In the profile,
 * not the user folder, as the sign-in itself is: it belongs to this computer.
 */
export function loginStore(profile: string, warn: (message: string) => void): LoginStore {
  const path = join(profile, 'onshape-sign-in.json');
  let kept: z.infer<typeof file> = {};
  try {
    if (existsSync(path)) kept = file.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch (error) {
    warn(`The saved Onshape login could not be read, so cadflow will not sign in on its own until you sign in once: ${String(error)}`);
  }
  const write = (next: z.infer<typeof file>) => {
    kept = next;
    try {
      writeWhole(path, JSON.stringify(next));
    } catch (error) {
      warn(`The Onshape login could not be saved: ${String(error)}`);
    }
  };
  return {
    read: () => {
      if (!kept.login || !encrypts()) return null;
      try {
        return typedSignIn.parse(JSON.parse(safeStorage.decryptString(Buffer.from(kept.login, 'base64'))));
      } catch (error) {
        warn(`The saved Onshape login could not be read: ${String(error)}`);
        return null;
      }
    },
    save: (login: Login) => {
      if (!encrypts()) return warn('This system has no key store to encrypt the Onshape login with, so cadflow does not save it.');
      let sealed: string;
      try {
        sealed = safeStorage.encryptString(JSON.stringify(login)).toString('base64');
      } catch (error) {
        return warn(`The system's key store would not encrypt the Onshape login, so cadflow does not save it: ${String(error)}`);
      }
      write({ login: sealed, paused: false });
    },
    pause: () => {
      if (!kept.paused) write({ ...kept, paused: true });
    },
    paused: () => kept.paused === true,
    saved: () => kept.login !== undefined,
    // The whole file is written anew, so no copy of the encrypted login stays in it. If that
    // fails, the login stays offered to forget and nothing signs in on its own until restart.
    forget: () => {
      try {
        writeWhole(path, JSON.stringify({ paused: true }));
        kept = { paused: true };
      } catch (error) {
        kept = { ...kept, paused: true };
        throw new OperationError('failed', `The saved Onshape login could not be deleted: ${String(error)}`);
      }
    },
  };
}

/**
 * A tab, driven as a person would: the mouse presses and the text goes in as typed. Through the
 * tab's own debugger, because its input waits until the page has handled it and reaches the page
 * as a keyboard's does, so Onshape's form hears it; Electron's own input does neither.
 */
export function signInTab(contents: WebContents): SignInTab {
  // While signing in and a little after: the debugger attached, so the page handles every press
  // before it goes, and the page awake, because a tab out of sight stops Onshape's sign-in at Continue.
  let ours = false;
  let idle: NodeJS.Timeout | undefined;
  const awake = () => {
    clearTimeout(idle);
    if (contents.isDestroyed()) return;
    keepAwake(contents, 'sign-in', true);
    idle = setTimeout(() => {
      if (contents.isDestroyed()) return;
      keepAwake(contents, 'sign-in', false);
      if (ours && contents.debugger.isAttached()) contents.debugger.detach();
      ours = false;
    }, 10_000);
  };
  const input = async (commands: [string, object][]) => {
    if (contents.isDestroyed()) return;
    const { debugger: tool } = contents;
    if (!tool.isAttached()) {
      tool.attach('1.3');
      ours = true;
    }
    awake();
    try {
      for (const [method, params] of commands) await tool.sendCommand(method, params);
    } finally {
      awake();
    }
  };
  return {
    run: (script) => {
      if (contents.isDestroyed()) return Promise.resolve(null);
      awake();
      return contents.executeJavaScript(script);
    },
    click: ({ x, y }) =>
      input([
        ['Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }],
        ['Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }],
        ['Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }],
      ]),
    type: (text) => {
      // Ctrl+A first, so the text takes the place of what the field held.
      const all = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: process.platform === 'darwin' ? 4 : 2, commands: ['selectAll'] };
      return input([
        ['Input.dispatchKeyEvent', { type: 'rawKeyDown', ...all }],
        ['Input.dispatchKeyEvent', { type: 'keyUp', ...all }],
        ['Input.insertText', { text }],
      ]);
    },
    enter: () => {
      const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
      return input([
        ['Input.dispatchKeyEvent', { type: 'rawKeyDown', ...enter }],
        ['Input.dispatchKeyEvent', { type: 'char', ...enter, text: '\r' }],
        ['Input.dispatchKeyEvent', { type: 'keyUp', ...enter }],
      ]);
    },
    load: (url) => {
      if (!contents.isDestroyed()) contents.loadURL(url).catch(() => {});
    },
  };
}
