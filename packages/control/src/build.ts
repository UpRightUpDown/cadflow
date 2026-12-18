import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks, SourceMap } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, Script } from 'node:vm';
import { z } from 'zod';
import { manifest, packageId, type Manifest } from '@cadflow/contracts/package';
import type { Command, Panel, ValueType } from '@cadflow/api/package.ts';

// `cadflow build`: turns a package written in TypeScript into an ordinary package folder, dist/,
// with a manifest made from its declarations. The project's own TypeScript checks and compiles it;
// cadflow links the compiled files into one script and runs it once, here, to read the declarations.
// So a build runs the developer's code: it is for their own folder, never a downloaded one.

/** Something wrong with a source project, at its place in the developer's files. */
export interface BuildProblem {
  file: string;
  line?: number;
  column?: number;
  message: string;
}

export class BuildError extends Error {
  readonly problems: BuildProblem[];

  constructor(problems: BuildProblem[]) {
    const sorted = problems.toSorted((a, b) => a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
    super(sorted.map((p) => `${p.file}${p.line ? `:${p.line}${p.column ? `:${p.column}` : ''}` : ''}: ${p.message}`).join('\n'));
    this.problems = sorted;
  }
}

const author = z.union([z.string(), z.object({ name: z.string() })]);

// package.json as a source project uses it. npm's other fields are left alone.
const sourceJson = z.object({
  name: packageId,
  displayName: z.string().optional(),
  version: z.string(),
  description: z.string().optional(),
  author: author.optional(),
  cadflow: z
    .object({
      source: z
        .string()
        .regex(/^(?!.*\.\.)(?!.*\.d\.ts$)[\w./-]+\.ts$/, 'Name a .ts file inside the project, such as src/index.ts')
        .default('src/index.ts')
        .transform((path) => posix.normalize(path)),
      asks: z.unknown().optional(),
      // Written by cadflow copy: the package this one was copied from.
      copiedFrom: z.object({ id: packageId, version: z.string(), developer: z.string(), license: z.string().optional() }).strict().optional(),
    })
    .strict(),
});

/** A source project's identity and settings, read from its package.json without running anything. */
export interface SourceProject {
  id: string;
  name: string;
  version: string;
  developer: string;
  description: string;
  source: string;
  asks?: unknown;
  copiedFrom?: { id: string; version: string; developer: string; license?: string };
}

/** Whether a folder is a source project: its package.json has a `cadflow` field. */
export function isSourceProject(folder: string): boolean {
  try {
    return 'cadflow' in (JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as object);
  } catch {
    return false;
  }
}

const titleOf = (id: string) => id.replaceAll(/[.-]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Reads a source project's package.json. Throws a BuildError naming what is wrong. */
export function readSourceProject(folder: string): SourceProject {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
  } catch (error) {
    throw new BuildError([
      { file: 'package.json', message: error instanceof SyntaxError ? error.message : 'There is no package.json. Make a project with `cadflow new`.' },
    ]);
  }
  const parsed = sourceJson.safeParse(json);
  if (!parsed.success)
    throw new BuildError(parsed.error.issues.map((issue) => ({ file: 'package.json', message: `${issue.path.join('.')}: ${issue.message}` })));
  const { name, displayName, version, description, cadflow } = parsed.data;
  const developer = typeof parsed.data.author === 'object' ? parsed.data.author.name : parsed.data.author;
  const shown = displayName ?? titleOf(name);
  return {
    id: name,
    name: shown,
    version,
    developer: developer || shown,
    description: description ?? '',
    source: cadflow.source,
    ...(cadflow.asks === undefined ? {} : { asks: cadflow.asks }),
    ...(cadflow.copiedFrom ? { copiedFrom: cadflow.copiedFrom } : {}),
  };
}

/**
 * Why a source project's dist is not ready to pack, or null when it holds what package.json names.
 * It reads files only: packing never builds.
 */
export function packProblem(folder: string): string | null {
  const project = readSourceProject(folder);
  let built: Manifest;
  try {
    built = manifest.parse(JSON.parse(readFileSync(join(folder, 'dist', 'manifest.json'), 'utf8')));
  } catch {
    return `${folder} is written in TypeScript and has not been built.`;
  }
  if (built.id !== project.id || built.version !== project.version)
    return `dist holds ${built.id} ${built.version}, but package.json says ${project.id} ${project.version}.`;
  // What the build may have read: package.json, every TypeScript file and tsconfig of the project's
  // own, as a const enum or a type shapes the code without a map naming its file, and the sources
  // the maps name, so one that is gone counts as changed.
  const dist = join(folder, 'dist');
  const read = ['package.json', ...ownFiles(folder).filter((file) => /(\.ts|(^|\/)tsconfig[^/]*\.json)$/.test(file))];
  for (const name of ['page.js.map', 'host.js.map']) {
    let json: unknown = null;
    try {
      json = JSON.parse(readFileSync(join(dist, name), 'utf8'));
    } catch {
      // A missing or broken map names nothing.
    }
    const map = builtMap.safeParse(json);
    if (map.success)
      read.push(...map.data.sections.flatMap((s) => s.map.sources.map((source) => relative(folder, resolve(dist, source)).split(sep).join('/'))));
  }
  const builtAt = statSync(join(dist, 'manifest.json')).mtimeMs;
  // A source that is gone counts as changed.
  const changed = read.find((file) => (statSync(join(folder, file), { throwIfNoEntry: false })?.mtimeMs ?? Infinity) > builtAt);
  return changed === undefined ? null : `${changed} changed after the last build.`;
}

const builtMap = z.object({ sections: z.array(z.object({ map: z.object({ sources: z.array(z.string()) }) })) });

/**
 * Every file of a source project's own, with its time and size, as text that changes whenever one
 * is saved, added or removed, but not when one is only read.
 */
export function sourceState(folder: string): string {
  return ownFiles(folder)
    .map((file) => {
      const stat = statSync(join(folder, file), { throwIfNoEntry: false });
      return `${file} ${stat?.mtimeMs} ${stat?.size}`;
    })
    .join('\n');
}

/** Paths in a source project, from its folder, that are not the project's own: what builds, npm, git, pack and `cadflow copy` write. */
export const notSource = /^(dist|\.cadflow|\.cadflow-copy|\.git|release)([\\/]|$)|(^|[\\/])node_modules([\\/]|$)/;

// The project's own files, by their paths from its folder.
function ownFiles(folder: string, under = ''): string[] {
  return readdirSync(join(folder, under), { withFileTypes: true }).flatMap((entry) => {
    const path = posix.join(under, entry.name);
    if (notSource.test(path)) return [];
    return entry.isDirectory() ? ownFiles(folder, path) : [path];
  });
}

// Run from source, Node has no `?raw` imports, which vitest and electron-vite give, so load them
// as text here. In the app's bundle the texts are already inlined.
registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.endsWith('?raw')) return next(specifier, context);
    const found = next(specifier.slice(0, -'?raw'.length), context);
    return { ...found, url: `${found.url}?raw` };
  },
  load(url, context, next) {
    if (!url.endsWith('?raw')) return next(url, context);
    return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(readFileSync(fileURLToPath(url), 'utf8'))};` };
  },
});

/** The files a source project's editor reads for the `cadflow` global and the "cadflow" module. */
async function typeFiles(): Promise<Record<string, string>> {
  const [{ default: api }, { default: authoring }] = await Promise.all([import('@cadflow/api/cadflow.d.ts?raw'), import('@cadflow/api/package.ts?raw')]);
  return { 'cadflow.d.ts': api, 'package.ts': authoring };
}

/** Writes .cadflow/, the types of the cadflow that builds the project, where its tsconfig looks. */
async function writeTypes(folder: string): Promise<void> {
  mkdirSync(join(folder, '.cadflow'), { recursive: true });
  for (const [name, text] of Object.entries(await typeFiles())) {
    const file = join(folder, '.cadflow', name);
    if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text);
  }
}

/** The project's own TypeScript compiler, found as Node finds the project's packages. */
export function tscOf(folder: string): string {
  let found: string;
  try {
    found = createRequire(join(folder, 'package.json')).resolve('typescript/package.json');
  } catch {
    throw new BuildError([
      { file: 'package.json', message: 'TypeScript is not installed in the project, and the build checks types with it. Run `npm install`.' },
    ]);
  }
  // The build's compiler options are TypeScript 7's.
  const { version } = JSON.parse(readFileSync(found, 'utf8')) as { version: string };
  if (Number.parseInt(version, 10) < 7)
    throw new BuildError([
      { file: 'package.json', message: `The build needs TypeScript 7 or later, and the project has ${version}. Run \`npm install --save-dev typescript@7\`.` },
    ]);
  // TypeScript's own bin/tsc starts this program without hiding its window, and the installed cadflow
  // has no console to lend it, so Windows would open one on every build. Start it directly instead,
  // from the package TypeScript installs for this computer.
  const platform = `@typescript/typescript-${process.platform}-${process.arch}`;
  let compiler: string;
  try {
    compiler = join(dirname(createRequire(found).resolve(`${platform}/package.json`)), 'lib', process.platform === 'win32' ? 'tsc.exe' : 'tsc');
  } catch {
    throw new BuildError([
      { file: 'package.json', message: `TypeScript ${version} is installed without ${platform}, its compiler for this computer. Run \`npm install\` again.` },
    ]);
  }
  // Windows starts a program by a path this long only in this form.
  return process.platform === 'win32' && compiler.length >= 248 ? `\\\\?\\${compiler}` : compiler;
}

