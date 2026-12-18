import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { manifest } from '@cadflow/contracts/package';
import { packageReference, packageTypes } from './package-docs.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));

const views = manifest.parse({
  id: 'acme.views',
  name: 'Acme views',
  version: '1.0.0',
  developer: 'Acme',
  page: 'page.js',
  functions: [
    {
      id: 'acme.views.count',
      description: 'Counts the features.',
      args: { type: 'object', properties: { failing: { type: 'boolean', description: 'Only the failing ones' } } },
      result: { type: 'object', properties: { features: { type: 'integer' } }, required: ['features'] },
      errors: { 'no-part-studio': 'The tab on screen is not a Part Studio.' },
    },
    { id: 'acme.views.anything', description: 'Answers anything.' },
    { id: 'acme.views.read', description: 'Reads some.', args: { type: 'object', properties: { limit: { type: 'integer' } }, required: ['limit'] } },
  ],
  events: [
    {
      id: 'acme.views.turned',
      kind: 'after',
      description: 'Acme turned the view.',
      data: { type: 'object', properties: { view: { type: 'string', enum: ['top', 'front'] } }, required: ['view'] },
    },
    {
      id: 'acme.views.turning',
      kind: 'before',
      description: 'Acme is about to turn the view.',
      data: { type: 'object', properties: { view: { type: 'string' } }, required: ['view'] },
    },
  ],
  needs: [{ id: 'globex.parts', optional: true }],
});

