import type { Manifest } from '@cadflow/contracts/package';
import type { JsonObject, PagePackage, RunningHost } from '@cadflow/contracts/page';
import { problemWith, type ValueType } from '@cadflow/contracts/value-type';
import type { ToolkitAnswer } from '@cadflow/toolkit/onshape-base';
import { isJsonObject, jsonCopy } from './chain.ts';

// Calls between packages in one tab. Every call goes through here, which knows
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

/**
 * Who is calling: a package running in this tab, an outside program the person allowed, or a
 * package's host code, which the main process checked.
 */
type Caller = { pkg: PagePackage } | 'outside' | { host: string };

const failure = (code: string, message: string) => ({ error: { code, message } });
/** What a call is told when its arguments are not an object. */
export const notAnObject = 'Give a function its arguments as an object, such as { view: "top" }.';
export const commandArgsNotAnObject = 'Give a command its arguments as an object, such as { under: 2 }.';
const noArgs: ValueType = { type: 'object' };

/** The package a dotted id belongs to: the one whose id, then a dot, starts it. */
export const ownerOf = <T extends { id: string }>(id: string, packages: Iterable<T>): T | undefined => [...packages].find((p) => id.startsWith(`${p.id}.`));

/** Whether a package may reach what belongs to `owner`: its own, or a package its manifest needs. */
export const mayReach = (from: { id: string; needs: readonly { id: string }[] }, owner: string) =>
  owner === from.id || from.needs.some((need) => need.id === owner);

// Outside programs are checked by the main process, against the person's choice, and host code by the main process too.
const callerReaches = (caller: Caller, owner: string) => caller === 'outside' || 'host' in caller || mayReach(caller.pkg, owner);

const nameOf = (caller: Caller) => (caller === 'outside' ? 'outside' : 'host' in caller ? caller.host : caller.pkg.id);

/**
 * Calls a function by id and answers its value or a typed error. `cadflow.` functions are the
 * toolkit's, offered the same way as a package's.
 */
export async function callFunction(options: {
  id: string;
  args: unknown;
  caller: Caller;
  running: () => Iterable<Offering>;
  toolkit: (name: string, args: unknown) => ToolkitAnswer | Promise<ToolkitAnswer>;
  /** The packages whose hosts run, and how to call one of their host functions, which the main process checks. */
  hosts?: () => Iterable<RunningHost>;
  callHost?: (id: string, args: JsonObject) => Promise<FunctionAnswer>;
}): Promise<FunctionAnswer> {
  const { id, caller } = options;
  const args = options.args === undefined ? {} : jsonCopy(options.args);
  if (!isJsonObject(args)) return failure('invalid-args', notAnObject);
  if (id.startsWith('cadflow.') && (caller === 'outside' || 'pkg' in caller)) {
    const answer = await options.toolkit(id.slice('cadflow.'.length), args);
    if ('error' in answer && answer.error.code === 'unknown-function') return failure('function-not-found', `cadflow has no function named ${id}.`);
    return answer;
  }
  // A host function runs in its package's host, wherever its page code runs or does not.
  const host = ownerOf(id, options.hosts?.() ?? []);
  if (host && options.callHost && host.functions.some((f) => f.id === id && f.host)) {
    if (!callerReaches(caller, host.id))
      return failure('not-needed', `${nameOf(caller)} does not list ${host.id} in its manifest's needs, so it cannot call ${id}.`);
    return options.callHost(id, args as JsonObject);
  }
  const running = [...options.running()];
  const owner = ownerOf(
    id,
    running.map((r) => r.pkg),
  );
  if (!owner) {
    const need = caller === 'outside' || 'host' in caller ? undefined : ownerOf(id, caller.pkg.needs);
    if (need) return failure('package-off', `${need.id} is not on, so ${id} cannot be called. It may be turned off, missing or broken.`);
    if (caller === 'outside' || 'host' in caller) return failure('package-off', `No package that offers ${id} runs in the tab on screen.`);
    return failure('not-needed', `${id} belongs to no package that ${caller.pkg.id} lists in its manifest's needs.`);
  }
  if (!callerReaches(caller, owner.id))
    return failure('not-needed', `${nameOf(caller)} does not list ${owner.id} in its manifest's needs, so it cannot call ${id}.`);
  const declared = owner.functions.find((f) => f.id === id);
  if (!declared) return failure('function-not-found', `${owner.name} offers no function named ${id}.`);
  const wrong = problemWith(declared.args ?? noArgs, args);
  if (wrong) return failure('invalid-args', `${id} cannot take these arguments: ${wrong}.`);
  const run = running.find((r) => r.pkg.id === owner.id)?.functions.get(id);
  if (!run) return failure('no-handler', `${owner.name} runs, but its code did not hand cadflow ${id} with cadflow.functions.handle.`);
  return checkedAnswer(declared, owner.name, await run(args, { caller: nameOf(caller) }));
}

/**
 * What a caller gets from a function's own answer: an error keeps its code only when the manifest
 * lists it, or when it is one of `kept`, cadflow's own; an answer must fit the manifest.
 */
export function checkedAnswer(
  declared: Manifest['functions'][number],
  ownerName: string,
  answer: FunctionAnswer,
  kept: readonly string[] = [],
): FunctionAnswer {
  if ('error' in answer) {
    // Only the errors the manifest lists keep their code, so a caller can rely on each. A refusal
    // is the person's, which cadflow gave the package, and its caller is told so as it was.
    const code =
      Object.hasOwn(declared.errors, answer.error.code) || kept.includes(answer.error.code) || answer.error.code === 'refused' ? answer.error.code : 'failed';
    return failure(code, answer.error.message);
  }
  const value = jsonCopy(answer.value);
  if (!declared.result) return { value };
  // An answer of nothing travels as null, so the caller gets the value that was checked.
  const checked = value === undefined ? null : value;
  const bad = problemWith(declared.result, checked);
  if (bad) return failure('failed', `${ownerName} answered ${declared.id} with something its manifest does not allow: ${bad}.`);
  return { value: checked };
}

/**
 * The order packages start in a tab: each after the packages it needs, otherwise in the person's
 * order. The main process refuses packages that need each other, so needs never loop here.
 */
export function startOrder<T extends { id: string; needs: readonly { id: string }[] }>(packages: readonly T[]): T[] {
  const byId = new Map(packages.map((p) => [p.id, p]));
  const placed = new Set<string>();
  const ordered: T[] = [];
  const visit = (pkg: T) => {
    if (placed.has(pkg.id)) return;
    placed.add(pkg.id);
    for (const need of pkg.needs) {
      const needed = byId.get(need.id);
      if (needed) visit(needed);
    }
    ordered.push(pkg);
  };
  for (const pkg of packages) visit(pkg);
  return ordered;
}
