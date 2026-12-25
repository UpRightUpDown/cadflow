// Checks about what a call to std is given: the keys of its map, and values that need a unit.
import { type Call, type Expression, type MapLiteral, walk } from './ast.ts';
import type { Report } from './report.ts';
import { mapGiven } from './scopes.ts';
import type { StdParameter } from './std.ts';
import type { Studio } from './studio.ts';

/**
 * What a call must have in its map, for the operations agents and people use most. The doc comments of
 * std mark more keys as required than Onshape does, so only these, which no call can do without, count.
 */
const needed: Record<string, string[]> = {
  opBoolean: ['tools', 'operationType'],
  opChamfer: ['entities', 'chamferType'],
  opDeleteBodies: ['entities'],
  opExtrude: ['entities', 'direction', 'endBound'],
  opFillet: ['entities', 'radius'],
  opLoft: ['profileSubqueries'],
  opOffsetFace: ['moveFaces', 'offsetDistance'],
  opPattern: ['entities', 'transforms', 'instanceNames'],
  opPlane: ['plane'],
  opRevolve: ['entities', 'axis', 'angleForward'],
  opShell: ['entities', 'thickness'],
  opSplitPart: ['targets', 'tool'],
  opSweep: ['profiles', 'path'],
  opThicken: ['entities', 'thickness1', 'thickness2'],
  opTransform: ['bodies', 'transform'],
  newSketch: ['sketchPlane'],
  newSketchOnPlane: ['sketchPlane'],
  skArc: ['start', 'mid', 'end'],
  skCircle: ['radius'],
  skLineSegment: ['start', 'end'],
  skPolyline: ['points'],
  skRectangle: ['firstCorner', 'secondCorner'],
  skText: ['text', 'fontName'],
};

/** The keys of sketch calls that hold a point, or points. */
const points = new Set(['start', 'mid', 'end', 'center', 'firstCorner', 'secondCorner', 'position', 'points']);

type Measure = 'number' | 'length' | 'angle';

/** How far to follow constants that are made from other constants. */
const deepest = 500;

const units: Record<string, Measure> = {
  meter: 'length',
  centimeter: 'length',
  millimeter: 'length',
  inch: 'length',
  foot: 'length',
  yard: 'length',
  degree: 'angle',
  radian: 'angle',
};

