/**
 * Reads `check` four times a second until it answers something. Unlike `waitFor`, an error from
 * `check` ends the wait, so a scenario fails on a command that failed rather than retrying it.
 */
export async function poll<T>(what: string | (() => string), check: () => Promise<T | undefined | null | false>, within: number): Promise<T> {
  const end = Date.now() + within;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Gave up waiting for ${typeof what === 'string' ? what : what()}.`);
    await new Promise((done) => setTimeout(done, 250));
  }
}
