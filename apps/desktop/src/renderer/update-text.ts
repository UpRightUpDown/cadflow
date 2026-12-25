import type { UpdateState } from '@cadflow/contracts/shell';

/** Where a cadflow update stands, in words, and what someone can do about it: the action's name and its command. */
export interface UpdateText {
  says: string;
  action?: { label: string; command: string };
}

/** The same words for the toolbar's button and the Settings screen. Null when there is nothing to say. */
export function updateText(update: UpdateState): UpdateText | null {
  const version = update.version ? `cadflow ${update.version}` : 'The update';
  switch (update.state) {
    case 'available':
      return {
        says: `${version} is out.`,
        action: { label: update.install === 'download' ? 'Get it from GitHub' : 'Download it', command: 'updates.download' },
      };
    case 'downloading':
      return { says: `Downloading ${version}: ${update.percent ?? 0}%` };
    case 'ready':
      return { says: `${version} is ready.`, action: { label: 'Restart to update', command: 'updates.restart' } };
    case 'failed':
      return {
        says:
          update.failed === 'check'
            ? 'The update check failed.'
            : update.failed === 'install'
              ? `${version} did not install.`
              : `The download of ${version} failed.`,
        action: { label: 'Try again', command: update.failed === 'check' ? 'updates.check' : 'updates.download' },
      };
    case 'checking':
      return { says: 'Looking for a new version.' };
    case 'idle':
      if (update.checked === 'unavailable') return { says: 'This copy of cadflow does not update itself.' };
      return update.checked === 'current' ? { says: 'cadflow is up to date.' } : null;
  }
}