export function checkCalls(report: Report): void {
  const measured = new Map<Expression, Measure | undefined>();
  let depth = 0;

  /**
   * Whether a value is a plain number, a length or an angle, when its text alone tells. A vector is as its
   * parts are. `studio` is the one the value is written in, whose names it uses.
   */
  const measure = (node: Expression, studio = report.studio): Measure | undefined => {
    if (!measured.has(node) && depth < deepest) {
      // Until it is worked out it is unknown, so a constant that uses itself ends.
      measured.set(node, undefined);
      depth++;
      measured.set(node, work(node, studio));
      depth--;
    }
    return measured.get(node);
  };
  const work = (node: Expression, studio: Studio): Measure | undefined => {
    switch (node.kind) {
      case 'literal':
        return typeof node.value === 'number' ? 'number' : undefined;
      case 'unary':
        return node.op === '-' || node.op === '+' ? measure(node.operand, studio) : undefined;
      case 'reference': {
        const local = report.local(node);
        if (local !== undefined) return local.value !== undefined && !local.changed ? measure(local.value, studio) : undefined;
        const [found] = report.global(node, studio);
        if (found === undefined) return undefined;
        if ('std' in found) return found.std.kind === 'constant' && Object.hasOwn(units, node.name) ? units[node.name] : undefined;
        return found.declaration.kind === 'constant' ? measure(found.declaration.value, found.studio) : undefined;
      }
      case 'call': {
        const { callee } = node;
        if (callee.kind !== 'reference' || callee.name !== 'vector' || !report.global(callee, studio).every((found) => 'std' in found)) return undefined;
        const parts = node.args.map((arg) => measure(arg, studio));
        return parts.includes('number') ? 'number' : parts.every((part) => part === 'length') ? 'length' : undefined;
      }
      case 'binary': {
        const left = measure(node.left, studio);
        const right = measure(node.right, studio);
        if (left === undefined || right === undefined) return undefined;
        if (node.op === '+' || node.op === '-') return left === right ? left : undefined;
        if (node.op === '*') return left === 'number' ? right : right === 'number' ? left : undefined;
        if (node.op === '/') return right === 'number' ? left : left === right ? 'number' : undefined;
        return node.op === '^' && left === 'number' && right === 'number' ? 'number' : undefined;
      }
      default:
        return undefined;
    }
  };

  const bare = (node: Expression, what: string, unit = /angle/i.test(what) ? 'degree' : 'millimeter') => {
    if (measure(node) !== 'number') return;
    const written = report.text(node);
    const example = node.kind === 'literal' || node.kind === 'call' || node.kind === 'reference' ? written : `(${written})`;
    report.add('bare-number', node, `${what} needs a unit. Write ${example} * ${unit}, or the unit you mean.`);
  };

  const mixed = (node: Expression) => {
    if (node.kind !== 'binary' || !['+', '-', '<', '>', '<=', '>='].includes(node.op)) return;
    const left = measure(node.left);
    const right = measure(node.right);
    if (left === undefined || right === undefined || left === right) return;
    const does = node.op === '+' || node.op === '-' ? 'add or subtract' : 'compare';
    if (left !== 'number' && right !== 'number') {
      report.add('bare-number', node, `Onshape cannot ${does} a length and an angle.`);
      return;
    }
    const unit = left === 'angle' || right === 'angle' ? 'degree' : 'millimeter';
    const plain = left === 'number' ? node.left : node.right;
    report.add(
      'bare-number',
      plain,
      `Onshape cannot ${does} a plain number and ${unit === 'degree' ? 'an angle' : 'a length'}. Give the number a unit, such as * ${unit}.`,
    );
  };

  const call = (node: Call) => {
    const found = report.global(node.callee);
    if (node.callee.kind !== 'reference' || found.length === 0) return;
    const { name } = node.callee;
    if (found.some((each) => !('std' in each) || each.std.parameters === undefined)) return;
    const forms = found.flatMap((each) => ('std' in each && each.std.parameters?.length === node.args.length ? [each.std.parameters] : []));
    if (forms.length === 0) return;
    node.args.forEach((arg, index) => {
      const parameters = forms.map((form) => form[index]!);
      if (parameters.every(({ type }) => type === 'ValueWithUnits')) bare(arg, `${name}'s ${parameters[0]!.name}`);
      const map = parameters.every(({ fields }) => fields !== undefined) ? mapGiven(arg, report.scopes) : undefined;
      if (map !== undefined) keys(node, name, map, parameters);
    });
  };

  const keys = (node: Call, name: string, map: MapLiteral, parameters: StdParameter[]) => {
    const fields = parameters.flatMap((parameter) => parameter.fields!);
    const given = new Set<string>();
    let whole = true;
    for (const { key, value } of map.entries) {
      if (key.kind !== 'literal' || typeof key.value !== 'string') {
        whole = false;
        continue;
      }
      const written = key.value;
      given.add(written);
      const field = fields.find((each) => each.name === written);
      if (field === undefined) {
        report.notInStd(
          'map-key',
          key,
          `${name} has no key "${written}", so Onshape ignores it.${report.didYouMean(
            written,
            fields.flatMap((each) => (each.undocumented ? [] : each.name)),
          )}`,
        );
      }
      const isZero = value.kind === 'literal' && value.value === 0;
      if (field?.type === 'ValueWithUnits' && !isZero) bare(value, `${name}'s "${written}"`);
      else if (name.startsWith('sk') && points.has(written))
        for (const point of value.kind === 'array' ? value.items : [value]) bare(point, `${name}'s "${written}"`);
    }
    const missing = whole ? (Object.hasOwn(needed, name) ? needed[name]! : []).filter((key) => !given.has(key)) : [];
    if (missing.length > 0)
      report.add('missing-key', node.callee, `${name} also needs ${missing.map((key) => `"${key}"`).join(' and ')} in its map.`, 'warning');
  };

  for (const declaration of report.studio.source.program.declarations) {
    walk(declaration, (node) => {
      if (node.kind === 'call') call(node);
      else if (node.kind === 'binary') mixed(node);
    });
  }
}
