/** Thrown from a check, or by a page that closed, it ends a `poll` at once: trying again cannot help. */
export class Stop extends Error {}

/**
 * Tries `check` four times a second until it answers something, for up to `within` ms. A try that
 * throws counts as not yet, as a page between two addresses cannot be read for a moment, unless
 * it throws `Stop`. Giving up names the last error, so a command that kept failing still says why.
 */
export async function poll<T>(what: string | (() => string), check: () => Promise<T | undefined | null | false>, within = 60_000): Promise<T> {
  const end = Date.now() + within;
  for (;;) {
    let failure: unknown;
    const found = await check().catch((error: unknown) => {
      if (error instanceof Stop) throw error;
      failure = error;
    });
    if (found) return found;
    if (Date.now() > end) {
      const why = failure === undefined ? '' : ` The last try failed: ${failure instanceof Error ? failure.message : String(failure)}`;
      throw new Error(`Gave up waiting for ${typeof what === 'string' ? what : what()}.${why}`, { cause: failure });
    }
    await new Promise((done) => setTimeout(done, 250));
  }
}
