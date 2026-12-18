import { Length, type Edge, type EdgesRead, type LiveState } from 'cadflow';
import { findShort, limit, measured } from './rule.ts';

type Found = EdgesRead<Edge<'length'>> & { under: Length; short: Edge<'length'>[] };

// The selected edges, measured and checked by the same rule as Find short edges, at its limit.
export async function read(): Promise<Found> {
  const got = await measured.read();
  const under = new Length(limit);
  return { ...got, under, short: findShort(got.edges, under) };
}

// In an Assembly the same edge shows in each instance of its part, so its path tells them apart.
const named = (edge: Edge<'length'>) => [...(edge.path ?? []), edge.id].join(' / ');

function drawFound(found: Found) {
  const h = cadflow.screen.React.createElement;
  const { edges, short, skipped, under } = found;
  const others =
    skipped.length === 0
      ? null
      : h(
          'p',
          { className: 'text-muted-foreground' },
          `${skipped.length} selected ${skipped.length === 1 ? 'item is not an edge' : 'items are not edges'}, so ${skipped.length === 1 ? 'it was' : 'they were'} left out.`,
        );
  // No edge selected and no edge short are different answers, so they read differently.
  if (edges.length === 0) return h('div', { className: 'flex flex-col gap-2' }, h('p', { role: 'status' }, 'Select edges to measure them.'), others);
  const counted =
    short.length === 0
      ? `No edge is shorter than ${under}.`
      : `${short.length} of ${edges.length} ${edges.length === 1 ? 'edge is' : 'edges are'} shorter than ${under}.`;
  return h(
    'div',
    { className: 'flex flex-col gap-2' },
    h('p', { role: 'status' }, counted),
    short.length > 0 &&
      h(
        'ul',
        { className: 'flex flex-col gap-1', 'aria-label': 'Short edges' },
        ...short.map((edge) =>
          h(
            'li',
            { key: named(edge), className: 'flex justify-between gap-2' },
            h('span', { className: 'font-mono' }, named(edge)),
            h('span', { className: 'tabular-nums' }, `${edge.length}`),
          ),
        ),
      ),
    others,
  );
}

/** Draws the panel: the short edges, why there are none, or why the read failed. */
export function draw(state: LiveState<Found>) {
  const h = cadflow.screen.React.createElement;
  // While it reads again, the last answer stays, so the panel does not flash as the selection changes.
  if ((state.status === 'ready' || state.status === 'reading') && state.value) return drawFound(state.value);
  // An edge cadflow could not measure fails the read, named, rather than leaving the list short.
  if (state.status === 'failed') return h('p', { className: 'text-destructive', role: 'alert' }, state.error.message);
  return h('p', { className: 'text-muted-foreground', role: 'status' }, 'Measuring the selected edges…');
}
