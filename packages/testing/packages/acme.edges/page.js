// Acme edges, an example package that reads the model and never changes it. The panel, the command
// and the function all use one rule, so they agree when they read the same model with the same limit.
const { React, ui } = cadflow.screen;
const h = React.createElement;

// The rule: a measured edge is short when it is shorter than the limit, or, with `inclusive`, when
// it is at most as long. An edge Onshape could not measure is never counted, and never left out unsaid.
function shortEdges(read, limit, inclusive) {
  const short = read.edges.filter(
    (e) => 'length' in e && (inclusive ? cadflow.lengths.compare(e.length, limit) <= 0 : cadflow.lengths.compare(e.length, limit) < 0),
  );
  const unmeasured = read.edges.filter((e) => 'error' in e);
  return { observation: read.observation, limit, inclusive, short, edges: read.edges.length, unmeasured, skipped: read.skipped ?? [], complete: read.complete };
}
const limits = (args = {}) => ({
  under: args.under ?? cadflow.settings.get('acme.edges.under'),
  inclusive: args.inclusive ?? cadflow.settings.get('acme.edges.inclusive'),
});
const refuse = (code, message) => Object.assign(new Error(message), { code });
async function find(args = {}) {
  const { under, inclusive } = limits(args);
  let limit;
  try {
    limit = cadflow.lengths.parse(under, { positive: true });
  } catch (error) {
    throw refuse('bad-limit', error.message);
  }
  // An observation names the model some edges were read in; the selection is read in the model now.
  if (args.edges === undefined && args.observation !== undefined) throw refuse('edges-needed', 'Give the edges the observation was read with, or neither.');
  const read =
    args.edges === undefined ? await cadflow.selection.edgeLengths() : await cadflow.model.edgeLengths(args.edges, { observation: args.observation });
  return shortEdges(read, limit, inclusive);
}

// An edge's length in the limit's unit, so a limit in inches shows lengths in inches.
const shown = (length, limit) => {
  const { value, unit } = cadflow.lengths.convert(length, limit.unit);
  return `${Number(value.toPrecision(6))} ${unit}`;
};
const why = { 'not-an-edge': 'not an edge', 'not-found': 'not in the model', limit: 'past what one read measures', failed: 'Onshape did not answer' };

function Found({ found }) {
  const { limit, inclusive, short, edges, unmeasured, skipped, complete } = found;
  const than = `${inclusive ? 'at most' : 'shorter than'} ${limit.value} ${limit.unit}`;
  // No usable selection and no short edge are different answers, so they read differently.
  if (edges === 0) {
    const none =
      skipped.length === 0 ? '' : skipped.length === 1 ? 'The selected item is not an edge. ' : `None of the ${skipped.length} selected items is an edge. `;
    return h('p', { className: 'text-muted-foreground' }, `${none}Select edges to measure them.`);
  }
  return h(
    'div',
    { className: 'flex flex-col gap-2' },
    h('p', { role: 'status' }, short.length === 0 ? `No edge is ${than}.` : `${short.length} of ${edges} ${edges === 1 ? 'edge is' : 'edges are'} ${than}.`),
    short.length > 0 &&
      h(
        'ul',
        { className: 'flex flex-col gap-1', 'aria-label': 'Short edges' },
        short.map((e) =>
          h(
            'li',
            { key: [...(e.edge.path ?? []), e.edge.id].join('/'), className: 'flex justify-between gap-2' },
            h('span', { className: 'font-mono' }, e.edge.id),
            h('span', { className: 'tabular-nums' }, shown(e.length, limit)),
          ),
        ),
      ),
    !complete &&
      h(
        'p',
        { className: 'text-destructive' },
        `${unmeasured.length} ${unmeasured.length === 1 ? 'edge was' : 'edges were'} not measured, so this list may be missing some: ${unmeasured.map((e) => `${e.edge.id} ${why[e.error.code] ?? e.error.code}`).join(', ')}.`,
      ),
    skipped.length > 0 &&
      h(
        'p',
        { className: 'text-muted-foreground' },
        `${skipped.length} selected ${skipped.length === 1 ? 'item is not an edge' : 'items are not edges'}, so ${skipped.length === 1 ? 'it was' : 'they were'} left out.`,
      ),
  );
}

// While the next read runs, the last answer stays, so the panel does not blank at each change.
function Panel({ state }) {
  if (state.status === 'failed') return h('p', { className: 'text-destructive', role: 'alert' }, state.error.message);
  const found = state.value;
  if (found === undefined) return h('p', { className: 'text-muted-foreground', role: 'status' }, 'Measuring the selected edges…');
  return h(
    'div',
    { className: 'flex flex-col gap-3' },
    h(Found, { found }),
    found.short.length > 0 &&
      found.observation.place === 'partStudio' &&
      h(ui.Button, { variant: 'outline', onClick: () => void selectShort() }, 'Select only these'),
  );
}

// Kept up to date only while the panel shows: closing it stops the reads and the listening.
const live = cadflow.live(
  () => find(),
  () => panel.render(),
);
const panel = cadflow.screen.panel(
  'acme.edges.panel',
  () => {
    live.start();
    return h(Panel, { state: live.state });
  },
  { onClose: () => live.stop() },
);

cadflow.functions.handle('acme.edges.short', (args) => find(args));
// Only the selection changes, to the short edges among what was selected.
async function selectShort() {
  const found = await find();
  await cadflow.selection.set(found.short.map((e) => e.edge.id));
  return { selected: found.short.length };
}
cadflow.commands.handle('acme.edges.select', selectShort);
