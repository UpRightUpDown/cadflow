import type { DocumentInfo, Feature, FunctionMap, Instance, Item, Mate, PartGeometry, Point, ScriptProblem, Selected } from '@cadflow/api/cadflow.d.ts';
import { type Refs, round, shapeOf } from './refs.ts';
import { ToolError, type Session } from './session.ts';

/** What every tool works with. */
export interface Hands {
  session: Session;
  refs: Refs;
  /** The version of each Feature Studio's text the agent read or wrote last, by its tab's id. */
  versions: Map<string, string>;
  /** The name of each feature the agent saw in a Part Studio, by its id: an Assembly does not say them. */
  features: Map<string, string>;
}

export const pointText = ([x, y, z]: Point) => `[${round(x)}, ${round(y)}, ${round(z)}]`;

/** At most `most` lines, one for each of `all`, and how to see the rest. */
export const some = <T>(all: T[], most: number, rest: string, line: (each: T) => string = String) => [
  ...all.slice(0, most).map(line),
  ...(all.length > most ? [`… ${all.length - most} more. ${rest}`.trim()] : []),
];

const kindNames: Record<DocumentInfo['place'], string> = {
  partStudio: 'Part Studio',
  assembly: 'Assembly',
  variableStudio: 'Variable Studio',
  featureStudio: 'Feature Studio',
  drawing: 'drawing',
  onshape: 'tab cadflow cannot read',
  app: 'tab cadflow cannot read',
};
const kindOf = (info: DocumentInfo) => kindNames[info.place];
/** Such as "an Assembly". */
export const aKindOf = (info: DocumentInfo) => `${/^[AEIOU]/.test(kindOf(info)) ? 'an' : 'a'} ${kindOf(info)}`;

/** Refuses a tab that is none of `places`, saying which kinds work. */
export function mustBe(info: DocumentInfo, ...places: DocumentInfo['place'][]): void {
  if (!places.includes(info.place))
    throw new ToolError(
      'wrong-place',
      `${info.elementName} is ${aKindOf(info)}, and this needs one of these: ${places.map((each) => kindNames[each]).join(', ')}. Name one with tab: outline lists the tabs.`,
    );
}

export interface Body {
  id: string;
  name: string;
  read: () => Promise<PartGeometry>;
}

/** Where an instance is, and what is set on it. */
export const placeOf = ({ position, axes, ...is }: Instance) =>
  [`at ${pointText(position)}`, `z along ${pointText(axes.z)}`, ...(['fixed', 'suppressed', 'hidden'] as const).filter((each) => is[each])].join(', ');

// Each mate's values are a question of their own to Onshape.
const mostMates = 30;

/** Each mate's state by its id, with where it holds its instances: a mate that solves can still have turned a part the wrong way. */
export async function mateStates({ session }: Hands, mates: Mate[]): Promise<Map<string, string>> {
  const states = new Map<string, string>();
  for (const { id, state, message, type } of mates) {
    const moves = state === 'ok' && mates.length <= mostMates && !['fastened', 'ball', 'tangent', 'width', 'other'].includes(type);
    const values = moves ? Object.entries(await session.call('cadflow.assembly.mateValues', { mate: id })) : [];
    states.set(id, [message ? `${state}: ${message}` : state, ...values.map(([move, value]) => `${move} ${round(value as number)}`)].join(', '));
  }
  return states;
}

const leaves = (rows: Instance[]): Instance[] => rows.flatMap((row) => (row.suppressed ? [] : row.instances ? leaves(row.instances) : [row]));

/** The parts of a Part Studio, or an Assembly's instances of parts, down through its sub-assemblies. */
export async function bodies({ session }: Hands, info: DocumentInfo): Promise<Body[]> {
  mustBe(info, 'partStudio', 'assembly');
  if (info.place === 'partStudio')
    return (await session.call('cadflow.partStudio.parts', {})).map(({ id, name }) => ({
      id,
      name,
      read: () => session.call('cadflow.partStudio.partGeometry', { part: id }),
    }));
  return leaves((await session.call('cadflow.assembly.tree', {})).instances).map(({ id, name, path }) => ({
    id,
    name,
    read: () => session.call('cadflow.assembly.partGeometry', { path }),
  }));
}

