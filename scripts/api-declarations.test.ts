import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Cadflow, FunctionMap } from '@cadflow/api/cadflow.d.ts';
import { apiFunctions, apiProblems, readDeclarations } from './api-declarations.ts';
import { root } from './run.ts';

const sample = `// A header comment, skipped.

/** Where it works. */
export type Place = 'onshape' | 'partStudio';

/** The tools. */
export interface Tools {
  /**
   * Answers the info.
   * @places onshape, partStudio
   * @throws off The package is off,
   * and stays off.
   * @example
   * const info = await cadflow.tools.info();
   * cadflow.log(info);
   */
  info(): Promise<string>;
}

/** The api. */
export interface Cadflow {
  /** The tools. */
  readonly tools: Tools;
  /**
   * Logs.
   * @places onshape
   * @example
   * cadflow.log('hi');
   */
  log(...parts: unknown[]): void;
}

declare global {
  /** The api. */
  const cadflow: Cadflow;
}
`;

describe('readDeclarations', () => {
  it('reads each item with its doc comment, tags and members', () => {
    const items = readDeclarations(sample);
    expect(items.map((item) => [item.kind, item.name])).toEqual([
      ['type', 'Place'],
      ['interface', 'Tools'],
      ['interface', 'Cadflow'],
    ]);
    expect(items[0]?.signature).toBe("export type Place = 'onshape' | 'partStudio';");
    const info = items[1]?.members[0];
    expect(info?.name).toBe('info');
    expect(info?.method).toBe(true);
    expect(info?.signature).toBe('info(): Promise<string>;');
    expect(info?.doc?.text).toBe('Answers the info.');
    expect(info?.doc?.tags).toEqual([
      { name: 'places', text: 'onshape, partStudio' },
      { name: 'throws', text: 'off The package is off, and stays off.' },
      { name: 'example', text: 'const info = await cadflow.tools.info();\ncadflow.log(info);' },
    ]);
    expect(items[2]?.members[0]).toMatchObject({ name: 'tools', method: false, type: 'Tools' });
  });

  it('reads a quoted member, such as an event name, and a generic method', () => {
    const items = readDeclarations(`/** Events. */
export interface EventMap {
  /** After: the place changed. */
  'place.changed': { place: string };
  /**
   * Listens.
   * @places onshape
   * @example
   * cadflow.events.on('place.changed', () => {});
   */
  on<N extends keyof EventMap>(name: N, handler: (event: EventMap[N]) => unknown): () => void;
}
`);
    expect(items[0]?.members.map((m) => [m.name, m.method, m.type])).toEqual([
      ['place.changed', false, '{ place: string }'],
      ['on', true, undefined],
    ]);
  });

  it('names the line of anything it does not understand', () => {
    expect(() => readDeclarations('/** Doc. */\nexport class Nope {}\n')).toThrow(/line 2/);
    expect(() => readDeclarations('export interface A {\n  /** Doc. */\n  x: string\n}\n')).toThrow(/line 3: .*;/);
  });
});

describe('apiFunctions', () => {
  it('walks from Cadflow to every function, by the path a package calls it by', () => {
    expect(apiFunctions(readDeclarations(sample)).map((f) => f.path)).toEqual(['cadflow.tools.info', 'cadflow.log']);
  });
});

describe('apiProblems', () => {
  it('finds nothing missing in a complete file', () => {
    expect(apiProblems(readDeclarations(sample))).toEqual([]);
  });

  it('names an item with no doc comment, and a function with no places or example', () => {
    const broken = sample.replace('  /** The tools. */\n  readonly tools', '  readonly tools').replace("   * @example\n   * cadflow.log('hi');\n", '');
    expect(apiProblems(readDeclarations(broken))).toEqual(['line 22: Cadflow.tools has no doc comment.', 'line 27: cadflow.log has no @example.']);
    const noPlaces = sample.replace('   * @places onshape, partStudio\n', '');
    expect(apiProblems(readDeclarations(noPlaces))).toEqual(['line 16: cadflow.tools.info has no @places.']);
  });

  it('names a place that is not a Place', () => {
    const wrong = sample.replace('@places onshape, partStudio', '@places onshape, drawing');
    expect(apiProblems(readDeclarations(wrong))).toEqual(['line 17: cadflow.tools.info works in drawing, which is not a Place.']);
  });
});

describe('the api file', () => {
  it('has a doc comment on every item, and places and an example on every function', () => {
    const source = readFileSync(join(root, 'packages/api/cadflow.d.ts'), 'utf8');
    expect(apiProblems(readDeclarations(source))).toEqual([]);
  });
});

