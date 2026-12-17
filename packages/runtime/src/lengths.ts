import { millimetersPer } from '@cadflow/contracts/geometry';

// cadflow.lengths, as code both runtimes run inside a package's own context, where nothing from
// outside it may cross. Lengths stay plain data, { value, unit }, so a length reads the same in
// page code, host code and an outside program. Two lengths compare in millimeters rounded to 12
// significant figures, the precision the toolkit reads Onshape's meters to: 1.9999999999999 mm is
// 2 mm, 1.99999999999 mm is less, and 0.0787401574803 in is 2 mm.
export const lengthsCode = `(() => {
  const per = Object.freeze(${JSON.stringify(millimetersPer)});
  const units = Object.keys(per).join(', ');
  const wrong = (message) => { const error = new TypeError(message); error.code = 'invalid-args'; return error; };
  const round = (n) => Number(n.toPrecision(12));
  const text = /^\\s*([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?)\\s*([a-z]+)\\s*$/i;
  const parse = (given, options) => {
    let value;
    let unit;
    if (typeof given === 'string') {
      const found = text.exec(given);
      if (!found) throw wrong('Give a length as a number and its unit, such as "2 mm", not ' + JSON.stringify(given.slice(0, 40)) + '.');
      value = Number(found[1]);
      unit = found[2];
    } else if (given !== null && typeof given === 'object') {
      value = given.value;
      unit = given.unit;
    } else {
      throw wrong('Give a length as text, such as "2 mm", or as { value, unit }.');
    }
    if (typeof unit !== 'string' || !Object.hasOwn(per, unit)) throw wrong('A length is in one of ' + units + ', not ' + String(unit) + '.');
    // Compared and converted in millimeters, so it must be finite there too: 1e308 m is not.
    if (typeof value !== 'number' || !Number.isFinite(value * per[unit])) throw wrong('A length is a finite number, in millimeters too.');
    if (options !== undefined && (options === null || typeof options !== 'object')) throw wrong('Give parse its options as { positive }.');
    if (options && options.positive === true && !(value > 0)) throw wrong('This length must be more than zero.');
    return Object.freeze({ value, unit });
  };
  const millimeters = (given) => { const length = parse(given); return round(length.value * per[length.unit]); };
  const compare = (a, b) => { const [x, y] = [millimeters(a), millimeters(b)]; return x < y ? -1 : x > y ? 1 : 0; };
  const convert = (given, unit) => {
    if (typeof unit !== 'string' || !Object.hasOwn(per, unit)) throw wrong('Convert a length to one of ' + units + '.');
    // Rounded once, after the division, so the last figure is the exact one.
    const length = parse(given);
    return Object.freeze({ value: round((length.value * per[length.unit]) / per[unit]), unit });
  };
  return Object.freeze({ compare, convert, parse });
})()`;
