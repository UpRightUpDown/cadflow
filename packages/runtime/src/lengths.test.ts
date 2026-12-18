import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { lengthsCode } from './lengths.ts';

// cadflow.lengths as a package's context runs it.
const lengths = runInNewContext(lengthsCode) as {
  parse(given: unknown, options?: unknown): { value: number; unit: string };
  compare(a: unknown, b: unknown): number;
  convert(given: unknown, unit: unknown): { value: number; unit: string };
};
const refused = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return 'answered';
};

describe('cadflow.lengths', () => {
  it('reads a length from text or plain data', () => {
    expect({ ...lengths.parse('2 mm') }).toEqual({ value: 2, unit: 'mm' });
    expect({ ...lengths.parse('0.08in') }).toEqual({ value: 0.08, unit: 'in' });
    expect({ ...lengths.parse(' -.5e1 cm ') }).toEqual({ value: -5, unit: 'cm' });
    expect({ ...lengths.parse({ value: 1.9, unit: 'ft' }) }).toEqual({ value: 1.9, unit: 'ft' });
  });

  it('refuses what is no finite length in a known unit, and with positive, one not above zero', () => {
    for (const given of [
      '2',
      'mm',
      '2 furlongs',
      '2 MM',
      'two mm',
      '',
      null,
      2,
      { value: Infinity, unit: 'mm' },
      { value: '2', unit: 'mm' },
      { value: 2, unit: 'toString' },
    ])
      expect(refused(() => lengths.parse(given))).toBe('invalid-args');
    for (const given of ['0 mm', '-1 in', { value: -0, unit: 'm' }]) expect(refused(() => lengths.parse(given, { positive: true }))).toBe('invalid-args');
    expect(lengths.parse('0 mm').value).toBe(0);
  });

  it('refuses a long run of digits at once, as each digit can be read only one way', () => {
    // Read two ways, 200,000 digits took about 40 seconds to refuse.
    expect(refused(() => lengths.parse(`${'1'.repeat(200_000)}!`))).toBe('invalid-args');
  });

  it('compares across units, strict or inclusive as the caller writes it', () => {
    const limit = lengths.parse('2 mm');
    const edges = ['0.31 mm', '0.5 mm', '1.9 mm', '2 mm'];
    expect(edges.filter((e) => lengths.compare(e, limit) < 0)).toEqual(['0.31 mm', '0.5 mm', '1.9 mm']);
    expect(edges.filter((e) => lengths.compare(e, limit) <= 0)).toEqual(edges);
    expect(edges.filter((e) => lengths.compare(e, '0.5 mm') < 0)).toEqual(['0.31 mm']);
    expect(lengths.compare('1 in', '25.4 mm')).toBe(0);
    expect(lengths.compare('0.0787401574803 in', '2 mm')).toBe(0);
    expect(lengths.compare('3 ft', '1 yd')).toBe(0);
    expect(lengths.compare('1 m', '999.9 mm')).toBe(1);
  });

  it('rounds to 12 significant figures in millimeters before it compares', () => {
    expect(lengths.compare('1.9999999999999 mm', '2 mm')).toBe(0);
    expect(lengths.compare('1.99999999999 mm', '2 mm')).toBe(-1);
    // What reading Onshape's meters gives for a 2 mm edge.
    expect(lengths.compare({ value: 0.002 * 1e3, unit: 'mm' }, '2 mm')).toBe(0);
    expect(lengths.compare({ value: 0.0020000000000000005, unit: 'm' }, '2 mm')).toBe(0);
  });

  it('converts to another unit', () => {
    expect({ ...lengths.convert('25.4 mm', 'in') }).toEqual({ value: 1, unit: 'in' });
    expect({ ...lengths.convert({ value: 2, unit: 'mm' }, 'in') }).toEqual({ value: 0.0787401574803, unit: 'in' });
    expect(refused(() => lengths.convert('1 mm', 'furlong'))).toBe('invalid-args');
  });
});
