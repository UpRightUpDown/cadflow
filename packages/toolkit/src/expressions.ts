// Expressions for a configuration's number inputs, worked out as Onshape does. Onshape sets an input
// to its default, with no error, when it cannot read what it is given, and keeps a number out of the
// input's range without showing it, so cadflow works an expression out before it sends it. What
// Onshape reads was measured in a live document; expressions.test.ts holds the measurements.

/** What an expression comes to: a number, in meters and radians to these powers. */
type Worked = { n: number; length: number; angle: number };

const units: Record<string, Worked> = {};
for (const [names, n, angle] of [
  ['mm millimeter millimeters', 0.001, 0],
  ['cm centimeter centimeters', 0.01, 0],
  ['m meter meters', 1, 0],
  ['in inch inches', 0.0254, 0],
  ['ft foot feet', 0.3048, 0],
  ['yd yard yards', 0.9144, 0],
  ['deg degree degrees', Math.PI / 180, 1],
  ['rad radian radians', 1, 1],
] as const)
  for (const name of names.split(' ')) units[name] = { n, length: 1 - angle, angle };
/** A unit by any name an expression can give it, or null. */
export const unitOf = (name = '') => (Object.hasOwn(units, name) ? units[name]! : null);

const plain = (n: number): Worked => ({ n, length: 0, angle: 0 });
const alike = (a: Worked, b: Worked) => a.length === b.length && a.angle === b.angle;
const isPlain = (a: Worked) => alike(a, plain(0));

// Each answers null for what only Onshape works out, or what it refuses itself, such as 1 in + 2.
const operations: Record<string, (a: Worked, b: Worked) => Worked | null> = {
  '+': (a, b) => (alike(a, b) ? { ...a, n: a.n + b.n } : null),
  '-': (a, b) => (alike(a, b) ? { ...a, n: a.n - b.n } : null),
  '*': (a, b) => ({ n: a.n * b.n, length: a.length + b.length, angle: a.angle + b.angle }),
  '/': (a, b) => ({ n: a.n / b.n, length: a.length - b.length, angle: a.angle - b.angle }),
  '%': (a, b) => (isPlain(a) && isPlain(b) && a.n >= 0 && b.n > 0 ? plain(a.n % b.n) : null),
  '^': (a, b) => (isPlain(a) && isPlain(b) && a.n >= 0 ? plain(a.n ** b.n) : null),
};

/**
 * Works out an expression. Null for one Onshape can read and this does not work out, such as a call,
 * a variable or a condition; undefined for one Onshape cannot read, such as 1 1/2 in, 1.5" or 1.5 IN.
 */
export function workOut(expression: string): Worked | null | undefined {
  // Conditions, lists, maps and comments are Onshape's to read.
  if (/[?:[\]{}<>=&|!]|\/[/*]/.test(expression)) return null;
  const tokens = expression.match(/(\d+\.?\d*|\.\d+)(e[+-]?\d+)?|#?[a-z_]\w*(\.\w+)*|\S/gi) ?? [];
  const unreadable = new Error('Onshape cannot read it.');
  const next = (test: RegExp) => (test.test(tokens[0] ?? '') ? tokens.shift() : undefined);
  const close = <T>(inside: T): T => {
    if (!next(/^\)$/)) throw unreadable;
    return inside;
  };
  const together = (a: Worked | null, sign: string, b: Worked | null) => a && b && operations[sign]!(a, b);

  const value = (): Worked | null => {
    if (next(/^\($/)) return close(sum());
    const number = next(/^\.?\d/);
    if (number) return plain(Number(number));
    const name = next(/^#?[a-z_]/i);
    if (!name) throw unreadable;
    if (!next(/^\($/)) return unitOf(name);
    if (next(/^\)$/)) return null;
    do sum();
    while (next(/^,$/));
    return close(null);
  };
  const signed = () => (next(/^-$/) ? together(plain(-1), '*', value()) : value());
  const power = () => {
    const first = signed();
    if (!next(/^\^$/)) return first;
    const worked = together(first, '^', signed());
    if (!next(/^\^$/)) return worked;
    // Which of two powers in a row comes first is Onshape's to say.
    do signed();
    while (next(/^\^$/));
    return null;
  };
  // A unit after a value multiplies it, in turn with the rest: 3/2 in is 1.5 in.
  const product = () => {
    let worked = power();
    for (;;) {
      const sign = next(/^[*/%]$/);
      if (sign) worked = together(worked, sign, power());
      else if (unitOf(tokens[0])) worked = together(worked, '*', unitOf(tokens.shift()));
      else return worked;
    }
  };
  const sum = (): Worked | null => {
    let worked = product();
    for (let sign = next(/^[-+]$/); sign; sign = next(/^[-+]$/)) worked = together(worked, sign, product());
    return worked;
  };

  try {
    const worked = sum();
    return tokens.length ? undefined : worked;
  } catch (error) {
    if (error === unreadable) return undefined;
    throw error;
  }
}

/** What an expression comes to in a unit, or as a plain number for the unit '', or null when it is of another kind or not worked out. */
export function valueIn(expression: string, unit: string): number | null {
  // A number already in the unit is exact.
  const [, number, given] = /^\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(expression) ?? [];
  if (number && given === unit) return Number(number);
  const worked = workOut(expression);
  const size = unit ? unitOf(unit) : plain(1);
  return worked && size && alike(worked, size) ? worked.n / size.n : null;
}
