// Names that belong to Onshape's page, which the `onshape-only-in-toolkit` lint rule refuses
// outside packages/toolkit. Every internal hangs from a root below or is one of Onshape's `BT…`
// classes or `…Service` services, so these patterns catch any reach into the page without a list
// of the names under them.
const roots = ['webpackChunkNewton', 'btTs', 'bt.model.main', 'angular'];

const escape = (name: string) => name.replaceAll('.', '\\.');
const pattern = new RegExp(
  `(?<![\\w$])(G?BT[A-Z][A-Za-z0-9]+|[A-Z][A-Za-z0-9]*Service|${roots.map(escape).join('|')})(?![\\w$])`,
);

export function onshapeNameIn(text: string): string | null {
  return pattern.exec(text)?.[1] ?? null;
}
