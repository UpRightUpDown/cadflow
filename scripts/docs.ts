// `npm run docs` writes the package api's generated docs. `npm run check:docs` (part of `npm run
// check` and CI) fails when they are stale, when an api item has no doc comment or example, or when
// an example does not type-check against packages/api/cadflow.d.ts or is not plain JavaScript. The
// examples run against Onshape in the api-examples scenario (PRD V12).
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acmeManifest, manifest } from '@cadflow/contracts/package';
import { docsProblems, examplesOf, manifestSchema, readSources, renderAll, type Example } from './api-docs.ts';
import { root } from './run.ts';

// Making a function from the code parses it without running it.
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as (code: string) => unknown;

/** Type-checks every ts example as the body of an async function, with only the api's types in scope. */
function typeProblems(examples: Example[]): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'cadflow-examples-'));
  try {
    copyFileSync(join(root, 'packages/api/cadflow.d.ts'), join(dir, 'cadflow.d.ts'));
    const starts: { line: number; where: string }[] = [];
    let text = 'export {};\n';
    for (const [index, example] of examples.entries()) {
      starts.push({ line: text.split('\n').length, where: example.where });
      text += `async function example${index}() {\n${example.code}\n}\nvoid example${index};\n`;
    }
    writeFileSync(join(dir, 'examples.ts'), text);
    const config = { compilerOptions: { target: 'es2024', lib: ['es2024'], module: 'esnext', strict: true, noEmit: true, types: [], skipLibCheck: false }, files: ['cadflow.d.ts', 'examples.ts'] };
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

function exampleProblems(examples: Example[]): string[] {
  const problems: string[] = [];
  // A mistyped mark would leave its block unchecked, so only the three known marks, on json, pass.
  const marks = ['manifest', 'command', 'setting'];
  for (const example of examples) {
    if (example.schema !== undefined && (example.lang !== 'json' || !marks.includes(example.schema))) {
      problems.push(`${example.where}: "${example.schema}" is not a mark the check knows. Mark a json block manifest, command or setting, or leave the mark out.`);
    }
  }
  const code = examples.filter((e) => e.lang === 'ts');
  for (const example of code) {
    try {
      AsyncFunction(example.code);
    } catch (error) {
      problems.push(`${example.where}: the example is not plain JavaScript, so page code cannot run it: ${(error as Error).message}`);
    }
  }
  for (const example of examples.filter((e) => e.lang === 'json')) {
    let value: unknown;
    try {
      value = JSON.parse(example.code);
    } catch (error) {
      problems.push(`${example.where}: not JSON: ${(error as Error).message}`);
      continue;
    }
    // A block marked ```json manifest must be a manifest cadflow accepts; one marked command or
    // setting is checked inside acme's manifest. A manifest, command or setting with no mark fails.
    const looksLike = typeof value === 'object' && value !== null && 'id' in value && ('version' in value || 'title' in value);
    if (looksLike && !example.schema) problems.push(`${example.where}: mark this block \`\`\`json manifest, command or setting, so the check knows what it must be.`);
    if (example.schema !== undefined && marks.includes(example.schema)) {
      const whole = example.schema === 'manifest' ? value : example.schema === 'setting' ? { ...acmeManifest, settings: [value] } : { ...acmeManifest, commands: [value] };
      const checked = manifest.safeParse(whole);
      if (!checked.success) problems.push(`${example.where}: cadflow would refuse this manifest: ${checked.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    }
  }
  const schema = manifestSchema();
  const settingExamples = (schema.properties?.settings?.items?.oneOf ?? []).flatMap((variant) => variant.examples ?? []);
  for (const example of [...(schema.examples ?? []), ...settingExamples.map((setting) => ({ ...acmeManifest, settings: [setting] }))]) {
    const checked = manifest.safeParse(example);
    if (!checked.success) problems.push(`packages/contracts/src/package.ts: an example cadflow would refuse: ${checked.error.message}`);
  }
  return [...problems, ...typeProblems(code)];
}

const sources = readSources();
const files = renderAll(sources);

if (process.argv.includes('--check')) {
  const problems = [...docsProblems(sources), ...exampleProblems(examplesOf(sources))];
  for (const [file, text] of Object.entries(files)) {
    const path = join(root, file);
    if (!existsSync(path) || readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== text) problems.push(`${file} is out of date. Run \`npm run docs\`.`);
  }
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log(`docs: ${Object.keys(files).length} generated files are current and ${examplesOf(sources).length} examples check.`);
} else {
  const problems = docsProblems(sources);
  for (const problem of problems) console.error(problem);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text);
  console.log(`Wrote ${Object.keys(files).join(', ')}.`);
  if (problems.length > 0) process.exit(1);
}
