import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Prove mode: what a scenario run shows a person, gathered into one folder outside the repo, with
// an evidence.md that drops into a PR's Verification. Every check a scenario makes with node:assert
// is noted with its line, so the scenarios need nothing of their own to be proved.

interface Check {
  what: string;
  where: string;
  passed: boolean;
  times: number;
}

interface Scenario {
  name: string;
  failure?: string;
  checks: Check[];
  pictures: string[];
  recordings: string[];
}

let folder: string | null = null;
const scenarios: Scenario[] = [];
const current = () => scenarios.at(-1);

/** The folder this run's evidence goes in, or null when the run is not proving. */
export function evidenceFolder(): string | null {
  return folder;
}

/** Starts gathering evidence into `into`, and notes every assert a scenario makes from here on. */
export function startProving(into: string): void {
  mkdirSync(into, { recursive: true });
  folder = into;
  const target = assert as unknown as Record<string, unknown>;
  for (const name of Object.keys(target)) {
    const check = target[name];
    // Classes, such as AssertionError and Assert, are made with new and check nothing themselves.
    if (typeof check !== 'function' || /^[A-Z]/.test(name) || name === 'strict') continue;
    target[name] = function (this: unknown, ...args: unknown[]) {
      const at = callSite();
      try {
        const answer = check.apply(this, args);
        if (answer instanceof Promise) {
          return answer.then(
            (value: unknown) => (noteCheck(at, true), value),
            (error: unknown) => {
              noteCheck(at, false);
              throw error;
            },
          );
        }
        noteCheck(at, true);
        return answer;
      } catch (error) {
        noteCheck(at, false);
        throw error;
      }
    };
  }
}

export function beginScenario(name: string): void {
  if (folder) scenarios.push({ name, checks: [], pictures: [], recordings: [] });
}

export function endScenario(error?: unknown): void {
  const scenario = current();
  if (folder && scenario && error !== undefined) scenario.failure = error instanceof Error ? error.message : String(error);
}

/** Notes a check made other than by assert, such as a log line waited for. */
export function noteCheck(at: { what: string; where: string }, passed: boolean): void {
  const checks = current()?.checks;
  if (!folder || !checks) return;
  const same = checks.find((check) => check.what === at.what && check.where === at.where && check.passed === passed);
  if (same) same.times++;
  else checks.push({ ...at, passed, times: 1 });
}

/** Copies a picture the scenario saved into the evidence. */
export function keepPicture(file: string): void {
  const scenario = current();
  if (!folder || !scenario) return;
  const name = `${scenario.name}-${basename(file)}`;
  copyFileSync(file, join(folder, name));
  scenario.pictures.push(name);
}

/** Saves a recording into the evidence and answers its path. */
export function keepRecording(name: string, gif: Buffer): string | null {
  const scenario = current();
  if (!folder || !scenario) return null;
  const file = `${scenario.name}-${name}.gif`;
  writeFileSync(join(folder, file), gif);
  scenario.recordings.push(file);
  return join(folder, file);
}

// The line that made a check, the first outside this file, and the call it made, read from its source.
const here = fileURLToPath(import.meta.url);
function callSite(): { what: string; where: string } {
  for (const line of (new Error().stack ?? '').split('\n')) {
    const found = /(file:\/\/\/[^\s)]+|[A-Za-z]:[\\/][^\s)]+|\/[^\s)]+):(\d+):\d+/.exec(line);
    if (!found) continue;
    const file = resolve(found[1]!.startsWith('file:') ? fileURLToPath(found[1]!) : found[1]!);
    if (file === here || file.includes(`${sep}node_modules${sep}`)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    const first = Number(found[2]) - 1;
    // A call can run over several lines: read on until its brackets close.
    let what = '';
    for (let i = first; i < lines.length && i < first + 8; i++) {
      what += ` ${lines[i]!.trim()}`;
      if ([...what].filter((c) => c === '(').length <= [...what].filter((c) => c === ')').length) break;
    }
    return { what: what.trim().replace(/^await /, ''), where: `${basename(file)}:${first + 1}` };
  }
  return { what: 'a check', where: '' };
}

// A Markdown code span, fenced with more backticks than the text holds in a row.
function code(text: string): string {
  const fence = '`'.repeat(Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  return `${fence} ${text} ${fence}`;
}
const run = (command: string, args: string[], cwd?: string) => execFileSync(command, args, { cwd, encoding: 'utf8' }).trim();

/** Writes evidence.md into `into`, its pictures named by `link`, and answers its path. */
export function writeEvidence(link: (file: string) => string = (file) => file, into = folder): string {
  if (!folder || !into) throw new Error('This run is not proving.');
  const text = scenarios.map((scenario) => {
    const lines = [`### Scenario \`${scenario.name}\` ${scenario.failure === undefined ? 'passed' : 'failed'}`, ''];
    if (scenario.failure !== undefined) lines.push('```', scenario.failure.replaceAll('```', "'''"), '```', '');
    if (scenario.checks.length > 0) {
      lines.push(`<details><summary>What it checked (${scenario.checks.length})</summary>`, '');
      for (const check of scenario.checks) {
        const times = check.times > 1 ? ` ×${check.times}` : '';
        lines.push(`- ${check.passed ? '✓' : '✗ failed:'} ${code(check.what)}${check.where ? ` ${check.where}` : ''}${times}`);
      }
      lines.push('', '</details>', '');
    }
    for (const file of scenario.recordings) lines.push(`**${file.slice(scenario.name.length + 1, -4)}**`, '', `<img src="${link(file)}" alt="${file}" width="640">`, '');
    if (scenario.pictures.length > 0) {
      lines.push(`<details open><summary>Pictures (${scenario.pictures.length})</summary>`, '');
      for (const file of scenario.pictures) lines.push(`<img src="${link(file)}" alt="${file}" title="${file}" width="400">`);
      lines.push('', '</details>', '');
    }
    return lines.join('\n');
  });
  const file = join(into, 'evidence.md');
  writeFileSync(file, text.join('\n'));
  return file;
}

/**
 * Puts the evidence in a new secret gist on the signed-in GitHub account, with gh. The gist's
 * evidence.md shows its pictures from the gist, so it pastes into a PR as it is. Answers the gist's address.
 */
export function pushToGist(): string {
  if (!folder) throw new Error('This run is not proving.');
  const evidence = writeEvidence();
  // gh will not create a gist from pictures, so the gist starts with the text and gets them by git.
  const url = run('gh', ['gist', 'create', '--desc', `cadflow scenario evidence ${basename(folder)}`, evidence]);
  const id = url.split('/').pop()!;
  const files = readdirSync(folder).filter((file) => file !== 'evidence.md');
  if (files.length === 0) return url;
  try {
    const owner = run('gh', ['api', 'user', '--jq', '.login']);
    const clone = mkdtempSync(join(tmpdir(), 'cadflow-evidence-gist-'));
    run('git', ['clone', '--quiet', `https://gist.github.com/${id}.git`, clone]);
    for (const file of files) copyFileSync(join(folder, file), join(clone, file));
    writeEvidence((file) => `https://gist.githubusercontent.com/${owner}/${id}/raw/${file}`, clone);
    run('git', ['add', '-A'], clone);
    run('git', ['commit', '--quiet', '-m', 'Scenario evidence'], clone);
    run('git', ['push', '--quiet'], clone);
  } catch (error) {
    // The gist exists by now: name it, to finish by hand or delete.
    throw new Error(`The pictures did not reach the gist ${url}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  return url;
}
