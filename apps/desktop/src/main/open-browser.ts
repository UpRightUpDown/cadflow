import type { TestRun } from '@cadflow/contracts/test-run';

/**
 * Opens an address in the person's own browser. A test run hands it to its stand-in instead, and a
 * hidden run without one opens nothing, so no test shows a page on the person's screen.
 */
export function openBrowser({ browser, hidden }: TestRun, open: (url: string) => Promise<void>): (url: string) => Promise<void> {
  if (browser !== undefined)
    return async (url) => {
      const answer = await fetch(browser, { method: 'POST', body: url });
      if (!answer.ok) throw new Error(`The stand-in for the browser answered ${answer.status}.`);
    };
  if (hidden) return () => Promise.reject(new Error("This is a hidden test run, which opens no browser. Name a stand-in in the run's `browser`."));
  return open;
}
