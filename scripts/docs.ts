// Makes the package API's docs, which no one commits. `--site` writes the pages the docs site makes
// before it builds, and `--app` prints what the app's build puts into docs.read. `--app`, and `--site`
// with `--inputs`, print the files the docs are made from, so a dev server makes them again when one
// changes. `--check` (npm run check:docs) fails when an API item has no doc comment or example, when
// an example does not type-check against packages/api/cadflow.d.ts, is not plain JavaScript or names a
// panel or setting its package does not declare, or when the docs cannot be made. The examples run against Onshape in
// the api-examples scenario.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { getNodeValue, parseTree, printParseErrorCode, type ParseError } from 'jsonc-parser';
import { acmeManifest } from '@cadflow/api/acme.ts';
import { manifest, type Manifest } from '@cadflow/contracts/package';
import { packageTypes } from '@cadflow/runtime/package-docs';
import { appFiles, docsProblems, examplesOf, inputs, manifestSchema, packagesDocs, readSources, siteFiles, type Example } from './api-docs.ts';
import { root } from './run.ts';

// Making a function from the code parses it without running it.
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as (code: string) => unknown;

/**
 * Type-checks every ts example as the body of an async function, with only the API's types in
 * scope, and acme's, as packages.docs makes them, so an example that calls acme is checked too.
 */
function typeProblems(examples: Example[], acme: Manifest): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'cadflow-examples-'));
  try {
    copyFileSync(join(root, 'packages/api/cadflow.d.ts'), join(dir, 'cadflow.d.ts'));
    writeFileSync(join(dir, 'acme.d.ts'), packageTypes(acme));
    const starts: { line: number; where: string }[] = [];
    let text = 'export {};\n';
    for (const [index, example] of examples.entries()) {
      starts.push({ line: text.split('\n').length, where: example.where });
      text += `async function example${index}() {\n${example.code}\n}\nvoid example${index};\n`;
    }
    writeFileSync(join(dir, 'examples.ts'), text);
    // Page code runs in Onshape's page, so its examples may use the DOM. Both kinds of code run on
    // Electron's V8, which has Uint8Array.fromBase64 and toBase64.
    const config = {
      compilerOptions: {
        target: 'es2024',
        lib: ['es2024', 'esnext.typedarrays', 'dom'],
        module: 'esnext',
        strict: true,
        noEmit: true,
        types: [],
        skipLibCheck: false,
      },
      files: ['cadflow.d.ts', 'acme.d.ts', 'examples.ts'],
    };
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify(config));
    const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
    const result = spawnSync(process.execPath, [tsc, '-p', join(dir, 'tsconfig.json'), '--pretty', 'false'], { encoding: 'utf8' });
    if (result.status === 0) return [];
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    if (!output.trim()) return [`tsc stopped without checking the examples: ${result.error?.message ?? result.signal ?? result.status}`];
    return output
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => {
        const at = /examples\.ts\((\d+),\d+\): (.*)$/.exec(line);
        if (!at) return line;
        const start = starts.findLast((s) => s.line <= Number(at[1]));
        if (!start) return line;
        return `${start.where}, example line ${Number(at[1]) - start.line}: ${at[2]}`;
      });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Type-checks each ts example marked module as a source file of a package written in TypeScript,
 * with "cadflow" resolved to the authoring module, as a project `cadflow new` makes resolves it.
 */
