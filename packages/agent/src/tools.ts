import { z } from 'zod';
import type { Change, DocumentInfo, FeatureTypeParameter, Item, PartGeometry, Point } from '@cadflow/api/cadflow.d.ts';
import { CadflowError } from '@cadflow/client/client';
import { docsRead, layoutGet, type Tab, tabsClose, tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { currentSpace, panes, viewedRoot } from '@cadflow/contracts/layout';
import { codeFile, readCodeFile, writeCodeFile } from './code-file.ts';
import { mostHighlights, type Picture, pictures, viewNames } from './looking.ts';
import {
  aKindOf,
  bodies,
  type Body,
  chosen,
  isOn,
  featureNames,
  featuresOf,
  type Hands,
  idOf,
  itemLine,
  itemsOf,
  mateStates,
  mustBe,
  mustEdit,
  orNull,
  placeOf,
  pointText,
  problemLines,
  selected,
  sizeOf,
  some,
  stateOf,
  whatChanged,
} from './reading.ts';
import { Refs, round, withIds } from './refs.ts';
import { isDocumentList, isSignIn, ToolError } from './session.ts';

export type Answer = string | { text: string; pictures: Picture[] };

export interface Tool {
  description: string;
  args: z.ZodObject;
  /** Whether it changes nothing in the person's document. */
  reads: boolean;
  run: (hands: Hands, args: never) => Promise<Answer>;
}

const tool = <S extends z.ZodRawShape>(
  description: string,
  shape: S,
  run: (hands: Hands, args: z.infer<z.ZodObject<S>>) => Promise<Answer>,
  options: { changes?: true } = {},
): Tool => ({
  description,
  args: z.strictObject(shape),
  reads: !options.changes,
  // What a tool reads is of the tab it was asked about, all of it.
  run: ('tab' in shape && !options.changes ? (hands, args) => hands.session.here(() => run(hands, args)) : run) as Tool['run'],
});

const tab = z.string().optional().describe('The document tab to work in, by its name or id: cadflow goes to it first. Left out, the one you worked in last');
const point = z.tuple([z.number(), z.number(), z.number()]);
const names = z.array(z.string()).min(1);
const changed = { changes: true } as const;

/** The sizes of parts are read one part at a time, so a big model leaves them out. */
const mostSized = 20;

const parameterLine = ({ id, name, kind, options, items }: FeatureTypeParameter): string =>
  `${id} (${name}): ${kind}${options ? `, one of ${options.map((each) => each.id).join(' | ')}` : ''}${items ? `, each item { ${items.map(parameterLine).join('; ')} }` : ''}`;

/** Every `{ id }` in what was read, with the name the agent calls it by. */
async function withNames(hands: Hands, info: DocumentInfo, value: unknown): Promise<unknown> {
  const found = new Set<string>();
  const look = (each: unknown): void => {
    if (typeof each !== 'object' || each === null) return;
    if ('id' in each && typeof each.id === 'string') found.add(each.id);
    Object.values(each).forEach(look);
  };
  look(value);
  if (found.size === 0) return value;
  const ids = [...found];
  const items = await hands.session.call('cadflow.partStudio.geometry', { ids });
  const nameOf = new Map(ids.flatMap((id, i) => (items[i] ? [[id, hands.refs.name(info.elementId, items[i])]] : [])));
  const swap = (each: unknown): unknown => {
    if (Array.isArray(each)) return each.map(swap);
    if (typeof each !== 'object' || each === null) return each;
    return Object.fromEntries(Object.entries(each).map(([key, one]) => [key, key === 'id' && typeof one === 'string' ? (nameOf.get(one) ?? one) : swap(one)]));
  };
  return swap(value);
}

/** The ids of an item, its edges and its corners: two items touch when they share one. */
function reachOf(item: Item, { edges }: PartGeometry): Set<string> {
  const mine = edges.filter(({ id, faces }) => id === item.id || faces.includes(item.id));
  return new Set([item.id, ...mine.flatMap(({ id, vertices }) => [id, ...vertices])]);
}

const directions: Record<string, Point> = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };
const direction = z.enum(Object.keys(directions) as [string, ...string[]]);
const along = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const away = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** The box an item fills. */
const boxOf = (item: Item): [Point, Point] | undefined => (item.kind === 'vertex' ? item.point && [item.point, item.point] : item.box);
/** How far a point is from a box, and 0 inside it. */
const awayFrom = (from: Point, [low, high]: [Point, Point]) => Math.hypot(...from.map((at, i) => Math.max(low[i]! - at, 0, at - high[i]!)));
const middle = ([low, high]: [Point, Point]) => low.map((at, i) => (at + high[i]!) / 2) as Point;

/** The declaration of `name` in the API's types, with its comment. */
function declarationOf(types: string, name: string): string | null {
  if (!/^\w+$/.test(name)) return null;
  const lines = types.split('\n');
  const at = lines.findIndex((line) => new RegExp(`^export (type|interface) ${name}\\b`).test(line));
  if (at < 0) return null;
  let from = at;
  if (lines[at - 1]?.trim() === '*/') while (from > 0 && !lines[--from]!.startsWith('/**'));
  const next = lines.findIndex((line, i) => i > at && /^(\/\*\*|export |declare )/.test(line));
  return lines
    .slice(from, next < 0 ? undefined : next)
    .join('\n')
    .trim();
}

