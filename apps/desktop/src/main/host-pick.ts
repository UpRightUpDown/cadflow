import type { BaseWindow, Dialog } from 'electron';
import type { PickRequest } from '@cadflow/runtime/hosts';

/**
 * A host's `files.pick`, in the system's file dialog over `window`: the path the person picked, or
 * null when they closed it. The dialog names the package that asks, since the person decides what
 * it may reach.
 */
export function pickInDialog(dialog: Pick<Dialog, 'showOpenDialog' | 'showSaveDialog'>, window: () => BaseWindow) {
  return async ({ package: name, save, title, filters }: PickRequest): Promise<string | null> => {
    const shown = `${name}: ${title || (save ? 'Save a file' : 'Open a file')}`;
    if (save) {
      const picked = await dialog.showSaveDialog(window(), { title: shown, filters });
      return picked.canceled ? null : (picked.filePath ?? null);
    }
    const picked = await dialog.showOpenDialog(window(), { title: shown, filters, properties: ['openFile'] });
    return picked.canceled ? null : (picked.filePaths[0] ?? null);
  };
}