/** Those of `all` with the names or ids given, or all of them when none is. */
export function chosen(all: Body[], names: string[] | undefined): Body[] {
  if (!names) return all;
  return names.map((name) => {
    const found = all.filter((each) => each.id === name || each.name === name);
    if (found.length === 1) return found[0]!;
    throw new ToolError(
      'not-found',
      found.length === 0
        ? `Nothing here is named ${name}. There is ${all.map((each) => each.name).join(', ') || 'no part'}.`
        : `${found.length} are named ${name}. Give the id of the one you mean: ${found.map(({ id }) => id).join(', ')}.`,
    );
  });
}

/** The items the agent's names stand for, once each is read again and still what it was. */
export function itemsOf({ session, refs }: Hands, info: DocumentInfo, names: string[]): Promise<Map<string, Item>> {
  return refs.items(info.elementId, names, (items) =>
    info.place === 'assembly'
      ? session.call('cadflow.assembly.geometry', { items })
      : session.call('cadflow.partStudio.geometry', { ids: items.map(({ id }) => id) }),
  );
}

/** The features of the Part Studio on screen. Their names are kept, to say later what made a face. */
export async function featuresOf({ session, features }: Hands): Promise<Feature[]> {
  const all = await session.call('cadflow.partStudio.features', {});
  for (const { id, name } of all) features.set(id, name);
  return all;
}

/** The name of each feature by its id, to say what made a face. */
export async function featureNames(hands: Hands, info: DocumentInfo): Promise<Map<string, string>> {
  if (info.place === 'partStudio') await featuresOf(hands);
  return hands.features;
}

/** One item as a line: its name, then what it is. */
export function itemLine(name: string, item: Item, features: Map<string, string>, more: Record<string, unknown> = {}): string {
  const { kind: _kind, ...shape } = shapeOf(item);
  // A cylinder's ends are on its axis too, and its origin can be anywhere along it, far outside the part.
  if ('ends' in shape) delete shape.origin;
  return `${name} ${JSON.stringify({ ...shape, ...more, ...(item.feature && features.has(item.feature) ? { madeBy: features.get(item.feature) } : {}) })}`;
}

/** How large a part is and where. */
export function sizeOf(geometry: PartGeometry): string {
  if (!geometry.box) return 'size unknown';
  const [low, high] = geometry.box;
  return `${high.map((far, i) => round(far - low[i]!)).join(' x ')} mm, from ${pointText(low)} to ${pointText(high)}`;
}

/** The problems a script has, one entry each, with the line of `source` it means. */
export function problemLines(problems: ScriptProblem[], source?: { elementId: string; text: string }): string[] {
  const lines = source?.text.split('\n');
  return problems.map(({ level, message, at }) => {
    // Onshape's own code that ran the script is no place to mend: the first line of the document's own is.
    const own = at.findIndex(({ elementId }) => elementId !== null);
    const [first, ...callers] = at.slice(Math.max(own, 0));
    if (!first) return `${level}: ${message}`;
    const place = ({ file, line, within }: typeof first) => `${file} line ${line}${within ? ` in ${within}` : ''}`;
    const code = lines && first.elementId === source!.elementId ? `\n    ${lines[first.line - 1]?.trim() ?? ''}` : '';
    return `${level} at ${place(first)}${callers.map((each) => `, called from ${place(each)}`).join('')}: ${message}${code}`;
  });
}

/** What the person has selected, with a name for each face, edge and vertex. */
export async function selected(hands: Hands, info: DocumentInfo, items: Selected[]): Promise<string[]> {
  const [features, all] = [await featureNames(hands, info), await bodies(hands, info)];
  return items.map((item) => {
    if (item.kind === 'face' || item.kind === 'edge' || item.kind === 'vertex') {
      const on = info.place === 'assembly' ? item.path?.at(-1) : item.part;
      return `${item.kind} ${itemLine(hands.refs.name(info.elementId, item), item, features, on ? { on: all.find(({ id }) => id === on)?.name ?? on } : {})}`;
    }
    const { kind, ...rest } = item;
    return `${kind} ${JSON.stringify(kind === 'feature' ? { ...rest, name: features.get(item.id) } : rest)}`;
  });
}