/**
 * What a step that was made did, or why cadflow cannot say. It was made either way, and an agent
 * told of an error would make it again.
 */
const reported = ({ session }: Hands, what: () => Promise<string>) =>
  session
    .here(what)
    .catch(
      (error: unknown) =>
        `It was made, so do not make it again. cadflow could not read what is different: ${error instanceof Error ? error.message : String(error)} outline says what is there now.`,
    );

/**
 * What `work` answers, or an error once Onshape has taken longer than any document does: cadflow itself
 * waits without an end. `work` hears when its time is up, and does nothing more then but clean up.
 */
async function inTime<T>(work: (late: AbortSignal) => Promise<T>): Promise<T> {
  const late = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const up = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new ToolError(
        'timed-out',
        'Onshape did not open the document in two minutes, so you do not work in it. Ask the person whether Onshape opens it for them, or call open again.',
      );
      late.abort(error);
      reject(error);
    }, 120_000);
  });
  return Promise.race([work(late.signal), up]).finally(() => clearTimeout(timer));
}

/** What an address in Onshape names: a document, a workspace (w) or saved version (v) of it, a tab of that, and the tab's configuration. */
function addressOf(url: string) {
  const { protocol, hostname, pathname, searchParams } = new URL(url);
  const [, documentId, kind, where, element] = /^\/documents\/(\w+)(?:\/([wv])\/(\w+))?(?:\/e\/(\w+))?\/?$/.exec(pathname) ?? [];
  if (protocol !== 'https:' || !/(^|\.)onshape\.com$/.test(hostname) || !documentId) return null;
  return { hostname, documentId, kind, where, element, configuration: searchParams.get('configuration') };
}

/**
 * The tabs that are still the agent's to move and close, of those it opened, each by the document it
 * opened there: the tab still shows that document, or the page Onshape shows in place of one it does
 * not open, and no pane on screen shows the tab.
 */
async function ownTabs({ session }: Hands, opened: ReadonlyMap<number, string> = session.opened): Promise<Tab[]> {
  const { tabs } = await session.run(tabsList, {});
  const { layout } = await session.run(layoutGet, {});
  const onScreen = panes(viewedRoot(currentSpace(layout))).map(({ active }) => active);
  return tabs.filter(({ id, url }) => {
    const documentId = opened.get(id);
    return documentId !== undefined && !onScreen.includes(id) && (addressOf(url)?.documentId === documentId || isSignIn(url) || isDocumentList(url));
  });
}

const numbered = (lines: string[], from: number) => lines.map((line, i) => `${from + i}\t${line}`).join('\n');

