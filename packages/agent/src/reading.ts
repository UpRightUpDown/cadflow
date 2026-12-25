import type {
  DocumentInfo,
  Feature,
  FunctionMap,
  Instance,
  InstanceRef,
  Item,
  Mate,
  PartGeometry,
  Point,
  ScriptProblem,
  SectionPlane,
  Selected,
} from '@cadflow/api/cadflow.d.ts';
import { CadflowError } from '@cadflow/client/client';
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
  /** A cut a picture was taken with that is still in the person's view: the planes there, and those to put back. */
  cut?: { documentId: string; planes: SectionPlane[]; before: SectionPlane[] } | undefined;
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

/** Refuses a document nothing can be changed in, before the person is asked to allow a change to it. */
export function mustEdit({ canEdit, versionId, elementName }: DocumentInfo): void {
  if (canEdit) return;
  throw new ToolError(
    'cannot-edit',
    versionId !== null
      ? `${elementName} is open in a saved version of the document, which nothing can change. Open one of its workspaces to change that.`
      : 'The person can only view this document, so you cannot change it.',
  );
}

/** A part of a Part Studio, or an instance of a part in an Assembly, however deep. */
export interface Body {
  /** A part's id, or the ids of the instances from the top down to it, as one text. */
  id: string;
  /** Its name, after those of the sub-assemblies it is in. */
  name: string;
  /** What cadflow's functions take it as. */
  as: InstanceRef;
  /** Its name alone, which another sub-assembly can hold too. */
  own: string;
  /** The sub-assemblies it is in, from the top down. */
  above: { id: string; name: string; own: string }[];
  read: () => Promise<PartGeometry>;
}

/** The id of an instance the way the agent reads and gives it: the ids from the top down to it. */
export const idOf = ({ path }: { path: string[] }) => path.join('.');
/** The id of the body an item is on. */
const bodyOf = (item: Item) => (item.path ? idOf({ path: item.path }) : item.part);
/** Whether an item is on a body. A face of a part in a closed composite part names that part, which is no body of its own. */
export const isOn = (item: Item, body: Body, { faces, edges, vertices }: PartGeometry) =>
  item.path ? bodyOf(item) === body.id : [...faces, ...edges, ...vertices].some(({ id }) => id === item.id);

/** Where an instance is, and what is set on it. */
export const placeOf = ({ position, axes, ...is }: Instance) =>
  [`at ${pointText(position)}`, `z along ${pointText(axes.z)}`, ...(['fixed', 'suppressed', 'hidden'] as const).filter((each) => is[each])].join(', ');

/**
 * What `read` answers, or null when cadflow cannot read it: one such thing keeps nothing else from
 * the agent. Losing cadflow, or the agent, is no answer, and stops what was going on.
 */
export const orNull = <T>(read: Promise<T>) =>
  read.catch((error: unknown) => {
    if ((error instanceof ToolError || error instanceof CadflowError) && ['lost', 'closed', 'not-running'].includes(error.code)) throw error;
    return null;
  });

// Each mate's values are a question of their own to Onshape.
const mostMates = 30;

/** Each mate's state by its id, with where it holds its instances: a mate that solves can still have turned a part the wrong way. */
export async function mateStates({ session }: Hands, mates: Mate[]): Promise<Map<string, string>> {
  const states = new Map<string, string>();
  for (const { id, state, message, type } of mates) {
    const moves = state === 'ok' && mates.length <= mostMates && !['fastened', 'ball', 'tangent', 'width', 'other'].includes(type);
    const values = moves ? await orNull(session.call('cadflow.assembly.mateValues', { mate: id })) : {};
    const at = values ? Object.entries(values).map(([move, value]) => `${move} ${round(value as number)}`) : ['its values are not known'];
    states.set(id, [message ? `${state}: ${message}` : state, ...at].join(', '));
  }
  return states;
}

/** The parts of a Part Studio, or an Assembly's instances of parts, down through its sub-assemblies. */
export async function bodies({ session }: Hands, info: DocumentInfo): Promise<Body[]> {
  mustBe(info, 'partStudio', 'assembly');
  if (info.place === 'partStudio')
    return (await session.call('cadflow.partStudio.parts', {})).map(({ id, name }) => ({
      id,
      name,
      as: id,
      own: name,
      above: [],
      read: () => session.call('cadflow.partStudio.partGeometry', { part: id }),
    }));
  const inside = (rows: Instance[], above: Body['above']): Body[] =>
    rows.flatMap((row) => {
      if (row.suppressed) return [];
      const { path } = row;
      const it = { id: idOf(row), name: [...above.map(({ own }) => own), row.name].join(' / '), own: row.name };
      if (row.instances) return inside(row.instances, [...above, it]);
      return [{ ...it, above, as: { path }, read: () => session.call('cadflow.assembly.partGeometry', { path }) }];
    });
  return inside((await session.call('cadflow.assembly.tree', {})).instances, []);
}

