import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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

  it('reads an overload with no doc comment as one more line of the method above it', () => {
    const items = readDeclarations(`/** Network. */
export interface Network {
  /**
   * Fetches.
   * @places app
   * @example
   * await cadflow.net.fetch('https://example.com/');
   */
  fetch(url: string, options: { as: 'base64' }): Promise<Bytes>;
  fetch(url: string, options?: { as?: 'text' }): Promise<Text>;
}
`);
    expect(items[0]?.members).toHaveLength(1);
    expect(items[0]?.members[0]).toMatchObject({ name: 'fetch', signature: "fetch(url: string, options: { as: 'base64' }): Promise<Bytes>;\nfetch(url: string, options?: { as?: 'text' }): Promise<Text>;" });
    expect(items[0]?.members[0]?.doc?.text).toBe('Fetches.');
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

describe('the cadflow object a package gets', () => {
  it('has exactly the functions the api file documents', async () => {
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
    const paths = (value: unknown, path: string): string[] =>
      typeof value === 'function' ? [path] : Object.entries(value as object).flatMap(([key, inner]) => paths(inner, `${path}.${key}`));
    const source = readFileSync(join(root, 'packages/api/cadflow.d.ts'), 'utf8');
    expect(paths(context.cadflow, 'cadflow').toSorted()).toEqual(apiFunctions(readDeclarations(source)).map((f) => f.path).toSorted());
  });
});
