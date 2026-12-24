import { describe, expect, it } from 'vitest';
import { valueIn, workOut } from './expressions.ts';

// Each set on an input in a live Onshape document, and read back.
describe('workOut', () => {
  it.each([
    ['1.5in', 1.5],
    ['1.5 inches', 1.5],
    ['3/2 in', 1.5],
    ['3 in / 2', 1.5],
    ['1/2 in + 1 in', 1.5],
    ['1 in + 12.7 mm', 1.5],
    ['(1 + 0.5) in', 1.5],
    ['1.5 * inch', 1.5],
    ['2^2 in', 4],
    ['2^-1 in', 0.5],
    ['-(-2 in)', 2],
    ['2 in - -1 in', 3],
    ['2 * -1 in + 4 in', 2],
    ['3 % 2 in', 1],
    ['5 % 3 * 1 in', 2],
    ['2. in', 2],
    ['.5 in', 0.5],
    ['2e0 in', 2],
    ['0.1 feet', 1.2],
    ['0.05 yards', 1.8],
    ['2 meters / 20', 3.93700787402],
    ['20 millimeters', 0.787401574803],
  ])('works out %s as Onshape does', (expression, inches) => expect(valueIn(expression, 'in')).toBeCloseTo(inches, 9));

  it('works out angles and plain numbers', () => {
    expect(valueIn('0.5 radians', 'deg')).toBeCloseTo(28.6478897565, 9);
    expect(valueIn('7 % 4 + 30', '')).toBe(33);
  });

  it.each([
    '1 1/2 in',
    '1.5"',
    "0.125'",
    '30°',
    '1.5 IN',
    '30 DEG',
    '+2 in',
    '--2 in',
    '2 widgets',
    '(2 in',
    '2 in)',
    '2 in +',
    '2 *',
    '1,5 in',
    '1_5 in',
    '3 0',
    '2 in;',
    '1 in, 2 in',
    '1.5 in 0.5 in',
    '2 PI in',
    'max(1 in 2 in)',
    '',
  ])('finds that Onshape cannot read %s', (expression) => expect(workOut(expression)).toBeUndefined());

  it.each(['max(1 in, 2 in)', 'sqrt(4) in', 'PI * 1 in', '#gap + 1 in', 'true ? 2 in : 3 in', '[2 in, 3 in][0]', '2 in // x', '2^3^2', '1 in + 2'])(
    'leaves %s to Onshape',
    (expression) => expect(workOut(expression)).toBeNull(),
  );

  it('answers nothing for a value of another kind', () => {
    expect(valueIn('2 deg', 'in')).toBeNull();
    expect(valueIn('1 in * 1 in', 'in')).toBeNull();
    expect(valueIn('2', 'in')).toBeNull();
  });
});