// Each test imports the runtime or the toolkit, which takes seconds on a cold or busy machine.
describe('the cadflow object a package gets', { timeout: 20_000 }, () => {
  const documented = () => apiFunctions(readDeclarations(readFileSync(join(root, 'packages/api/cadflow.d.ts'), 'utf8'))).map((f) => f.path).toSorted();
  const paths = (value: unknown, path: string): string[] =>
    typeof value === 'function' ? [path] : Object.entries(value as object).flatMap(([key, inner]) => paths(inner, `${path}.${key}`));

  it('has exactly the functions the api file documents, in page code', async () => {
    const { createContext, runInContext } = await import('node:vm');
    const { startPage } = await import('@cadflow/runtime/page-runtime');
    let listener: (message: never) => void = () => {};
    let context: Record<string, unknown> = {};
    startPage({
      send: () => {},
      onMessage: (fn) => (listener = fn as never),
      toolkit: (() => ({ ready: () => false, selfTest: () => [], place: () => 'none', call: () => ({ value: null }), element: () => null, watch: () => null })) as never,
      world: async (_id, _name, api, scripts) => {
        context = createContext({ __cadflowRaw: api });
        for (const { code, url } of scripts) runInContext(code, context, { filename: url });
      },
      run: async () => {},
    });
    listener({ type: 'packages', packages: [{ id: 'acme', name: 'Acme', revision: 1, code: '', file: 'packages/acme/page.js', settings: {}, functions: [], events: [], needs: [] }], onshape: false, toolkit: { fail: [] } } as never);
    await new Promise((resolve) => setImmediate(resolve));
    expect(paths(context.cadflow, 'cadflow').toSorted()).toEqual(documented());
  });

  // The host stubs each page-only function by hand, so a missed one would be a TypeError, not
  // not-available. The host's code walks its own cadflow, as only code inside its context can.
  it('has exactly the functions the api file documents, in host code', async () => {
    const { startHost } = await import('@cadflow/runtime/host-runtime');
    const logged = new Promise<string>((resolve) => {
      let listener: (message: never) => void = () => {};
      startHost({ post: (message) => message.type === 'log' && resolve(message.message), onMessage: (fn) => (listener = fn as never) });
      const code = `const paths = (value, path) => typeof value === 'function' ? [path] : Object.entries(value).flatMap(([key, inner]) => paths(inner, path + '.' + key));
cadflow.log(JSON.stringify(paths(cadflow, 'cadflow')));`;
      const grants = { data: null, folders: [], network: [], programs: [] };
      listener({ type: 'start', package: { id: 'acme', name: 'Acme', code, file: 'packages/acme/host.js', settings: {}, functions: [], commands: [], programPaths: {}, grants } } as never);
    });
    expect((JSON.parse(await logged) as string[]).toSorted()).toEqual(documented());
  });
});

describe('FunctionMap', { timeout: 20_000 }, () => {
  // functions.call types a toolkit function by its entry here; one left out answers Json unseen.
  it('has an entry for each toolkit function the api documents', async () => {
    // Each part of the toolkit, such as onshapeView, answers unknown-function for a name not its own.
    type Part = (options: { fail: string[] }, root: unknown) => { call(name: string, args: unknown): unknown };
    const folder = join(root, 'packages/toolkit/src');
    const modules = await Promise.all(
      readdirSync(folder)
        .filter((file) => /^onshape-[\w-]+(?<!\.test)\.ts$/.test(file))
        .map((file) => import(`@cadflow/toolkit/${file.slice(0, -'.ts'.length)}`) as Promise<Record<string, unknown>>),
    );
    const toolkits = modules
      .flatMap((module) => Object.entries(module))
      .filter(([name, make]) => /^onshape[A-Z]/.test(name) && typeof make === 'function')
      .map(([, make]) => (make as Part)({ fail: [] }, {}));
    const source = readFileSync(join(root, 'packages/api/cadflow.d.ts'), 'utf8');
    // The page runtime makes onshape.commit itself, from the toolkit's onshape.pin.
    const served = ['cadflow.onshape.commit'];
    for (const { path } of apiFunctions(readDeclarations(source))) {
      const name = path.slice('cadflow.'.length);
      const answers = (await Promise.all(toolkits.map((toolkit) => toolkit.call(name, {})))) as { error?: { code: string } }[];
      if (answers.some((answer) => answer.error?.code !== 'unknown-function') && !served.includes(path)) served.push(path);
    }
    const map = /^export interface FunctionMap\b[^]*?^\}/m.exec(source)?.[0] ?? '';
    const entries = [...map.matchAll(/^ {2}'(cadflow\.[\w.]+)':/gm)].map((match) => match[1]);
    expect(served.length).toBeGreaterThan(0);
    expect(entries.toSorted()).toEqual(served.toSorted());
  });

  it('answers what each toolkit function answers', () => {
    type At<T, P extends string> = P extends `${infer Head}.${infer Rest}` ? (Head extends keyof T ? At<T[Head], Rest> : never) : P extends keyof T ? T[P] : never;
    type Answer<F> = F extends (...args: never[]) => infer R ? Awaited<R> : never;
    type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
    type Toolkit = keyof FunctionMap & `cadflow.${string}`;
    // The ids whose entry answers something else than the function itself.
    type Differs = { [K in Toolkit]: K extends `cadflow.${infer P}` ? (Same<Answer<At<Cadflow, P>>, FunctionMap[K]['result']> extends true ? never : K) : K }[Toolkit];
    expectTypeOf<Differs>().toEqualTypeOf<never>();
  });
});
