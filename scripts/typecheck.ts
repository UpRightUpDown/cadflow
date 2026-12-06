// Typechecks every workspace's tsconfig files. CI runs this; agents run check:changed.
import { root, typecheck } from './run.ts';
import { allProjects } from './workspaces.ts';

process.exit(typecheck(allProjects(root)) ? 0 : 1);
