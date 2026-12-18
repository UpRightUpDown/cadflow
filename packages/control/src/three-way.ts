import { isDeepStrictEqual } from 'node:util';
import { applyEdits, modify } from 'jsonc-parser';

// Line diffs and three-way merges of text, for bringing an original package's changes into a
// copy of it without losing the copy's own.

interface Hunk {
  // Lines [aStart, aEnd) of the first text became lines [bStart, bEnd) of the second.
  aStart: number;
  aEnd: number;
  bStart: number;
  bEnd: number;
}

// Each line keeps its ending, so a merge writes back exactly what each side wrote.
const split = (text: string): string[] => (text === '' ? [] : text.split(/(?<=\n)/));
// Lines are compared as if LF-ended, so a checkout that turned LF into CRLF changes nothing. A last
// line with no ending stays unlike one with, or a merge could join it to a line added after it.
const keys = (lines: string[]): string[] => lines.map((l) => l.replace(/\r\n$/, '\n'));

// The most lines a longest-common-subsequence table may cover, about 16 MB.
const largestTable = 4_000_000;

/** The runs of lines that differ between a and b, in order. */
function diff(a: string[], b: string[]): Hunk[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let aEnd = a.length;
  let bEnd = b.length;
  while (aEnd > start && bEnd > start && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd--;
    bEnd--;
  }
  const n = aEnd - start;
  const m = bEnd - start;
  if (n === 0 && m === 0) return [];
  // shortcut: past the table's size the whole middle counts as one change, which can only make a
  // merge report a conflict it could have avoided, never a wrong merge. Use Myers' diff if that bites.
  if (n === 0 || m === 0 || (n + 1) * (m + 1) > largestTable) return [{ aStart: start, aEnd, bStart: start, bEnd }];
  // lcs[i * (m + 1) + j] is the longest common run of lines from a[start + i] and b[start + j] on.
  const lcs = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * (m + 1) + j] =
        a[start + i] === b[start + j] ? lcs[(i + 1) * (m + 1) + j + 1]! + 1 : Math.max(lcs[(i + 1) * (m + 1) + j]!, lcs[i * (m + 1) + j + 1]!);
    }
  }
  const hunks: Hunk[] = [];
  let open: Hunk | null = null;
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      open = null;
      i++;
      j++;
      continue;
    }
    if (!open) {
      open = { aStart: start + i, aEnd: start + i, bStart: start + j, bEnd: start + j };
      hunks.push(open);
    }
    if (j < m && (i === n || lcs[i * (m + 1) + j + 1]! >= lcs[(i + 1) * (m + 1) + j]!)) open.bEnd = start + ++j;
    else open.aEnd = start + ++i;
  }
  return hunks;
}

/**
 * Merges two changed versions of the same base text, line by line. Changes to different lines
 * both go in; a change both sides made the same way goes in once. Answers null when the sides
 * changed the same lines, or lines next to each other, differently: a conflict for a person.
 */