// Checks and compiles the project to CommonJS in out, with source maps, or throws its type errors.
function compile(folder: string, out: string, tsc: string): void {
  const run = spawnSync(
    tsc,
    [
      // The project's tsconfig is for its editor. These turn it into a build of CommonJS files cadflow can link.
      '-p',
      folder,
      '--pretty',
      'false',
      '--noEmit',
      'false',
      '--outDir',
      out,
      '--rootDir',
      folder,
      '--module',
      'commonjs',
      '--sourceMap',
      '--rewriteRelativeImportExtensions',
      '--noEmitOnError',
      '--verbatimModuleSyntax',
      'false',
      '--declaration',
      'false',
      '--composite',
      'false',
      '--incremental',
      'false',
      '--inlineSourceMap',
      'false',
      '--importHelpers',
      'false',
      '--sourceRoot',
      '',
      '--mapRoot',
      '',
      // A comment that names require() or import() would look like code to the linker and to cadflow.
      '--removeComments',
    ],
    { cwd: folder, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  );
  if (run.status === 0) return;
  const problems: BuildProblem[] = [];
  for (const line of `${run.stdout ?? ''}${run.stderr ?? ''}`.split(/\r?\n/)) {
    const found = /^(.+?)\((\d+),(\d+)\): (?:error )?(.*)$/.exec(line);
    // An indented line goes on explaining the error above it.
    if (/^\s+\S/.test(line) && problems.length > 0) problems.at(-1)!.message += `\n${line}`;
    else if (found) problems.push({ file: found[1]!.replaceAll('\\', '/'), line: Number(found[2]), column: Number(found[3]), message: found[4]! });
    else if (line.trim()) problems.push({ file: 'tsconfig.json', message: line.replace(/^error /, '') });
  }
  throw new BuildError(
    problems.length > 0 ? problems : [{ file: 'tsconfig.json', message: run.error?.message ?? `TypeScript stopped with code ${run.status}.` }],
  );
}

interface Linked {
  /** Compiled file, such as src/index.js, by the require names it uses and the files they are. */
  modules: Map<string, { code: string; map: unknown; links: Record<string, string> }>;
  entry: string;
}

const library = '.cadflow/package.js';
const noCommand = 'It exports no command or panel. Export one made with command() or panel(), such as `export default command({ ... })`.';

// Follows the requires the compiled entry makes, relative ones and "cadflow". shortcut: a
// `require("...")` written in a string is read as one too; a parser would tell them apart.
function link(folder: string, out: string, source: string): Linked {
  const entry = source.replace(/\.ts$/, '.js');
  if (!existsSync(join(out, entry))) {
    const why = existsSync(join(folder, source)) ? 'the "include" in tsconfig.json leaves it out' : 'there is no such file';
    throw new BuildError([{ file: 'package.json', message: `cadflow.source: it names ${source}, but ${why}.` }]);
  }
  if (!existsSync(join(out, library))) throw new BuildError([{ file: source, message: noCommand }]);
  const modules: Linked['modules'] = new Map();
  const problems: BuildProblem[] = [];
  const pending = [entry, library];
  while (pending.length > 0) {
    const key = pending.pop()!;
    if (modules.has(key)) continue;
    const text = readFileSync(join(out, key), 'utf8');
    const links: Record<string, string> = {};
    for (const [, name] of text.matchAll(/\brequire\("([^"]+)"\)/g)) {
      const base = name === 'cadflow' ? library : name!.startsWith('.') ? posix.normalize(posix.join(posix.dirname(key), name!)) : null;
      // Only what TypeScript compiled: a folder's index, never the folder, and no JSON.
      const found =
        base === null || base.startsWith('../')
          ? undefined
          : [base, `${base}.js`, `${base}/index.js`].find((file) => file.endsWith('.js') && statSync(join(out, file), { throwIfNoEntry: false })?.isFile());
      if (found) {
        links[name!] = found;
        pending.push(found);
      } else {
        problems.push({
          file: key.replace(/\.js$/, '.ts'),
          message: `Cannot bundle "${name}": a package's code imports only "cadflow" and its own TypeScript files, inside the project.`,
        });
      }
    }
    const map = JSON.parse(readFileSync(join(out, `${key}.map`), 'utf8')) as { sources: string[] };
    // tsc names each source from where it wrote the file, or by its URL on another drive. The map
    // names it from dist/ instead.
    map.sources = map.sources.map((s) =>
      relative(join(folder, 'dist'), s.startsWith('file:') ? fileURLToPath(s) : resolve(out, dirname(key), s))
        .split(sep)
        .join('/'),
    );
    modules.set(key, { code: text.replace(/\n\/\/# sourceMappingURL=.*$/, ''), map, links });
  }
  if (problems.length > 0) throw new BuildError(problems);
  return { modules, entry };
}

// The linked files as one script, with an index source map of a section per file. `ending` runs
// last, with `load` in reach.
function bundle({ modules }: Linked, ending: string): { code: string; map: { version: 3; sections: unknown[] } } {
  const lines = ["(function () {\n'use strict';\nconst files = {"];
  let line = 3;
  const sections: unknown[] = [];
  for (const [key, { code, map, links }] of modules) {
    lines.push(`${JSON.stringify(key)}: [${JSON.stringify(links)}, function (exports, require, module) {`);
    line += 1;
    sections.push({ offset: { line, column: 0 }, map });
    lines.push(code, '}],');
    line += code.split('\n').length + 1;
  }
  lines.push(
    '};',
    'const loaded = Object.create(null);',
    'function load(key) {',
    '  if (!loaded[key]) {',
    '    const module = (loaded[key] = { exports: {} });',
    '    const [links, run] = files[key];',
    '    run(module.exports, (name) => load(links[name]), module);',
    '  }',
    '  return loaded[key].exports;',
    '}',
    ending,
    '})();',
  );
  return { code: lines.join('\n'), map: { version: 3, sections } };
}

// The code that hands cadflow each command, in page code or in host code, and in page code draws each panel.
const handing = (id: string, entry: string, host: boolean) =>
  [
    `const { Command, Panel } = load(${JSON.stringify(library)});`,
    `const exported = new Set(Object.values(load(${JSON.stringify(entry)})));`,
    `for (const value of exported) if (value instanceof Command && (value.declaration.places ?? []).includes('app') === ${host}) cadflow.commands.handle(${JSON.stringify(`${id}.`)} + value.declaration.id, (args) => value.invoke(args));`,
    // A panel that cannot show leaves the commands and the other panels working.
    ...(host
      ? []
      : [
          `for (const value of exported) if (value instanceof Panel) try { value.show(${JSON.stringify(`${id}.`)} + value.declaration.id); } catch (error) { console.warn(\`\${value.declaration.title} cannot show:\`, error); }`,
        ]),
  ].join('\n');

const bundleName = 'cadflow-build:///bundle.js';

// A place in the bundle, as a stack names it, back in the developer's source.
function placeIn(map: SourceMap, stack: string): Pick<BuildProblem, 'file' | 'line' | 'column'> | null {
  for (const [, line, column] of stack.matchAll(/cadflow-build:\/\/\/bundle\.js:(\d+):(\d+)/g)) {
    const found = map.findEntry(Number(line) - 1, Number(column) - 1);
    if ('originalSource' in found && typeof found.originalSource === 'string' && !found.originalSource.includes('.cadflow/')) {
      return { file: posix.normalize(posix.join('dist', found.originalSource)), line: found.originalLine + 1, column: found.originalColumn + 1 };
    }
  }
  return null;
}

// Runs the bundle once, in a context with JavaScript and nothing else, and answers the commands
// its entry exports, with where each was declared. Work its top level queues runs inside the same
// time limit, and a promise it leaves rejected stops the build as a throw does.
async function declarations(linked: Linked, source: string): Promise<{ declared: Command | Panel; at: Pick<BuildProblem, 'file' | 'line' | 'column'> }[]> {
  const { code, map } = bundle(
    linked,
    `const { Command, Panel } = load(${JSON.stringify(library)});\nreturn [...new Set(Object.values(load(${JSON.stringify(linked.entry)})))].filter((v) => v instanceof Command || v instanceof Panel);`,
  );
  const sourceMap = new SourceMap(map as never);
  const rejected: unknown[] = [];
  const reject = (reason: unknown) => rejected.push(reason);
  process.on('unhandledRejection', reject);
  let found: (Command | Panel)[] = [];
  try {
    const context = createContext({}, { codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate' });
    found = new Script(code, { filename: bundleName }).runInContext(context, { timeout: 10_000 }) as (Command | Panel)[];
  } catch (error) {
    rejected.unshift(error);
  } finally {
    // Node tells of an unhandled rejection after the current task.
    await new Promise((done) => setImmediate(done));
    process.off('unhandledRejection', reject);
  }
  if (rejected.length > 0) {
    // Made in the context, so not an Error of this realm.
    const { message = String(rejected[0]), stack = '' } = (rejected[0] ?? {}) as { message?: string; stack?: string };
    const at = placeIn(sourceMap, stack) ?? { file: source };
    const hint = message.endsWith(' is not defined')
      ? ". The build runs your code's top level as plain JavaScript to read its declarations, without cadflow, timers or the page: use them inside run."
      : '';
    throw new BuildError([{ ...at, message: `${message}${hint}` }]);
  }
  if (found.length === 0) throw new BuildError([{ file: source, message: noCommand }]);
  return found.map((declared) => ({ declared, at: placeIn(sourceMap, declared.at) ?? { file: source } }));
}

/** What a build wrote to dist/. */
export interface Built {
  manifest: Manifest;
  files: string[];
  /** The commands whose suggested keys were left out, because the project is a copy. */
  keysLeftOut: string[];
}

const outputs = ['page.js', 'page.js.map', 'host.js', 'host.js.map'];

/**
 * Builds a source project into dist/: checks and compiles it with its own TypeScript, reads its
 * declarations, and writes the manifest and code. On a problem it throws a BuildError and leaves
 * dist/ as the last good build left it. It runs the project's code: build only a folder you trust.
 */
export async function buildPackage(folder: string, options: { tsc?: string } = {}): Promise<Built> {
  const project = readSourceProject(folder);
  await writeTypes(folder);
  const out = mkdtempSync(join(tmpdir(), 'cadflow-build-'));
  try {
    compile(folder, out, options.tsc ?? tscOf(folder));
    const linked = link(folder, out, project.source);
    const declared = await declarations(linked, project.source);
    // Made in the bundle's context, so told apart by shape rather than by class.
    const found = declared.flatMap(({ declared: d, at }) => ('invoke' in d ? [{ command: d, at }] : []));
    const panelled = declared.flatMap(({ declared: d, at }) => ('show' in d ? [{ panel: d, at }] : []));
    const commands = found.map(({ command }) => {
      const picking = Object.keys(command.picks).length > 0;
      // The selection is in a Part Studio or an Assembly, so a command that picks works there unless it says.
      // A fillet is proposed in a Part Studio, so a command that proposes one picks only there.
      const places =
        command.declaration.places ??
        (picking ? ((command.declaration.proposes ?? []).includes('fillet') ? (['partStudio'] as const) : (['partStudio', 'assembly'] as const)) : undefined);
      return {
        id: `${project.id}.${command.declaration.id}`,
        title: command.declaration.title,
        ...(places ? { places } : {}),
        // A copy suggests no keys: a later suggestion of the same keys wins, so it would take its original's.
        ...(command.declaration.keys && !project.copiedFrom ? { keys: command.declaration.keys } : {}),
        args: command.args satisfies ValueType,
        ...(command.result ? { result: command.result } : {}),
        ...(Object.keys(command.defaults).length > 0 ? { defaults: command.defaults } : {}),
        ...(picking ? { picks: command.picks } : {}),
      };
    });
    const panels = panelled.map(({ panel: { declaration: p } }) => ({
      id: `${project.id}.${p.id}`,
      title: p.title,
      place: p.place,
      ...(p.keys && !project.copiedFrom ? { keys: p.keys } : {}),
    }));
    const proposes = [...new Set(found.flatMap(({ command }) => command.declaration.proposes ?? []))];
    const keysLeftOut = project.copiedFrom
      ? [
          ...found.filter(({ command }) => command.declaration.keys?.length).map(({ command }) => `${project.id}.${command.declaration.id}`),
          ...panelled.filter(({ panel }) => panel.declaration.keys?.length).map(({ panel }) => `${project.id}.${panel.declaration.id}`),
        ]
      : [];
    const inHost = commands.some((c) => c.places?.[0] === 'app');
    const inPage = panels.length > 0 || commands.some((c) => c.places?.[0] !== 'app');
    const written = {
      id: project.id,
      name: project.name,
      version: project.version,
      developer: project.developer,
      description: project.description,
      ...(inPage ? { page: 'page.js' } : {}),
      ...(inHost ? { host: 'host.js' } : {}),
      ...(project.asks === undefined ? {} : { asks: project.asks }),
      commands,
      ...(panels.length > 0 ? { panels } : {}),
      ...(proposes.length > 0 ? { proposes } : {}),
    };
    const checked = manifest.safeParse(written);
    if (!checked.success) {
      throw new BuildError(
        checked.error.issues.map((issue) => {
          const [field, index] = issue.path;
          const at =
            typeof index === 'number' && field === 'commands'
              ? found[index]!.at
              : typeof index === 'number' && field === 'panels'
                ? panelled[index]!.at
                : { file: 'package.json' };
          return { ...at, message: `${issue.path.join('.')}: ${issue.message}` };
        }),
      );
    }
    const files: Record<string, string> = { 'manifest.json': `${JSON.stringify(written, null, 2)}\n` };
    for (const [name, host, wanted] of [
      ['page', false, inPage],
      ['host', true, inHost],
    ] as const) {
      if (!wanted) continue;
      const { code, map } = bundle(linked, handing(project.id, linked.entry, host));
      files[`${name}.js`] =
        `// Built by cadflow build from ${project.source}. Change the source, not this file.\n${code}\n//# sourceMappingURL=${name}.js.map\n`;
      // The comment line above moves every line down one.
      files[`${name}.js.map`] = JSON.stringify({
        ...map,
        sections: map.sections.map((s) => ({ ...(s as object), offset: { line: (s as { offset: { line: number } }).offset.line + 1, column: 0 } })),
      });
    }
    const dist = join(folder, 'dist');
    mkdirSync(dist, { recursive: true });
    for (const name of outputs) if (!(name in files)) rmSync(join(dist, name), { force: true });
    // The manifest last, so cadflow, which watches it, reads it with its code in place.
    for (const name of [...Object.keys(files).filter((n) => n !== 'manifest.json'), 'manifest.json']) writeFileSync(join(dist, name), files[name]!);
    return { manifest: checked.data, files: Object.keys(files).toSorted(), keysLeftOut };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

// The starter: a command that runs in the package's host, so it works with no document open.
const starterSource = `import { command, integer, list, number, object } from 'cadflow';

// Runs in your package's host, with or without a document open. Its id is your package's id and
// this one's, such as shop.under.
export default command({
  id: 'under',
  title: 'Find numbers under a limit',
  places: ['app'],
  input: {
    values: list(number(), { description: 'The numbers to look through' }),
    under: number({ default: 2, min: 0, description: 'Keep the numbers below this' }),
  },
  output: object({ matches: list(number()), count: integer() }),
  run({ values, under }) {
    const matches = values.filter((value) => value < under);
    return { matches, count: matches.length };
  },
});
`;

const starterConfig = {
  compilerOptions: {
    target: 'es2024',
    lib: ['es2024', 'dom'],
    module: 'esnext',
    moduleResolution: 'bundler',
    strict: true,
    noEmit: true,
    types: [],
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    paths: { cadflow: ['./.cadflow/package.ts'] },
  },
  include: ['src'],
  files: ['.cadflow/cadflow.d.ts'],
};

/** Makes a source project in a folder that is missing or empty, with a command that needs no document. */
export async function createProject(folder: string, id: string): Promise<void> {
  const checked = packageId.safeParse(id);
  if (!checked.success)
    throw new BuildError([{ file: 'package.json', message: `"${id}" cannot be a package's id: ${checked.error.issues[0]!.message}. Pass another with --id.` }]);
  if (existsSync(folder) && readdirSync(folder).length > 0)
    throw new BuildError([{ file: folder, message: 'The folder is not empty. Make the project in a new folder.' }]);
  mkdirSync(join(folder, 'src'), { recursive: true });
  const json = {
    name: id,
    version: '0.1.0',
    description: '',
    private: true,
    type: 'module',
    cadflow: { source: 'src/index.ts' },
    scripts: { build: 'cadflow build .', check: 'tsc' },
    devDependencies: { typescript: '^7' },
  };
  writeFileSync(join(folder, 'package.json'), `${JSON.stringify(json, null, 2)}\n`);
  writeFileSync(join(folder, 'tsconfig.json'), `${JSON.stringify(starterConfig, null, 2)}\n`);
  writeFileSync(join(folder, '.gitignore'), 'node_modules/\ndist/\n.cadflow/\n');
  writeFileSync(join(folder, 'src', 'index.ts'), starterSource);
  await writeTypes(folder);
}
