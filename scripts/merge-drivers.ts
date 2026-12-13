// Run by npm install. Git reads a merge driver's command only from its config, so this sets the one
// .gitattributes gives to the files `npm run docs` makes: a merge keeps this branch's copy instead of
// conflicting, and `npm run check:docs` fails until `npm run docs` makes them again. Outside a git
// checkout it does nothing.
import { spawnSync } from 'node:child_process';

const set = (key: string, value: string) => spawnSync('git', ['config', key, value], { stdio: 'ignore' });
set('merge.made-by-docs.name', "keep this branch's copy of a file npm run docs makes");
set('merge.made-by-docs.driver', `echo "%P: kept this branch's copy. Run npm run docs once the merge is done." >&2`);