// Type-checks each piece of page code, with cadflow.d.ts and the package's types beside it. All
// pieces go through one run of tsc, because each start of tsc costs a few hundred milliseconds,
// and more on a busy machine.
function typeCheck(codes: string[]): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'cadflow-package-types-'));
  try {
    copyFileSync(join(root, 'packages/api/cadflow.d.ts'), join(dir, 'cadflow.d.ts'));
    writeFileSync(join(dir, 'acme.views.d.ts'), packageTypes(views));
    const pages = codes.map((code, i) => {
      writeFileSync(join(dir, `page-${i}.ts`), `export {};\nasync function run() {\n${code}\n}\nvoid run;\n`);
      return `page-${i}.ts`;
    });
    const config = {
      compilerOptions: { target: 'es2024', lib: ['es2024'], module: 'esnext', strict: true, noEmit: true, types: [] },
      files: ['cadflow.d.ts', 'acme.views.d.ts', ...pages],
    };
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify(config));
    const result = spawnSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.json', '--pretty', 'false'], {
      cwd: dir,
      encoding: 'utf8',
    });
    // A diagnostic starts at the line's start with its file; the lines under it are indented.
    const diagnostics = `${result.stdout}${result.stderr}`
      .trim()
      .split(/\r?\n(?=\S)/)
      .filter(Boolean);
    const elsewhere = diagnostics.filter((d) => !pages.some((page) => d.startsWith(`${page}(`)));
    if (elsewhere.length > 0) throw new Error(`tsc failed outside the page code:\n${elsewhere.join('\n')}`);
    return pages.map((page) => diagnostics.filter((d) => d.startsWith(`${page}(`)).join('\n'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('package docs', () => {
  it("refuses a function error that reuses one of cadflow's codes, and the id outside", () => {
    const base = { id: 'acme.views', name: 'Acme views', version: '1.0.0', developer: 'Acme' };
    expect(manifest.safeParse({ ...base, functions: [{ id: 'acme.views.x', description: 'x', errors: { failed: 'x' } }] }).success).toBe(false);
    expect(manifest.safeParse({ ...base, id: 'outside' }).success).toBe(false);
  });

  it("makes types that check a call to the package's functions and a handler of its events", () => {
    const good = `
      const { features } = await cadflow.functions.call('acme.views.count', { failing: true });
      const n: number = features;
      const anything: unknown = await cadflow.functions.call('acme.views.anything');
      cadflow.events.on('acme.views.turned', { view: 'top' }, (event) => { const view: 'top' | 'front' = event.view; void view; });
      cadflow.events.on('acme.views.turning', async (event, next) => next({ view: event.view.toUpperCase() }));
      await cadflow.events.emit('acme.views.turning', { view: 'top' }, (event) => event.view);
      void n; void anything;`;
    const either = (other: string, args: string) =>
      `const id = Math.random() > 0.5 ? 'acme.views.read' : '${other}';\nawait cadflow.functions.call(id${args});`;
    const [goodErrors, wrongArg, wrongField, wrongEvent, noArgs, eitherBare, eitherArgs, untypedBare, untypedArgs, anyId] = typeCheck([
      good,
      "await cadflow.functions.call('acme.views.count', { failing: 'yes' });",
      "const { parts } = await cadflow.functions.call('acme.views.count');",
      "cadflow.events.on('acme.views.turned', { view: 'side' }, () => {});",
      "await cadflow.functions.call('acme.views.read');",
      either('acme.views.anything', ''),
      either('acme.views.anything', ', { limit: 1 }'),
      either('globex.untyped', ''),
      either('globex.untyped', ', { limit: 1 }'),
      "const id: string = 'globex.any';\nawait cadflow.functions.call(id, { any: 1 });",
    ]);
    expect(goodErrors).toBe('');
    expect(wrongArg).toContain("Type 'string' is not assignable to type 'boolean");
    expect(wrongField).toContain("Property 'parts' does not exist");
    expect(wrongEvent).toContain('"side"');
    // A function whose arguments have a required field cannot be called without them.
    expect(noArgs).toContain('Expected 2 arguments');
    // Nor through an id that may be one of several: the code narrows it first. A plain string is any function.
    expect(eitherBare).not.toBe('');
    expect(eitherArgs).not.toBe('');
    expect(untypedBare).not.toBe('');
    expect(untypedArgs).not.toBe('');
    expect(anyId).toBe('');
  });

  it('writes the reference: needs, functions with their arguments, answer and errors, and events', () => {
    const text = packageReference(views);
    expect(text).toContain('# Acme views');
    expect(text).toContain('- `globex.parts`, optional: it works without it');
    expect(text).toContain('### acme.views.count\n\nCounts the features.');
    expect(text).toContain('  /** Only the failing ones */\n  failing?: boolean;');
    expect(text).toContain('- `no-part-studio`: The tab on screen is not a Part Studio.');
    // Every error cadflow gives a call, the ones only a page or host gives too.
    for (const code of ['package-off', 'not-needed', 'function-not-found', 'invalid-args', 'no-handler', 'not-available', 'off', 'failed'])
      expect(text).toContain(`- \`${code}\`:`);
    expect(text).toContain('### acme.views.turning\n\nBefore: Acme is about to turn the view. Its handlers run as a chain');
  });

  it("lists a host function's own failures, and only its", () => {
    const text = packageReference(
      manifest.parse({
        id: 'acme.parts',
        name: 'Acme parts',
        version: '1.0.0',
        developer: 'Acme',
        page: 'page.js',
        host: 'host.js',
        functions: [
          { id: 'acme.parts.count', description: 'Counts in the host.', host: true },
          { id: 'acme.parts.show', description: 'Shows in the tab.' },
        ],
      }),
    );
    const [host, page] = text.split('### acme.parts.show');
    expect(host).toContain('- `host-stopped`:');
    expect(host).toContain('- `host-off`:');
    expect(page).not.toContain('host-');
  });
});

describe("a package's reference", () => {
  it("writes each typed command's arguments, defaults and answer, and leaves an untyped one in the table alone", () => {
    const shop = manifest.parse({
      id: 'shop',
      name: 'Shop',
      version: '1.0.0',
      developer: 'Shop',
      page: 'page.js',
      commands: [
        {
          id: 'shop.short',
          title: 'Find short edges',
          places: ['partStudio'],
          args: { type: 'object', properties: { under: { type: 'number' } }, required: ['under'] },
          defaults: { under: 2 },
          result: { type: 'array', items: { type: 'number' } },
        },
        { id: 'shop.plain', title: 'Plain' },
      ],
    });
    const text = packageReference(shop);
    expect(text).toContain('| `shop.short` | Find short edges | partStudio |  |');
    expect(text).toContain('### shop.short');
    expect(text).toContain('```ts\n{\n  under: number;\n}\n```');
    expect(text).toContain('- `under`: `2`');
    expect(text).toContain('```ts\nnumber[]\n```');
    expect(text).not.toContain('### shop.plain');
  });
});
