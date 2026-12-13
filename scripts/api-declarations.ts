// Reads packages/api/cadflow.d.ts, the one source of the package api's reference. The file
// keeps a plain shape so this reader stays small: a doc comment, then an item on its own lines.
// Anything else is refused with its line, so the file cannot drift into a shape that is read wrong.

interface DocTag {
  name: string;
  text: string;
}

interface DocComment {
  text: string;
  tags: DocTag[];
}

interface Member {
  name: string;
  /** The member's line as written, such as `info(): Promise<DocumentInfo>;`. */
  signature: string;
  method: boolean;
  /** For a property, its type as written. */
  type?: string;
  doc: DocComment | null;
  line: number;
}

export interface ApiItem {
  kind: 'interface' | 'type';
  name: string;
  /** For a type, the whole declaration; for an interface, its first line. */
  signature: string;
  doc: DocComment | null;
  line: number;
  members: Member[];
}

interface ApiFunction {
  /** How a package calls it, such as `cadflow.view.turnTo`. */
  path: string;
  member: Member;
}

// Lines of prose, joined into paragraphs.
const prose = (parts: string[]) =>
  parts
    .join('\n')
    .trim()
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replaceAll(/\s*\n\s*/g, ' '))
    .join('\n\n');

function readDoc(lines: string[]): DocComment {
  const body = lines
    .join('\n')
    .replace(/^\s*\/\*\*/, '')
    .replace(/\*\/\s*$/, '')
    .split('\n')
    .map((line) => line.replace(/^\s*\* ?/, '').replace(/^\s+$/, ''));
  const text: string[] = [];
  const tags: { name: string; lines: string[] }[] = [];
  for (const line of body) {
    const tag = /^@(\w+)\s*(.*)$/.exec(line);
    if (tag) tags.push({ name: tag[1]!, lines: tag[2] ? [tag[2]] : [] });
    else if (tags.length > 0) tags.at(-1)!.lines.push(line);
    else text.push(line);
  }
  return {
    text: prose(text),
    tags: tags.map(({ name, lines: tagLines }) => ({ name, text: name === 'example' ? tagLines.join('\n').trim() : prose(tagLines) })),
  };
}

/** Reads the api file into its items, or throws naming the first line it does not understand. */
export function readDeclarations(source: string): ApiItem[] {
  const lines = source.replaceAll('\r\n', '\n').split('\n');
  const items: ApiItem[] = [];
  let doc: DocComment | null = null;
  let i = 0;
  const refuse = (why: string): never => {
    throw new Error(`packages/api/cadflow.d.ts, line ${i + 1}: ${why}`);
  };
  const takeDoc = () => {
    const start = i;
    while (!lines[i]!.includes('*/')) {
      i++;
      if (i >= lines.length) refuse('a doc comment never ends.');
    }
    return readDoc(lines.slice(start, i + 1));
  };

  for (; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('//') || trimmed === 'export {};') continue;
    if (trimmed.startsWith('/**')) {
      doc = takeDoc();
      continue;
    }
    if (trimmed === 'declare global {') {
      while (lines[i] !== '}') if (++i >= lines.length) refuse('declare global never ends.');
      doc = null;
      continue;
    }
    const type = /^export type (\w+)\b/.exec(line);
    if (type) {
      const start = i;
      while (!lines[i]!.trimEnd().endsWith(';')) if (++i >= lines.length) refuse('a type never ends with ;.');
      const signature = lines
        .slice(start, i + 1)
        .map((l) => l.trim())
        .join(' ');
      items.push({ kind: 'type', name: type[1]!, signature, doc, line: start + 1, members: [] });
      doc = null;
      continue;
    }
    const face = /^export interface (\w+)\b.*\{$/.exec(line);
    if (face) {
      const item: ApiItem = { kind: 'interface', name: face[1]!, signature: line.slice(0, -1).trim(), doc, line: i + 1, members: [] };
      doc = null;
      for (i++; lines[i] !== '}'; i++) {
        if (i >= lines.length) refuse(`interface ${item.name} never ends with a } on its own line.`);
        const inner = lines[i]!.trim();
        if (inner === '' || inner.startsWith('//')) continue;
        if (inner.startsWith('/**')) {
          doc = takeDoc();
          continue;
        }
        if (!inner.endsWith(';')) refuse('put each member on one line ending with ;.');
        // A name, or a quoted one such as an event's, then a method's type parameters, if any.
        const member = /^(?:readonly\s+)?(?:'([^']+)'|([A-Za-z_$][\w$]*))\??\s*(?:<[^(]*>)?\s*([(:])/.exec(inner);
        if (!member) refuse(`this is not a member cadflow's docs can read: ${inner}`);
        const method = member![3] === '(';
        // An overload has no doc comment of its own: it joins the method above it, as one more line.
        const above = item.members.at(-1);
        if (method && doc === null && above?.method && above.name === (member![1] ?? member![2])) {
          above.signature += `\n${inner}`;
          continue;
        }
        item.members.push({
          name: member![1] ?? member![2]!,
          signature: inner,
          method,
          ...(method ? {} : { type: inner.slice(inner.indexOf(':') + 1, -1).trim() }),
          doc,
          line: i + 1,
        });
        doc = null;
      }
      items.push(item);
      continue;
    }
    refuse(`this is not an item cadflow's docs can read: ${trimmed}`);
  }
  return items;
}

/** Every function a package can call, walking from the `Cadflow` interface. */
export function apiFunctions(items: ApiItem[]): ApiFunction[] {
  const byName = new Map(items.map((item) => [item.name, item]));
  const walk = (item: ApiItem, path: string): ApiFunction[] =>
    item.members.flatMap((member) => {
      if (member.method) return [{ path: `${path}.${member.name}`, member }];
      const inner = member.type === undefined ? undefined : byName.get(member.type);
      return inner?.kind === 'interface' ? walk(inner, `${path}.${member.name}`) : [];
    });
  const root = byName.get('Cadflow');
  return root ? walk(root, 'cadflow') : [];
}

export const tag = (doc: DocComment | null, name: string) => doc?.tags.filter((t) => t.name === name).map((t) => t.text) ?? [];

/** The places a function says it works in. */
export const placesOf = (member: Member) => tag(member.doc, 'places').flatMap((text) => text.split(/\s*,\s*/).filter(Boolean));

/**
 * What the reference would be missing: an item or member with no doc comment, and a
 * function with no places, a place that is not a `Place`, or no example.
 */
export function apiProblems(items: ApiItem[]): string[] {
  const problems: { line: number; text: string }[] = [];
  const places = new Set([...(items.find((item) => item.name === 'Place')?.signature ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const paths = new Map(apiFunctions(items).map((f) => [f.member, f.path]));
  for (const item of items) {
    if (!item.doc?.text) problems.push({ line: item.line, text: `${item.name} has no doc comment.` });
    for (const member of item.members) {
      const name = paths.get(member) ?? `${item.name}.${member.name}`;
      if (!member.doc?.text) {
        problems.push({ line: member.line, text: `${name} has no doc comment.` });
        continue;
      }
      if (!member.method) continue;
      const where = placesOf(member);
      if (where.length === 0) problems.push({ line: member.line, text: `${name} has no @places.` });
      for (const place of where) if (!places.has(place)) problems.push({ line: member.line, text: `${name} works in ${place}, which is not a Place.` });
      if (tag(member.doc, 'example').every((text) => text === '')) problems.push({ line: member.line, text: `${name} has no @example.` });
    }
  }
  return problems.toSorted((a, b) => a.line - b.line).map((p) => `line ${p.line}: ${p.text}`);
}