type Change = FunctionMap['cadflow.partStudio.change']['result'];
interface State {
  /** Each feature, mate or instance, by id. */
  rows: Map<string, { name: string; state: string }>;
  bodies: Body[];
  volume: number | null;
  problems: string[];
}

/** What the tab holds now, to say afterwards what a change did. */
export async function stateOf(hands: Hands, info: DocumentInfo): Promise<State> {
  const { session } = hands;
  if (info.place === 'partStudio') {
    const features = await featuresOf(hands);
    const all = await bodies(hands, info);
    const { problems } = await session.call('cadflow.partStudio.problems', {});
    return {
      rows: new Map(features.map(({ id, name, state }) => [id, { name, state }])),
      bodies: all,
      volume: all.length > 0 ? (await session.call('cadflow.partStudio.massProperties', {})).volume : 0,
      problems: problemLines(problems),
    };
  }
  if (info.place === 'assembly') {
    const { instances, mates, connectors, relations } = await session.call('cadflow.assembly.tree', {});
    const held = await mateStates(hands, mates);
    const solved = [...mates, ...connectors, ...relations].map(
      ({ id, name, state, message }) => [id, { name, state: held.get(id) ?? (message ? `${state}: ${message}` : state) }] as const,
    );
    return {
      rows: new Map([...instances.map((each) => [each.id, { name: each.name, state: placeOf(each) }] as const), ...solved]),
      bodies: await bodies(hands, info),
      volume: null,
      problems: [],
    };
  }
  const variables = info.place === 'variableStudio' ? await session.call('cadflow.variableStudio.variables', {}) : [];
  return { rows: new Map(variables.map(({ name, expression }) => [name, { name, state: expression }])), bodies: [], volume: null, problems: [] };
}

// Reading every part again after each change would make a change to a big Part Studio slow.
const mostRead = 20;

/** What a change did: what is new, gone or different, and the faces the new features made. */
export async function whatChanged(hands: Hands, info: DocumentInfo, before: State, added: Change['added']): Promise<string> {
  const after = await stateOf(hands, info);
  const lines: string[] = [];
  for (const [id, { name, state }] of after.rows) {
    const was = before.rows.get(id);
    if (!was) lines.push(`added ${name} (${id}): ${state}`);
    else if (was.state !== state || was.name !== name) lines.push(`${was.name}${was.name === name ? '' : ` is now ${name}`}: ${was.state} -> ${state}`);
  }
  for (const [id, { name }] of before.rows) if (!after.rows.has(id)) lines.push(`removed ${name}`);
  const partNames = (state: State) => state.bodies.map(({ name, id }) => `${name} (${id})`).join(', ') || 'none';
  if (info.place === 'partStudio') {
    lines.push(partNames(before) === partNames(after) ? `parts: ${partNames(after)}` : `parts: ${partNames(before)} -> ${partNames(after)}`);
    if (before.volume !== null && after.volume !== null) lines.push(`volume of all parts: ${round(before.volume)} -> ${round(after.volume)} mm3`);
    const made = new Set(added);
    if (made.size > 0 && after.bodies.length <= mostRead) {
      const features = new Map([...after.rows].map(([id, { name }]) => [id, name]));
      const faces: { face: Item; on: string }[] = [];
      for (const body of after.bodies) {
        const geometry = await body.read();
        const mine = geometry.faces.filter(({ feature }) => feature !== undefined && made.has(feature));
        if (mine.length > 0) lines.push(`${body.name} is now ${sizeOf(geometry)}`);
        faces.push(...mine.map((face) => ({ face, on: body.name })));
      }
      if (faces.length > 0)
        lines.push(
          'new faces:',
          ...some(faces, 24, 'find with madeBy lists them all.', ({ face, on }) => itemLine(hands.refs.name(info.elementId, face), face, features, { on })),
        );
    }
  }
  const news = after.problems.filter((each) => !before.problems.includes(each));
  if (news.length > 0) lines.push('new problems:', ...news);
  return lines.join('\n') || 'Nothing cadflow reads here is different.';
}