export const tools: Record<string, Tool> = {
  outline: tool(
    'Where you are and what is there: the document, its tabs and units, then the features and parts of a Part Studio, the instances and mates of an Assembly, or the variables of a Variable Studio. Call it first, and again when the person may have changed something. The first time, it takes the document on their screen.',
    {
      tab,
      onScreen: z
        .boolean()
        .default(false)
        .describe('Go to the document on the person\'s screen and work there from now on, as when they say "this document". Not with tab'),
    },
    async (hands, { tab: named, onScreen }) => {
      if (onScreen && named !== undefined) throw new ToolError('invalid-args', 'Give tab or onScreen, not both.');
      const { session } = hands;
      const info = await (onScreen ? session.toScreen() : named === undefined ? session.settle() : session.at(named));
      const units = await session.call('cadflow.document.units', {});
      const lines = [
        `${info.elementName}, ${aKindOf(info)} of the document ${await session.call('cadflow.document.name', {})}${info.versionId !== null ? ' (a saved version, read only)' : info.canEdit ? '' : ' (read only)'}`,
        `The person's units: ${units.length}, ${units.angle}, ${units.mass}. Numbers here are in millimeters and degrees.`,
        `Tabs: ${(await session.call('cadflow.document.tabs', {})).map(({ name, type }) => `${name} (${type})`).join(', ')}`,
      ];
      if (info.place === 'partStudio') {
        const features = await featuresOf(hands);
        const parts = await session.call('cadflow.partStudio.parts', {});
        lines.push(
          `\nFeatures, in order (${features.length}):`,
          ...some(
            features.map(({ name, type, state }) => `${name}: ${type}${state === 'ok' ? '' : `, ${state}`}`),
            200,
            'read_code has them all.',
          ),
          `\nParts (${parts.length}):`,
        );
        for (const { name, id, material, hidden } of parts) {
          const size = parts.length <= mostSized ? `: ${sizeOf(await orNull(session.call('cadflow.partStudio.partGeometry', { part: id })))}` : '';
          lines.push(`${name} (${id})${size}${material ? `, ${material.name}` : ''}${hidden ? ', hidden' : ''}`);
        }
        const found = await orNull(session.call('cadflow.partStudio.problems', {}));
        if (!found) lines.push('\nProblems: cadflow could not read them.');
        else if (found.problems.length > 0) lines.push('\nProblems:', ...problemLines(found.problems));
      } else if (info.place === 'assembly') {
        const { instances, mates, relations } = await session.call('cadflow.assembly.tree', {});
        const row = (each: (typeof instances)[number], depth: number): string[] => [
          `${'  '.repeat(depth)}${each.name} (${idOf(each)}): ${placeOf(each)}`,
          ...(each.instances ?? []).flatMap((inner) => row(inner, depth + 1)),
        ];
        const rows = instances.flatMap((each) => row(each, 0));
        const nameOf = new Map(instances.map(({ id, name }) => [id, name]));
        const held = await mateStates(hands, mates);
        lines.push(
          `\nInstances (${rows.length}):`,
          ...some(rows, 200, 'find and measure take any of them by name.'),
          `\nMates (${mates.length}):`,
          ...some(
            mates.map(
              (mate) =>
                `${mate.name}: ${mate.type} between ${mate.instances.map((id) => (id === null ? 'the Assembly' : (nameOf.get(id) ?? id))).join(' and ')}: ${held.get(mate.id)}`,
            ),
            200,
            '',
          ),
          ...(relations.length > 0 ? [`Relations: ${relations.map(({ name, type }) => `${name} (${type})`).join(', ')}`] : []),
        );
      } else if (info.place === 'variableStudio') {
        const variables = await session.call('cadflow.variableStudio.variables', {});
        lines.push(`\nVariables (${variables.length}):`, ...variables.map(({ name, type, expression }) => `#${name} = ${expression} (${type})`));
      } else if (info.place === 'featureStudio') lines.push('\nread_code reads its code.');
      return lines.join('\n');
    },
  ),

  open: tool(
    "Opens an Onshape document by a link the person gives you, and works in it from now on, in the tab the link names. A link to a saved version works too, to read only. It leaves the person's tabs and screen as they are, also when they have the document open: it opens in a tab of your own that waits in the tab strip, or goes on in the one you opened for it before, unless the person looks at that one.",
    { url: z.url().describe('Such as https://cad.onshape.com/documents/…/w/…/e/…, with /v/… for a saved version, or with the document alone') },
    async (hands, { url }) => {
      const { session } = hands;
      const to = addressOf(url);
      if (!to)
        throw new ToolError(
          'invalid-args',
          'That is not the address of an Onshape document, or of a workspace or saved version of one, such as https://cad.onshape.com/documents/…/w/…/e/….',
        );
      const { documentId, kind, where, element, configuration } = to;
      // Onshape opens the main workspace in place of one that is not there, and says so only on the screen.
      const itself = (info: DocumentInfo) => {
        const opened = kind === 'v' ? info.versionId : info.versionId === null ? info.workspaceId : null;
        if (info.documentId !== documentId || (kind && opened !== where))
          throw new ToolError('not-found', `The document has no such ${kind === 'v' ? 'saved version' : 'workspace'}. Ask the person for another link.`);
      };
      const { tabs } = await session.run(tabsList, {});
      const mine = (await ownTabs(hands)).flatMap(({ id, url: shown }) => {
        const at = addressOf(shown);
        const same = at?.hostname === to.hostname && at.documentId === documentId && at.kind === kind && at.where === where;
        return at && kind && same ? [{ id, ...at }] : [];
      });
      // Only the whole link shows a configuration at an element the tab is not at.
      const reused =
        mine.find((at) => at.element === element && at.configuration === configuration) ?? mine.find((at) => at.element !== element && configuration === null);
      const info = await inTime(async (late) => {
        const work = (id: number) => {
          // Its page can take long to answer, and the person may come to the tab meanwhile.
          const mayMove = async () => {
            if (!(await ownTabs(hands)).some((each) => each.id === id))
              throw new ToolError('moved', 'The person came to the tab you were opening it in, so it was left as it is. Call open again, which opens another.');
          };
          return session.work(id, { check: itself, mayMove, element, late });
        };
        if (reused) return work(reused.id);

        const { tab: made, place } = await session.run(tabsOpen, { url, background: true });
        session.opened.set(made.id, documentId);
        const close = async () => {
          // Forgotten first, so that it closes once, and an open after this one does not go on in it.
          if (!session.opened.delete(made.id)) return;
          const [own] = await ownTabs(hands, new Map([[made.id, documentId]]));
          // The agent works in it if it took it from the person's screen meanwhile.
          if (own && session.tab !== made.id) await session.run(tabsClose, { id: made.id });
        };
        const tooLate = () => void close().catch(() => {});
        late.addEventListener('abort', tooLate);
        try {
          late.throwIfAborted();
          if (place === undefined) throw new ToolError('failed', 'The page did not load. Ask the person whether they are online, then call open again.');
          return await work(made.id);
        } catch (error) {
          const code = error instanceof ToolError ? error.code : '';
          // The person signs in there, so one such tab stays.
          if (code !== 'signed-out' || tabs.some((each) => isSignIn(each.url))) await close().catch(() => {});
          if (code !== 'no-document') throw error;
          throw new ToolError(
            'not-found',
            "Onshape could not open that document: it does not exist, or the person's account may not see it. Ask them for another link.",
          );
        }
      });
      return `Working in ${info.elementName}, ${aKindOf(info)}${info.versionId !== null ? ' of a saved version, to read only' : ''}. outline says what is there.`;
    },
  ),

  close: tool(
    'Closes the tab of cadflow you work in, once you are done with its document. Only a tab that open made for you, and that the person is not looking at: the others are theirs.',
    {},
    async (hands) => {
      const { session } = hands;
      const { elementName } = await session.inDocument();
      const id = session.tab!;
      if (!(await ownTabs(hands)).some((each) => each.id === id))
        throw new ToolError(
          'not-yours',
          `The tab at ${elementName} is not yours to close: you did not open it, or cadflow started again since, or the person is looking at it. Leave it to them.`,
        );
      await session.run(tabsClose, { id });
      session.opened.delete(id);
      return `Closed the tab at ${elementName}. Call open, or outline with onScreen: true, before you go on.`;
    },
  ),

  read_feature: tool(
    "One feature's parameters as change takes them, or a sketch's plane, entities and constraints. Faces and edges it holds have names such as F3, for your other calls.",
    { feature: z.string().describe('Its name in the feature list, or its id'), tab },
    async (hands, { feature, tab: named }) => {
      const info = await hands.session.at(named);
      mustBe(info, 'partStudio');
      const rows = (await featuresOf(hands)).filter(({ id, name }) => id === feature || name === feature);
      if (rows.length !== 1)
        throw new ToolError(
          'not-found',
          rows.length === 0
            ? `No feature is named ${feature}. outline lists them.`
            : `${rows.length} features are named ${feature}. Give an id: ${rows.map(({ id }) => id).join(', ')}.`,
        );
      const { id, type } = rows[0]!;
      const read = await hands.session.call(type === 'newSketch' ? 'cadflow.partStudio.sketch' : 'cadflow.partStudio.feature', { id });
      if ('entities' in read) {
        const { plane, entities, constraints } = read;
        const list = (each: unknown[]) =>
          some(
            each.map((one) => JSON.stringify(one)),
            150,
            'read_code shows the rest.',
          );
        return [
          `${read.name} (${id}), a sketch. Its [a, b] is at origin + a * x + b * y: ${JSON.stringify(plane)}`,
          `Entities (${entities.length}):`,
          ...list(entities),
          `Constraints (${constraints.length}):`,
          ...list(constraints),
        ].join('\n');
      }
      const set = Object.entries((await withNames(hands, info, read.parameters)) as object).filter(
        ([, value]) => value !== false && value !== '' && !(Array.isArray(value) && value.length === 0),
      );
      return [
        `${read.name} (${id}), ${read.type}, ${read.state}`,
        ...set.map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
        'Left out: what is false or empty.',
      ].join('\n');
    },
  ),

  read_code: tool(
    "FeatureScript, with line numbers: a Feature Studio's code and what Onshape's compiler says of it, or the code Onshape makes of a Part Studio's features. Read a Feature Studio before you change it with write_code.",
    {
      tab,
      from: z.int().min(1).default(1).describe('The first line'),
      lines: z.int().min(1).max(500).default(300).describe('How many lines'),
      find: z.string().optional().describe('Show only the lines that hold this text, from the first line on'),
    },
    async (hands, { tab: named, from, lines: most, find }) => {
      const info = await hands.session.at(named);
      mustBe(info, 'featureStudio', 'partStudio');
      const studio = info.place === 'featureStudio' ? await hands.session.call('cadflow.featureStudio.read', {}) : null;
      const text = (studio?.text ?? (await hands.session.call('cadflow.partStudio.source', {}))).replaceAll('\r\n', '\n');
      if (studio) hands.versions.set(info.elementId, studio.version);
      const all = text.split('\n');
      const shown =
        find === undefined
          ? numbered(all.slice(from - 1, from - 1 + most), from)
          : some(
              all.flatMap((line, i) => (i >= from - 1 && line.includes(find) ? [`${i + 1}\t${line}`] : [])),
              most,
              'Search from a later line.',
            ).join('\n');
      const says = studio
        ? studio.problems.length > 0
          ? ["Onshape's compiler says:", ...problemLines(studio.problems, { elementId: info.elementId, text })]
          : ["Onshape's compiler finds no problem.", ...(studio.committed ? [] : ['It is not committed, so Part Studios still use the text committed before.'])]
        : [];
      return [`${info.elementName}, ${all.length} lines`, ...says, '', shown].join('\n');
    },
  ),

  save_code: tool(
    "Saves a Feature Studio's whole code in a .fs file on this computer, without the code passing through you. It replaces what the file holds, edits you made there too: to keep those, save to another file and bring the two together. Its folder must be there.",
    { tab, file: codeFile.describe('The full path of the .fs file') },
    async ({ session, versions }, { tab: named, file }) => {
      // Written only once the person is known to have stayed, or the file could get another studio's code.
      const { info, text, version } = await session.here(async () => {
        const at = await session.at(named);
        mustBe(at, 'featureStudio');
        const read = await session.call('cadflow.featureStudio.read', {});
        return { info: at, text: read.text.replaceAll('\r\n', '\n'), version: read.version };
      });
      writeCodeFile(file, text);
      // Read only now: write_code goes over code the agent has, and a save that failed gave it none.
      versions.set(info.elementId, version);
      return `Saved ${info.elementName}, ${text.split('\n').length} lines, in ${file}.`;
    },
    changed,
  ),

  write_code: tool(
    "Writes a Feature Studio's code and answers what Onshape's compiler says of it. Code without an error is committed at once, so its features can be added and those already in Part Studios use it. Code with an error is kept in the studio and not committed: fix it and write again. Change code that is there with edits, after read_code.",
    {
      studio: z.string().describe("The Feature Studio's tab, by name or id. A new one is made when no tab has the name"),
      text: z
        .string()
        .optional()
        .describe(
          'The whole code, in place of what is there. Not with edits. The first two lines name the FeatureScript version: take those read_code gives for a Part Studio',
        ),
      edits: z
        .array(z.strictObject({ old: z.string().min(1), new: z.string() }))
        .min(1)
        .optional()
        .describe('Replacements, in order. Each old text must stand in the code exactly once'),
      file: codeFile.optional().describe('A .fs file that holds the whole code, by its full path, in place of text'),
    },
    async (hands, { studio, text, edits, file }) => {
      if ([text, edits, file].filter((each) => each !== undefined).length !== 1) throw new ToolError('invalid-args', 'Give text, edits or file, one of them.');
      const { session, versions } = hands;
      mustEdit(await session.inDocument());
      const whole = file === undefined ? text : readCodeFile(file);
      const tabs = await session.call('cadflow.document.tabs', {});
      const called = tabs.filter(({ name, elementId }) => name === studio || elementId === studio);
      const studios = called.filter(({ type }) => type === 'featureStudio');
      // Refused before cadflow goes to it, so your tab stays where it is.
      if (called.length > 0 && studios.length === 0)
        throw new ToolError('wrong-place', `${studio} is not a Feature Studio. Give the name of one, or a new name.`);
      if (studios.length === 0 && edits)
        throw new ToolError(
          'not-found',
          `There is no Feature Studio ${studio} to edit. There is ${tabs.flatMap(({ name, type }) => (type === 'featureStudio' ? [name] : [])).join(', ') || 'none'}. Give text to make a new one.`,
        );
      const made = studios.length > 0 ? null : await session.call('cadflow.document.addFeatureStudio', { name: studio });
      const write = async () => {
        const info = await session.at(made?.elementId ?? (studios.length === 1 ? studios[0]!.elementId : studio));
        mustBe(info, 'featureStudio');
        const now = await session.call('cadflow.featureStudio.read', {});
        if (!made && versions.get(info.elementId) !== now.version)
          throw new ToolError(
            'stale',
            file === undefined
              ? versions.has(info.elementId)
                ? 'The code changed since you read it. Call read_code, then write again.'
                : 'Read the code first with read_code, so nothing in it is lost.'
              : `${versions.has(info.elementId) ? 'The code in Onshape changed since you read it.' : 'You have not read the code in Onshape yet.'} Call save_code with another .fs file, bring what is new there into ${file}, then write again.`,
          );
        let text = whole ?? now.text.replaceAll('\r\n', '\n');
        for (const [i, { old, new: next }] of (edits ?? []).entries()) {
          const times = text.split(old).length - 1;
          if (times !== 1) throw new ToolError('not-found', `The old text of edit ${i + 1} is in the code ${times} times, not once. Nothing was written.`);
          text = text.replace(old, () => next);
        }
        const { version, committed, problems } = await session.call('cadflow.featureStudio.write', { text, version: now.version, tab: info.elementId });
        versions.set(info.elementId, version);
        return [
          committed ? `Written to ${info.elementName} and committed.` : `Written to ${info.elementName}, and not committed: it has an error.`,
          ...problemLines(problems, { elementId: info.elementId, text }),
        ].join('\n');
      };
      return write().catch((error: unknown) => {
        if (!made || !(error instanceof ToolError || error instanceof CadflowError)) throw error;
        throw new ToolError(error.code, `${error.message} The Feature Studio ${studio} was made: call read_code on it before you write again.`);
      });
    },
    changed,
  ),

  find: tool(
    'Finds faces, edges or vertices of parts by what they are, and gives each a name such as F3 that your other calls take. Each comes with its numbers, the part it is on and the feature that made it, and a face with the box it fills. Narrow it down rather than list everything.',
    {
      kind: z.enum(['face', 'edge', 'vertex']).default('face'),
      in: names.optional().describe('Only in these parts, or instances in an Assembly, by name or id. A sub-assembly stands for every part in it'),
      shape: z.enum(['plane', 'cylinder', 'cone', 'sphere', 'torus', 'line', 'circle', 'other']).optional().describe("A face's surface or an edge's curve"),
      hole: z.boolean().optional().describe('For cylinders: true for holes, false for bosses and shafts'),
      radius: z.number().positive().optional().describe('In millimeters'),
      facing: direction
        .optional()
        .describe('For flat faces, the way they face, out of the part. For round faces, lines and circles, the axis they run along, either way'),
      madeBy: z.string().optional().describe('The name or id of the feature that made it'),
      touching: z.string().optional().describe('The name of a face, edge or vertex it must share an edge or a corner with, such as F3'),
      near: point.optional().describe('Nearest to this point first, by the box each fills'),
      limit: z.int().min(1).max(100).default(25),
      tab,
    },
    async (hands, { kind, in: within, shape, hole, radius, facing, madeBy, touching, near, limit, tab: named }) => {
      const info = await hands.session.at(named);
      const all = chosen(await bodies(hands, info), within);
      const features = await featureNames(hands, info);
      const beside = touching === undefined ? undefined : (await itemsOf(hands, info, [touching])).get(touching)!;
      const way = facing === undefined ? undefined : directions[facing]!;
      const found: { item: Item; on: string; box: ReturnType<typeof boxOf>; far: [number, number] }[] = [];
      for (const body of all) {
        const geometry = await body.read();
        const { faces, edges, vertices } = geometry;
        const list: Item[] = kind === 'face' ? faces : kind === 'edge' ? edges : vertices;
        const its = beside && isOn(beside, body, geometry) ? reachOf(beside, geometry) : undefined;
        for (const item of list) {
          if (shape !== undefined && (item.kind === 'face' ? item.surface : item.kind === 'edge' ? item.curve : undefined) !== shape) continue;
          if (hole !== undefined && (item.kind !== 'face' || item.hole !== hole)) continue;
          if (radius !== undefined && (item.kind === 'vertex' || item.radius === undefined || Math.abs(item.radius - radius) > 0.005)) continue;
          if (madeBy !== undefined && item.feature !== madeBy && features.get(item.feature ?? '') !== madeBy) continue;
          if (way) {
            const flat = item.kind === 'face' && item.normal;
            const line =
              item.kind === 'edge' && item.from && item.to
                ? (item.to.map((to, i) => (to - item.from![i]!) / (away(item.from!, item.to!) || 1)) as Point)
                : undefined;
            const axis = item.kind === 'vertex' ? undefined : (item.axis ?? line);
            if (flat ? along(flat, way) < 0.9999 : !axis || Math.abs(along(axis, way)) < 0.9999) continue;
          }
          if (beside && (!its || item.id === beside.id || ![...reachOf(item, geometry)].some((id) => its.has(id)))) continue;
          const box = boxOf(item);
          found.push({ item, on: body.name, box, far: near && box ? [awayFrom(near, box), away(middle(box), near)] : [Infinity, Infinity] });
        }
      }
      if (near) found.sort((a, b) => a.far[0] - b.far[0] || a.far[1] - b.far[1] || 0);
      if (found.length === 0 && madeBy !== undefined && !features.has(madeBy) && ![...features.values()].includes(madeBy))
        throw new ToolError(
          'not-found',
          info.place === 'assembly'
            ? `cadflow has not seen a feature ${madeBy}. Call outline on the Part Studio it is in first: an Assembly does not name the features of its parts.`
            : `No feature is named ${madeBy}. outline lists them.`,
        );
      if (found.length === 0) return `No ${kind} fits, of ${all.length} ${all.length === 1 ? 'part' : 'parts'} looked at.`;
      return [
        `${found.length} found.`,
        ...some(found, limit, 'Narrow the search, or raise limit.', ({ item, on, box, far }) =>
          itemLine(hands.refs.name(info.elementId, item), item, features, {
            on,
            ...(item.kind === 'face' && box ? { box } : {}),
            ...(far[0] < Infinity ? { away: round(far[0]) } : {}),
          }),
        ),
      ].join('\n');
    },
  ),

  measure: tool(
    "Onshape's own measurements. items measures one face, edge or vertex, or between two: distances with the points they run between, angles, lengths, diameters, areas. parts gives volume, mass, center of mass and size. Measure what a number depends on instead of reading it off a picture.",
    {
      items: names.max(2).optional().describe('Names such as F3 and E7'),
      parts: names.optional().describe('Parts, or instances in an Assembly, by name or id'),
      tab,
    },
    async (hands, { items, parts, tab: named }) => {
      if (!items && !parts) throw new ToolError('invalid-args', 'Give items, parts or both.');
      const info = await hands.session.at(named);
      const lines: string[] = [];
      if (items) {
        const held = [...(await itemsOf(hands, info, items)).values()];
        const read =
          info.place === 'assembly'
            ? await hands.session.call('cadflow.assembly.measure', { entities: held })
            : await hands.session.call('cadflow.partStudio.measure', { ids: held.map(({ id }) => id) });
        lines.push(
          ...read.map((each) => `${each.type}: ${round(each.value)}${'from' in each ? ` from ${pointText(each.from)} to ${pointText(each.to)}` : ''}`),
        );
      }
      if (parts) {
        const all = chosen(await bodies(hands, info), parts);
        const massOf = async (of: Body[]) => {
          const { mass, volume, area, centroid, withoutMaterial } =
            info.place === 'assembly'
              ? await hands.session.call('cadflow.assembly.massProperties', { instances: of.map(({ as }) => as) })
              : await hands.session.call('cadflow.partStudio.massProperties', { parts: of.map(({ id }) => id) });
          const without = of.filter(({ id }) => withoutMaterial.includes(id)).map(({ name }) => name);
          const weight = mass === null ? `no mass, as no material is set on ${without.join(', ')}` : `mass ${round(mass)} kg`;
          return `volume ${round(volume)} mm3, area ${round(area)} mm2, ${weight}, center ${pointText(centroid)}`;
        };
        for (const body of all) lines.push(`${body.name}: ${sizeOf(await body.read())}${all.length <= mostSized ? `, ${await massOf([body])}` : ''}`);
        if (all.length > 1) lines.push(`Together: ${await massOf(all)}`);
      }
      return lines.join('\n') || 'Onshape measures nothing there.';
    },
  ),

  look: tool(
    "Pictures of the model, each from a camera of its own with a caption that says which way the axes run. It works in a tab that is not on screen too, and the person's view stays where it is. Look after each change that matters, and check numbers with measure.",
    {
      views: z.array(z.enum(viewNames)).min(1).max(viewNames.length).default(['isometric', 'front', 'top', 'right']),
      parts: names.optional().describe('Show only these parts or instances, by name or id'),
      sketches: z.boolean().default(false).describe('In a Part Studio, show the sketches, planes and mate connectors too. Not with parts'),
      highlight: names.max(mostHighlights).optional().describe('Names such as F3 to color, each in a color the caption gives'),
      closeUp: z
        .strictObject({
          on: z.string().optional().describe('A name such as F3'),
          at: point.optional(),
          size: z.number().positive().describe('How many millimeters the picture shows from top to bottom'),
        })
        .optional()
        .describe('Look closely at one place, by a name or a point'),
      section: z
        .strictObject({ at: point, remove: direction })
        .optional()
        .describe('Cut the model at a point, square to a direction, and take away the side toward it. To see inside from the front, remove -y'),
      tab,
    },
    async (hands, { views, parts, sketches, highlight, closeUp, section, tab: named }) => {
      const info = await hands.session.at(named);
      mustBe(info, 'partStudio', 'assembly');
      if (parts && sketches) throw new ToolError('invalid-args', 'Give parts or sketches, not both.');
      const items = await itemsOf(hands, info, [...new Set([...(highlight ?? []), ...(closeUp?.on ? [closeUp.on] : [])])]);
      let at = closeUp?.at;
      if (closeUp?.on) {
        const box = boxOf(items.get(closeUp.on)!);
        if (!box) throw new ToolError('not-found', `cadflow does not know where ${closeUp.on} is. Give a point with at.`);
        at = middle(box);
      }
      if (closeUp && !at) throw new ToolError('invalid-args', 'Say what to look at closely, with on or at.');
      // Planes and sketches reach far past a small part, which would leave it a speck in its own picture.
      const visible =
        info.place === 'partStudio' && !sketches && !parts
          ? (await hands.session.call('cadflow.partStudio.parts', {})).filter(({ hidden }) => !hidden).map(({ id }) => id)
          : [];
      const only = parts ? chosen(await bodies(hands, info), parts).map(({ as }) => as) : visible.length > 0 ? visible : undefined;
      const taken = await pictures(hands, info, {
        views,
        parts: only,
        highlight: new Map((highlight ?? []).map((name) => [name, items.get(name)!])),
        closeUp: closeUp && { at: at!, size: closeUp.size },
        section: section && { point: section.at, normal: directions[section.remove]!.map((n) => -n) as Point },
      });
      return {
        text: `${info.elementName}${section ? `, cut at ${pointText(section.at)}, with the ${section.remove} side taken away` : ''}`,
        pictures: taken,
      };
    },
  ),

  selection: tool(
    'What the person has selected on their screen, with names such as F3 for your other calls. Use it when they say "this face" or "here". It reads the tab on their screen, which must show the document you work in.',
    {},
    (hands) =>
      hands.session.onScreen(async (info, own) => {
        mustBe(info, 'partStudio', 'assembly');
        const items = await hands.session.call('cadflow.selection.items', {});
        if (items.length === 0) return `Nothing is selected in ${info.elementName}, on their screen.`;
        const lines = await selected(hands, info, items);
        if (info.elementId !== own.elementId) lines.push(`These are in ${info.elementName}, and you work in ${own.elementName}: give tab with their names.`);
        return lines.join('\n');
      }),
  ),

  feature_types: tool(
    "The kinds of feature this Part Studio can add, Onshape's own and custom ones. search lists them. type gives one's parameters, which change takes.",
    { search: z.string().default('').describe('Text in the name or type'), type: z.string().optional().describe('Such as extrude, or a custom feature'), tab },
    async (hands, { search, type, tab: named }) => {
      mustBe(await hands.session.at(named), 'partStudio');
      const all = await hands.session.call('cadflow.partStudio.featureTypes', {});
      const from = (each: (typeof all)[number]) => (each.from ? `, custom, from ${each.from.name ?? each.from.elementId}` : '');
      if (type !== undefined) {
        const found = all.filter((each) => each.type === type);
        if (found.length === 0) throw new ToolError('not-found', `No feature has the type ${type}. Look for it with search.`);
        return found.map((each) => [`${each.type} (${each.name}${from(each)})`, ...each.parameters.map(parameterLine)].join('\n')).join('\n\n');
      }
      const found = all.filter((each) => `${each.type} ${each.name}`.toLowerCase().includes(search.toLowerCase()));
      return found.map((each) => `${each.type} (${each.name}${from(each)})`).join('\n') || 'None fits.';
    },
  ),

  reference: tool(
    "What change takes, from cadflow's own documentation. Change and SketchEntity, SketchConstraint, NewFeature, Geometry, ParameterValue for a Part Studio; AssemblyChange, Connector, MateSettings, InsertSource, InstanceEntity for an Assembly; VariableStudioChange. Read the one you need before your first change of its kind.",
    { names },
    async ({ session }, { names: wanted }) => {
      const { text } = await session.run(docsRead, { file: 'cadflow.d.ts' });
      const found = wanted.map((name) => declarationOf(text, name) ?? `There is no ${name}.`).join('\n\n');
      const more = [...new Set(found.match(/\b[A-Z][a-z]\w+\b/g))].filter((name) => !wanted.includes(name) && declarationOf(text, name) !== null);
      return more.length > 0 ? `${found}\n\nAsk here too for ${more.join(', ')}.` : found;
    },
  ),

  table: tool(
    "Reads a custom table from a Feature Studio on this Part Studio, with what it printed and what went wrong. Without type, lists the tables. Write a table with defineTable to work out from the model anything the other tools don't.",
    {
      type: z.string().optional(),
      from: z.string().optional().describe('Its Feature Studio, when several have the type'),
      parameters: z.record(z.string(), z.union([z.boolean(), z.string()])).optional(),
      tab,
    },
    async (hands, { type, from, parameters, tab: named }) => {
      mustBe(await hands.session.at(named), 'partStudio');
      if (type === undefined) {
        const types = await hands.session.call('cadflow.partStudio.tableTypes', {});
        return (
          types
            .map((each) =>
              [`${each.type} (${each.name}), from ${each.from.name ?? each.from.elementId}`, ...each.parameters.map((one) => `  ${parameterLine(one)}`)].join(
                '\n',
              ),
            )
            .join('\n') || 'There is no custom table.'
        );
      }
      const {
        tables,
        console: printed,
        problems,
      } = await hands.session.call('cadflow.partStudio.table', { type, ...(from ? { from } : {}), ...(parameters ? { parameters } : {}) });
      return [
        ...tables.flatMap(({ title, columns, rows }) => [
          title,
          columns.map(({ name }) => name).join(' | '),
          ...some(
            rows.map((row) => columns.map(({ id }) => String(row[id] ?? '').replaceAll(/\s+/g, ' ')).join(' | ')),
            200,
            '',
          ),
          '',
        ]),
        ...(printed ? ['Printed:', printed] : []),
        ...problemLines(problems),
      ].join('\n');
    },
  ),

  change: tool(
    [
      'Changes the Part Studio, Assembly or Variable Studio as one step: all of it happens, or none does, and one undo takes it back. It answers what is new, the faces it made, and any problem.',
      'Each change is an object with one kind. For a Part Studio: { sketch: { on: { plane: "top" } or { id: "F3" }, name, ref, entities: [{ rectangle: "r", from: [0, 0], to: [40, 20] }, { circle: "c", center: [10, 10], radius: 3 }], constraints: [{ diameter: "c", value: "6 mm" }] } }, { add: { type: "extrude", name, ref, parameters: { entities: [{ sketchRegions: ref }], depth: "10 mm" } } }, { edit: "Extrude 1", parameters }, { rename, name }, { move, after }, { suppress }, { delete }, { part: "Part 1", name, material: { name: "Aluminum - 6061" }, color }.',
      'sketchRegions takes every region of the sketch, one inside another too, so cut a hole as a step of its own. A cut is an extrude with operationType: "REMOVE", and defaultScope: true for all parts it meets or booleanScope: [{ id: "JHD" }] for some, by the ids outline gives.',
      'For an Assembly: { insert: { from: "Part Studio 1", part: "Bracket", at: [0, 0, 0], ref } }, { fix: "Bracket <1>" }, { mate: { type: "fastened", name, between: [{ id: "F8", at: "centroid" }, { id: "F7", at: "centroid" }], flip: true } }. The two z axes of a mate point the same way: flip sets two faces against each other. A mate that solves can still hold a part the wrong way round: read its angle, and look.',
      'A face or edge goes in as { id: "F3" }, by its name from find. A feature is named by its name, its id, or the ref an earlier change in the step gave it. A length is an expression with its unit, such as "10 mm" or "#width / 2".',
      "feature_types gives a feature's parameters, and reference with Change, or AssemblyChange, gives everything else.",
    ].join('\n'),
    { changes: z.array(z.record(z.string(), z.json())).min(1), tab },
    async (hands, { changes, tab: named }) => {
      const { session } = hands;
      const info = await session.at(named);
      mustEdit(info);
      mustBe(info, 'partStudio', 'assembly', 'variableStudio');
      const items = await itemsOf(hands, info, Refs.namesIn(changes));
      const before = await orNull(stateOf(hands, info));
      const args = { changes: withIds(changes, items) as Change[], tab: info.elementId };
      // Reading the tab can take a while, and another workspace has its tabs by the same ids.
      await session.at();
      const { added, refs } = await session.call(`cadflow.${info.place as 'partStudio'}.change`, args);
      const by = Object.keys(refs).length > 0 ? `\nrefs: ${JSON.stringify(refs)}` : '';
      return `Done.\n${await reported(hands, () => whatChanged(hands, info, before, added))}${by}`;
    },
    changed,
  ),

  undo: tool(
    "Takes back the newest step of the tab, as Ctrl+Z does: a whole change of yours, or the person's own last step if that is newer. It answers what it took back.",
    { tab },
    async (hands, { tab: named }) => {
      const info = await hands.session.at(named);
      mustEdit(info);
      mustBe(info, 'partStudio', 'assembly', 'variableStudio');
      const before = await orNull(stateOf(hands, info));
      await hands.session.at();
      const { entries } = await hands.session.call('cadflow.onshape.undo', { tab: info.elementId });
      // Onshape's list says who made each entry, which here is the agent itself.
      return `Took back ${entries.map((entry) => entry.replace(/ \(outside control\)$/, '')).join(', ')}.\n${await reported(hands, () => whatChanged(hands, info, before, []))}`;
    },
    changed,
  ),
};