function moduleProblems(examples: Example[]): string[] {
  if (examples.length === 0) return [];
  const dir = mkdtempSync(join(tmpdir(), 'cadflow-modules-'));
  try {
    copyFileSync(join(root, 'packages/api/cadflow.d.ts'), join(dir, 'cadflow.d.ts'));
    copyFileSync(join(root, 'packages/api/package.ts'), join(dir, 'package.ts'));
    for (const [index, example] of examples.entries()) writeFileSync(join(dir, `module${index}.ts`), example.code);
    const config = {
      compilerOptions: {
        target: 'es2024',
        lib: ['es2024', 'dom'],
        module: 'esnext',
        moduleResolution: 'bundler',
        strict: true,
        noEmit: true,
        types: [],
        allowImportingTsExtensions: true,
        paths: { cadflow: ['./package.ts'] },
      },
      files: ['cadflow.d.ts', ...examples.map((_, index) => `module${index}.ts`)],
    };
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify(config));
    const result = spawnSync(
      process.execPath,
      [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(dir, 'tsconfig.json'), '--pretty', 'false'],
      { encoding: 'utf8' },
    );
    if (result.status === 0) return [];
    return `${result.stdout ?? ''}${result.stderr ?? ''}`
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => {
        const at = /module(\d+)\.ts\((\d+),\d+\): (.*)$/.exec(line);
        return at ? `${examples[Number(at[1])]!.where}, example line ${at[2]}: ${at[3]}` : line;
      });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function exampleProblems(examples: Example[]): string[] {
  const problems: string[] = [];
  // A mistyped language or mark would leave its block unchecked, so only known ones pass. sh blocks
  // are shown, not run.
  const languages = ['ts', 'json', 'jsonc', 'sh'];
  const marks = ['manifest', 'command', 'setting'];
  const isJson = (example: Example) => example.lang === 'json' || example.lang === 'jsonc';
  for (const example of examples) {
    if (!languages.includes(example.lang)) {
      const named = example.lang === '' ? 'This block names no language' : `"${example.lang}" is not a language the check knows`;
      problems.push(`${example.where}: ${named}. Name the block ts, json, jsonc or sh.`);
    } else if (
      example.schema !== undefined &&
      !(isJson(example) && marks.includes(example.schema)) &&
      !(example.lang === 'ts' && (example.schema === 'host' || example.schema === 'module'))
    ) {
      problems.push(
        `${example.where}: "${example.schema}" is not a mark the check knows. Mark a json block manifest, command or setting, a ts block host or module, or leave the mark out.`,
      );
    }
  }
  const code = examples.filter((e) => e.lang === 'ts' && e.schema !== 'module');
  // The panels and settings an example may name: acme's, and those of a manifest its guide shows.
  const named = [
    { kind: 'panel', calls: /\.screen\.panel\(/g, ids: /\.screen\.panel\(\s*'([^']+)'/g },
    { kind: 'setting', calls: /\.settings\.(?:get|set)\(/g, ids: /\.settings\.(?:get|set)\(\s*'([^']+)'/g },
  ] as const;
  const fileOf = (where: string) => where.split(', line ')[0];
  const declared = (where: string, kind: 'panel' | 'setting'): Set<string> => {
    const listed = (manifest: { panels?: { id: string }[]; settings?: { id: string }[] }) => (kind === 'panel' ? manifest.panels : manifest.settings) ?? [];
    const ids = new Set(listed(acmeManifest).map((item) => item.id));
    for (const shown of examples.filter((e) => e.schema === 'manifest' && fileOf(e.where) === fileOf(where))) {
      try {
        for (const item of listed(JSON.parse(shown.code) as Parameters<typeof listed>[0])) ids.add(item.id);
      } catch {
        // A manifest that is not JSON is refused below.
      }
    }
    return ids;
  };
  for (const example of code) {
    try {
      AsyncFunction(example.code);
    } catch (error) {
      problems.push(`${example.where}: the example is not plain JavaScript, so page code cannot run it: ${(error as Error).message}`);
    }
    // cadflow refuses a panel or setting its package's manifest does not declare, so the example would
    // fail as it runs. An id the check cannot read is refused too, so none goes unchecked.
    for (const { kind, calls, ids } of named) {
      const found = [...example.code.matchAll(ids)].map((m) => m[1]!);
      if (found.length !== [...example.code.matchAll(calls)].length)
        problems.push(`${example.where}: name each ${kind} the example uses in single quotes, so the check can find it in its manifest.`);
      for (const id of found) {
        if (!declared(example.where, kind).has(id))
          problems.push(
            `${example.where}: ${id} is not one of acme's ${kind}s in packages/api/acme.ts or of a manifest its guide shows, so cadflow refuses it as the example runs.`,
          );
      }
    }
  }
  for (const example of examples.filter(isJson)) {
    let value: unknown;
    if (example.lang === 'jsonc') {
      // The same rules cadflow reads its own files and a package's manifest with.
      const errors: ParseError[] = [];
      const tree = parseTree(example.code, errors, { allowTrailingComma: true, disallowComments: false });
      value = tree ? getNodeValue(tree) : undefined;
      if (errors.length > 0) {
        problems.push(`${example.where}: not JSON with comments: ${printParseErrorCode(errors[0]!.error)} at character ${errors[0]!.offset}.`);
        continue;
      }
    } else {
      try {
        value = JSON.parse(example.code);
      } catch (error) {
        problems.push(`${example.where}: not JSON, so write it as jsonc if it has comments: ${(error as Error).message}`);
        continue;
      }
    }
    // A block marked ```json manifest must be a manifest cadflow accepts; one marked command or
    // setting is checked inside acme's manifest. A manifest, command or setting with no mark fails.
    const looksLike = typeof value === 'object' && value !== null && 'id' in value && ('version' in value || 'title' in value);
    if (looksLike && !example.schema)
      problems.push(`${example.where}: mark this block \`\`\`json manifest, command or setting, so the check knows what it must be.`);
    if (example.schema !== undefined && marks.includes(example.schema)) {
      const whole =
        example.schema === 'manifest' ? value : example.schema === 'setting' ? { ...acmeManifest, settings: [value] } : { ...acmeManifest, commands: [value] };
      const checked = manifest.safeParse(whole);
      if (!checked.success)
        problems.push(
          `${example.where}: cadflow would refuse this manifest: ${checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
        );
    }
  }
  const schema = manifestSchema();
  const settingExamples = (schema.properties?.settings?.items?.oneOf ?? []).flatMap((variant) => variant.examples ?? []);
  const acme = manifest.safeParse(acmeManifest);
  for (const example of settingExamples.map((setting) => ({ ...acmeManifest, settings: [setting] }))) {
    const checked = manifest.safeParse(example);
    if (!checked.success) problems.push(`packages/contracts/src/package.ts: an example cadflow would refuse: ${checked.error.message}`);
  }
  // A package's source file imports the "cadflow" module, not acme, so it is checked either way.
  const modules = moduleProblems(examples.filter((e) => e.lang === 'ts' && e.schema === 'module'));
  // acme's types are made from its manifest, so the examples are type-checked only once it is one.
  if (!acme.success) return [...problems, ...modules, `packages/api/acme.ts: cadflow would refuse acme's manifest: ${acme.error.message}`];
  return [...problems, ...typeProblems(code, acme.data), ...modules];
}

const sources = readSources();
const mode = process.argv[2];

if (mode === '--check') {
  const problems = [...docsProblems(sources), ...exampleProblems(examplesOf(sources))];
  try {
    siteFiles(sources);
    appFiles(sources);
  } catch (error) {
    problems.push((error as Error).message);
  }
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log(`docs: every API item has its docs, and ${examplesOf(sources).filter((e) => e.lang !== 'sh').length} examples check.`);
} else if (mode === '--site') {
  const files = siteFiles(sources);
  for (const [file, text] of Object.entries(files)) {
    const path = join(root, file);
    // Only a changed page is written, so a dev server reloads only what changed.
    if (existsSync(path) && readFileSync(path, 'utf8') === text) continue;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  // The made folders hold only made pages, so a page no longer made, such as a renamed type's, goes.
  for (const folder of ['reference', 'types']) {
    const dir = join(root, packagesDocs, folder);
    for (const file of existsSync(dir) ? readdirSync(dir) : []) if (!(`${packagesDocs}/${folder}/${file}` in files)) rmSync(join(dir, file));
  }
  if (process.argv.includes('--inputs')) console.log(JSON.stringify(inputs()));
} else if (mode === '--app') {
  console.log(JSON.stringify({ files: appFiles(sources), inputs: inputs() }));
} else {
  console.error('Run it with --check, --site or --app.');
  process.exit(1);
}