/** Those of `all` with the names or ids given, or all of them when none is. A sub-assembly stands for every part in it. */
export function chosen(all: Body[], names: string[] | undefined): Body[] {
  if (!names) return all;
  const known = new Map(all.flatMap((body) => [...body.above, body]).map((each) => [each.id, each]));
  const found = names.map((name) => {
    // The names that say where a thing is come before those that several can share.
    const exact = [...known.values()].filter((each) => each.id === name || each.name === name);
    const fits = exact.length > 0 ? exact : [...known.values()].filter(({ own }) => own === name);
    if (fits.length === 1) return fits[0]!.id;
    throw new ToolError(
      'not-found',
      fits.length === 0
        ? `Nothing here is named ${name}. There is ${some(all, 50, '', (each) => each.name).join(', ') || 'no part'}.`
        : `${fits.length} are named ${name}. Give the id of the one you mean: ${fits.map((each) => `${each.id} (${each.name})`).join(', ')}.`,
    );
  });
  return all.filter((body) => [...body.above, body].some(({ id }) => found.includes(id)));
}

/** Items as the model has them now, null for one it has no more. */
const readAgain = ({ session }: Hands, info: DocumentInfo, items: Item[]) =>
  info.place === 'assembly'
    ? session.call('cadflow.assembly.geometry', { items })
    : session.call('cadflow.partStudio.geometry', { ids: items.map(({ id }) => id) });

/** The items the agent's names stand for, once each is read again and still what it was. */
export const itemsOf = (hands: Hands, info: DocumentInfo, names: string[]): Promise<Map<string, Item>> =>
  hands.refs.items(info.elementId, names, (items) => readAgain(hands, info, items));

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
export function sizeOf(geometry: PartGeometry | null): string {
  if (!geometry?.box) return 'size unknown';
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
  const nameOn = async (item: Item) => {
    const on = bodyOf(item);
    const listed = all.find(({ id }) => id === on);
    if (listed || on === undefined) return listed?.name;
    for (const body of all) {
      const geometry = await orNull(body.read());
      if (geometry && isOn(item, body, geometry)) return body.name;
    }
    return on;
  };
  const lines: string[] = [];
  for (const each of items) {
    if (each.kind === 'face' || each.kind === 'edge' || each.kind === 'vertex') {
      // The screen can answer one without its box, and its name would then never fit it again.
      const whole = each.kind === 'vertex' || each.box ? null : await orNull(readAgain(hands, info, [each]));
      const item = whole?.[0] ?? each;
      const on = await nameOn(item);
      lines.push(`${item.kind} ${itemLine(hands.refs.name(info.elementId, item), item, features, on ? { on } : {})}`);
    } else {
      const { kind, ...rest } = each;
      lines.push(`${kind} ${JSON.stringify(kind === 'feature' ? { ...rest, name: features.get(each.id) } : rest)}`);
    }
  }
  return lines;
}

type Change = FunctionMap['cadflow.partStudio.change']['result'];
interface State {
  /** Each feature, mate or instance, by id. */
  rows: Map<string, { name: string; state: string }>;
  /** The parts of a Part Studio. */
  bodies: Body[];
  /** Null where cadflow could not read it, or an Assembly has none. */
  volume: number | null;
  problems: string[] | null;
}

/** What the tab holds now, to say afterwards what a change did. */
export async function stateOf(hands: Hands, info: DocumentInfo): Promise<State> {
  const { session } = hands;
  if (info.place === 'partStudio') {
    const features = await featuresOf(hands);
    const all = await bodies(hands, info);
    const found = await orNull(session.call('cadflow.partStudio.problems', {}));
    const mass = all.length > 0 ? await orNull(session.call('cadflow.partStudio.massProperties', {})) : { volume: 0 };
    return {
      rows: new Map(features.map(({ id, name, state }) => [id, { name, state }])),
      bodies: all,
      volume: mass?.volume ?? null,
      problems: found && problemLines(found.problems),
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
      bodies: [],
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
export async function whatChanged(hands: Hands, info: DocumentInfo, before: State | null, added: Change['added']): Promise<string> {
  if (!before) throw new Error('It could not read what was there before.');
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
    const volumes = [before, after].map(({ volume }) => (volume === null ? 'not known' : round(volume)));
    lines.push(`volume of all parts: ${volumes.join(' -> ')} mm3`);
    const made = new Set(added);
    if (made.size > 0 && after.bodies.length <= mostRead) {
      const features = new Map([...after.rows].map(([id, { name }]) => [id, name]));
      const faces: { face: Item; on: string }[] = [];
      for (const body of after.bodies) {
        const geometry = await orNull(body.read());
        if (!geometry) {
          lines.push(`${body.name}: cadflow could not read its size and faces`);
          continue;
        }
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
  const news = after.problems?.filter((each) => !before.problems?.includes(each)) ?? ['cadflow could not read them'];
  if (news.length > 0) lines.push(before.problems ? 'new problems:' : 'problems, new or not:', ...news);
  return lines.join('\n') || 'Nothing cadflow reads here is different.';
}
