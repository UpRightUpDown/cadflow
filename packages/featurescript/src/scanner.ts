// Splits FeatureScript into tokens. Offsets count UTF-16 units, as JavaScript strings and Onshape's
// notices do. Based on FRCDesignApp's scanner (MIT, Alex Kempen; see ../NOTICE.md).

/** A stretch of the text, from `start` up to `end`. */
export interface Span {
  start: number;
  end: number;
}

type TokenKind = 'name' | 'keyword' | 'builtin' | 'number' | 'string' | 'symbol' | 'unknown' | 'end';

export interface Token extends Span {
  kind: TokenKind;
  text: string;
}

export interface Comment extends Span {
  text: string;
}

/** A place in the text, counted from 1 as Onshape's notices count. */
export interface Position {
  line: number;
  column: number;
}

export const keywords: ReadonlySet<string> = new Set(
  (
    'annotation enum export function import operator precondition predicate returns type typecheck typeconvert as is new ' +
    'break const continue else for if in return var while false inf true undefined catch throw try assert case default do switch FeatureScript'
  ).split(' '),
);

export const assignments: ReadonlySet<string> = new Set(['=', '+=', '-=', '*=', '/=', '^=', '%=', '||=', '&&=', '??=', '~=']);

// The longest first, so "??=" is never read as "??". The last row is not FeatureScript: the parser says what to write instead.
const symbols = [
  ['??=', '||=', '&&=', '===', '!=='],
  ['?.', '?[', '::', '=>', '->', '<=', '>=', '==', '!=', '+=', '-=', '*=', '/=', '^=', '%=', '~=', '??', '&&', '||', '++', '--'],
  [...'+-*/%^~<>!=?:{}()[],;.'],
].map((row) => new Set(row));

const space = /[ \t\r\n\u00a0\ufeff]+/y;
const word = /@?[A-Za-z_][A-Za-z0-9_]*/y;
const number = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;

function match(pattern: RegExp, text: string, at: number): number {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : at;
}

/** Where the string at `start` ends, or null when its quote does not close before `limit`. */
function stringEnd(text: string, start: number, limit: number): number | null {
  for (let at = start + 1; at < limit; at++) {
    if (text[at] === '\\') at++;
    else if (text[at] === text[start]) return at + 1;
  }
  return null;
}

export interface Scan {
  /** Every token, ending with one of kind "end". */
  tokens: Token[];
  comments: Comment[];
  /** Strings and comments that never close. */
  unclosed: (Span & { kind: 'string' | 'comment' })[];
}

export function scan(text: string): Scan {
  const tokens: Token[] = [];
  const comments: Comment[] = [];
  const unclosed: Scan['unclosed'] = [];
  let at = 0;
  let stringUnclosed = false;
  /** Where the line ends, kept as long as it is ahead, so one long line is searched only once. */
  let lineEnd = -1;
  const push = (kind: TokenKind, end: number) => {
    tokens.push({ kind, text: text.slice(at, end), start: at, end });
    at = end;
  };
  while (at < text.length) {
    const char = text[at]!;
    const afterSpace = match(space, text, at);
    if (afterSpace > at) {
      at = afterSpace;
    } else if (text.startsWith('//', at) || text.startsWith('/*', at)) {
      const block = text[at + 1] === '*';
      const close = block ? text.indexOf('*/', at + 2) : text.indexOf('\n', at);
      const end = close === -1 ? text.length : close + (block ? 2 : 0);
      if (block && close === -1) unclosed.push({ kind: 'comment', start: at, end });
      comments.push({ start: at, end, text: text.slice(at, end) });
      at = end;
    } else if (char === '"' || char === "'") {
      // A string may hold line breaks. Once one never closes, each ends with its line, so the rest
      // of the file is still checked and the end of the file is looked for only once.
      if (lineEnd < at) lineEnd = text.indexOf('\n', at);
      if (lineEnd === -1) lineEnd = text.length;
      let end = stringEnd(text, at, stringUnclosed ? lineEnd : text.length);
      if (end === null) {
        stringUnclosed = true;
        end = lineEnd;
        unclosed.push({ kind: 'string', start: at, end });
      }
      push('string', end);
    } else if (match(number, text, at) > at) {
      push('number', match(number, text, at));
    } else if (match(word, text, at) > at) {
      const end = match(word, text, at);
      const name = text.slice(at, end);
      push(char === '@' ? 'builtin' : keywords.has(name) ? 'keyword' : 'name', end);
    } else {
      const length = [3, 2, 1].find((size, row) => symbols[row]!.has(text.slice(at, at + size)));
      push(length === undefined ? 'unknown' : 'symbol', at + (length ?? 1));
    }
  }
  push('end', at);
  return { tokens, comments, unclosed };
}

const escapes: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };

/** The characters a string token stands for. */
export function stringValue(token: string): string {
  const closed = token.length > 1 && token.endsWith(token[0]!);
  return token
    .slice(1, closed ? -1 : undefined)
    .replaceAll(/\\(?:u([0-9a-fA-F]{4})|([\s\S]))/g, (_, code: string | undefined, char: string) =>
      code === undefined ? (escapes[char] ?? char) : String.fromCharCode(Number.parseInt(code, 16)),
    );
}

/** Turns offsets into lines and columns. */
export function positions(text: string): (offset: number) => Position {
  const starts = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (starts[middle]! <= offset) low = middle;
      else high = middle;
    }
    return { line: low + 1, column: offset - starts[low]! + 1 };
  };
}
