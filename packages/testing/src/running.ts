/**
 * Waits for what a running command shows, and fails as soon as the command ends first, so a run
 * whose command failed still reaches its cleanup.
 */
export function whileRunning<T>(waiting: Promise<T>, running: Promise<unknown>, what: string): Promise<T> {
  waiting.catch(() => {});
  const ended = running.then(() => {
    throw new Error(`The command ended before ${what}.`);
  });
  ended.catch(() => {});
  return Promise.race([waiting, ended]);
}
