// Prints the release notes for a version: its section of docs/api/changes.md (PRD V13). The release
// workflow passes them to the draft release, and fails when the version has no section.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './run.ts';

export function releaseNotes(changes: string, version: string): string {
  const sections = changes.replaceAll('\r\n', '\n').split(/^## /m).slice(1);
  const section = sections.find((s) => s.split('\n')[0]!.trim() === version);
  if (section === undefined) throw new Error(`docs/api/changes.md has no section for ${version}. Rename Unreleased to ${version}, or add the section.`);
  return `## Api changes\n\n${section.slice(section.indexOf('\n')).trim()}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const version = process.argv[2] ?? (JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8')) as { version: string }).version;
  try {
    process.stdout.write(releaseNotes(readFileSync(join(root, 'docs/api/changes.md'), 'utf8'), version));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
