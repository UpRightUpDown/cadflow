// Typechecks every tsconfig in the repo root and its workspaces.
import { globSync } from 'node:fs';
import { root, typecheck } from './run.ts';

const projects = globSync(['tsconfig.json', '{apps,packages,lint}/*/tsconfig*.json'], { cwd: root }).map((file) => file.replaceAll('\\', '/'));
process.exit(typecheck(projects.toSorted()) ? 0 : 1);