export function mergeText(base: string, mine: string, theirs: string): string | null {
  const b = split(base);
  const sides = [split(mine), split(theirs)] as const;
  const [bKeys, mKeys, tKeys] = [keys(b), keys(sides[0]), keys(sides[1])];
  const hunks = [...diff(bKeys, mKeys).map((h) => ({ ...h, side: 0 as const })), ...diff(bKeys, tKeys).map((h) => ({ ...h, side: 1 as const }))].toSorted(
    (x, y) => x.aStart - y.aStart || x.aEnd - y.aEnd,
  );
  const out: string[] = [];
  let at = 0;
  for (let k = 0; k < hunks.length;) {
    // A group is the hunks whose base lines overlap or touch: one region either side may have changed.
    const group = [hunks[k]!];
    let end = hunks[k]!.aEnd;
    for (k++; k < hunks.length && hunks[k]!.aStart <= end; k++) {
      group.push(hunks[k]!);
      end = Math.max(end, hunks[k]!.aEnd);
    }
    const start = group[0]!.aStart;
    // What each side made of base lines [start, end): its own lines between its first and last hunk,
    // widened by the unchanged base lines at either end.
    const versions = ([0, 1] as const).map((side) => {
      const own = group.filter((h) => h.side === side);
      if (own.length === 0) return null;
      return sides[side].slice(own[0]!.bStart - (own[0]!.aStart - start), own.at(-1)!.bEnd + (end - own.at(-1)!.aEnd));
    });
    const [m, t] = versions;
    if (m && t && keys(m).join('') !== keys(t).join('')) return null;
    out.push(...b.slice(at, start), ...(m ?? t)!);
    at = end;
  }
  out.push(...b.slice(at));
  // Written in your file's line endings, whichever side each line came from.
  const merged = out.join('');
  if (mine.includes('\r\n')) return merged.replaceAll(/\r?\n/g, '\r\n');
  return mine.includes('\n') ? merged.replaceAll('\r\n', '\n') : merged;
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
const isObject = (value: Json | undefined): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Merges two changed versions of a JSON file, such as package.json, by key rather than by line, so
 * your new script and the original's new dependency on the next line both go in. The original's
 * changes are written into your text, which keeps its layout. The keys at the paths in `own` stay
 * yours, whatever the original did to them. Null on a key both changed differently.
 */
export function mergeJson(base: string, mine: string, theirs: string, own: string[][] = []): string | null {
  let values: [Json, Json, Json];
  try {
    values = [JSON.parse(base || '{}'), JSON.parse(mine), JSON.parse(theirs)];
  } catch {
    return null;
  }
  const edits: { path: string[]; value: Json | undefined }[] = [];
  const walk = (path: string[], b: { [key: string]: Json }, m: { [key: string]: Json }, t: { [key: string]: Json }): boolean => {
    for (const key of new Set([...Object.keys(b), ...Object.keys(m), ...Object.keys(t)])) {
      const [bv, mv, tv] = [b[key], m[key], t[key]];
      if (own.some((o) => isDeepStrictEqual(o, [...path, key]))) continue;
      if (isDeepStrictEqual(tv, bv) || isDeepStrictEqual(mv, tv)) continue;
      if (isDeepStrictEqual(mv, bv)) edits.push({ path: [...path, key], value: tv });
      else if (!(isObject(bv) && isObject(mv) && isObject(tv) && walk([...path, key], bv, mv, tv))) return false;
    }
    return true;
  };
  const [b, m, t] = values;
  if (!isObject(b) || !isObject(m) || !isObject(t) || !walk([], b, m, t)) return null;
  const formattingOptions = { insertSpaces: true, tabSize: 2, eol: mine.includes('\r\n') ? '\r\n' : '\n' };
  return edits.reduce((text, { path, value }) => applyEdits(text, modify(text, path, value, { formattingOptions })), mine);
}

const context = 3;
// A range in a hunk's header. An empty side starts at the line before it, as diff -u writes a new file's -0,0.
const at = (from: number, count: number) => `${count === 0 ? from : from + 1},${count}`;
// A line with no ending is the last, and says so as diff -u does.
const line = (mark: string, text: string) => `${mark}${printable(text.replace(/\r?\n$/, ''))}${text.endsWith('\n') ? '' : '\n\\ No newline at end of file'}`;

/**
 * Text as a terminal shows it, with control characters, line separators and direction overrides
 * written as escapes, so text read from a file cannot move the cursor or hide what is around it.
 */
export function printable(text: string): string {
  return text.replaceAll(
    // oxlint-disable-next-line no-control-regex -- control characters are exactly what is escaped
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** The changes from before to after as a unified diff, with three lines of context, or '' when equal. */
export function unifiedDiff(before: string, after: string): string {
  const a = split(before);
  const b = split(after);
  const hunks = diff(keys(a), keys(b));
  const out: string[] = [];
  for (let k = 0; k < hunks.length;) {
    // Hunks closer than twice the context share one block, as diff -u prints them.
    const group = [hunks[k]!];
    for (k++; k < hunks.length && hunks[k]!.aStart - group.at(-1)!.aEnd <= 2 * context; k++) group.push(hunks[k]!);
    const first = group[0]!;
    const last = group.at(-1)!;
    const aFrom = Math.max(0, first.aStart - context);
    const aTo = Math.min(a.length, last.aEnd + context);
    const bFrom = first.bStart - (first.aStart - aFrom);
    const bTo = last.bEnd + (aTo - last.aEnd);
    out.push(`@@ -${at(aFrom, aTo - aFrom)} +${at(bFrom, bTo - bFrom)} @@`);
    let i = aFrom;
    for (const h of group) {
      for (; i < h.aStart; i++) out.push(line(' ', a[i]!));
      for (let r = h.aStart; r < h.aEnd; r++) out.push(line('-', a[r]!));
      for (let r = h.bStart; r < h.bEnd; r++) out.push(line('+', b[r]!));
      i = h.aEnd;
    }
    for (; i < aTo; i++) out.push(line(' ', a[i]!));
  }
  return out.length === 0 ? '' : `${out.join('\n')}\n`;
}
