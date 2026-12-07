import type { PagePackage } from '@cadflow/contracts/page';
import { problemWith, type ValueType } from '@cadflow/contracts/value-type';
import type { ToolkitAnswer } from '@cadflow/toolkit/onshape-page';
import { jsonCopy } from './chain.ts';

// Calls between packages in one tab (PRD P14, P15, P19). Every call goes through here, which knows
// who is calling, so a package reaches only the packages its manifest says it needs, gets only
// arguments and answers that fit the manifest of the package it calls, and gets a typed error.

/** What a package's wrapped function answers: it never throws, as an error between worlds keeps only its message. */
export type FunctionAnswer = { value: unknown } | { error: { code: string; message: string } };

/** A package running in this tab, as calls reach it. */
export interface Offering {
  pkg: PagePackage;
  /** The code each of its functions runs, as `cadflow.functions.handle` handed it over. */
  functions: Map<string, (args: unknown, info: { caller: string }) => Promise<FunctionAnswer>>;
}

/** Who is calling: a package running in this tab, or an outside program the person allowed. */
export type Caller = { pkg: PagePackage } | 'outside';

const failure = (code: string, message: string) => ({ error: { code, message } });
const noArgs: ValueType = { type: 'object' };

/** The package a dotted id belongs to: the one whose id, then a dot, starts it. */
export const ownerOf = <T extends { id: string }>(id: string, packages: Iterable<T>): T | undefined => [...packages].find((p) => id.startsWith(`${p.id}.`));

/**
 * Whether `caller` may reach what belongs to `owner`: its own, or a package its manifest needs.
 * Outside programs are checked by the main process, against the person's choice.
 */
export const mayReach = (caller: Caller, owner: string) => caller === 'outside' || owner === caller.pkg.id || caller.pkg.needs.some((need) => need.id === owner);

/**
 * Calls a function by id and answers its value or a typed error. `cadflow.` functions are the
 * toolkit's, offered the same way as a package's (P15).
 */
export async function callFunction(options: {
  id: string;
  args: unknown;
  caller: Caller;
  running: () => Iterable<Offering>;
  toolkit: (name: string, args: unknown) => ToolkitAnswer | Promise<ToolkitAnswer>;
}): Promise<FunctionAnswer> {
  const { id, caller } = options;
  const args = options.args === undefined ? {} : jsonCopy(options.args);
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return failure('invalid-args', 'Give a function its arguments as an object, such as { view: "top" }.');
  if (id.startsWith('cadflow.') && caller !== 'outside') {
    const answer = await options.toolkit(id.slice('cadflow.'.length), args);
    if ('error' in answer && answer.error.code === 'unknown-function') return failure('function-not-found', `cadflow has no function named ${id}.`);
    return answer;
  }
  const running = [...options.running()];
  const owner = ownerOf(id, running.map((r) => r.pkg));
  if (!owner) {
    const need = caller === 'outside' ? undefined : ownerOf(id, caller.pkg.needs);
    if (need) return failure('package-off', `${need.id} is not on, so ${id} cannot be called. It may be turned off, missing or broken.`);
    if (caller === 'outside') return failure('package-off', `No package that offers ${id} runs in the tab on screen.`);
    return failure('not-needed', `${id} belongs to no package that ${caller.pkg.id} lists in its manifest's needs.`);
  }
  if (!mayReach(caller, owner.id)) return failure('not-needed', `${caller === 'outside' ? 'outside' : caller.pkg.id} does not list ${owner.id} in its manifest's needs, so it cannot call ${id}.`);
  const declared = owner.functions.find((f) => f.id === id);
  if (!declared) return failure('function-not-found', `${owner.name} offers no function named ${id}.`);
  const wrong = problemWith(declared.args ?? noArgs, args);
  if (wrong) return failure('invalid-args', `${id} cannot take these arguments: ${wrong}.`);
  const run = running.find((r) => r.pkg.id === owner.id)?.functions.get(id);
  if (!run) return failure('no-handler', `${owner.name} runs, but its code did not hand cadflow ${id} with cadflow.functions.handle.`);
  const answer = await run(args, { caller: caller === 'outside' ? 'outside' : caller.pkg.id });
  if ('error' in answer) {
    // Only the errors the manifest lists keep their code, so a caller can rely on each.
    const code = Object.hasOwn(declared.errors, answer.error.code) ? answer.error.code : 'failed';
    return failure(code, answer.error.message);
  }
  const value = jsonCopy(answer.value);
  if (!declared.result) return { value };
  // An answer of nothing travels as null, so the caller gets the value that was checked.
  const checked = value === undefined ? null : value;
  const bad = problemWith(declared.result, checked);
  if (bad) return failure('failed', `${owner.name} answered ${id} with something its manifest does not allow: ${bad}.`);
  return { value: checked };
}

/**
 * The order packages start in a tab: each after the packages it needs, otherwise in the person's
 * order. A package always starts after the packages it requires, which never loop (the main
 * process refuses a loop). Where optional needs loop, the person's order breaks the loop.
 */
export function startOrder<T extends { id: string; needs: readonly { id: string; optional?: boolean }[] }>(packages: readonly T[]): T[] {
  const ids = new Set(packages.map((p) => p.id));
  const placed = new Set<string>();
  const ordered: T[] = [];
  const byId = new Map(packages.map((p) => [p.id, p]));
  const ready = (pkg: T, withOptional: boolean) => pkg.needs.every((need) => placed.has(need.id) || !ids.has(need.id) || (need.optional && !withOptional));
  // Whether a package leads back to itself through needs not yet placed: it is in a loop.
  const looped = (pkg: T) => {
    const seen = new Set<string>();
    const reaches = (at: T): boolean =>
      at.needs.some((need) => {
        if (need.id === pkg.id) return true;
        const next = byId.get(need.id);
        if (!next || placed.has(next.id) || seen.has(next.id)) return false;
        seen.add(next.id);
        return reaches(next);
      });
    return reaches(pkg);
  };
  while (ordered.length < packages.length) {
    const left = packages.filter((p) => !placed.has(p.id));
    // Only a package in a loop starts before an optional package it needs.
    const next = left.find((p) => ready(p, true)) ?? left.find((p) => ready(p, false) && looped(p)) ?? left.find((p) => ready(p, false)) ?? left[0]!;
    placed.add(next.id);
    ordered.push(next);
  }
  return ordered;
}
