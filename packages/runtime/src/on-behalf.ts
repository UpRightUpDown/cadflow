import { AsyncLocalStorage } from 'node:async_hooks';

// The paired programs whose call is running, followed through the main process's own asynchronous
// code, so the work it reaches in a tab says whom it is for and what it changes waits for the person.
const programs = new AsyncLocalStorage<readonly string[]>();

/** Runs work for these programs: what it reaches in a tab is theirs. */
export const onBehalfOf = <T>(ids: readonly string[], work: () => T): T => programs.run(ids, work);

/** The programs the running work is for, or none when it is the person's own. */
export const programsNow = (): readonly string[] => programs.getStore() ?? [];

/** A function that, called later from anywhere, runs for the programs the work that made it was for. */
export const forTheSameCaller = <A extends unknown[], R>(fn: (...args: A) => R): ((...args: A) => R) => AsyncLocalStorage.bind(fn);
