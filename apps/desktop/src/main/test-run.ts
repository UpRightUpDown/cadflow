import { z } from 'zod';
import { testRun, testRunVariable, type TestRun } from '@cadflow/contracts/test-run';

/**
 * What a test run asked for, or nothing for a person's own start. This is the only place the app
 * reads it; the code that acts on a value gets it from here. A value that does not fit throws, so
 * the run stops at start rather than test something it did not ask for.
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
  const parsed = testRun.safeParse(value);
  if (!parsed.success) throw new Error(`${testRunVariable} does not fit: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
