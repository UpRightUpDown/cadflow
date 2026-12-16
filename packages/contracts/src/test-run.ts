import { z } from 'zod';

// A test run's stand-ins for GitHub and the update feed run on this computer, and only there.
const onThisComputer = z
  .url({ protocol: /^http$/, hostname: /^(127\.0\.0\.1|localhost)$/ })
  .describe('an address on this computer, such as http://127.0.0.1:4000/');

/**
 * How a run started by `cadflow launch` or a scenario differs from a person's own start, given to
 * the app as JSON in the `CADFLOW_TEST_RUN` environment variable and read once, as it starts.
 */
export const testRun = z.strictObject({
  /** The window works off screen and never takes the focus. */
  hidden: z.boolean().optional(),
  /** Shows cadflow light or dark whatever the system's theme is, so pictures of both can be taken on one computer. */
  theme: z.enum(['light', 'dark']).optional(),
  /** Answers each file dialog a host asks for with the next path, since nothing outside can click in a system dialog. */
  picks: z.array(z.string()).optional(),
  /** A server that answers like GitHub's API, for getting packages without publishing them. */
  github: onThisComputer.optional(),
  /** An update feed. An update from it downloads and is checked, but is never installed. */
  updateFeed: onThisComputer.optional(),
  /** Lets an installed cadflow open DevTools, as a run from source always may, so a test can drive its pages through them. */
  devTools: z.boolean().optional(),
});
export type TestRun = z.infer<typeof testRun>;

export const testRunVariable = 'CADFLOW_TEST_RUN';

/**
 * What `env` asks of a test run, or nothing for a person's own start. A value that does not fit
 * throws, so the run stops rather than test something it did not ask for.
 */
export function readTestRun(env: NodeJS.ProcessEnv): TestRun {
  const given = env[testRunVariable];
  if (!given) return {};
  let value: unknown;
  try {
    value = JSON.parse(given);
  } catch {
    throw new Error(`${testRunVariable} is not JSON.`);
  }
  return checkTestRun(value);
}

/** `value` as a test run, or an error that names the variable and says what does not fit. */
export function checkTestRun(value: unknown): TestRun {
  const parsed = testRun.safeParse(value);
  if (!parsed.success) throw new Error(`${testRunVariable} does not fit: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
