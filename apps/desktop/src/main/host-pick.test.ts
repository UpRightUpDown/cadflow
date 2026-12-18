import type { BaseWindow, Dialog } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { pickInDialog } from './host-pick.ts';

const window = {} as BaseWindow;
const request = { package: 'Acme import', id: 'acme.import', save: false, title: '', filters: [{ name: 'Parts lists', extensions: ['csv'] }] };

function dialog(open: { canceled: boolean; filePaths: string[] }, save: { canceled: boolean; filePath: string }) {
  return {
    showOpenDialog: vi.fn<(window: BaseWindow, options: object) => Promise<typeof open>>(async () => open),
    showSaveDialog: vi.fn<(window: BaseWindow, options: object) => Promise<typeof save>>(async () => save),
  };
}

describe('pickInDialog', () => {
  it('opens a file in a dialog over the window that names the package and its filters', async () => {
    const shown = dialog({ canceled: false, filePaths: ['/parts/parts.csv'] }, { canceled: false, filePath: '' });
    expect(await pickInDialog(shown as unknown as Dialog, () => window)({ ...request, title: 'Choose a parts list' })).toBe('/parts/parts.csv');
    expect(shown.showOpenDialog).toHaveBeenCalledWith(window, {
      title: 'Acme import: Choose a parts list',
      filters: request.filters,
      properties: ['openFile'],
    });
    expect(shown.showSaveDialog).not.toHaveBeenCalled();
  });

  it('asks where to save in the save dialog, with a title of its own when the package gives none', async () => {
    const shown = dialog({ canceled: false, filePaths: [] }, { canceled: false, filePath: '/parts/copy.csv' });
    expect(await pickInDialog(shown as unknown as Dialog, () => window)({ ...request, save: true })).toBe('/parts/copy.csv');
    expect(shown.showSaveDialog).toHaveBeenCalledWith(window, { title: 'Acme import: Save a file', filters: request.filters });
    expect(await pickInDialog(shown as unknown as Dialog, () => window)(request)).toBeNull();
    expect(shown.showOpenDialog).toHaveBeenLastCalledWith(window, expect.objectContaining({ title: 'Acme import: Open a file' }));
  });

  it('answers null when the person closes the dialog', async () => {
    const shown = dialog({ canceled: true, filePaths: ['/parts/parts.csv'] }, { canceled: true, filePath: '/parts/copy.csv' });
    expect(await pickInDialog(shown as unknown as Dialog, () => window)(request)).toBeNull();
    expect(await pickInDialog(shown as unknown as Dialog, () => window)({ ...request, save: true })).toBeNull();
  });
});
